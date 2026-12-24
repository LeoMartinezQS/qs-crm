using System.Text.RegularExpressions;

namespace QuickSell.Recorder;

/// <summary>One thing about the seller or the home. Said = their own words. Not said = what the program makes of it, shown as a guess.</summary>
public sealed record SellerFact(string Name, string Value, bool Said, string Quote, double T);

/// <summary>
/// Picks out what matters for buying a house while the call goes on. It only looks for words that were said, so it is
/// instant and cannot make anything up. The AI model reads the whole call afterwards.
/// </summary>
public static partial class Seller
{
    const RegexOptions I = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    const string Month = "january|february|march|april|may|june|july|august|september|october|november|december";

    [GeneratedRegex(@"\b(want|wants|wanted|ask|asking|asks|take|takes|need|needs|price|priced|list|listed|looking for|get|sell|sells|worth|at least|expect|expects|would do|hoping)\b", I)] private static partial Regex PriceWord();
    [GeneratedRegex(@"\b(how much|price|asking|want for|take for|looking to get|number in mind|would you take|need to get|get for)\b", I)] private static partial Regex PriceQuestion();
    [GeneratedRegex(@"\b(owe|owes|owed|mortgage|loan|payoff|pay off|balance)\b", I)] private static partial Regex Owed();
    [GeneratedRegex(@"\b(free and clear|paid off|no mortgage|don'?t owe|do not owe|doesn'?t owe|nothing owed)\b", I)] private static partial Regex Clear();
    [GeneratedRegex(@"\b(liens?|back taxes|behind on (?:the |my |our )?taxes|judgments?|judgements?)\b", I)] private static partial Regex Lien();
    [GeneratedRegex(@"\b(offers?|offered|quotes?|quoted|estimates?|costs?|repairs?|fix|rent|rents|month|monthly|taxes|insurance)\b", I)] private static partial Regex OtherMoney();
    [GeneratedRegex(@"\b(offers?|offered)\b", I)] private static partial Regex Offer();
    [GeneratedRegex(@"\b(vacant|empty|nobody (?:is )?(?:lives|living)|no one (?:is )?(?:lives|living))\b", I)] private static partial Regex Vacant();
    [GeneratedRegex(@"\b(tenants?|renters?|rented|leased?)\b", I)] private static partial Regex Tenant();
    [GeneratedRegex(@"\b((?:i|we) (?:still )?live (?:there|here|in it)|owner.occupied|(?:he|she|they) (?:still )?lives? (?:there|in it))\b", I)] private static partial Regex Owner();
    [GeneratedRegex(@"\b(asap|as soon as|right away|immediately|no rush|no hurry|by the end of|(?:in|within|next|this|a couple(?: of)?|few|\w+) (?:days?|weeks?|months?|year)|before (?:the )?\w+|after (?:the )?\w+|(?:in|by|until) (?:" + Month + @"|spring|summer|fall|winter))\b", I)] private static partial Regex When();
    [GeneratedRegex(@"\b(sell|selling|sold|clos(?:e|ing)|mov(?:e|ing) out|out by|done by|gone by|timeline|time frame)\b", I)] private static partial Regex SellWord();
    [GeneratedRegex(@"\b(when|how soon|how fast|how quick|timeline|time frame)\b", I)] private static partial Regex WhenQuestion();
    [GeneratedRegex(@"\b(why|reason|what'?s making|what has you)\b", I)] private static partial Regex WhyQuestion();
    [GeneratedRegex(@"\b(divorc\w*|inherit\w*|passed away|died|probate|estate sale|relocat\w*|downsiz\w*|new job|lost (?:my|his|her|their) job|foreclos\w*|tired of|retir(?:ing|ed|ement)|medical|behind on|can'?t afford|cannot afford|moving (?:to|out of|back|away|closer)|too much (?:work|house)|bad tenants?)\b", I)] private static partial Regex Reason();
    [GeneratedRegex(@"\b(foreclos\w*|behind on|can'?t afford|cannot afford|asap|as soon as possible|right away|immediately|(?:need|needs|have|has|got) to (?:sell|get rid|be out|move)|must sell|divorc\w*|lost (?:my|his|her|their) job|just want (?:it|this) (?:gone|sold|done))\b", I)] private static partial Regex Pressing();
    [GeneratedRegex(@"\b(just curious|just wondering|just (?:want|wanted) to know|see what it'?s worth|what it'?s worth|not (?:really |actually |actively )?(?:looking|trying|planning|wanting|ready|interested in)(?: to)? sell(?:ing)?|not selling|not for sale|no plans? to sell|don'?t (?:really )?want to sell)\b", I)] private static partial Regex Curious();
    [GeneratedRegex(@"\b((?:want|wants|like|looking|ready|trying|decided|plan|planning|thinking (?:about|of)|considering|open) (?:to )?sell(?:ing)?|would sell|willing to sell|interested in selling|wouldn'?t mind selling)\b", I)] private static partial Regex Wants();
    [GeneratedRegex(@"\b(negotiable|flexible|come down|open to offers|work with you|firm|not budg\w+|won'?t (?:go|take) (?:lower|less|any lower)|lowest|bottom line|best price)\b", I)] private static partial Regex Flexible();
    [GeneratedRegex(@"\b((?:owner|seller) financ\w*|carry (?:the |a )?(?:note|loan|paper|financing)|subject to|take over (?:the |my |our |his |her |their )?(?:payments|loan|mortgage)|monthly payments|land contract|lease option|rent to own)\b", I)] private static partial Regex Creative();
    [GeneratedRegex(@"\b((?:my|his|her|their|our) (?:wife|husband|spouse|brother|sister|siblings?|mom|mother|dad|father|son|daughter|partner|kids|children|attorney|lawyer|family)|co.?owners?|the other owners?|(?:talk to|ask|check with|take it to|run it by) (?:my|the|him|her|them)\b[\w' ]{0,20})", I)] private static partial Regex Others();
    [GeneratedRegex(@"\b(too low|too little|not enough|lowball\w*|low offers?|not interested|think about it|already (?:have|got|working with|under contract)|need more|worth more|don'?t trust|is this a scam|stop calling|take me off|no wholesal\w+|don'?t (?:want|work with) (?:investors?|wholesal\w+))\b", I)] private static partial Regex Objects();
    [GeneratedRegex(@"\b(send (?:me |it |over )?(?:an? |the |your )?offer|make (?:me |us |him |her |them )?an offer|what (?:would|could|can) you (?:offer|pay|do|give)|how (?:soon|fast|quick\w*) can you (?:close|buy|pay)|cash (?:offer|buyer) (?:is|would|sounds)|as.is|i'?m interested|we'?re interested|what'?s the next step|when can you (?:come|see|look))\b", I)] private static partial Regex Buying();
    [GeneratedRegex(@"^\s*(yes|yeah|yep|no|nope|not|sure|okay|ok|right|correct|uh|um|well)\b", I)] private static partial Regex Short();
    [GeneratedRegex(@"\b(not|no|never|isn'?t|aren'?t|wasn'?t|don'?t|doesn'?t|without)\b", I)] private static partial Regex No();
    [GeneratedRegex(@"(?<=[.!?])\s+")] private static partial Regex Ends();

    static readonly (string Name, Regex Word)[] Home =
    [
        ("Roof", new(@"\b(roof|shingles?)\b", I)),
        ("Heating and air", new(@"\b(furnace|hvac|boiler|heater|heat|heating|a/?c|air condition\w*|central air|heat pump)\b", I)),
        ("Plumbing", new(@"\b(plumbing|pipes?|sewer|septic|water heater|drains?)\b", I)),
        ("Electrical", new(@"\b(electric\w*|wiring|breakers?|electrical panel|knob and tube)\b", I)),
        ("Foundation", new(@"\b(foundations?|basement|crawl ?space|settling|structural)\b", I)),
        ("Repairs", new(@"\b(kitchens?|bathrooms? (?:is|are|needs?)|mold|water damage|fire damage|leak\w*|windows|floors?|carpet|needs? (?:some |a lot of |a little |total )?(?:work|repairs?|updat\w+|tlc|rehab|cosmetic\w*)|fixer.?upper|gut(?:ted)?|updated|remodel\w*|renovat\w*)\b", I)),
    ];

    public static List<SellerFact> Read(List<Line> lines)
    {
        var said = new List<SellerFact>();
        var asked = "";
        void Put(string name, string value, string quote, double t, bool many = false)
        {
            value = value.Trim(' ', ',', '.');
            if (value == "") return;
            var i = said.FindIndex(f => f.Name == name);
            /* The newest answer counts. Things of which there can be more than one are kept together. */
            if (i < 0) said.Add(new(name, value, true, quote, t));
            else if (!many) said[i] = new(name, value, true, quote, t);
            else if (!said[i].Value.Contains(value, StringComparison.OrdinalIgnoreCase)) said[i] = said[i] with { Value = said[i].Value + "; " + value, Quote = quote, T = t };
        }

        int pressing = 0, wants = 0, curious = 0;
        string why = "", idle = "";
        foreach (var l in lines)
        {
            if (l.Who == "you") { if (l.Text.Trim() != "") asked = l.Text; continue; }
            var first = true;
            foreach (var s in Ends().Split(l.Text.Trim()).Where(x => x.Any(char.IsLetterOrDigit)))
            {
                var question = s.TrimEnd().EndsWith('?');
                var q = first ? asked : "";
                first = false;
                if (Buying().IsMatch(s)) Put("Buying signal", Brief(s, Buying()), s, l.T);
                if (question) continue;
                var money = Grounding.Numbers(s).Where(n => n >= 10_000).DefaultIfEmpty(0).Max();
                var owes = Owed().IsMatch(s) || Owed().IsMatch(q) && !PriceQuestion().IsMatch(q);
                if (Clear().IsMatch(s)) Put("Owed on it", "Nothing, " + Clear().Match(s).Value.ToLowerInvariant(), s, l.T);
                else if (owes && money > 0) Put("Owed on it", Money(money), s, l.T);
                else if (Owed().IsMatch(s)) Put("Owed on it", Brief(s, Owed()), s, l.T);
                if (Lien().IsMatch(s)) Put("Liens", Brief(s, Lien()), s, l.T);
                if (money > 0 && !owes)
                {
                    if (Offer().IsMatch(s) || Offer().IsMatch(asked) && !PriceQuestion().IsMatch(asked)) Put("Other offers", Money(money) + (Regex.IsMatch(s, @"\b(said no|refused|turned)\b", I) ? ", they said no" : ""), s, l.T, true);
                    else if (!OtherMoney().IsMatch(s) && (PriceWord().IsMatch(s) || PriceQuestion().IsMatch(asked))) Put("Asking price", Money(money), s, l.T);
                }
                if (Flexible().IsMatch(s)) Put("Price talk", Brief(s, Flexible()), s, l.T);
                if (Creative().IsMatch(s)) Put("Payments over time", Brief(s, Creative()), s, l.T);
                else if (Creative().IsMatch(q) && Short().IsMatch(s)) Put("Payments over time", Brief(s, null), s, l.T);

                /* "It is twenty years old and it leaks" right after you asked about the roof is about the roof. */
                var about = q.Contains('?') && Home.All(h => h.Name == "Repairs" || !h.Word.IsMatch(s)) ? Home.FirstOrDefault(h => h.Word.IsMatch(q)).Name : null;
                foreach (var (name, word) in Home)
                    if (about != null) { if (name == about) Put(name, Brief(s, null), s, l.T, name == "Repairs"); }
                    else if (word.IsMatch(s)) Put(name, Brief(s, word), s, l.T, name == "Repairs");

                if (Vacant().IsMatch(s) && !No().IsMatch(Regex.Replace(s, @"^\s*no,|\b(nobody|no one)\b", "", I))) Put("Who lives there", "Vacant", s, l.T);
                else if (Tenant().IsMatch(s)) Put("Who lives there", No().IsMatch(s) ? Brief(s, Tenant()) : "Tenant, " + Brief(s, Tenant()), s, l.T);
                else if (Owner().IsMatch(s)) Put("Who lives there", "The owner", s, l.T);
                if (When().IsMatch(s) && (SellWord().IsMatch(s) && !Tenant().IsMatch(s) || WhenQuestion().IsMatch(q)) || WhenQuestion().IsMatch(q) && SellWord().IsMatch(q) && !Short().IsMatch(s)) Put("When", Brief(s, When()), s, l.T);
                if (Reason().IsMatch(s)) Put("Why they sell", Brief(s, Reason()), s, l.T);
                else if (WhyQuestion().IsMatch(q) && (SellWord().IsMatch(q))) Put("Why they sell", Brief(s, null), s, l.T);
                if (Others().IsMatch(s)) Put("Who else decides", Brief(s, Others()), s, l.T);
                if (Objects().IsMatch(s)) Put("Objection", Brief(s, Objects()), s, l.T);

                if (Curious().IsMatch(s)) { curious++; idle = s; }
                else if (Pressing().IsMatch(s) && !Regex.IsMatch(s, @"\b(don'?t|doesn'?t|not) (have|need|in)\b", I)) { pressing++; why = s; }
                else if (Wants().IsMatch(s) && !No().IsMatch(s)) { wants++; if (why == "") why = s; }
            }
        }
        if (said.Count == 0 && curious + pressing + wants == 0) return said;

        /* What the program makes of it. Always marked as a guess, always with the words it comes from. */
        var level = curious > 0 && pressing == 0 ? "Just curious" : pressing > 0 ? "High" : wants > 0 ? "Medium" : "Not clear yet";
        var from = level == "Just curious" ? idle : level == "Not clear yet" ? "" : why;
        bool Has(string n) => said.Any(f => f.Name == n);
        var next = level == "Just curious" ? "Ask what would make them sell"
            : !Has("Why they sell") ? "Ask why they are selling"
            : !Has("Asking price") ? "Ask what price they want"
            : !Home.Any(h => Has(h.Name)) ? "Ask what needs work"
            : !Has("When") ? "Ask when they want to close"
            : !Has("Who lives there") ? "Ask who lives there now"
            : Has("Objection") ? "Answer: " + said.First(f => f.Name == "Objection").Value
            : "Talk about your offer";
        return [new("Motivation", level, false, from, lines.FirstOrDefault(l => from != "" && l.Text.Contains(from))?.T ?? 0), .. said.OrderBy(f => Array.IndexOf(Order, f.Name)), new("Next", next, false, "", 0)];
    }

    static readonly string[] Order = ["Asking price", "Why they sell", "When", "Who lives there", "Roof", "Heating and air", "Plumbing", "Electrical", "Foundation", "Repairs", "Owed on it", "Liens", "Price talk", "Other offers", "Payments over time", "Who else decides", "Objection", "Buying signal"];

    static string Money(double n) => "$" + n.ToString("#,0", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>The part of their sentence around the word, in their own words, short enough for one line.</summary>
    static string Brief(string s, Regex? word)
    {
        s = Regex.Replace(s.Trim().TrimEnd('.', '!', ','), @"^(?:(?:yes|yeah|yep|well|so|um|uh|okay|ok|sure|and|but|i mean|you know)\b[, ]*)+", "", I);
        if (s == "") return "";
        var parts = Regex.Split(s, @",\s+|\s+(?=\b(?:but|so|because|and then)\b)").ToList();
        var at = word == null ? 0 : Math.Max(0, parts.FindIndex(p => word.IsMatch(p)));
        var o = at == 0 ? parts[0] : Regex.Replace(parts[at], @"^(and|but|so)\s+", "", I);
        for (var i = at + 1; i < parts.Count && o.Length + parts[i].Length < 60; i++) o += ", " + parts[i];
        if (o.Length > 72) { var m = word?.Match(o) is { Success: true } w ? Math.Max(0, w.Index - 20) : 0; if (m > 0) m = o.IndexOf(' ', m) + 1; o = o[m..]; if (o.Length > 72) o = o[..Math.Max(1, o.LastIndexOf(' ', 69))] + "..."; }
        return char.ToUpperInvariant(o[0]) + o[1..];
    }
}
