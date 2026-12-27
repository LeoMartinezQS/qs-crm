using System.Diagnostics;
using System.Security.Cryptography;

namespace QuickSell.Recorder;

/// <summary>Downloads the transcript models once.</summary>
public static class Setup
{
    public const string VadFile = "silero_vad.onnx";
    const string Base = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/";
    const string Pack = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8";
    const string PackHash = "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775", VadHash = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6";
    static readonly string[] Files = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", VadFile];
    /* Since Dec 25, 2026 the pack keeps the numbers of the encoder in a file of their own. It is the same model, and the one big file from before still works. */
    const string Weights = "encoder.int8.weights";

    /* The small one for live captions. Community model by Banafo (Kroko ASR). */
    const string LivePack = "sherpa-onnx-streaming-zipformer-en-kroko-2025-08-06", LiveHash = "c8676e5ff9ac2a85296e53ee0fd4d5fb1db6770e7a7647166eeafe349ade6834";
    static readonly string[] LiveFiles = ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt"];
    public static string Live(string folder) => Path.Combine(folder, "live");
    public static bool HasLive(string folder) => LiveFiles.All(f => File.Exists(Path.Combine(Live(folder), f)));

    public static async Task GetLive(string folder, Action<int> progress, CancellationToken stop = default)
    {
        if (HasLive(folder)) return;
        await Small(LivePack, LiveHash, LiveFiles, Live(folder), progress, stop);
        Log.Write("The model for live captions is ready");
    }

    static async Task Small(string name, string hash, string[] files, string to, Action<int> progress, CancellationToken stop)
    {
        var tmp = Path.Combine(to, "download");
        Directory.CreateDirectory(tmp);
        using var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        var pack = Path.Combine(tmp, "pack.tar.bz2");
        await Get(http, Base + name + ".tar.bz2", pack, hash, p => progress(Math.Min(95, p * 95 / 100)), stop);
        await Unpack(pack, tmp, stop);
        foreach (var f in files) File.Move(Path.Combine(tmp, name, f), Path.Combine(to, f), true);
        Directory.Delete(tmp, true);
    }

    /* It hears a finished sentence once more and puts the live caption right. By NVIDIA (FastConformer, CC BY 4.0). On 42 minutes of real phone talk
       the live captions went from 8.7 to 7.4 wrong words in 100 with it, and it needs 200 MB of memory. The model for the transcript is better still, but needs 1 GB, too much during a call. */
    const string FixPack = "sherpa-onnx-nemo-fast-conformer-transducer-en-24500-int8", FixHash = "0a3323333a70360b6d85bc88b076ccaeeb31e90ce8cc1b72f322ba85d8d0632d";
    static readonly string[] FixFiles = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];
    public static string Fix(string folder) => Path.Combine(folder, "fix");
    public static bool HasFix(string folder) => FixFiles.All(f => File.Exists(Path.Combine(Fix(folder), f)));

    public static async Task GetFix(string folder, CancellationToken stop = default)
    {
        if (HasFix(folder)) return;
        await Small(FixPack, FixHash, FixFiles, Fix(folder), _ => { }, stop);
        Log.Write("The model that corrects the live captions is ready");
    }

    public static bool HasModel(string folder) => Files.All(f => File.Exists(Path.Combine(folder, f)))
        && (File.Exists(Path.Combine(folder, Weights)) || new FileInfo(Path.Combine(folder, Files[0])).Length > 100_000_000);

    public static async Task GetModel(string folder, Action<int> progress, CancellationToken stop = default)
    {
        if (HasModel(folder)) return;
        Directory.CreateDirectory(folder);
        var tmp = Path.Combine(folder, "download");
        Directory.CreateDirectory(tmp);
        using var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        await Get(http, Base + VadFile, Path.Combine(tmp, VadFile), VadHash, _ => { }, stop);
        var pack = Path.Combine(tmp, "model.tar.bz2");
        await Get(http, Base + Pack + ".tar.bz2", pack, PackHash, p => progress(Math.Min(95, p * 95 / 100)), stop);
        Log.Write("Unpacking the transcript model");
        await Unpack(pack, tmp, stop);
        File.Move(Path.Combine(tmp, Pack, Weights), Path.Combine(folder, Weights), true);
        foreach (var f in Files) File.Move(Path.Combine(tmp, f == VadFile ? "" : Pack, f), Path.Combine(folder, f), true);
        Directory.Delete(tmp, true);
        progress(100);
        Log.Write("Transcript model is ready");
    }

    /// <summary>Windows 10 and 11 come with tar.</summary>
    static async Task Unpack(string pack, string to, CancellationToken stop)
    {
        var tar = OperatingSystem.IsWindows() ? Path.Combine(Environment.SystemDirectory, "tar.exe") : "tar";
        using var p = Process.Start(new ProcessStartInfo(tar, ["-xjf", pack, "-C", to]) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true })!;
        var err = await p.StandardError.ReadToEndAsync(stop);
        await p.WaitForExitAsync(stop);
        if (p.ExitCode != 0) throw new InvalidOperationException("Unpacking failed: " + err);
    }

    /// <summary>Goes on where it stopped when the internet drops.</summary>
    internal static async Task Get(HttpClient http, string url, string path, string hash, Action<int> progress, CancellationToken stop)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var have = File.Exists(path) ? new FileInfo(path).Length : 0;
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                if (have > 0) req.Headers.Range = new(have, null);
                using var res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, stop);
                if (res.StatusCode != System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
                {
                    res.EnsureSuccessStatusCode();
                    if (res.StatusCode != System.Net.HttpStatusCode.PartialContent) have = 0;
                    var total = have + (res.Content.Headers.ContentLength ?? 0);
                    await using var from = await res.Content.ReadAsStreamAsync(stop);
                    await using var to = new FileStream(path, have > 0 ? FileMode.Append : FileMode.Create);
                    var buf = new byte[1 << 17];
                    for (int n; (n = await from.ReadAsync(buf, stop)) > 0;)
                    {
                        await to.WriteAsync(buf.AsMemory(0, n), stop);
                        have += n;
                        if (total > 0) progress((int)(have * 100 / total));
                    }
                }
                await using (var f = File.OpenRead(path))
                    if (Convert.ToHexStringLower(await SHA256.HashDataAsync(f, stop)) == hash) return;
                File.Delete(path);
                throw new IOException("The downloaded file is damaged");
            }
            catch (Exception e) when (attempt < 6 && e is HttpRequestException or IOException && !stop.IsCancellationRequested)
            {
                Log.Write($"Download stopped ({e.Message}), trying again");
                await Task.Delay(TimeSpan.FromSeconds(5 * attempt), stop);
            }
        }
    }
}
