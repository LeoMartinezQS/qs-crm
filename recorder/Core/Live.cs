using System.Threading.Channels;
using SherpaOnnx;

namespace QuickSell.Recorder;

/// <summary>Text while people talk (sherpa-onnx, a small streaming model). Each side has its own ear, so talking at the same time is fine.
/// A finished sentence is heard once more by a better model, which puts the wrong words right. The best transcript is still written after the call.</summary>
public sealed class Live : IDisposable
{
    sealed class Ear(string who)
    {
        public readonly string Who = who;
        public OnlineStream? Stream;
        /// <summary>Seconds of the call this ear has heard.</summary>
        public double Heard;
        public Line? Now;
        /// <summary>The sound of the sentence that is being said, and a moment before it.</summary>
        public readonly List<float> Said = new();
    }

    /// <summary>Seconds of sound before the first word showed that belong to the sentence. The model needs that long to hear a word.</summary>
    const double Before = 3;
    const float LongestSentence = 20;
    readonly Channel<(Line Line, float[] Sound)> finished = Channel.CreateUnbounded<(Line, float[])>();
    readonly Task fixing;
    /// <summary>How many captions were heard a second time.</summary>
    public int Checked { get; private set; }
    int better;

    /// <summary>Seconds the captions may be late.</summary>
    const double Most = 8;
    readonly Ear[] ears = [new("you"), new("them")];
    readonly Channel<(int Ear, short[] Sound, double End)> sound = Channel.CreateUnbounded<(int, short[], double)>();
    readonly CancellationTokenSource quit = new();
    volatile bool gone;
    readonly object gate = new();
    readonly List<Line> done = new();
    readonly Func<double> clock;
    readonly Task work;
    readonly bool second;
    /// <summary>Goes up with every new word.</summary>
    public int Version { get; private set; }
    /// <summary>How many sentences are finished.</summary>
    public int Sentences { get { lock (gate) return done.Count; } }

    /// <param name="fix">Folder of the model that corrects finished sentences. Empty = they stay as they were heard.</param>
    public Live(string folder, Func<double> clock, string fix = "")
    {
        this.clock = clock;
        fixing = fix == "" ? Task.CompletedTask : Task.Factory.StartNew(() => Correct(fix), TaskCreationOptions.LongRunning);
        second = fix != "";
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
        finally { foreach (var e in ears) e.Stream?.Dispose(); finished.Writer.TryComplete(); }
    }

    void Correct(string folder)
    {
        try
        {
            Thread.CurrentThread.Priority = ThreadPriority.BelowNormal;
            var r = WarmFix(folder);
            while (finished.Reader.WaitToReadAsync().AsTask().Result)
                while (finished.Reader.TryRead(out var f))
                {
                    /* After the call the transcript is written anyway. */
                    if (gone) return;
                    if (Transcriber.Quiet(f.Sound)) continue;
                    string text;
                    lock (r)
                    {
                        using var s = r.CreateStream();
                        s.AcceptWaveform(SideWriter.Rate, f.Sound);
                        r.Decode(s);
                        text = Transcriber.Tidy(s.Result.Text);
                    }
                    lock (gate)
                    {
                        Checked++;
                        if (text == f.Line.Text || !Trust(f.Line.Text, text)) continue;
                        f.Line.Text = text;
                        better++;
                        Version++;
                    }
                }
        }
        catch (Exception x) { Log.Error("The live captions are not corrected any more. They go on as they are heard", x); }
    }

    /// <summary>A second hearing that lost half of the words, or has many more, is not an improvement.</summary>
    public static bool Trust(string first, string second)
    {
        int a = first.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length, b = second.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
        return second.Any(char.IsLetterOrDigit) && b >= 0.6 * a && b <= 1.6 * a + 3;
    }

    static readonly Dictionary<string, OfflineRecognizer> fixers = new();
    /// <summary>Loads the correcting model once and keeps it.</summary>
    public static OfflineRecognizer WarmFix(string folder)
    {
        lock (fixers)
        {
            if (fixers.TryGetValue(folder, out var r)) return r;
            string F(string n) => Path.Combine(folder, n);
            var c = new OfflineRecognizerConfig();
            c.ModelConfig.Transducer.Encoder = F("encoder.int8.onnx");
            c.ModelConfig.Transducer.Decoder = F("decoder.int8.onnx");
            c.ModelConfig.Transducer.Joiner = F("joiner.int8.onnx");
            c.ModelConfig.Tokens = F("tokens.txt");
            c.ModelConfig.ModelType = "nemo_transducer";
            /* It has time. The words being spoken and the drawing go first. */
            c.ModelConfig.NumThreads = 1;
            c.ModelConfig.Debug = 0;
            return fixers[folder] = new OfflineRecognizer(c);
        }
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
        c.Rule3MinUtteranceLength = LongestSentence;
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
        if (second)
        {
            e.Said.AddRange(x);
            var keep = (int)((e.Now == null ? Before : LongestSentence + Before + 2) * SideWriter.Rate);
            if (e.Said.Count > keep) e.Said.RemoveRange(0, e.Said.Count - keep);
        }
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
            if (e.Now.Text.Any(char.IsLetterOrDigit))
            {
                done.Add(e.Now);
                if (second) finished.Writer.TryWrite((e.Now, e.Said.ToArray()));
            }
            /* What was just said must not come back in the next sentence. */
            e.Said.Clear();
            e.Now = null;
            Version++;
        }
    }

    /// <summary>Finishes the last sentence.</summary>
    public void Dispose()
    {
        quit.Cancel();
        work.Wait(2000);
        fixing.Wait(1500);
        gone = true;
        if (second) Log.Write($"Live captions: {Sentences} sentences, {Checked} heard again, {better} of them put right");
    }
}
