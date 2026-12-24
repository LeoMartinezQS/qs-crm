namespace QuickSell.Recorder;

/// <summary>
/// States where everyone on the call has to agree, or where the law is not clear enough to skip asking.
/// Source: Justia 50-state survey, read Dec 23, 2026. Not legal advice.
/// </summary>
public static class Consent
{
    public const string Line = "I record my calls for my notes, is that okay?";

    static readonly Dictionary<string, (string Name, string Areas)> AskFirst = new()
    {
        ["CA"] = ("California", "209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 738 747 760 805 818 820 831 837 840 858 909 916 925 949 951"),
        ["FL"] = ("Florida", "239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 850 863 904 941 954"),
        ["IL"] = ("Illinois", "217 224 309 312 331 447 464 618 630 708 730 773 779 815 847 861 872"),
        ["MD"] = ("Maryland", "227 240 301 410 443 667"),
        ["MA"] = ("Massachusetts", "339 351 413 508 617 774 781 857 978"),
        ["NH"] = ("New Hampshire", "603"),
        ["PA"] = ("Pennsylvania", "215 223 267 272 412 445 484 570 582 610 717 724 814 835 878"),
        ["WA"] = ("Washington", "206 253 360 425 509 564"),
        ["CT"] = ("Connecticut", "203 475 860 959"),
        ["DE"] = ("Delaware", "302"),
        ["MI"] = ("Michigan", "231 248 269 313 517 586 616 679 734 810 906 947 989"),
        ["MT"] = ("Montana", "406"),
        ["NV"] = ("Nevada", "702 725 775"),
        ["OR"] = ("Oregon", "458 503 541 971"),
    };

    static readonly Dictionary<string, string> ByArea =
        AskFirst.SelectMany(s => s.Value.Areas.Split(' ').Select(a => (a, s.Key))).ToDictionary(x => x.a, x => x.Key);

    /* Countries that share +1 with the US. Their rules were not looked up, so their side needs a yes. */
    static readonly HashSet<string> Abroad = new(("204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 387 403 416 418 428 431 437 438 450 460 468 474 506 514 519 548 579 581 584 587 600 604 613 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942 " +
        "242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876").Split(' '));

    /// <summary>Quo names its button "Call (303) 499-7111 (303) 499-7111", or with a contact's name in front. True when the only number on it is this one.</summary>
    public static bool IsCallButton(string name, string ten)
    {
        if (!name.StartsWith("Call ", StringComparison.OrdinalIgnoreCase)) return false;
        var on = Numbers(name);
        return ten.Length == 10 && on.Count > 0 && on.All(n => n == ten);
    }

    /// <summary>The US numbers in a text, ten digits each. None when it has a number from another country.</summary>
    public static List<string> Numbers(string text) =>
        System.Text.RegularExpressions.Regex.IsMatch(text, @"\+\s*(?!1[\s.(-]*\d)\d") ? [] :
        System.Text.RegularExpressions.Regex.Matches(text, @"(?<![\d-])(?:\+?1[\s.-]*)?(?:\(\d{3}\)|\d{3})[\s.-]*\d{3}[\s.-]*\d{4}(?!\d)").Select(m => Digits(m.Value)).Distinct().ToList();

    public static string Digits(string? phone)
    {
        var d = new string((phone ?? "").Where(char.IsAsciiDigit).ToArray());
        return d.Length > 10 ? d[^10..] : d;
    }

    /// <summary>
    /// Null = the recording may start by itself. Otherwise the reason why their side needs a yes, in plain words.
    /// Not knowing who is on the phone also means their side needs a yes.
    /// </summary>
    public static string? Why(IEnumerable<string> states, string? phone)
    {
        var known = states.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim().ToUpperInvariant()).ToList();
        foreach (var s in known) if (AskFirst.TryGetValue(s, out var x)) return x.Name + " asks for a yes from everyone.";
        var d = Digits(phone);
        var raw = (phone ?? "").Trim();
        if (known.Count == 0 && raw.StartsWith('+') && !raw.StartsWith("+1")) return "This number is outside the US.";
        if (known.Count == 0 && d.Length == 10 && Abroad.Contains(d[..3])) return "This number is outside the US.";
        if (known.Count == 0 && d.Length == 10 && d[..3] is ("800" or "822" or "833" or "844" or "855" or "866" or "877" or "888")) return "A toll-free number can be in any state.";
        if (d.Length == 10 && ByArea.TryGetValue(d[..3], out var st)) return $"This is a {AskFirst[st].Name} number, so they have to agree.";
        if (known.Count == 0 && d.Length < 10) return "The number is not known.";
        return null;
    }

    public static string Pretty(string? phone)
    {
        var d = Digits(phone);
        return d.Length == 10 ? $"({d[..3]}) {d[3..6]}-{d[6..]}" : phone ?? "";
    }
}
