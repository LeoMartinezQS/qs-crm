namespace QuickSell.Recorder;

/// <summary>One line of Quo's own call list. Times are milliseconds since 1970, 0 = never.</summary>
public sealed class QuoCall
{
    public string Id { get; set; } = "";
    public string Direction { get; set; } = "";
    public string Mine { get; set; } = "";
    public string Phone { get; set; } = "";
    public double At { get; set; }
    public double Answered { get; set; }
    public double Ended { get; set; }
    public double Seconds { get; set; }
}

/// <summary>Holds the recordings against Quo's own call list, so a call without a recording cannot go unseen.</summary>
public static class CallLog
{
    const double Slow = 20;
    /// <summary>Which part of the call the recording does not have. A few seconds of difference are only two clocks.</summary>
    static string Gap(CallRecord c, QuoCall q)
    {
        const double fine = 5;
        /* Quo writes the end down up to about 15 seconds after the hang-up. When Quo itself told that the call was over, nothing is missing. */
        double from = c.StartedAt.ToUnixTimeMilliseconds(), late = (from - q.Answered) / 1000, early = (q.Ended - from) / 1000 - c.Seconds, them = c.ThemFrom < 0 ? 0 : late + c.ThemFrom;
        return late > fine ? $"The first {late:0} seconds are missing." : !c.EndTold && early > Slow ? $"The last {early:0} seconds are missing." : them > fine ? $"Their side starts {them:0} seconds into the call." : "";
    }

    public const string Never = "Quo has no such call in its own list. It probably never went out.";

    /// <summary>Marks recorded calls that Quo itself does not know: Quo opened the microphone and no call was made.</summary>
    /// <returns>How many, new ones only.</returns>
    public static int NeverPlaced(Store store, IReadOnlyCollection<QuoCall> quo, DateTimeOffset now)
    {
        /* Quo needs a while to write a call down, and its list only goes back so far. */
        var them = store.All().Where(c => c.App == "Quo" && c.QuoId == "" && c.Note == "" && c.Status is not ("recording" or "deleted")
            && now - c.StartedAt.AddSeconds(c.Seconds) is var ago && ago > TimeSpan.FromMinutes(30) && ago < TimeSpan.FromDays(2)
            && !quo.Any(q => Math.Abs(q.At - c.StartedAt.ToUnixTimeMilliseconds()) < 120_000)).ToList();
        foreach (var c in them) store.Update(c.Id, x => x.Note = Never);
        return them.Count;
    }

    /// <param name="running">Since when the recorder is open now.</param>
    /// <returns>The calls that were answered and have no recording, new ones only.</returns>
    public static List<CallRecord> Match(Store store, IEnumerable<QuoCall> quo, DateTimeOffset running, DateTimeOffset now)
    {
        var lost = new List<CallRecord>();
        foreach (var q in quo.Where(q => q.Id != "" && q.Ended > 0).OrderBy(q => q.At))
        {
            DateTimeOffset at = DateTimeOffset.FromUnixTimeMilliseconds((long)q.At).ToLocalTime(), ended = DateTimeOffset.FromUnixTimeMilliseconds((long)q.Ended).ToLocalTime();
            if (now - ended < TimeSpan.FromMinutes(1)) continue;
            /* A restart in the middle makes two recordings of one call. */
            var mine = store.All().Where(c => c.QuoId == q.Id || c.QuoId == "" && (c.Phone == "" || Consent.Digits(c.Phone) == Consent.Digits(q.Phone))
                && c.StartedAt > at.AddMinutes(-1) && c.StartedAt < ended.AddSeconds(5)).ToList();
            foreach (var c in mine.Where(c => c.QuoId == "" || c.Mine == "" || c.Direction == ""))
                store.Update(c.Id, x => { (x.QuoId, x.Mine, x.Direction) = (q.Id, q.Mine, q.Direction); if (x.Phone == "") x.Phone = q.Phone; if (x.Note == Never) x.Note = ""; });
            /* An older version was too strict about the end. */
            foreach (var c in mine.Where(c => c.Checked && c.Note.StartsWith("The last ") && Gap(c, q) != c.Note)) store.Update(c.Id, x => x.Note = Gap(x, q));
            foreach (var c in mine.Where(c => !c.Checked && c.Status is not ("recording" or "failed" or "missing" or "inside" or "noanswer" or "deleted")))
                store.Update(c.Id, x => { x.Checked = true; x.NoAnswer = q.Answered <= 0; if (q.Answered > 0 && x.Note == "") x.Note = Gap(x, q); });
            /* They called back, or a second person called, while the first call was open. Quo kept the microphone, so both are in one recording. */
            var holds = q.Answered <= 0 ? null : store.All().FirstOrDefault(c => c.App == "Quo" && c.QuoId != q.Id && c.Status is not ("recording" or "failed" or "missing" or "inside" or "noanswer" or "deleted")
                && c.StartedAt.ToUnixTimeMilliseconds() <= q.Answered + 5000 && c.StartedAt.AddSeconds(c.Seconds).ToUnixTimeMilliseconds() is var end && end > q.Answered && end >= q.Ended - Slow * 1000);
            if (holds != null && mine.All(c => c.QuoId == q.Id && c.Status == "missing"))
            {
                var n0 = mine.FirstOrDefault() ?? store.New("Quo", at);
                store.Update(n0.Id, x =>
                {
                    (x.QuoId, x.Mine, x.Direction, x.Phone, x.Seconds, x.Status) = (q.Id, q.Mine, q.Direction, q.Phone, q.Seconds, "inside");
                    x.Error = $"This call came while the one before it was open. Both are in the recording of {holds.StartedAt.ToLocalTime().ToString("h:mm tt", System.Globalization.CultureInfo.InvariantCulture)}.";
                });
                QuickSell.Recorder.Log.Write($"Call {n0.Id} is in the recording of call {holds.Id}");
                continue;
            }
            if (mine.Count > 0) continue;
            var about = store.CalledAbout(q.Phone, at, []);
            var n = store.New("Quo", at);
            n = store.Update(n.Id, x =>
            {
                (x.QuoId, x.Mine, x.Direction, x.Phone, x.Seconds) = (q.Id, q.Mine, q.Direction, q.Phone, q.Seconds);
                if (about != null) (x.LeadId, x.Address, x.City, x.State, x.Name) = (about.Id, about.Address, about.City, about.State, about.Name);
                x.Status = q.Answered > 0 ? "missing" : "noanswer";
                if (q.Answered > 0) x.Error = at < running ? "The recorder was not open on this computer." : "Quo on this computer did not use the microphone. The call was probably on another device.";
            })!;
            if (n.Status == "missing") { lost.Add(n); QuickSell.Recorder.Log.Write($"Call {n.Id} has no recording. {n.Error}"); }
        }
        return lost;
    }
}
