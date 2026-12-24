using System.Threading.Channels;
using SherpaOnnx;

namespace QuickSell.Recorder;

/// <summary>Text while people talk (sherpa-onnx, a small streaming model). Each side has its own ear, so talking at the same time is fine.
/// The better transcript is still written after the call.</summary>
public sealed class Live : IDisposable
{
    sealed class Ear(string who)
    {
        public readonly string Who = who;
        public OnlineStream? Stream;
        /// <summary>Seconds of the call this ear has heard.</summary>
        public double Heard;
        public Line? Now;
    }

    /// <summary>Seconds the captions may be late.</summary>
    const double Most = 8;
    readonly Ear[] ears = [new("you"), new("them")];
    readonly Channel<(int Ear, short[] Sound, double End)> sound = Channel.CreateUnbounded<(int, short[], double)>();
    readonly CancellationTokenSource quit = new();
    readonly object gate = new();
    readonly List<Line> done = new();
    readonly Func<double> clock;
    readonly Task work;
    /// <summary>Goes up with every new word.</summary>
    public int Version { get; private set; }
    /// <summary>How many sentences are finished.</summary>
    public int Sentences { get { lock (gate) return done.Count; } }

    public Live(string folder, Func<double> clock)
    {
        this.clock = clock;
        work = Task.Factory.StartNew(() => Run(folder), TaskCreationOptions.LongRunning);
    }

    /// <param name="end">Second of the call at the end of this piece.</param>
    public void Feed(string who, short[] pcm, double end) { if (pcm.Length > 0) sound.Writer.TryWrite((who == "you" ? 0 : 1, pcm, end)); }

    /// <summary>Everything said so far in order. The lines being spoken now are at the end, with Open = true.</summary>
    public List<Line> Lines()
    {
        lock (gate) return done.Concat(ears.Select(e => e.Now).OfType<Line>()).OrderBy(l => l.T).Select(l => l.Copy()).ToList();
    }

    void Run(string folder)
    {
        try
        {
            var r = Warm(folder);
            foreach (var e in ears) e.Stream = r.CreateStream();
            var skip = false;
            while (!quit.IsCancellationRequested || sound.Reader.Count > 0)
            {
                if (sound.Reader.TryRead(out var s))
                {
                    var e = ears[s.Ear];
                    /* A computer that cannot keep up skips to now. Captions that are far behind help nobody, and the recording has everything. */
                    var behind = clock() - s.End;
                    if (behind > Most && !skip) { skip = true; Log.Write("The computer is too busy for the live captions. Some words are skipped"); }
                    if (skip && behind < 0.5) skip = false;
                    if (skip) continue;
                    var start = s.End - s.Sound.Length / (double)SideWriter.Rate;
                    if (start - e.Heard > 0.3) Quiet(r, e, start);
                    Hear(r, e, Array.ConvertAll(s.Sound, x => x / 32768f), Math.Max(e.Heard, s.End));
                    continue;
                }
                /* A muted microphone or a silent app sends nothing at all. A sentence still has to end. */
                foreach (var e in ears) if (clock() - e.Heard > 1) Quiet(r, e, clock() - 0.5);
                quit.Token.WaitHandle.WaitOne(40);
            }
            /* A little silence pushes the last words out. */
            foreach (var e in ears) { Quiet(r, e, e.Heard + 1); Close(e); }
        }
        catch (Exception x) { Log.Error("Live captions stopped. The recording goes on, and the transcript is written after the call", x); }
        finally { foreach (var e in ears) e.Stream?.Dispose(); }
    }

    static readonly Dictionary<string, OnlineRecognizer> ready = new();
    /// <summary>Loads the model once and keeps it. Loading it when a call starts took so long on a full computer that the first words were lost.</summary>
    public static OnlineRecognizer Warm(string folder)
    {
        lock (ready) return ready.TryGetValue(folder, out var r) ? r : ready[folder] = Make(folder);
    }

    static OnlineRecognizer Make(string folder)
    {
        string F(string n) => Path.Combine(folder, n);
        var c = new OnlineRecognizerConfig();
        c.FeatConfig.SampleRate = SideWriter.Rate;
        c.FeatConfig.FeatureDim = 80;
        c.ModelConfig.Transducer.Encoder = F("encoder.onnx");
        c.ModelConfig.Transducer.Decoder = F("decoder.onnx");
        c.ModelConfig.Transducer.Joiner = F("joiner.onnx");
        c.ModelConfig.Tokens = F("tokens.txt");
        c.ModelConfig.Provider = "cpu";
        c.ModelConfig.NumThreads = 1;
        c.ModelConfig.Debug = 0;
        c.DecodingMethod = "greedy_search";
        c.EnableEndpoint = 1;
        c.Rule1MinTrailingSilence = 2.4f;
        c.Rule2MinTrailingSilence = 0.8f;
        c.Rule3MinUtteranceLength = 15;
        return new OnlineRecognizer(c);
    }

    void Quiet(OnlineRecognizer r, Ear e, double until)
    {
        /* After a long silence only its end is needed. */
        var seconds = Math.Min(3, until - e.Heard);
        e.Heard = until - seconds;
        for (; seconds > 0; seconds -= 0.2) Hear(r, e, new float[SideWriter.Rate / 5], e.Heard + 0.2);
        e.Heard = until;
    }

    void Hear(OnlineRecognizer r, Ear e, float[] x, double until)
    {
        e.Stream!.AcceptWaveform(SideWriter.Rate, x);
        e.Heard = until;
        while (r.IsReady(e.Stream)) r.Decode(e.Stream);
        var text = r.GetResult(e.Stream).Text.Trim();
        if (text != "" && text != e.Now?.Text)
            lock (gate)
            {
                e.Now ??= new Line { Who = e.Who, T = Math.Round(Math.Max(0, until - 0.7), 1), Open = true };
                (e.Now.Text, e.Now.End) = (text, Math.Round(until, 1));
                Version++;
            }
        if (!r.IsEndpoint(e.Stream)) return;
        Close(e);
        r.Reset(e.Stream);
    }

    void Close(Ear e)
    {
        lock (gate)
        {
            if (e.Now == null) return;
            e.Now.Open = false;
            if (e.Now.Text.Any(char.IsLetterOrDigit)) done.Add(e.Now);
            e.Now = null;
            Version++;
        }
    }

    /// <summary>Finishes the last sentence.</summary>
    public void Dispose()
    {
        quit.Cancel();
        work.Wait(2000);
    }
}
