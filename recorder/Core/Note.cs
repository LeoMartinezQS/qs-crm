using System.Globalization;
using System.Text.RegularExpressions;

namespace QuickSell.Recorder;

/// <summary>One lead in the follow-up note. The CRM decides which leads these are (apps-script/CRM-backend-notes.gs).</summary>
public class NoteRow
{
    public string Id { get; set; } = "";
    public string Address { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Name { get; set; } = "";
    public bool Owner { get; set; }
    public string Phone { get; set; } = "";
    public bool Star { get; set; }
    /// <summary>ask: no answer. dispo: his move. open: only looked at. Empty: a starred lead that needs nothing now.</summary>
    public string Kind { get; set; } = "";
    public string Why { get; set; } = "";
    public int Days { get; set; }
    public string Say { get; set; } = "";
    /// <summary>What he wrote last. Empty when that was an email or an offer: MineHow is then email or offer.</summary>
    public string Mine { get; set; } = "";
    public string MineHow { get; set; } = "";
    public long MineAt { get; set; }
    public int Asked { get; set; }
    public long At { get; set; }
    public string Status { get; set; } = "";
    public string Due { get; set; } = "";
    public bool Queued { get; set; }
}

/// <summary>Something he sent in the last 7 days.</summary>
public sealed class NoteSent : NoteRow
{
    public string How { get; set; } = "";
    /// <summary>answer, bounce or empty.</summary>
    public string Got { get; set; } = "";
}

public sealed class NoteFeed
{
    public string Mark { get; set; } = "";
    /// <summary>Today in Egypt, as the CRM counts it.</summary>
    public string Day { get; set; } = "";
    public List<NoteRow>? Rows { get; set; }
    public List<NoteSent>? Sent { get; set; }
}

public enum Tone { None, Red, Amber, Green }

/// <summary>What stands in the note, in words. No Windows code in here, so all of it can be tested.</summary>
public static class NoteWords
{
    /// <summary>What he sent last, with when. Empty when he never wrote.</summary>
    public static string Mine(NoteRow r, string when) => r.MineHow switch
    {
        "offer" => $"You emailed your offer, {when}",
        "email" => $"You wrote them an email, {when}",
        _ => r.Mine == "" ? "" : r.MineAt > 0 ? $"You wrote, {when}: {r.Mine}" : "You asked: " + r.Mine,
    };

    static readonly CultureInfo En = CultureInfo.GetCultureInfo("en-US");
    static DateTime? Day(string d) => DateTime.TryParseExact(d, "yyyy-MM-dd", En, DateTimeStyles.None, out var x) ? x : null;
    public static string Short(string day) => Day(day)?.ToString("MMM d", En) ?? day;
    public static string Days(int n) => n == 1 ? "1 day" : n + " days";

    public static string Ago(long at, DateTimeOffset now)
    {
        var t = now - DateTimeOffset.FromUnixTimeMilliseconds(at);
        return t.TotalMinutes < 1 ? "Now" : t.TotalMinutes < 60 ? (int)t.TotalMinutes + " min" : t.TotalHours < 24 ? (int)t.TotalHours + " h" : Days((int)t.TotalDays);
    }

    public static (string Text, Tone Tone) Tag(NoteRow r, string today, DateTimeOffset now)
    {
        if (r is NoteSent s) return s.Got == "answer" ? ("Answered", Tone.Green) : s.Got == "bounce" ? ("Not delivered", Tone.Red) : (now - DateTimeOffset.FromUnixTimeMilliseconds(s.At)).TotalHours < 16 ? ("Waiting", Tone.None) : ("No answer", Tone.Amber);
        if (r.Kind == "ask") return (r.Days < 1 ? "Today" : Days(r.Days), r.Days >= 3 ? Tone.Red : Tone.Amber);
        if (r.Kind == "open") return ("Not decided", Tone.None);
        if (r.Kind == "") return string.CompareOrdinal(r.Due, today) > 0 ? (Short(r.Due), Tone.Green) : r.Queued ? ("Scheduled", Tone.Green) : ("Waiting", Tone.None);
        return r.Why switch
        {
            "back" => (Ago(r.At, now), Tone.Red),
            "bounce" => ("Not delivered", Tone.Red),
            "due" => r.Due == "" ? ("No date", Tone.Amber) : r.Due == today ? ("Due today", Tone.Amber) : ("Due " + Short(r.Due), Tone.Red),
            _ => ("No dispo", Tone.Amber),
        };
    }

    public static string Who(NoteRow r) => r.Name != "" ? r.Name : r.Owner ? "Owner" : "Agent";

    /// <summary>The line under the address.</summary>
    public static string Line(NoteRow r, string today)
    {
        var who = Who(r);
        var them = r.Name != "" ? who : "the " + who.ToLowerInvariant();
        if (r is NoteSent s) return (s.How switch { "offer" => "Offer by email", "email" => "Email", _ => s.Say }) + "";
        if (r.Kind == "ask") return r.Why == "offer" ? $"{(r.Name != "" ? who : "The " + who.ToLowerInvariant())} did not answer your offer" : "You asked: " + r.Say;
        if (r.Kind == "open") return r.Why == "numbers" ? "You did the numbers and decided nothing" : "You looked at it and decided nothing";
        if (r.Kind == "") return string.CompareOrdinal(r.Due, today) > 0 ? $"Comes back {Short(r.Due)}" : r.Queued ? "A text is scheduled" : $"Waiting for {them}";
        return r.Why switch
        {
            "back" => r.Say == "" ? $"{who} wrote back by email" : $"{who}: {r.Say}",
            "bounce" => "The offer email did not arrive",
            "due" => r.Due == "" ? "Marked Follow Up without a date" : $"You wanted to follow up with {them}",
            "talk" => $"You talked to {them} and wrote no dispo",
            "call" => $"You called {them} and wrote no dispo",
            _ => (r.Status == "" ? "Worked on" : r.Status) + ", no next date",
        };
    }

    /// <summary>What stands ready in the text box. Only his own words: the question again, or his own line about an offer.</summary>
    public static string Suggest(NoteRow r)
    {
        if (r is NoteSent || r.Kind != "ask") return "";
        if (r.Why == "offer") return $"I sent my offer for {r.Address}. Let me know what the seller says.";
        return r.Say is { Length: > 0 and <= 220 } ? r.Say.Contains(r.Address, StringComparison.OrdinalIgnoreCase) ? r.Say : $"Hi, following up on {r.Address}. {r.Say}" : "";
    }

    /// <summary>The same check as in the CRM (texts.js): offers go by email, never by text.</summary>
    public static bool HasPrice(string s) => Regex.IsMatch(s, @"\$\s*\d|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\s?k\b", RegexOptions.IgnoreCase);

    static readonly Dictionary<string, string> zones = Zones();
    static Dictionary<string, string> Zones()
    {
        var z = new Dictionary<string, string> { ["AZ"] = "America/Phoenix", ["AK"] = "America/Anchorage", ["HI"] = "Pacific/Honolulu" };
        foreach (var s in "AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI".Split(' ')) z[s] = "America/Chicago";
        foreach (var s in "CO ID MT NM UT WY".Split(' ')) z[s] = "America/Denver";
        foreach (var s in "CA NV OR WA".Split(' ')) z[s] = "America/Los_Angeles";
        return z;
    }
    /// <summary>The clock where the home is.</summary>
    public static (string Text, bool Late) Clock(string state, DateTimeOffset now)
    {
        var t = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(zones.GetValueOrDefault(state.Trim().ToUpperInvariant(), "America/New_York")));
        return (t.ToString("h:mm tt", En), t.Hour is < 8 or >= 20);
    }
}

/// <summary>One press in the note. It goes to the CRM 8 seconds later, so it can be taken back.</summary>
public sealed class NoteDo
{
    public required NoteRow Row;
    /// <summary>text, date, pass or skip.</summary>
    public required string Kind;
    public string Text = "", Date = "";
    public DateTimeOffset GoAt;
    public bool Going, Done;
    public DateTimeOffset DoneAt;
}

/// <summary>What the note shows: the list from the CRM, with everything he just did already taken off it.</summary>
public sealed class NoteBook
{
    public static readonly TimeSpan Wait = TimeSpan.FromSeconds(8);
    public NoteFeed Feed { get; private set; } = new() { Rows = [], Sent = [] };
    /// <summary>When the list that is shown was asked for.</summary>
    DateTimeOffset asked;
    readonly List<NoteDo> doing = [];
    public readonly Dictionary<string, string> Wrong = [];
    /// <summary>Texts that were typed and not sent.</summary>
    public readonly Dictionary<string, string> Drafts = [];
    /// <summary>Replies he has not looked at.</summary>
    public readonly HashSet<string> Fresh = [];
    /// <summary>The newest reply the note knows about. 0: the note is new, nothing is news yet.</summary>
    public long Seen;

    /// <summary>Who wrote back in the list that came last, the newest first.</summary>
    public List<NoteRow> News { get; private set; } = [];

    /// <returns>True when somebody wrote back since the last time.</returns>
    public bool Take(NoteFeed feed, DateTimeOffset askedAt)
    {
        Feed = feed;
        Feed.Rows ??= []; Feed.Sent ??= [];
        asked = askedAt;
        doing.RemoveAll(d => d.Done && d.DoneAt < askedAt);
        var back = Feed.Rows.Where(r => r.Why == "back").ToList();
        var news = Seen == 0 ? [] : back.Where(r => r.At > Seen).ToList();
        News = news.OrderByDescending(r => r.At).ToList();
        foreach (var r in news) Fresh.Add(r.Id);
        Fresh.IntersectWith(back.Select(r => r.Id));
        Seen = Math.Max(Seen, back.Count == 0 ? 1 : back.Max(r => r.At));
        return news.Count > 0;
    }

    bool Gone(NoteRow r) => doing.Any(d => d.Row.Id == r.Id);
    public List<NoteRow> Turn => Feed.Rows!.Where(r => r.Kind == "dispo" && !Gone(r)).ToList();
    public List<NoteRow> Asks => Feed.Rows!.Where(r => r.Kind == "ask" && !Gone(r)).ToList();
    public List<NoteRow> Stars => Feed.Rows!.Where(r => r.Star && !Gone(r)).ToList();
    public List<NoteRow> Sent => Feed.Sent!.Cast<NoteRow>().ToList();

    public NoteDo Do(NoteRow row, string kind, DateTimeOffset now, string text = "", string date = "")
    {
        /* A second press on the same lead replaces the first one. */
        doing.RemoveAll(x => x.Row.Id == row.Id && !x.Going && !x.Done);
        var d = new NoteDo { Row = row, Kind = kind, Text = text, Date = date, GoAt = now + Wait };
        doing.Add(d);
        Wrong.Remove(row.Id);
        return d;
    }
    public bool Undo(NoteDo d)
    {
        if (d.Going || d.Done || !doing.Remove(d)) return false;
        if (d.Kind == "text") Drafts[d.Row.Id] = d.Text;
        return true;
    }
    /// <summary>What has waited long enough. Each one is given out once.</summary>
    public List<NoteDo> Due(DateTimeOffset now)
    {
        var due = doing.Where(d => !d.Going && !d.Done && d.GoAt <= now).ToList();
        foreach (var d in due) d.Going = true;
        return due;
    }
    public bool Waiting => doing.Any(d => !d.Done);
    public void Worked(NoteDo d, DateTimeOffset now) { d.Done = true; d.DoneAt = now; Drafts.Remove(d.Row.Id); }
    /// <summary>It did not work: the lead comes back with what went wrong, and the text is still there.</summary>
    public void Failed(NoteDo d, string why)
    {
        doing.Remove(d);
        Wrong[d.Row.Id] = why;
        if (d.Kind == "text") Drafts[d.Row.Id] = d.Text;
    }
}
