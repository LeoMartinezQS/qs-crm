using System.Globalization;
using System.Text.RegularExpressions;

namespace QuickSell.Recorder;

/// <summary>Keeps only what was really said. A price or number that is not in the transcript never reaches the summary.</summary>
public static partial class Grounding
{
    static readonly string[] Ones = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".Split(' ');
    static readonly string[] Tens = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".Split(' ');
    static readonly Dictionary<string, int> Ordinals = new()
    {
        ["first"] = 1, ["second"] = 2, ["third"] = 3, ["fourth"] = 4, ["fifth"] = 5, ["sixth"] = 6, ["seventh"] = 7, ["eighth"] = 8, ["ninth"] = 9, ["tenth"] = 10,
        ["couple"] = 2, ["both"] = 2, ["dozen"] = 12, ["twice"] = 2,
    };

    [GeneratedRegex(@"\d[\d,]*(?:\.\d+)?|[a-z]+", RegexOptions.IgnoreCase)]
    private static partial Regex Token();
    [GeneratedRegex(@"(?<=[.!?])\s+(?=[A-Z0-9""'$])")]
    private static partial Regex SentenceEnd();

    /// <summary>Every number in a text, written as digits or as words ("eighty nine five", "89.5k", "2 million").</summary>
    public static HashSet<double> Numbers(string text)
    {
        var found = new HashSet<double>();
        double total = 0, part = 0;
        var open = false;
        var run = new List<double>();
        var toks = Token().Matches(text).Select(m => (V: m.Value.ToLowerInvariant(), m.Index, End: m.Index + m.Length)).ToList();
        for (var i = 0; i < toks.Count; i++)
        {
            var w = toks[i].V;
            /* "35-year-old", "3-bed": the dash does not change the number. */
            if (char.IsAsciiDigit(w[0]))
            {
                var n = double.Parse(w.Replace(",", ""), CultureInfo.InvariantCulture);
                if (open && part > 0 && part % 100 == 0 && n < 100) part += n;
                else { Close(); part = n; }
                open = true;
                /* "125k" is 125,000 and not also 125. */
                if (i + 1 < toks.Count && toks[i + 1].V is "k" or "thousand" or "grand" or "m" or "million" or "hundred") continue;
                found.Add(n);
                run.Add(n);
                continue;
            }
            int one = Array.IndexOf(Ones, w), ten = Array.IndexOf(Tens, w);
            if (one >= 0 || ten >= 1)
            {
                double n = one >= 0 ? one : ten * 10;
                var fits = part % 100 == 0 || (n < 10 && part % 10 == 0 && part % 100 >= 20);
                if (open && !fits) Close();
                part += n;
                open = true;
                continue;
            }
            switch (w)
            {
                case "hundred" when open || A(i): part = (part == 0 ? 1 : part) * 100; continue;
                case "k" or "thousand" or "grand" when open || A(i): total += (part == 0 ? 1 : part) * 1000; part = 0; continue;
                case "m" or "million" when open || A(i): total += (part == 0 ? 1 : part) * 1_000_000; part = 0; continue;
                case "and" when open && i + 1 < toks.Count && (Array.IndexOf(Ones, toks[i + 1].V) >= 0 || Array.IndexOf(Tens, toks[i + 1].V) >= 1): continue;
                case "point" when open: Close(); continue;
            }
            Close();
            EndRun();
            if (Ordinals.TryGetValue(w, out var o)) found.Add(o);
        }
        Close();
        EndRun();
        return found;

        bool A(int i)
        {
            if (i == 0 || toks[i - 1].V is not ("a" or "an")) return false;
            return open = true;
        }

        void Close()
        {
            if (open)
            {
                var v = total + part;
                found.Add(v);
                if (total > 0 && part > 0) found.Add(total);
                run.Add(v);
            }
            total = part = 0;
            open = false;
        }
        /* People say "eighty nine nine" for 89,900 and "twenty twenty one" for 2021. */
        void EndRun()
        {
            var r = run.Distinct().Count() == 1 && run.Count > 2 ? run.Take(2).ToList() : run;
            for (var i = 0; i + 1 < r.Count; i++)
            {
                double a = r[i], b = r[i + 1];
                if (a is >= 10 and < 1000 && b is >= 1 and < 10) found.Add(a * 1000 + b * 100);
                if (a is 19 or 20 && b is >= 10 and < 100) found.Add(a * 100 + b);
                if (a is >= 10 and < 1000 && b is >= 100 and < 1000) found.Add(a * 1000 + b);
            }
            run.Clear();
        }
    }

    public static bool IsNumber(string word) => char.IsAsciiDigit(word[0]) || Array.IndexOf(Ones, word) >= 0 || Array.IndexOf(Tens, word) >= 1 || word is "hundred" or "thousand" or "million" or "dollars";

    /// <summary>True when every number in this text was said. A bare "one" or "a" is not treated as a number.</summary>
    public static bool Said(string text, HashSet<double> said)
    {
        foreach (var n in Numbers(text))
        {
            if (n == 1 && !text.Contains('1')) continue;
            if (said.Contains(n)) continue;
            /* "eighty nine" for a price list that says 89,000, and the other way round. */
            if (n < 1000 && said.Contains(n * 1000) && !text.Contains('$')) continue;
            if (n >= 10_000 && n % 1000 == 0 && said.Contains(n / 1000)) continue;
            return false;
        }
        return true;
    }

    /// <summary>Drops the sentences with a number nobody said.</summary>
    public static string Keep(string text, HashSet<double> said, string? wrongName = null) =>
        string.Join(" ", SentenceEnd().Split(text.Trim()).Where(s => s != "" && Said(s, said) && (wrongName == null || !s.Contains(wrongName, StringComparison.OrdinalIgnoreCase))));

    static readonly HashSet<string> Small = new("the a an is are was were be been it its this that of to in on at for and or but with by from as he she they you i we his her their has have had do does did not no yes will would can could about there so if than then when out up".Split(' '));

    public static List<string> Meaning(string s) =>
        new string(s.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : ' ').ToArray()).Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => !Small.Contains(w)).ToList();

    static bool Alike(string a, string b)
    {
        if (a == b) return true;
        var n = Math.Min(a.Length, b.Length);
        return n >= 4 && a[..Math.Min(n, 5)] == b[..Math.Min(n, 5)];
    }

    /// <summary>
    /// The line that backs up a fact: the one the model named if it fits, else the best match nearby or anywhere.
    /// Null when no line says it.
    /// </summary>
    public static Line? Source(string fact, List<Line> lines, int named, double enough = 0.4, string known = "")
    {
        var words = Meaning(fact).Except(Meaning(known)).ToList();
        if (words.Count == 0) return null;
        double Score(int i)
        {
            /* A fact is often an answer, so the line before it counts for half. */
            var here = Meaning(lines[i].Text);
            var before = i > 0 ? Meaning(lines[i - 1].Text) : [];
            return words.Sum(w => here.Any(h => Alike(h, w)) ? 1.0 : before.Any(h => Alike(h, w)) ? 0.5 : 0) / words.Count;
        }
        var nums = Numbers(fact).Where(n => n != 1 || fact.Contains('1')).ToList();
        bool Fits(int i) => Said(fact, Numbers(string.Join(" . ", lines.Skip(Math.Max(0, i - 1)).Take(3).Select(l => l.Text))));
        var best = -1;
        double top = 0;
        for (var i = 0; i < lines.Count; i++)
        {
            if (nums.Count > 0 && !Fits(i)) continue;
            var s = Score(i) + (i == named ? 0.25 : 0);
            if (s > top) { top = s; best = i; }
        }
        return best >= 0 && top >= enough ? lines[best] : null;
    }

    static bool No(string s) => Regex.IsMatch(s, @"\b(no|not|never|none|without)\b|n't\b", RegexOptions.IgnoreCase);

    /// <summary>False when a text says "no" or "not" about something and nobody did.</summary>
    public static bool Denied(string text, List<Line> lines) => !No(text) || lines.Where((l, i) =>
    {
        var words = Meaning(l.Text).Concat(i > 0 ? Meaning(lines[i - 1].Text) : []).ToList();
        return No(l.Text) && Meaning(text).Any(w => words.Any(x => Alike(x, w)));
    }).Any();

    /// <summary>True when a text about the other person really comes from something you said, not from an answer of theirs.</summary>
    public static bool OnlyYou(string text, List<Line> lines)
    {
        var words = Meaning(text);
        if (words.Count == 0) return false;
        double Best(string who) => lines.Where(l => l.Who == who && !(who == "you" && l.Text.TrimEnd().EndsWith('?')))
            .Select(l => { var here = Meaning(l.Text); return (double)words.Count(w => here.Any(h => Alike(h, w))) / words.Count; }).DefaultIfEmpty().Max();
        var you = Best("you");
        return you >= 0.3 && you > Best("them");
    }

    /// <summary>True when this is what the other person said they would do themselves.</summary>
    public static bool TheirPromise(string text, List<Line> lines) =>
        Source(text, lines.Where(l => l.Who == "them").SelectMany(l => SentenceEnd().Split(l.Text).Select(t => new Line { Text = t })).Where(l => Regex.IsMatch(l.Text, @"\bI(?:'ll| will|'m going to| am going to)\b", RegexOptions.IgnoreCase)).ToList(), -1, 0.8) != null
        && Source(text, lines.Where(l => l.Who == "you").ToList(), -1, 0.8) == null;

    /// <summary>A name counts only if it was said on the call.</summary>
    public static bool NameSaid(string name, string transcript)
    {
        var parts = name.Split([' ', '.', ','], StringSplitOptions.RemoveEmptyEntries).Where(p => p.Length > 1).ToList();
        return parts.Count > 0 && parts.All(p => Regex.IsMatch(transcript, @"\b" + Regex.Escape(p) + @"\b", RegexOptions.IgnoreCase));
    }
}
