using System.Threading.Channels;

namespace QuickSell.Recorder;

/// <summary>After a call: join the sides, take out the echo, write the transcript, write the summary, tell the CRM.</summary>
public sealed class Pipeline(Store store, Crm crm, Func<Summarizer> summarizer, string modelFolder)
{
    readonly Channel<(string Id, bool SummaryOnly)> queue = Channel.CreateUnbounded<(string, bool)>();
    volatile string setupText = "";
    /// <summary>What is being downloaded, in plain words. Empty when nothing is.</summary>
    public string SetupText => setupText;
    public bool ModelReady => Setup.HasModel(modelFolder);

    volatile bool working;
    /// <summary>A transcript or a summary is being made, or waits for its turn.</summary>
    public bool Working => working || queue.Reader.Count > 0;

    volatile bool onCall;
    DateTime off;
    /// <summary>A summary starts only this long after the last call. Its model fills the memory, and the next call often comes within a minute or two: Quo then answers so slowly that the number is found late.</summary>
    public TimeSpan Rest { get; init; }
    volatile CancellationTokenSource? job;
    /// <summary>During a call the computer belongs to the call. What was being written starts again after it, and the summary model leaves the memory.</summary>
    public void Call(bool on)
    {
        if (onCall == on) return;
        onCall = on;
        if (!on) { off = DateTime.UtcNow; return; }
        try { job?.Cancel(); } catch (ObjectDisposedException) { }
        _ = Task.Run(() => summarizer().Unload());
    }

    /* What is waiting or being written now. The same call is not written a second time on top of that. */
    readonly HashSet<string> busy = new();
    public void Add(string id, bool summaryOnly = false) { lock (busy) if (busy.Add(id)) queue.Writer.TryWrite((id, summaryOnly)); }

    /// <summary>What is already known about a call when the next call stops the writing. Without it a busy evening starts every summary from the beginning again.</summary>
    sealed class Half { public bool Person; public Summarizer.Raw? Short; }

    const string NoSummary = "The summary could not be written. The transcript is ready. Press Try again.";

    /// <summary>Finishes what a restart or a crash left open.</summary>
    public void Resume()
    {
        foreach (var c in store.All().OrderBy(c => c.StartedAt))
        {
            if (c.Status == "recording") Log.Write($"Call {c.Id} was cut off by a restart. Saving what was recorded");
            if (c.Status is "recording" or "waiting" or "transcript") Add(c.Id);
            /* One that went wrong gets another try with every start, because a new version may be able to write it. */
            else if (c.Status == "summary" || c.Status == "error" && c.Error == NoSummary && DateTimeOffset.Now - c.StartedAt < TimeSpan.FromDays(7)) Add(c.Id, true);
        }
    }

    public async Task Run(CancellationToken stop)
    {
        var telling = Tell(stop);
        await foreach (var (id, summaryOnly) in queue.Reader.ReadAllAsync(stop))
        {
            working = true;
            try
            {
                var written = summaryOnly;
                var half = new Half();
                for (var done = false; !done; )
                {
                    while (onCall) await Task.Delay(500, stop);
                    if (store.Get(id) == null) break;
                    using var now = CancellationTokenSource.CreateLinkedTokenSource(stop);
                    job = now;
                    try
                    {
                        if (onCall) continue;
                        if (!written) await Transcript(id, now.Token, stop);
                        written = true;
                        if (off + Rest - DateTime.UtcNow is { Ticks: > 0 } left) await Task.Delay(left, now.Token);
                        await Summary(id, summaryOnly, half, now.Token);
                        done = true;
                    }
                    catch (Exception) when (now.IsCancellationRequested && !stop.IsCancellationRequested) { Log.Write($"Call {id}: waiting until you are off the phone"); }
                    finally { job = null; }
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { throw; }
            catch (Exception e)
            {
                store.Update(id, c => { c.Status = "error"; c.Error = "The transcript could not be written. The recording is safe. Press Try again."; });
                Log.Error($"The transcript of call {id} could not be written. The recording is safe", e);
            }
            finally { lock (busy) busy.Remove(id); working = false; }
        }
        await telling;
    }

    async Task Transcript(string id, CancellationToken stop, CancellationToken quit)
    {
        string you = store.You(id), them = store.Them(id);
        double seconds = 0;
        foreach (var f in new[] { you, them })
        {
            if (!File.Exists(f)) Wav.Write(f, []);
            seconds = Math.Max(seconds, Wav.Repair(f));
        }
        Wav.Join(you, them, store.Both(id));
        store.Update(id, c => { c.Seconds = seconds; c.Status = ModelReady ? "transcript" : "waiting"; c.Progress = 0; c.Error = ""; });
        if (!ModelReady)
        {
            await DownloadModel(quit);
            store.Update(id, c => c.Status = "transcript");
        }
        float[] a = Wav.Read(you), b = Wav.Read(them);
        var one = store.Get(id)?.Consent == Session.YourSide;
        var quiet = seconds < 5 ? "" : a.All(x => x == 0) && !one ? "Your microphone picked up nothing. That is normal if you did not speak. If you did, check the microphone." : b.All(x => x == 0) && !one ? "Their side has no sound." : "";
        if (quiet != "") Log.Write($"Call {id}: {quiet}");
        store.Update(id, c => c.Note = quiet == "" ? c.Note : quiet);
        var leak = Echo.Leak(a, b);
        if (leak > 0.3)
        {
            Log.Write($"Call {id}: the other person was heard through your speakers ({leak:0.00}). Removing the echo");
            a = Echo.Remove(a, b);
            /* The recording you listen to is the clean one too. Your side as recorded is kept in you.wav. */
            Wav.Write(store.PathOf(id, "you-clean.wav"), a);
            Wav.Join(store.PathOf(id, "you-clean.wav"), them, store.Both(id));
        }
        using var t = new Transcriber(modelFolder);
        var last = -1;
        void Show(double p) { var n = (int)(p * 100); if (n > last) { last = n; store.Update(id, c => c.Progress = n); } }
        var lines = await Task.Run(() =>
        {
            var y = t.Side(a, "you", p => Show(p / 2), stop);
            var h = t.Side(b, "them", p => Show(0.5 + p / 2), stop);
            return Transcriber.Merge(y, h);
        }, stop);
        var heard = store.PathOf(id, "live.json");
        if (File.Exists(heard)) try { Summarizer.MarkUnsure(lines, Json.From<List<Line>>(File.ReadAllText(heard)) ?? []); } catch (Exception e) when (e is IOException or System.Text.Json.JsonException) { }
        store.Update(id, c => { c.Lines = lines; c.Progress = 100; c.Status = lines.Count == 0 ? "nospeech" : "summary"; });
        Log.Write($"Call {id}: transcript written, {lines.Count} lines");
    }

    async Task Summary(string id, bool byHand, Half half, CancellationToken stop)
    {
        var c = store.Get(id)!;
        if (c.Lines.Count == 0) return;
        /* A voicemail or a wrong number has nothing to sum up. */
        if (c.Lines.Where(l => l.Who == (c.Consent == Session.YourSide ? "you" : "them")).Sum(l => l.Text.Split(' ').Length) < 8)
        {
            store.Update(id, x => { x.Status = "done"; x.Error = "Too short for a summary."; });
            return;
        }
        var s = summarizer();
        if (await s.Ready() != true)
        {
            store.Update(id, x => { x.Status = "summary"; x.Error = "The transcript is ready. The summary tool still has to be set up."; });
            Log.Write($"Call {id}: no summary, Ollama is not set up");
            return;
        }
        try
        {
            Summarizer.Raw? raw = null;
            Summarizer.RawReport? more = null;
            for (var again = 0; ; again++)
            {
                /* When memory is full Ollama can fail once and work a minute later. */
                try
                {
                    if (!half.Person && await s.NoPerson(c.Lines, stop)) break;
                    half.Person = true;
                    raw = half.Short ??= await s.Ask(c.Lines, Summarizer.Known(c), stop);
                    if (!Summarizer.Alone(c.Lines))
                        try { more = await s.AskReport(c.Lines, Summarizer.Known(c), stop); }
                        catch (System.Text.Json.JsonException e) { Log.Error($"The full report of call {id} could not be read. The short summary is there", e); }
                    break;
                }
                catch (Exception e) when (again < 2 && e is (HttpRequestException or InvalidOperationException))
                {
                    Log.Write($"Call {id}: the summary did not work, trying again in a minute ({e.Message})");
                    await Task.Delay(TimeSpan.FromMinutes(1), stop);
                }
            }
            if (raw == null)
            {
                store.Update(id, x => { if (!x.Edited || byHand) { Summarizer.Blank(x); x.Edited = false; } else Summarizer.Finish(x); });
                Log.Write($"Call {id}: no summary, a recorded message or a phone menu answered");
                return;
            }
            store.Update(id, x =>
            {
                if (!x.Edited || byHand) { Summarizer.Apply(x, raw); x.Report = more == null ? null : Summarizer.Build(x, more, DateOnly.FromDateTime(x.StartedAt.LocalDateTime)); x.Edited = false; }
                Summarizer.Finish(x);
            });
            Log.Write(store.Get(id)?.Summary == "" ? $"Call {id}: nothing to sum up" : $"Call {id}: summary written");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException or System.Text.Json.JsonException && !stop.IsCancellationRequested)
        {
            store.Update(id, x => { x.Status = "error"; x.Error = NoSummary; });
            Log.Error($"The summary of call {id} could not be written", e);
        }
    }

    readonly SemaphoreSlim downloading = new(1);
    public async Task DownloadModel(CancellationToken stop)
    {
        await downloading.WaitAsync(stop);
        try { await Setup.GetModel(modelFolder, p => setupText = $"Downloading the transcript model, {p}%", stop); }
        finally { setupText = ""; downloading.Release(); }
    }

    /// <summary>Called when Ollama becomes ready: writes the summaries that were waiting for it.</summary>
    public async Task SetUpSummaries(CancellationToken stop)
    {
        await downloading.WaitAsync(stop);
        try { await summarizer().Pull(p => setupText = $"Downloading the summary model, {p}%", stop); }
        finally { setupText = ""; downloading.Release(); }
        foreach (var c in store.All().Where(c => c.Status == "summary")) Add(c.Id, true);
    }

    /// <summary>Keeps trying to hand summaries to the CRM, so nothing is lost when the internet is down.</summary>
    async Task Tell(CancellationToken stop)
    {
        var wait = 3;
        while (!stop.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(wait), stop); } catch (OperationCanceledException) { return; }
            wait = 3;
            if (!crm.Linked) continue;
            foreach (var c in store.All().Where(c => c.CrmPending))
            {
                try
                {
                    var before = Json.To(c.Summary + c.Next + c.Address + c.LeadId + c.Main + c.Label + c.Name);
                    var status = await crm.Save(c);
                    store.Update(c.Id, x =>
                    {
                        x.Crm = status;
                        x.CrmPending = Json.To(x.Summary + x.Next + x.Address + x.LeadId + x.Main + x.Label + x.Name) != before && status == "waiting";
                    });
                    Log.Write($"Call {c.Id}: summary is in the CRM ({status})");
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException or System.Text.Json.JsonException)
                {
                    Log.Write($"Call {c.Id}: the CRM could not be reached, trying again in a minute ({e.Message})");
                    wait = 60;
                    break;
                }
            }
        }
    }
}
