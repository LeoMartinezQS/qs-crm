namespace QuickSell.Recorder.Tests;

/// <summary>Pretend calls spoken by a computer voice (make_test_call.py), so no real call is needed.</summary>
static class Speech
{
    public static readonly (string Who, string Text)[] Call = File.ReadAllLines(Path.Combine(AppContext.BaseDirectory, "call.txt"))
        .Select(l => l.Split(": ", 2)).Select(p => (p[0], p[1])).ToArray();

    /// <summary>What a microphone hears from laptop speakers: later, quieter and with a little room sound.</summary>
    public static float[] Room(float[] them, int delay)
    {
        var o = new float[them.Length];
        (int, float)[] taps = [(0, 0.30f), (170, 0.10f), (410, -0.07f), (900, 0.04f), (1700, 0.02f)];
        foreach (var (d, g) in taps) for (var i = delay + d; i < o.Length; i++) o[i] += g * them[i - delay - d];
        return o;
    }

    public static int Run(string model, string folder)
    {
        float[] you = Wav.Read(Path.Combine(folder, "you.wav")), them = Wav.Read(Path.Combine(folder, "them.wav"));
        using var t = new Transcriber(model);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var lines = Transcriber.Merge(t.Side(you, "you"), t.Side(them, "them"));
        Console.WriteLine($"{you.Length / 16000.0:0} seconds of call in {clock.Elapsed.TotalSeconds:0.0} seconds");
        Console.WriteLine(Summarizer.Script(lines));
        var all = string.Join(" ", lines.Where(l => l.Who == "them").Select(l => l.Text));
        T.Is(all.Contains("2021") && all.Contains("furnace") && all.Contains("January"), "their words are on their side");
        T.Is(Grounding.Numbers(all).Contains(70000), "the price is heard");
        T.Is(lines.Where(l => l.Who == "you").Any(l => l.Text.Contains("roof")) && !lines.Where(l => l.Who == "you").Any(l => l.Text.Contains("furnace")), "your words are on your side");
        T.Is(lines.Zip(lines.Skip(1)).All(p => p.First.T <= p.Second.T), "in order");
        T.Is(Echo.Leak(you, them) < 0.3, $"headset: no echo found ({Echo.Leak(you, them):0.00})");

        var mic = Room(them, 1900);
        for (var i = 0; i < mic.Length; i++) mic[i] += you[i] + (float)(Random.Shared.NextDouble() - 0.5) * 0.002f;
        var leak = Echo.Leak(mic, them);
        T.Is(leak > 0.3, $"speakers: echo found ({leak:0.00})");
        var clean = Echo.Remove(mic, them);
        var before = t.Side(mic, "you"); var after = t.Side(clean, "you"); var merged = Transcriber.Merge(after, t.Side(them, "them"));
        Console.WriteLine($"Your side with echo: {before.Count} lines, cleaned: {after.Count}\n" + Summarizer.Script(merged));
        T.Is(!merged.Any(l => l.Who == "you" && (l.Text.Contains("furnace") || l.Text.Contains("2021") || l.Text.Contains("tonight"))), "the other person is gone from your side");
        T.Is(merged.Any(l => l.Who == "you" && l.Text.Contains("roof")) && merged.Any(l => l.Who == "you" && l.Text.Contains("offers")), "your own words are still there");
        return T.Failed;
    }
}
