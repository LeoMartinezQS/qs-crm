using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder;

/// <summary>Talks to the CRM's own Google Apps Script. Only the short summary is ever sent, never sound or a transcript.</summary>
public sealed class Crm(Func<(string Api, string Key)> link)
{
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(60) }, Slow = new() { Timeout = TimeSpan.FromMinutes(5) };
    public bool Linked => link() is { Api: not "", Key: not "" };

    public static bool GoodApi(string api) =>
        Uri.TryCreate(api, UriKind.Absolute, out var u) && u is { Scheme: "https", Host: "script.google.com" } && u.AbsolutePath.StartsWith("/macros/s/") && u.AbsolutePath.EndsWith("/exec");

    Task<JsonNode?> Call(string fn, params object?[] args) => Ask(Http, fn, args);

    async Task<JsonNode?> Ask(HttpClient http, string fn, params object?[] args)
    {
        var (api, key) = link();
        if (api == "" || key == "") throw new InvalidOperationException("The CRM is not connected yet");
        using var res = await http.PostAsync(api, new StringContent(JsonSerializer.Serialize(new { k = key, fn, args }, Json.Options), Encoding.UTF8, "text/plain"));
        res.EnsureSuccessStatusCode();
        var j = JsonNode.Parse(await res.Content.ReadAsStringAsync());
        if (j?["ok"]?.GetValue<bool>() != true) throw new InvalidOperationException("The CRM said: " + (j?["error"]?.ToString() ?? "no answer"));
        return j["data"];
    }

    /// <summary>The Quo call that is going on now, or the last one.</summary>
    public async Task<CrmCall?> Now() => Read(await Call("callNow"));

    /// <summary>Every number on an open lead, ten digits, with its homes. Google needs most of a minute for it.</summary>
    public async Task<Dictionary<string, List<Lead>>> Book() => (await Ask(Slow, "callBook"))?.Deserialize<Dictionary<string, List<Lead>>>(Json.Options) ?? new();

    /// <summary>The names of the contacts in Quo, each with its numbers.</summary>
    public async Task<Dictionary<string, List<string>>> Names() => (await Ask(Slow, "callNames"))?.Deserialize<Dictionary<string, List<string>>>(Json.Options) ?? new();

    /// <summary>Quo's own list of calls since then.</summary>
    public async Task<List<QuoCall>> Log(DateTimeOffset since) => (await Call("callLog", since.ToUnixTimeMilliseconds()))?.Deserialize<List<QuoCall>>(Json.Options) ?? new();

    /// <summary>The follow-up note. Null when nothing was written since the mark.</summary>
    public async Task<NoteFeed?> Notes(string mark) => (await Ask(Slow, "notes", mark))?.Deserialize<NoteFeed>(Json.Options) is { Rows: not null } f ? f : null;

    /// <summary>The newest 6 texts and calls with this number, the oldest first.</summary>
    public async Task<List<ChatItem>> Chat(string phone) => (await Call("quoChat", phone))?.Deserialize<List<ChatItem>>(Json.Options) ?? [];

    /// <summary>The Quo numbers that can text.</summary>
    public async Task<string> TextLine() => (await Call("textSetup"))?["lines"]?.AsArray().FirstOrDefault()?["id"]?.ToString() ?? throw new InvalidOperationException("Quo has no number to text from");
    /// <summary>One text to a number that is saved on the lead. The CRM never sends the same text to the same number twice in 10 minutes.</summary>
    public Task Text(string lead, string to, string from, string text) => Call("sendText", lead, new { to, from, text });
    public Task NextDate(string lead, string day) => Call("updateLead", lead, new Dictionary<string, string> { ["Follow Up"] = day });
    public Task Pass(string lead) => Call("updateLead", lead, new Dictionary<string, string> { ["Status"] = "Dead", ["Follow Up"] = "" });
    /// <summary>They wrote, but not about the question, so the lead goes back to No answer. The words are the ones flags.js looks for.</summary>
    public Task Skipped(string lead) => Call("addActivity", lead, "Note", "They did not answer my question", "");

    public static CrmCall? Read(JsonNode? d)
    {
        if (d?["id"]?.ToString() is not { Length: > 0 } id) return null;
        var state = d["state"]?.ToString();
        return new CrmCall(id, state == "live", state == "ended", DateTimeOffset.FromUnixTimeMilliseconds((long)(double)d["at"]!),
            d["phone"]?.ToString() ?? "", d["leads"]?.Deserialize<List<Lead>>(Json.Options) ?? new(), d["leads"] == null, d["others"]?.Deserialize<List<string>>(Json.Options));
    }

    /// <summary>Puts the summary in the CRM, waiting for approval. Sending it again updates it and never makes a second one.</summary>
    public async Task<string> Save(CallRecord c)
    {
        var d = await Call("saveCallSummary", new
        {
            id = c.Id, at = c.StartedAt.ToUnixTimeMilliseconds(), seconds = Math.Round(c.Seconds), phone = c.Phone, leadId = c.LeadId,
            address = string.Join(", ", new[] { c.Address, c.City, c.State }.Where(x => x != "")), name = c.Name, who = c.Who, consent = c.Consent,
            main = c.Main, summary = c.Summary, next = c.Next, label = c.Label, facts = c.Facts.Select(f => f.Text).ToArray(),
            sections = c.Sections, follow = c.Report?.FollowUp ?? "", auto = c.SureLead,
        });
        return d?["status"]?.ToString() ?? "waiting";
    }
}
