using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace QuickSell.Recorder.App;

/// <summary>Records one side to its own file while the call runs, and opens the sound again if it drops.</summary>
sealed class Side : IDisposable
{
    /// <summary>
    /// Milliseconds of sound Windows keeps while this computer is too busy to take it. A longer pause cuts words out of the recording.
    /// Not more, because closing a silent side can take three times as long.
    /// </summary>
    const int Keeps = 500;
    static readonly WaveFormat Format = WaveFormat.CreateIeeeFloatWaveFormat(48000, 2);
    readonly SideWriter file;
    readonly Func<Task<WasapiRecorder>> open;
    readonly long zero;
    readonly string name;
    WasapiRecorder? rec;
    Downsampler down = new();
    float[] mono = [];
    volatile float level;
    long loudAt;
    volatile bool closing, broken, keep;
    readonly Func<bool>? hush;
    public bool Broken => broken;
    public string? Trouble { get; private set; }

    public Side(string path, string name, long zero, Func<Task<WasapiRecorder>> open, bool keep = true, Func<bool>? hush = null)
    {
        file = new SideWriter(path);
        (this.name, this.zero, this.open, this.keep, this.hush) = (name, zero, open, keep, hush);
    }

    /// <summary>False = only how loud it is gets looked at. No sound is written anywhere.</summary>
    public bool Keep { get => keep; set => keep = value; }
    /// <summary>True while there is sound on this side, and a moment after.</summary>
    public bool Loud => Stopwatch.GetElapsedTime(Interlocked.Read(ref talkedAt)).TotalSeconds < 0.4;

    /// <summary>How loud it is now, 0 to 1, for the bar in the recording window.</summary>
    public float Level => Stopwatch.GetElapsedTime(Interlocked.Read(ref loudAt)).TotalSeconds > 0.3 ? 0 : level;
    /// <summary>True when somebody spoke on this side in the last second.</summary>
    public bool Talking => Stopwatch.GetElapsedTime(Interlocked.Read(ref talkedAt)).TotalSeconds < 1;
    long talkedAt;
    double last, lost;
    int gaps;

    /// <summary>Gets every kept piece of sound and the second at which it ends, for the live captions.</summary>
    public Action<short[], double>? Hear { get; set; }

    /* The loudest point of every 60 ms, for the moving line on screen. Taken from the real sound, nothing is made up. */
    public const double WaveStep = 0.06;
    readonly float[] wave = new float[256];
    readonly long[] slot = new long[256];

    /// <summary>The last n steps, oldest first. No sound = 0.</summary>
    /// <param name="part">How much of the next step went by, 0 to 1, so the line can glide in place of jump.</param>
    public float[] Wave(int n, out float part)
    {
        /* A moment behind, because Windows hands over sound in small parcels. */
        var at = Math.Max(0, (Stopwatch.GetElapsedTime(zero).TotalSeconds - 0.14) / WaveStep);
        var last = (long)at - 1;
        part = (float)(at - Math.Floor(at));
        var r = new float[n];
        for (var i = 0; i < n; i++) { var k = last - n + 1 + i; if (k >= 0 && Volatile.Read(ref slot[k % 256]) == k) r[i] = wave[k % 256]; }
        return r;
    }

    void Mark(double end, float peak)
    {
        var k = (long)(Math.Max(0, end) / WaveStep);
        if (Volatile.Read(ref slot[k % 256]) != k) { wave[k % 256] = 0; Volatile.Write(ref slot[k % 256], k); }
        wave[k % 256] = Math.Max(wave[k % 256], peak);
    }

    public async Task Start()
    {
        var r = await open();
        var d = down = new Downsampler();
        r.DataAvailable += (data, flags, _, qpc) => Take(d, data, flags, qpc);
        r.RecordingStopped += (_, e) =>
        {
            if (closing) return;
            Trouble = e.Exception?.Message ?? "it stopped by itself";
            broken = true;
        };
        rec = r;
        broken = false;
        r.StartRecording();
    }

    public async Task Restart()
    {
        closing = true;
        try { rec?.Dispose(); } catch (COMException) { }
        closing = false;
        await Start();
        Log.Write($"The sound of {name} is back");
    }

    void Take(Downsampler d, ReadOnlySpan<byte> data, AudioClientBufferFlags flags, long qpc)
    {
        var f = MemoryMarshal.Cast<byte, float>(data);
        var n = f.Length / 2;
        if (n == 0) return;
        if (mono.Length < n) mono = new float[n];
        var peak = 0f;
        if ((flags & AudioClientBufferFlags.Silent) != 0) Array.Clear(mono, 0, n);
        else for (var i = 0; i < n; i++) { mono[i] = (f[2 * i] + f[2 * i + 1]) / 2; peak = Math.Max(peak, Math.Abs(mono[i])); }
        /* Windows says when the sound was heard (in 100 ns). That keeps both sides in step. */
        var now = Stopwatch.GetElapsedTime(zero).TotalSeconds;
        var heard = (qpc - zero * (10_000_000.0 / Stopwatch.Frequency)) / 1e7 + n / 48000.0;
        if (hush?.Invoke() == true) Array.Clear(mono, 0, n);
        var pcm = d.Process(mono.AsSpan(0, n));
        /* Also when it is handed over seconds late, on a busy computer: written down at that later moment, this side would stay behind the other for the rest of the call. */
        var end = heard > last - 1 && heard < now + Keeps / 1000.0 + 1 ? heard : now;
        /* Windows marks sound that came after a piece was thrown away. */
        if ((flags & AudioClientBufferFlags.DataDiscontinuity) != 0 && last > 0 && end - n / 48000.0 - last is > 0.02 and var hole) { gaps++; lost += hole; }
        last = end;
        Mark(end, peak);
        if (keep) { file.Write(pcm, end); Hear?.Invoke(pcm, end); }
        level = Math.Max(peak, level * 0.7f);
        var t = Stopwatch.GetTimestamp();
        Interlocked.Exchange(ref loudAt, t);
        if (peak > 0.012f) Interlocked.Exchange(ref talkedAt, t);
    }

    public void PadTo(double seconds)
    {
        if (file.Seconds - seconds > 1) Log.Write($"The sound of {name} is {file.Seconds - seconds:0.0} seconds longer than the call");
        file.PadTo(seconds);
    }

    public void Dispose()
    {
        closing = true;
        try { rec?.Dispose(); } catch (COMException) { }
        if (gaps > 0) Log.Write($"The sound of {name} had {gaps} gaps, {lost:0.0} seconds in all");
        gaps = 0;
        file.Dispose();
    }

    public static Task<WasapiRecorder> Mic(string deviceId)
    {
        using var all = new MMDeviceEnumerator();
        MMDevice? d = null;
        try { if (deviceId != "") d = all.GetDevice(deviceId); } catch (COMException) { }
        if (d is not { State: DeviceState.Active }) d = all.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications);
        return Task.FromResult(new WasapiRecorderBuilder().WithDevice(d).WithSharedMode().WithFormat(Format).WithBufferLength(Keeps).WithMmcssThreadPriority("Audio").Build());
    }

    /// <summary>Only the sound of this program and its helpers.</summary>
    public static Task<WasapiRecorder> App(uint pid) =>
        new WasapiRecorderBuilder().WithProcessLoopback(pid, ProcessLoopbackMode.IncludeTargetProcessTree).WithFormat(Format).WithBufferLength(Keeps).WithMmcssThreadPriority("Audio").BuildAsync();

    /// <summary>True when both this microphone and the sound go through a headset, so the other person cannot be heard in the microphone.</summary>
    public static bool Headset(string deviceId)
    {
        static bool Is(MMDevice d) => d.Properties.Contains(PropertyKeys.PKEY_AudioEndpoint_FormFactor) && Convert.ToInt32(d.Properties[PropertyKeys.PKEY_AudioEndpoint_FormFactor].Value) is 3 or 4 or 5;
        try
        {
            using var all = new MMDeviceEnumerator();
            return Is(deviceId != "" ? all.GetDevice(deviceId) : all.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications))
                && Is(all.GetDefaultAudioEndpoint(DataFlow.Render, Role.Communications)) && Is(all.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia));
        }
        catch (COMException) { return false; }
    }

    public static Task<WasapiRecorder> WholePc()
    {
        using var all = new MMDeviceEnumerator();
        return Task.FromResult(new WasapiRecorderBuilder().WithDevice(all.GetDefaultAudioEndpoint(DataFlow.Render, Role.Communications)).WithLoopbackCapture().WithFormat(Format).WithBufferLength(Keeps).WithMmcssThreadPriority("Audio").Build());
    }
}

/// <summary>
/// One call. Starts with your side only. Until AddThem their sound is only used to see if somebody talks: it is never
/// written down, and without a headset your microphone is written as silence while they talk, because it hears them too.
/// </summary>
sealed class Recording : IDisposable
{
    readonly long zero = Stopwatch.GetTimestamp();
    readonly Side you;
    volatile Side them;
    readonly Func<Side> wholePc;
    string mic;
    DateTime youRetry, themRetry, headsetAt;
    volatile bool both, headset;
    public string Id { get; }
    public bool WholePc { get; private set; }
    /// <summary>What is wrong, in plain words. Empty when all is well.</summary>
    public string Warning { get; private set; } = "";
    public double Seconds => Stopwatch.GetElapsedTime(zero).TotalSeconds;
    public float YouLevel => you.Level;
    public float ThemLevel => them.Level;
    public bool ThemTalking => them.Talking;
    public float[] YouWave(int n, out float part) => you.Wave(n, out part);
    public float[] ThemWave(int n, out float part) => them.Wave(n, out part);
    /// <summary>What is being said, while it is said. Null when the model for it is not there yet.</summary>
    public Live? Live { get; private set; }
    DateTime liveAt;

    Recording(Store store, string id, uint pid, string deviceId)
    {
        Id = id;
        mic = deviceId;
        headset = Side.Headset(mic);
        you = new Side(store.You(id), "your microphone", zero, () => Side.Mic(mic), hush: () => !both && !headset && them!.Loud);
        wholePc = () => new Side(store.Them(id), "the other person", zero, Side.WholePc, both);
        WholePc = pid == 0;
        them = WholePc ? wholePc() : new Side(store.Them(id), "the other person", zero, () => Side.App(pid), false);
    }

    /// <summary>Starts the live captions. When their model is still downloading, that is as soon as it is there, also in the middle of a call.</summary>
    void Listen()
    {
        if (Live != null || !Setup.HasLive(Config.Models)) return;
        var live = Live = new Live(Setup.Live(Config.Models), () => Seconds, Setup.HasFix(Config.Models) ? Setup.Fix(Config.Models) : "");
        /* Without a headset your microphone hears them too. Their words must not show up as yours. */
        you.Hear = (pcm, end) => live.Feed("you", !headset && them.Loud ? new short[pcm.Length] : pcm, end);
        them.Hear = (pcm, end) => live.Feed("them", pcm, end);
    }

    /// <param name="pid">The calling app. 0 = no app known, so the sound of the whole computer is used.</param>
    public static async Task<Recording> Start(Store store, string id, uint pid, string deviceId)
    {
        var r = new Recording(store, id, pid, deviceId);
        try { await r.them.Start(); }
        catch (Exception e) when (!r.WholePc)
        {
            Log.Error("The sound of the calling app alone could not be recorded, so everything you hear on this computer is recorded", e);
            r.them.Dispose();
            r.them = r.wholePc();
            r.WholePc = true;
            try { await r.them.Start(); } catch { r.Dispose(); throw; }
        }
        catch { r.Dispose(); throw; }
        r.Listen();
        try { await r.you.Start(); } catch { r.Dispose(); throw; }
        return r;
    }

    /// <summary>They agreed, or nobody has to be asked: from now on their side is kept too.</summary>
    public void AddThem()
    {
        both = them.Keep = true;
        if (Warning == "") Warning = Normal;
    }

    /// <summary>They said no. What was recorded while they agreed stays.</summary>
    public void DropThem() => both = them.Keep = false;

    string Normal => WholePc && both ? "Everything you hear on this computer is being recorded. Close music and videos." : "";

    /// <summary>Called a few times a second. Opens a side again when it dropped or when the app moved to another microphone.</summary>
    public async Task Look(string? deviceId)
    {
        var moved = !string.IsNullOrEmpty(deviceId) && deviceId != mic;
        if (moved) { mic = deviceId!; youRetry = default; Log.Write("The call moved to another microphone. Following it"); }
        if (Live == null && DateTime.UtcNow > liveAt) { liveAt = DateTime.UtcNow.AddSeconds(2); Listen(); }
        if ((!both || Live != null) && (moved || DateTime.UtcNow > headsetAt)) { headset = Side.Headset(mic); headsetAt = DateTime.UtcNow.AddSeconds(2); }
        if ((you.Broken || moved) && DateTime.UtcNow > youRetry) youRetry = await Again(you, "Your microphone stopped. Trying to open it again.");
        if (them.Broken && DateTime.UtcNow > themRetry) themRetry = await Again(them, "The other person's sound stopped. Trying to open it again.");
    }

    async Task<DateTime> Again(Side s, string plain)
    {
        try { await s.Restart(); Warning = Normal; }
        catch (Exception e)
        {
            if (Warning != plain) Log.Error(plain, e);
            Warning = plain;
        }
        return DateTime.UtcNow.AddSeconds(2);
    }

    public void Dispose()
    {
        var length = Seconds;
        /* Both files get the same length, even when nobody spoke at the end. */
        you.PadTo(length);
        them.PadTo(length);
        you.Dispose();
        them.Dispose();
        Live?.Dispose();
    }
}
