namespace QuickSell.Recorder;

/// <summary>Moves the captions softly. New words come up one after the other, a full row slides up, and nothing that stays where it was moves.</summary>
public sealed class Flow
{
    /// <param name="Kind">0 = said, 1 = your name, 2 = the seller's.</param>
    public sealed record Word(string Text, float X, int Row, float Wide, int Kind);
    /// <param name="Seen">0 = not there yet, 1 = fully there.</param>
    /// <param name="Up">Rows from the top, with parts of a row while it slides. Below 0 = on its way out.</param>
    public readonly record struct Place(Word Word, float Seen, float Up);

    /// <summary>Seconds for a word to come up, for a row to slide, and between two words that came at once.</summary>
    public const double Fade = 0.14, Slide = 0.2, Apart = 0.035;
    const double Longest = 0.25;
    List<(Word Word, double Born, float From)> words = [];
    List<Word> gone = [];
    double slid = double.MinValue, grown = double.MinValue, last;
    int rows = 1, before = 1;

    public void Clear() { words = []; gone = []; slid = grown = double.MinValue; rows = before = 1; }

    public void Set(List<Word> next, double now)
    {
        List<Word> old = words.Select(w => w.Word).ToList();
        var up = Pushed(old, next);
        if (up) { gone = old.Where(w => w.Row == 0).ToList(); slid = now; }
        var known = words.Select(w => (Word: up ? w.Word with { Row = w.Word.Row - 1 } : w.Word, w.Born, w.From)).ToList();
        var line = next.Count == 0 ? 0 : next.Max(w => w.Row) + 1;
        if (line > rows) { before = rows; rows = line; grown = now; }
        var fresh = 0;
        words = next.Select(w =>
        {
            var same = known.FindIndex(k => k.Word.Row == w.Row && k.Word.Text == w.Text && Math.Abs(k.Word.X - w.X) < 0.5f);
            if (same >= 0) return (w, known[same].Born, known[same].From);
            /* A word that was only put right does not leave a hole: it is half there at once. */
            var was = known.Any(k => k.Word.Row == w.Row && k.Word.X < w.X + w.Wide && w.X < k.Word.X + k.Word.Wide);
            return (w, now + (was ? 0 : Math.Min(Longest, Apart * fresh++)), was ? 0.5f : 0);
        }).ToList();
        last = Math.Max(slid, grown) + Slide;
        if (words.Count > 0) last = Math.Max(last, words.Max(w => w.Born) + Fade);
    }

    /// <summary>The second row became the first.</summary>
    static bool Pushed(List<Word> old, List<Word> next)
    {
        var second = old.Where(w => w.Row == 1 && w.Kind == 0).Select(w => w.Text).ToList();
        var first = next.Where(w => w.Row == 0 && w.Kind == 0).Select(w => w.Text).ToList();
        if (second.Count == 0 || first.Count == 0 || first.SequenceEqual(old.Where(w => w.Row == 0 && w.Kind == 0).Select(w => w.Text))) return false;
        var n = Math.Min(second.Count, first.Count);
        return second.Take(n).Zip(first.Take(n)).Count(p => p.First == p.Second) >= 0.7 * n;
    }

    public bool Moving(double now) => now < last;
    /// <summary>How many rows there is room for now. It grows with the words and does not go back during the call.</summary>
    public float Rows(double now) => before + (rows - before) * Ease((now - grown) / Slide);
    static float Ease(double t) { t = Math.Clamp(t, 0, 1); return (float)(1 - Math.Pow(1 - t, 3)); }

    public IEnumerable<Place> Look(double now)
    {
        var on = Ease((now - slid) / Slide);
        if (on < 1) foreach (var w in gone) yield return new(w, 1 - on, -on);
        foreach (var (w, born, from) in words)
            yield return new(w, from + (1 - from) * Ease((now - born) / Fade), w.Row + 1 - on);
    }
}
