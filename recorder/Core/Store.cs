namespace QuickSell.Recorder;

/// <summary>
/// One folder per call. It sits in the user's own folder, not in Documents, because Windows often copies Documents to
/// OneDrive and the recordings must stay on this computer.
/// </summary>
public sealed class Store
{
    readonly object gate = new();
    readonly Dictionary<string, CallRecord> calls = new();
    public string Folder { get; }
    public event Action? Changed;

    public Store(string folder)
    {
        Folder = folder;
        Directory.CreateDirectory(folder);
        foreach (var d in Directory.GetDirectories(folder))
        {
            var f = Path.Combine(d, "call.json");
            try
            {
                if (File.Exists(f) && Json.From<CallRecord>(File.ReadAllText(f)) is { } c && c.Id == Path.GetFileName(d)) calls[c.Id] = c;
            }
            catch (Exception e) when (e is IOException or System.Text.Json.JsonException) { Log.Error($"The notes of one call could not be read ({Path.GetFileName(d)})", e); }
        }
    }

    public CallRecord New(string app, DateTimeOffset? at = null)
    {
        lock (gate)
        {
            var now = at ?? DateTimeOffset.Now;
            var id = now.ToString("yyyyMMdd-HHmmss");
            for (var n = 2; Directory.Exists(Path.Combine(Folder, id)); n++) id = now.ToString("yyyyMMdd-HHmmss") + "-" + n;
            Directory.CreateDirectory(Path.Combine(Folder, id));
            var c = new CallRecord { Id = id, StartedAt = now, App = app };
            calls[id] = c;
            Write(c);
            return c;
        }
    }

    public string PathOf(string id, string file = "") => Path.Combine(Folder, id, file);
    public string You(string id) => PathOf(id, "you.wav");
    public string Them(string id) => PathOf(id, "them.wav");
    public string Both(string id) => PathOf(id, "call.wav");

    public CallRecord? Get(string id) { lock (gate) return calls.GetValueOrDefault(id); }
    public List<CallRecord> All() { lock (gate) return calls.Values.OrderByDescending(c => c.StartedAt).ToList(); }

    /// <summary>
    /// The home that the last call with this number was about, when that was in the last day: they are calling back. Null when that
    /// call had none, or when the number is now known to be on other homes only.
    /// </summary>
    public Lead? CalledAbout(string phone, DateTimeOffset at, List<Lead> on)
    {
        var d = Consent.Digits(phone);
        if (d.Length != 10) return null;
        var c = All().FirstOrDefault(c => c.StartedAt < at && at - c.StartedAt < TimeSpan.FromDays(1) && c.Status is not ("deleted" or "noanswer") && Consent.Digits(c.Phone) == d);
        if (c == null || c.LeadId == "") return null;
        return on.FirstOrDefault(l => l.Id == c.LeadId) ?? (on.Count > 0 ? null : new Lead { Id = c.LeadId, Address = c.Address, City = c.City, State = c.State, Name = c.Name });
    }

    /// <summary>
    /// Whether the yes that was given for this number at that time still counts for later calls. Not when a recorded message or a phone menu
    /// answered that call, because then nobody said it, and not while it may have been one and that is still being looked at.
    /// </summary>
    public bool YesCounts(string phone, DateTimeOffset at)
    {
        var d = Consent.Digits(phone);
        lock (gate)
        {
            var c = calls.Values.FirstOrDefault(c => c.Consent == "agreed" && c.StartedAt <= at && at <= c.StartedAt.AddSeconds(c.Seconds + 60) && Consent.Digits(c.Phone) == d);
            return c == null || c.Error != Summarizer.Machine && !(c.Status is "summary" or "transcript" && (c.Lines.Count == 0 || Summarizer.MaybeMachine(c.Lines)));
        }
    }

    /// <summary>Changes a call and saves it, so two threads never write over each other.</summary>
    public CallRecord? Update(string id, Action<CallRecord> change)
    {
        CallRecord? c;
        lock (gate)
        {
            if (!calls.TryGetValue(id, out c)) return null;
            change(c);
            Write(c);
        }
        Changed?.Invoke();
        return c;
    }

    void Write(CallRecord c)
    {
        var f = Path.Combine(Folder, c.Id, "call.json");
        File.WriteAllText(f + ".new", Json.To(c));
        Busy.Wait(() => File.Move(f + ".new", f, true));
    }

    /// <summary>Text of a call as it is right now, safe to send while other threads change it.</summary>
    public string? JsonOf(string id) { lock (gate) return calls.TryGetValue(id, out var c) ? Json.To(c) : null; }

    public string ListJson()
    {
        lock (gate)
            return Json.To(calls.Values.OrderByDescending(c => c.StartedAt).Select(c => new
            {
                c.Id, c.StartedAt, c.Seconds, c.App, c.Phone, c.LeadId, c.Address, c.City, c.State, c.Name, c.Who, c.Consent, c.Status, c.Progress, c.Error, c.WholePc, c.Leads, c.Note, c.QuoId, c.Mine, c.Direction, c.Coverage, c.Checked,
                File = File.Exists(Both(c.Id)) ? Both(c.Id) : "",
                c.Main, c.Summary, c.Next, c.Label, c.Facts, c.Crm, c.Sections,
            }).ToList());
    }

    /// <summary>Deletes the sound, the transcript and the summary. That there was a call stays in the call log.</summary>
    public void Delete(string id)
    {
        lock (gate)
        {
            if (!calls.TryGetValue(id, out var c)) return;
            foreach (var f in Directory.GetFiles(Path.Combine(Folder, id)).Where(f => Path.GetFileName(f) != "call.json")) File.Delete(f);
            var n = new CallRecord { Id = id, StartedAt = c.StartedAt, Seconds = c.Seconds, App = c.App, Phone = c.Phone, Mine = c.Mine, Direction = c.Direction, QuoId = c.QuoId, Consent = c.Consent, LeadId = c.LeadId, Address = c.Address, City = c.City, State = c.State, Name = c.Name, Who = c.Who, Status = "deleted", Crm = c.Crm };
            calls[id] = n;
            Write(n);
        }
        Changed?.Invoke();
    }
}
