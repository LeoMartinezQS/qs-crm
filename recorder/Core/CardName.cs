using System.Text;

namespace QuickSell.Recorder;

/// <summary>Quo's call card shows a saved contact's name in place of the number. This finds the number that goes with it.</summary>
public static class CardName
{
    /// <summary>Only letters and digits count, because the colored signs in front of a name can be pictures on the card.</summary>
    public static string Plain(string name)
    {
        var s = new StringBuilder();
        foreach (var r in name.Normalize(NormalizationForm.FormKC).EnumerateRunes()) if (Rune.IsLetterOrDigit(r)) s.Append(Rune.ToLowerInvariant(r).ToString());
        return s.ToString();
    }

    /// <summary>Plain name to number. A name with more than one number, or a number that is not from the US, stays with "": the CRM has to say who it is.</summary>
    public static Dictionary<string, string> Index(Dictionary<string, List<string>> names)
    {
        var all = new Dictionary<string, string>();
        foreach (var (name, phones) in names)
        {
            var key = Plain(name);
            if (key.Length < 4) continue;
            var one = phones.Distinct().ToList() is [{ Length: 10 } p] && p.All(char.IsAsciiDigit) ? p : "";
            all[key] = all.TryGetValue(key, out var before) && before != one ? "" : one;
        }
        return all;
    }

    /// <summary>The number of the one contact on the card. Empty when no contact's whole name is there, or it is not clear which one.</summary>
    public static string Find(Dictionary<string, string> index, IEnumerable<string> onCard)
    {
        var hits = onCard.Select(Plain).Where(index.ContainsKey).Select(t => index[t]).Distinct().ToList();
        return hits.Count == 1 ? hits[0] : "";
    }
}
