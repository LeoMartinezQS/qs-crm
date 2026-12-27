using SherpaOnnx;

namespace QuickSell.Recorder;

/// <summary>Turns sound into text on this computer (sherpa-onnx, Parakeet TDT 0.6B v2). Each side is done by itself.</summary>
public sealed partial class Transcriber : IDisposable
{
    /* The model writes "was$70,000". */
    [System.Text.RegularExpressions.GeneratedRegex(@"(?<=\w)\$")] private static partial System.Text.RegularExpressions.Regex Glued();

    [System.Text.RegularExpressions.GeneratedRegex(@"(?<!\b(?:[Dd]ay|[Nn]ight) )\b([Tt]o) (day|night|morrow)\b")] private static partial System.Text.RegularExpressions.Regex Apart();
    /// <summary>Puts right how the models write some words: "was$70,000", "to night". "Day to day" stays.</summary>
    public static string Tidy(string text) => Apart().Replace(Glued().Replace(text.Trim(), " $$"), "$1$2");

    readonly OfflineRecognizer recognizer;
    readonly string vadModel;

    public Transcriber(string modelFolder)
    {
        /* The library only prints a warning when a file is missing, and the call would look silent. */
        if (!Setup.HasModel(modelFolder)) throw new FileNotFoundException("The transcript model is not complete: " + modelFolder);
        string F(string n) => Path.Combine(modelFolder, n);
        vadModel = F(Setup.VadFile);
        var c = new OfflineRecognizerConfig();
        c.ModelConfig.Transducer.Encoder = F("encoder.int8.onnx");
        c.ModelConfig.Transducer.Decoder = F("decoder.int8.onnx");
        c.ModelConfig.Transducer.Joiner = F("joiner.int8.onnx");
        c.ModelConfig.Tokens = F("tokens.txt");
        c.ModelConfig.ModelType = "nemo_transducer";
        /* Half the processor, so the computer stays usable during the next call. */
        c.ModelConfig.NumThreads = Math.Clamp(Environment.ProcessorCount / 2, 1, 6);
        c.ModelConfig.Debug = 0;
        recognizer = new OfflineRecognizer(c);
    }

    public List<Line> Side(float[] sound, string who, Action<double>? progress = null, CancellationToken stop = default)
    {
        var lines = new List<Line>();
        foreach (var (start, samples) in Speech(sound))
        {
            stop.ThrowIfCancellationRequested();
            if (Quiet(samples)) continue;
            using var s = recognizer.CreateStream();
            s.AcceptWaveform(SideWriter.Rate, samples);
            recognizer.Decode(s);
            var text = Tidy(s.Result.Text);
            var t = (double)start / SideWriter.Rate;
            if (text.Any(char.IsLetterOrDigit)) lines.Add(new Line { T = Math.Round(t, 1), End = Math.Round(t + (double)samples.Length / SideWriter.Rate, 1), Who = who, Text = text });
            progress?.Invoke(Math.Min(1, (start + samples.Length) / (double)Math.Max(1, sound.Length)));
        }
        return lines;
    }

    /// <summary>Nothing in it is louder than -60 dB. Speech is at -20 to -40, and from near silence the model makes up a word such as "Yeah".</summary>
    public static bool Quiet(float[] samples)
    {
        const int window = SideWriter.Rate / 33;
        for (var at = 0; at < samples.Length; at += window)
        {
            var part = samples.AsSpan(at, Math.Min(window, samples.Length - at));
            var sum = 0.0;
            foreach (var x in part) sum += x * x;
            if (sum / part.Length > 1e-6) return false;
        }
        return true;
    }

    IEnumerable<(int Start, float[] Samples)> Speech(float[] sound)
    {
        var c = new VadModelConfig();
        c.SileroVad.Model = vadModel;
        c.SileroVad.Threshold = 0.4f;
        c.SileroVad.MinSilenceDuration = 0.8f;
        c.SileroVad.MinSpeechDuration = 0.15f;
        /* A sentence that is not cut at every breath is understood better: 5.3 to 5.0 wrong words in 100 on 42 minutes of real phone talk. */
        c.SileroVad.MaxSpeechDuration = 20f;
        c.SileroVad.WindowSize = 512;
        c.SampleRate = SideWriter.Rate;
        c.NumThreads = 1;
        c.Debug = 0;
        using var vad = new VoiceActivityDetector(c, 60);
        for (var at = 0; at < sound.Length; at += 512)
        {
            var w = new float[512];
            Array.Copy(sound, at, w, 0, Math.Min(512, sound.Length - at));
            vad.AcceptWaveform(w);
            while (!vad.IsEmpty()) yield return Take();
        }
        vad.Flush();
        while (!vad.IsEmpty()) yield return Take();

        (int, float[]) Take()
        {
            var f = vad.Front();
            /* A little room on both sides keeps the first and last sound of a word. */
            int start = (int)f.Start, from = Math.Max(0, start - 3200), to = Math.Min(sound.Length, start + f.Samples.Length + 3200);
            vad.Pop();
            return (from, sound[from..to]);
        }
    }

    /// <summary>
    /// Puts both sides in order. A line on your side that only repeats what the other person said at that moment is
    /// speaker sound the echo remover missed, so it is dropped.
    /// </summary>
    public static List<Line> Merge(List<Line> you, List<Line> them)
    {
        var mine = you.Where(y =>
        {
            var words = Words(y.Text);
            if (words.Count < 2) return true;
            var at = them.Where(t => t.T < y.End + 0.5 && t.End > y.T - 1.0).ToList();
            var near = at.SelectMany(t => Words(t.Text)).ToHashSet();
            /* "2021" on one side and "two thousand twenty one" on the other are the same words. */
            var numbers = Grounding.Numbers(string.Join(" . ", at.Select(t => t.Text)));
            var same = words.Count(w => near.Contains(w) || Grounding.IsNumber(w) && numbers.Count > 0 && Grounding.Said(y.Text, numbers));
            return same < (words.Count < 4 ? 1 : 0.65) * words.Count;
        });
        return mine.Concat(them).OrderBy(l => l.T).ThenBy(l => l.Who == "you" ? 0 : 1).ToList();
    }

    static List<string> Words(string s) =>
        new string(s.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : ' ').ToArray()).Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList();

    public void Dispose() => recognizer.Dispose();
}
