using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace QuickSell.Recorder;

/// <summary>The full summary under fixed headings. Empty = it was not said on the call.</summary>
public sealed class Report
{
    public string Outcome { get; set; } = "";
    public string Motivation { get; set; } = "";
    public string Condition { get; set; } = "";
    public string Price { get; set; } = "";
    public string Timeline { get; set; } = "";
    /// <summary>High, Medium, Low or Unclear, and why.</summary>
    public string Level { get; set; } = "";
    public string LevelWhy { get; set; } = "";
    /// <summary>Their own words, copied from the transcript.</summary>
    public List<Fact> Said { get; set; } = new();
    public string Objections { get; set; } = "";
    public string Opportunity { get; set; } = "";
    public string Next { get; set; } = "";
    /// <summary>yyyy-MM-dd, or "".</summary>
    public string FollowUp { get; set; } = "";
    public string FollowWhy { get; set; } = "";

    public IEnumerable<(string Name, string Text)> Parts()
    {
        yield return ("Call outcome", Outcome);
        yield return ("Seller motivation", Motivation);
        yield return ("Property condition", Condition);
        yield return ("Price expectations", Price);
        yield return ("Timeline", Timeline);
        yield return ("Motivation level", Level + (LevelWhy == "" ? "" : ". " + LevelWhy));
        yield return ("Important statements", string.Join("\n", Said.Select(s => "\"" + s.Text + "\"")));
        yield return ("Objections", Objections);
        yield return ("Deal opportunity", Opportunity);
        yield return ("Next action", Next);
        yield return ("Follow-up", FollowUp == "" ? "" : FollowUp + (FollowWhy == "" ? "" : ". " + FollowWhy));
    }
}

public sealed partial class Summarizer
{
    public sealed class RawReport
    {
        public string Motivation { get; set; } = "";
        public string Condition { get; set; } = "";
        public string Price { get; set; } = "";
        public string Timeline { get; set; } = "";
        public string Objections { get; set; } = "";
        public string Opportunity { get; set; } = "";
        public string Interest { get; set; } = "";
        public List<int> Important { get; set; } = new();
    }

    const string ReportRules = """
        You read a phone call of a real estate investor who buys houses. The investor is YOU. THEM is the owner of the house or the listing agent.
        Use only what was said on the call. Never guess and never add advice. If something was not said, that field is an empty string. Use the words from the call, in one or two short sentences.
        motivation: why the owner is selling. Only if a reason was said.
        condition: repairs, damage, and the state and age of roof, heating, plumbing, electric and foundation.
        price: the price THEM wants, what is owed, offers that were refused, and if the price can move.
        timeline: when they want to sell or close, and when people move out.
        objections: what THEM did not like or doubted, and what YOU answered.
        opportunity: what in THEM's words makes this a chance to buy, for example a needed repair or a wish to sell fast. If nothing, "".
        interest: "yes" if THEM wants to sell or asked for an offer, "no" if THEM refused, already sold or is not selling, "maybe" if THEM only wanted to know the value or was not sure.
        important: the numbers of up to 4 transcript lines where THEM said the things that matter most for buying.
        Copy prices, numbers and dates exactly. Write prices with digits. Keep words like "not", "before" and "after".
        """;

    static JsonNode ReportSchema()
    {
        JsonObject S() => new() { ["type"] = "string" };
        string[] text = ["motivation", "condition", "price", "timeline", "objections", "opportunity"];
        var p = new JsonObject();
        foreach (var t in text) p[t] = S();
        p["interest"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("yes", "maybe", "no") };
        p["important"] = new JsonObject { ["type"] = "array", ["maxItems"] = 4, ["items"] = new JsonObject { ["type"] = "integer" } };
        return new JsonObject { ["type"] = "object", ["properties"] = p, ["required"] = new JsonArray(text.Append("interest").Append("important").Select(x => (JsonNode)x!).ToArray()) };
    }

    public Task<RawReport> AskReport(List<Line> lines, string known = "", CancellationToken stop = default) => Chat<RawReport>(ReportRules, ReportSchema(), lines, known, stop);

    /// <summary>
    /// Checks the model's answer against the transcript and fills the report. What is only a judgement (the outcome, the level,
    /// a follow-up date nobody named) is decided here by fixed rules, so it is the same every time and says why.
    /// </summary>
    public static Report Build(CallRecord c, RawReport r, DateOnly today)
    {
        var seller = Seller.Read(c.Lines);
        string Told(params string[] names) => string.Join(". ", names.Select(n => seller.FirstOrDefault(f => f.Name == n && f.Said)).OfType<SellerFact>().Select(f => f.Name + ": " + f.Value));
        var numbers = Grounding.Numbers(string.Join(" . ", c.Lines.Select(l => l.Text)));
        /* Every sentence has to be backed by a line of the call. */
        string Real(string? s) => string.Join(" ", Regex.Split(Grounding.Keep((s ?? "").Replace('\u2014', ',').Replace('\u2013', '-'), numbers), @"(?<=[.!?;])\s+")
            .Where(x => x.Any(char.IsLetterOrDigit) && Grounding.Source(x, c.Lines, -1, 0.5, c.Name) is { } from && Grounding.Denied(x, c.Lines) && People(x, from, c.Lines))).Trim().TrimEnd(';');
        string Or(string a, string b) => a != "" ? a : b;
        var level = seller.FirstOrDefault(f => f.Name == "Motivation");
        var price = seller.FirstOrDefault(f => f.Name == "Asking price");
        /* Naming a price and a time to sell is more than being curious. */
        var open = level?.Value == "Not clear yet" && r.Interest != "no" && price != null && seller.Any(f => f.Name == "When");
        var no = r.Interest == "no" && level?.Value is not ("High" or "Medium");
        var o = new Report
        {
            Motivation = Or(seller.Any(f => f.Name == "Why they sell") ? Real(r.Motivation) : "", Told("Why they sell").Replace("Why they sell: ", "")),
            Condition = Or(Real(r.Condition), Told("Roof", "Heating and air", "Plumbing", "Electrical", "Foundation", "Repairs")),
            Price = Or(Real(r.Price), Told("Asking price", "Owed on it", "Other offers", "Price talk")),
            Timeline = Or(Real(r.Timeline), Told("When").Replace("When: ", "")),
            Objections = Real(r.Objections),
            Opportunity = Real(r.Opportunity),
            Level = no ? "Low" : open ? "Medium" : level?.Value switch { "High" => "High", "Medium" => "Medium", "Just curious" => "Low", _ => "Unclear" },
            LevelWhy = level?.Quote is { Length: > 0 } q ? "They said: \"" + q.Trim() + "\"" : no ? "They are not selling." : open ? "They named a price and a time to sell." : "They did not say how much they want to sell.",
            Next = c.Next,
            Said = (r.Important ?? new()).Distinct().Where(i => i >= 1 && i <= c.Lines.Count && c.Lines[i - 1].Who == "them" && !c.Lines[i - 1].Unsure && Grounding.Meaning(c.Lines[i - 1].Text).Count > 1)
                .Order().Take(4).Select(i => new Fact { Text = c.Lines[i - 1].Text, T = c.Lines[i - 1].T }).ToList(),
        };
        /* A lead is only qualified with a price, a wish to sell and something about the house. */
        o.Outcome = no ? "Not Interested"
            : level?.Value == "Just curious" ? "Not Qualified"
            : o.Level is "High" or "Medium" && price != null && o.Condition != "" ? "Qualified Lead"
            : c.Next != "" || c.Label == "followup" ? "Follow-Up Required"
            : o.Level is "High" or "Medium" || r.Interest == "yes" ? "Interested"
            : c.Lines.Count < 4 ? "" : "Not Qualified";
        var (day, why) = FollowDay(c.Lines, today);
        if (day != null) (o.FollowUp, o.FollowWhy) = (day.Value.ToString("yyyy-MM-dd"), "Said on the call: \"" + why + "\"");
        else if (o.Outcome is "Qualified Lead" or "Interested") (o.FollowUp, o.FollowWhy) = (Work(today.AddDays(1)).ToString("yyyy-MM-dd"), "Suggested: they are open to selling. No day was named.");
        else if (o.Outcome == "Follow-Up Required") (o.FollowUp, o.FollowWhy) = (Work(today.AddDays(3)).ToString("yyyy-MM-dd"), "Suggested: there is something to do. No day was named.");
        return o;
    }

    [GeneratedRegex(@"\b(tenants?|renters?|buyers?|bank|lender|wife|husband|spouse|brothers?|sisters?|sons?|daughters?|mother|father|mom|dad|neighbou?rs?|contractors?|attorney|lawyer)\b", RegexOptions.IgnoreCase)] private static partial Regex Person();

    /// <summary>False when a sentence gives somebody's words or wishes to a person who is not in that part of the call, for example the owner's to the tenant.</summary>
    static bool People(string text, Line from, List<Line> lines)
    {
        var i = lines.IndexOf(from);
        var near = lines[i].Text + " " + (i > 0 ? lines[i - 1].Text : "");
        return Person().Matches(text).All(m => near.Contains(m.Value.TrimEnd('s'), StringComparison.OrdinalIgnoreCase));
    }

    static DateOnly Work(DateOnly d) { while (d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) d = d.AddDays(1); return d; }

    [GeneratedRegex(@"\b(?:call|text|email|reach out|check|talk|get back|follow up|try|touch base|come back|speak)\b", RegexOptions.IgnoreCase)] private static partial Regex Again();
    [GeneratedRegex(@"\b(tomorrow|next week|next month|(?:on |next |this )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|in (?:a |one )(week|month)|in (a couple of|two|three|four|five|six|\d{1,2}) (days|weeks|months)|(?:in|until|after|before) (january|february|march|april|may|june|july|august|september|october|november|december))\b", RegexOptions.IgnoreCase)] private static partial Regex DayWord();

    /// <summary>The day somebody named for the next talk, for example "call me back in May".</summary>
    public static (DateOnly?, string) FollowDay(List<Line> lines, DateOnly today)
    {
        foreach (var l in Enumerable.Reverse(lines))
            foreach (var s in Regex.Split(l.Text, @"(?<=[.!?])\s+").Reverse())
            {
                if (!Again().IsMatch(s) || DayWord().Match(s) is not { Success: true } m) continue;
                var w = m.Value.ToLowerInvariant();
                DateOnly d;
                if (w == "tomorrow") d = today.AddDays(1);
                else if (w == "next week") d = today.AddDays(((int)DayOfWeek.Monday - (int)today.DayOfWeek + 6) % 7 + 1);
                else if (w == "next month") d = new DateOnly(today.Year, today.Month, 1).AddMonths(1);
                else if (m.Groups[2].Success) d = today.AddDays(((int)Enum.Parse<DayOfWeek>(m.Groups[2].Value, true) - (int)today.DayOfWeek + 6) % 7 + 1);
                else if (m.Groups[3].Success) d = m.Groups[3].Value.StartsWith("week", StringComparison.OrdinalIgnoreCase) ? today.AddDays(7) : today.AddMonths(1);
                else if (m.Groups[4].Success)
                {
                    var n = m.Groups[4].Value.ToLowerInvariant() switch { "a couple of" or "two" => 2, "three" => 3, "four" => 4, "five" => 5, "six" => 6, var x => int.Parse(x) };
                    d = m.Groups[5].Value.ToLowerInvariant() switch { "days" => today.AddDays(n), "weeks" => today.AddDays(7 * n), _ => today.AddMonths(n) };
                }
                else
                {
                    var month = DateTime.ParseExact(m.Groups[6].Value, "MMMM", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None).Month;
                    d = new DateOnly(today.Year, month, 1);
                    if (w.StartsWith("after")) d = d.AddMonths(1);
                    if (w.StartsWith("before")) d = d.AddDays(-7);
                    if (d <= today) d = d.AddYears(1);
                }
                return (Work(d), s.Trim());
            }
        return (null, "");
    }

    /// <summary>Marks the lines that the two speech models heard very differently.</summary>
    public static void MarkUnsure(List<Line> final, List<Line> live)
    {
        if (live.Count == 0) return;
        foreach (var l in final)
        {
            var words = Grounding.Meaning(l.Text).Where(w => !Grounding.IsNumber(w)).ToList();
            if (words.Count < 3) continue;
            var other = live.Where(x => x.Who == l.Who && x.T < l.End + 3 && x.End > l.T - 3).ToList();
            /* Nothing heard live there: the captions were off or late. That says nothing about the words. */
            if (other.Count == 0) continue;
            var heard = other.SelectMany(x => Grounding.Meaning(x.Text)).ToHashSet();
            l.Unsure = words.Count(w => heard.Any(h => h == w || h.Length > 3 && w.Length > 3 && h[..4] == w[..4])) < 0.45 * words.Count;
        }
    }
}
