using System.Text.Json;
using System.Text.Json.Serialization;

namespace QuickSell.Recorder;

public sealed class Line
{
    public double T { get; set; }
    public double End { get; set; }
    /// <summary>"you" or "them".</summary>
    public string Who { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>Two listeners heard something different here, so the words may be wrong.</summary>
    public bool Unsure { get; set; }
    /// <summary>Still being spoken.</summary>
    [JsonIgnore] public bool Open { get; set; }
    public Line Copy() => (Line)MemberwiseClone();
}

public sealed class Fact
{
    public string Text { get; set; } = "";
    /// <summary>Second of the transcript line that says it.</summary>
    public double T { get; set; }
}

public sealed class Lead
{
    public string Id { get; set; } = "";
    public string Address { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Name { get; set; } = "";
    public string Full => string.Join(", ", new[] { Address, City, State }.Where(s => s != ""));
}

/// <summary>One call. Saved as call.json next to its sound files, on this computer only.</summary>
public sealed class CallRecord
{
    public string Id { get; set; } = "";
    public DateTimeOffset StartedAt { get; set; }
    public double Seconds { get; set; }
    public string App { get; set; } = "";
    public string Phone { get; set; } = "";
    public string LeadId { get; set; } = "";
    public string Address { get; set; } = "";
    public string City { get; set; } = "";
    public string State { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>"agent", "seller" or "" when it was not clear.</summary>
    public string Who { get; set; } = "";
    /// <summary>"agreed" = they said yes before it started, "told" = the box was ticked, "yourside" = their side was never recorded, "" = none of these.</summary>
    public string Consent { get; set; } = "";
    /// <summary>recording, waiting, transcript, summary, done, nospeech or error. Without a sound file: failed (Error says why), missing (Quo had the call, this computer did not), inside (it is in the recording of the call before it), noanswer or deleted.</summary>
    public string Status { get; set; } = "recording";
    public int Progress { get; set; }
    public string Error { get; set; } = "";
    /// <summary>Something that is wrong with a saved recording, in plain words.</summary>
    public string Note { get; set; } = "";
    /// <summary>Second at which their side started. -1 = never.</summary>
    public double ThemFrom { get; set; } = -1;
    /// <summary>Compared with the times in Quo's own call list.</summary>
    public bool Checked { get; set; }
    /// <summary>The recording stopped after Quo told that the call was over.</summary>
    public bool EndTold { get; set; }
    /// <summary>Quo says nobody picked up.</summary>
    public bool NoAnswer { get; set; }
    /// <summary>What there is of this call: recording, full, partial, consent (only your side, theirs needs a yes), failure, none, inside, noanswer or deleted.</summary>
    public string Coverage => Status switch
    {
        "recording" or "deleted" => Status,
        "failed" => "failure",
        "missing" => "none",
        "inside" => "inside",
        "noanswer" => "noanswer",
        _ => NoAnswer ? "noanswer" : Note != "" || Consent == Session.YourSide && ThemFrom >= 0 ? "partial" : Consent == Session.YourSide ? "consent" : "full",
    };
    public string QuoId { get; set; } = "";
    /// <summary>Your own Quo number on this call.</summary>
    public string Mine { get; set; } = "";
    /// <summary>"incoming", "outgoing" or "" when not known.</summary>
    public string Direction { get; set; } = "";
    /// <summary>True when only the sound of the whole computer could be recorded.</summary>
    public bool WholePc { get; set; }
    public List<Lead> Leads { get; set; } = new();
    public List<Line> Lines { get; set; } = new();
    public string Main { get; set; } = "";
    public string Summary { get; set; } = "";
    public string Next { get; set; } = "";
    /// <summary>"hot", "followup" or "".</summary>
    public string Label { get; set; } = "";
    public List<Fact> Facts { get; set; } = new();
    /// <summary>The full summary under fixed headings. Null for calls from before it existed and for calls with only your side.</summary>
    public Report? Report { get; set; }
    /// <summary>The report as headings and text, without the empty ones.</summary>
    public string[][] Sections => Report?.Parts().Where(p => p.Text != "").Select(p => new[] { p.Name, p.Text }).ToArray() ?? [];
    /// <summary>The number belongs to one lead, or you picked the house, and nobody named another house on the call. Then the summary goes on that lead by itself.</summary>
    public bool SureLead { get; set; }
    /// <summary>Summary was changed by hand, so it is never written over by itself.</summary>
    public bool Edited { get; set; }
    /// <summary>"" = not in the CRM yet, "waiting", "added" or "deleted".</summary>
    public string Crm { get; set; } = "";
    /// <summary>The CRM still has to be told about the latest version.</summary>
    public bool CrmPending { get; set; }
}

public static class Json
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };
    public static string To(object o) => JsonSerializer.Serialize(o, Options);
    public static T? From<T>(string s) => JsonSerializer.Deserialize<T>(s, Options);
}
