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

    /// <summary>The same call, fed in small pieces as if it happens now, five times faster.</summary>
    static async Task Captions(string model, float[] you, float[] them)
    {
        await Setup.GetLive(model, _ => { });
        await Setup.GetFix(model);
        T.Is(Setup.HasLive(model) && Setup.HasFix(model), "the models for live captions are there");
        Live.Warm(Setup.Live(model));
        Live.WarmFix(Setup.Fix(model));
        var now = 0.0;
        using var live = new Live(Setup.Live(model), () => now, Setup.Fix(model));
        var early = 0;
        for (var i = 0; i < Math.Max(you.Length, them.Length); i += 1600)
        {
            now = i / 16000.0 + 0.1;
            /* The microphone sends nothing for a while, like on mute. */
            if (now is < 3 or > 6) live.Feed("you", Array.ConvertAll(you[Math.Min(i, you.Length)..Math.Min(i + 1600, you.Length)], x => (short)(x * 32767)), now);
            live.Feed("them", Array.ConvertAll(them[Math.Min(i, them.Length)..Math.Min(i + 1600, them.Length)], x => (short)(x * 32767)), now);
            await Task.Delay(20);
            if (live.Lines().Any(l => l.Open)) early++;
        }
        live.Dispose();
        var lines = live.Lines();
        Console.WriteLine("Live captions:\n" + string.Join("\n", lines.Select(l => $"{l.T,5:0.0} {l.Who}: {l.Text}")));
        var t = string.Join(" ", lines.Where(l => l.Who == "them").Select(l => l.Text));
        T.Is(live.Checked >= lines.Count - 1, $"live: finished sentences are heard a second time ({live.Checked} of {lines.Count})");
        T.Is(early > 50, "words show while they are spoken");
        T.Is(t.Contains("furnace") && t.Contains("January") && !t.Contains("how old"), "live: their words on their side");
        T.Is(lines.Any(l => l.Who == "you" && l.Text.Contains("roof")) && lines.All(l => !l.Open), "live: your words on yours, every line is finished");
        T.Is(lines.Zip(lines.Skip(1)).All(p => p.First.T <= p.Second.T), "live: in order");
        T.Is(Seller.Read(lines).Any(f => f.Name == "Heating and air") && Seller.Read(lines).Any(f => f.Name == "Other offers" && f.Value.StartsWith("$70,000")), "live: furnace and offer are picked up");
    }

    public static async Task<int> Run(string model, string folder)
    {
        float[] you = Wav.Read(Path.Combine(folder, "you.wav")), them = Wav.Read(Path.Combine(folder, "them.wav"));
        await Captions(model, you, them);
        using var t = new Transcriber(model);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var lines = Transcriber.Merge(t.Side(you, "you"), t.Side(them, "them"));
        Console.WriteLine($"{you.Length / 16000.0:0} seconds of call in {clock.Elapsed.TotalSeconds:0.0} seconds");
        Console.WriteLine(Summarizer.Script(lines));
        var all = string.Join(" ", lines.Where(l => l.Who == "them").Select(l => l.Text));
        T.Is(Grounding.Numbers(all).Contains(2021) && all.Contains("furnace") && all.Contains("January"), "their words are on their side");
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

        /* A hiccup of the computer: from second 15 on, the echo comes 95 ms earlier than before. */
        var late = Room(them, 3000);
        var early = Room(them, 1480);
        for (var i = 0; i < mic.Length; i++) mic[i] = you[i] + 2.5f * (i < 15 * SideWriter.Rate ? late[i] : early[i]);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        Echo.InStep(mic, them);
        Console.WriteLine($"Finding the echo's delay in a call of {mic.Length / SideWriter.Rate} seconds took {watch.Elapsed.TotalSeconds:0.00} s");
        var mine = string.Join(" ", t.Side(Echo.Remove(mic, them), "you").Select(l => l.Text));
        T.Is(!mine.Contains("furnace") && !mine.Contains("said no") && !mine.Contains("replaced") && !mine.Contains("tonight"), "the other person is gone also when the echo jumps: " + mine);
        T.Is(mine.Contains("roof") && mine.Contains("offers") && mine.Contains("email"), "and your own words are all there");
        T.Is(ReferenceEquals(Echo.InStep(you, them), them), "with a headset nothing is moved");
        return T.Failed;
    }
}
