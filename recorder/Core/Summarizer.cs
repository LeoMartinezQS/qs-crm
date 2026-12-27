using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder;

/// <summary>Writes the short summary with Ollama on this computer. Everything it returns is checked against the transcript.</summary>
public sealed partial class Summarizer(string model, string server = "http://127.0.0.1:11434")
{
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(20) };

    public sealed class Raw
    {
        public string Name { get; set; } = "";
        public string Role { get; set; } = "";
        public string Address { get; set; } = "";
        public string City { get; set; } = "";
        public string Main { get; set; } = "";
        public string Summary { get; set; } = "";
        public string Next { get; set; } = "";
        public string Label { get; set; } = "";
        public List<RawFact> Facts { get; set; } = new();
    }
    public sealed class RawFact { public string Fact { get; set; } = ""; public int Line { get; set; } }

    const string Rules = """
        You write short notes about a phone call for a real estate investor. The investor is YOU in the transcript. THEM is the other person, a listing agent or a home owner.
        Use only what was said. Never guess. If something was not said, leave that field as an empty string.
        name: the first name, or full name, of THEM, only if it was said.
        role: "seller" only if THEM owns the home and says so. "agent" if THEM is a real estate agent, or talks about the owner as "he", "she", "they" or "the seller". Otherwise "".
        address: the house number and street of the home, if YOU or THEM said it. city: if YOU or THEM said it.
        main: the most useful thing THEM said about the home or the price, in 9 words or fewer. If there is an offer to buy, it comes from YOU, never from THEM.
        summary: 2 to 3 short, plain sentences about what THEM said: the price, the condition, why they are selling, other offers and if they were refused, timing. Do not describe the call itself.
        next: what YOU promised to do, or what THEM asked YOU to do, in one short sentence, with the day or month if it was said. Use the words from the transcript. If nothing was promised or asked, "".
        label: "hot" if THEM wants to sell soon or asked for an offer, "followup" if there is a reason to call or write again later, otherwise "none".
        facts: up to 6 short facts THEM said that matter for buying the home. line is the number of the transcript line that says it.
        Copy prices, numbers and dates exactly as they were said. Write prices with digits. Keep words like "not", "before", "after" and "at least", because they change the meaning.
        """;

    const string OneSide = """
        You write short notes for a real estate investor about a phone call. Only the investor, YOU, was recorded. What the other person said is missing.
        Use only what YOU said. Never guess what the other person answered. If something was not said, leave that field as an empty string.
        name: the name YOU used for the other person, only if it was said. role: always "".
        address: the house number and street of the home, if it was said. city: if it was said.
        main: the most useful thing YOU said about the home or the price, in 9 words or fewer. Never a question.
        summary: 1 to 3 short, plain sentences about what YOU said: the home, the price, an offer, the condition, timing. Start with "You". A question is not a fact: write "You asked about the roof", not that something is wrong with the roof.
        next: what YOU promised to do, in one short sentence, with the day or month if it was said. Use the words from the transcript. If nothing was promised, "".
        label: "followup" if YOU promised to call or write again, otherwise "none".
        facts: up to 6 short facts that YOU said or repeated as true about the home or the deal. Leave out questions. line is the number of the transcript line that says it.
        Copy prices, numbers and dates exactly as they were said. Write prices with digits. Keep words like "not", "before", "after" and "at least", because they change the meaning.
        """;

    /// <summary>Only your side was recorded.</summary>
    internal static bool Alone(List<Line> lines) => lines.TrueForAll(l => l.Who == "you");

    static JsonNode Schema()
    {
        JsonObject S() => new() { ["type"] = "string" };
        JsonObject Pick(params string[] v) => new() { ["type"] = "string", ["enum"] = new JsonArray(v.Select(x => (JsonNode)x!).ToArray()) };
        return new JsonObject
        {
            ["type"] = "object",
            ["properties"] = new JsonObject
            {
                ["facts"] = new JsonObject
                {
                    ["type"] = "array", ["maxItems"] = 6,
                    ["items"] = new JsonObject { ["type"] = "object", ["properties"] = new JsonObject { ["fact"] = S(), ["line"] = new JsonObject { ["type"] = "integer" } }, ["required"] = new JsonArray("fact", "line") },
                },
                ["name"] = S(), ["role"] = Pick("agent", "seller", ""), ["address"] = S(), ["city"] = S(),
                ["summary"] = S(), ["main"] = S(), ["next"] = S(), ["label"] = Pick("hot", "followup", "none"),
            },
            ["required"] = new JsonArray("facts", "name", "role", "address", "city", "summary", "main", "next", "label"),
        };
    }

    /* Some models write "line 4" behind the fact as well. */
    [System.Text.RegularExpressions.GeneratedRegex(@"\s*[\(\[]?line \d+[\)\]]?\.?$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)]
    private static partial System.Text.RegularExpressions.Regex LineNumber();

    [System.Text.RegularExpressions.GeneratedRegex(@"\bI(?:'ll| will) (?:also |just |then )?(?:e-?mail|send|call|text|get back|follow up|check|come|stop by|talk to|ask|write)\b[^.?!]*[.!]?", System.Text.RegularExpressions.RegexOptions.IgnoreCase)]
    private static partial System.Text.RegularExpressions.Regex Promised();

    /// <summary>The last thing you promised, word for word, for when the model left the next step empty.</summary>
    static string Promise(List<Line> lines) => lines.Where(l => l.Who == "you").Select(l => Promised().Match(l.Text)).LastOrDefault(m => m.Success && m.Length < 160)?.Value.Trim() ?? "";

    /// <summary>What to tell the model about the other person before it reads.</summary>
    public static string Known(CallRecord c) => c.Who == "" && c.Name == "" ? "" : $"THEM is {(c.Name == "" ? "" : c.Name + (c.Who == "" ? "" : ", "))}{c.Who switch { "agent" => "the listing agent. The owner is somebody else", "seller" => "the owner of the home", _ => "" }}.";

    public static string Script(List<Line> lines) =>
        string.Join("\n", lines.Select((l, i) => $"{i + 1}. {(l.Who == "you" ? "YOU" : "THEM")}: {l.Text}"));

    /// <summary>Null = Ollama is not running or not installed. False = the model still has to be downloaded.</summary>
    public async Task<bool?> Ready()
    {
        try
        {
            using var c = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            var j = await Http.GetFromJsonAsync<JsonObject>(server + "/api/tags", c.Token);
            return j?["models"]?.AsArray().Any(m => m?["name"]?.ToString() is { } n && (n == model || n == model + ":latest")) == true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { return null; }
    }

    public async Task Pull(Action<int> progress, CancellationToken stop = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, server + "/api/pull") { Content = JsonContent.Create(new { model }) };
        using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, stop);
        res.EnsureSuccessStatusCode();
        using var r = new StreamReader(await res.Content.ReadAsStreamAsync(stop));
        while (await r.ReadLineAsync(stop) is { } l)
        {
            if (l == "") continue;
            var j = JsonNode.Parse(l)!;
            if (j["error"] != null) throw new InvalidOperationException(j["error"]!.ToString());
            if (j["total"] is { } t && j["completed"] is { } d && (double)t > 0) progress((int)(100 * (double)d / (double)t));
        }
    }

    /// <param name="known">What the CRM already knows, for example "THEM is Pat, the listing agent."</param>
    public Task<Raw> Ask(List<Line> lines, string known = "", CancellationToken stop = default) => Chat<Raw>(Alone(lines) ? OneSide : Rules, Schema(), lines, known, stop);

    public const string Machine = "No person answered. It was a recorded message or a phone menu.";

    const string WhoSpoke = """
        You read what was heard on the other end of a phone call, marked THEM. Decide if a live person talked there.
        "machine": everything from THEM is a phone menu, an automated listing line, a voicemail greeting or another recorded message. It says things like "press 1", "enter the house number" or "leave a message", and it does not really answer what YOU say.
        A voicemail greeting is a "machine" too, although it is a person's own voice, with a name and "I" in it: "Hi, this is Sam, I can't come to the phone, leave me a message and I'll call you back." What YOU say after it is the message YOU leave, not a conversation.
        "person": at any moment a live person talked, answered YOU or asked YOU something in conversation. Also when a menu or a recording came first.
        If you are not sure, "person".
        """;

    [System.Text.RegularExpressions.GeneratedRegex(@"\b(press|enter|dial|pound|star key|options?|menu|mailbox|voice ?mail|tone|beep|leave (?:a|me a|us a|your)\b.{0,40}\b(?:message|number)|record(?:ed|ing)|automated|extension|please hold|not available|unavailable|(?:thank you|thanks) for calling|you(?:'ve| have) reached|house number|street number|active listing)\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase)]
    private static partial System.Text.RegularExpressions.Regex MachineWords();

    /// <summary>Their side has words a phone menu or a voicemail uses. People use them too, so this only decides if the model is asked.</summary>
    public static bool MaybeMachine(List<Line> lines) => lines.Any(l => l.Who == "them" && MachineWords().IsMatch(l.Text));

    [System.Text.RegularExpressions.GeneratedRegex(@"\b(?:(?:after|at) the (?:tone|beep)|leave (?:me |us )?(?:a |your )(?:\w+ ){0,3}(?:message|number)|(?:can't|cannot|can not|unable to) (?:come|get) to the phone)\b(?![^.!]*\?)", System.Text.RegularExpressions.RegexOptions.IgnoreCase)]
    private static partial System.Text.RegularExpressions.Regex Greeting();

    /// <summary>A greeting such as "leave a message after the tone", and nothing from their side once you started to talk: a voicemail. The model often takes a greeting for a person, because it is a person's voice.</summary>
    public static bool Voicemail(List<Line> lines)
    {
        var last = lines.FindLastIndex(l => l.Who == "them" && Greeting().IsMatch(l.Text));
        var you = last < 0 ? -1 : lines.FindIndex(last, l => l.Who == "you");
        /* You can say "Hello?" into a greeting. With more than that before it, it was a conversation. */
        return last >= 0 && lines.Take(last).Where(l => l.Who == "you").Sum(l => l.Text.Split(' ').Length) < 4 && (you < 0 || !lines.Skip(you).Any(l => l.Who == "them"));
    }

    public sealed class RawSpoke { public string Them { get; set; } = ""; }

    /// <summary>True when nobody was reached: a phone menu, a voicemail or another recorded message. It has no outcome and no motivation, so nothing may be written about it.</summary>
    public async Task<bool> NoPerson(List<Line> lines, CancellationToken stop = default)
    {
        if (Voicemail(lines)) return true;
        if (!MaybeMachine(lines)) return false;
        var schema = new JsonObject
        {
            ["type"] = "object", ["required"] = new JsonArray("them"),
            ["properties"] = new JsonObject { ["them"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("person", "machine") } },
        };
        return (await Chat<RawSpoke>(WhoSpoke, schema, lines, "", stop)).Them == "machine";
    }

    /// <summary>Takes away what an earlier version wrote about a call where nobody was reached.</summary>
    public static void Blank(CallRecord c)
    {
        c.Summary = c.Main = c.Next = c.Label = "";
        c.Facts = new(); c.Report = null; c.SureLead = false;
        Finish(c);
        c.Error = Machine;
    }

    /// <summary>Gives the memory back right away, about 3 GB. Nothing happens when Ollama is not there or the model is not loaded.</summary>
    public async Task Unload()
    {
        try
        {
            var there = JsonNode.Parse(await Http.GetStringAsync(server + "/api/ps"))?["models"]?.AsArray().Any(m => m?["name"]?.ToString() == model);
            if (there == true) using (await Http.PostAsJsonAsync(server + "/api/generate", new { model, keep_alive = 0 })) { }
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException) { }
    }

    /* A line number that cannot be one, such as 99999999999, is left out later. It must not cost the whole summary. */
    static readonly JsonSerializerOptions Loose = new(Json.Options) { Converters = { new LineNumbers() } };
    sealed class LineNumbers : System.Text.Json.Serialization.JsonConverter<int>
    {
        public override int Read(ref Utf8JsonReader r, Type _, JsonSerializerOptions o)
        {
            if (r.TokenType == JsonTokenType.Number) return r.TryGetInt32(out var n) ? n : 0;
            r.Skip();
            return 0;
        }
        public override void Write(Utf8JsonWriter w, int n, JsonSerializerOptions o) => w.WriteNumberValue(n);
    }

    async Task<R> Chat<R>(string rules, JsonNode schema, List<Line> lines, string known, CancellationToken stop)
    {
        var script = (known == "" ? "" : known + "\n\n") + Script(lines);
        /* About 4 letters a token, plus room for the rules and the answer. */
        var ctx = Math.Clamp((script.Length / 3 + 2500) / 2048 * 2048 + 2048, 4096, 32768);
        var body = new
        {
            model, stream = false, think = false, format = schema, keep_alive = "2m",
            options = new { temperature = 0, num_ctx = ctx, num_predict = 900, seed = 1 },
            messages = new[] { new { role = "system", content = rules }, new { role = "user", content = "Transcript:\n" + script } },
        };
        using var res = await Http.PostAsJsonAsync(server + "/api/chat", body, stop);
        var text = await res.Content.ReadAsStringAsync(stop);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException("Ollama said: " + text[..Math.Min(200, text.Length)]);
        var answer = JsonNode.Parse(text)?["message"]?["content"]?.ToString() ?? "";
        return JsonSerializer.Deserialize<R>(answer, Loose) ?? throw new InvalidOperationException("Ollama gave an empty answer");
    }

    /// <summary>A call with nothing to sum up (a recorded message, small talk) says so. No blank summary goes to the CRM.</summary>
    public static void Finish(CallRecord c)
    {
        c.Status = "done";
        c.Error = c.Summary == "" ? "Nothing to sum up on this call." : "";
        /* One that is already there is updated, also when it became blank. */
        c.CrmPending = c.Crm == "waiting" || c.Crm == "" && c.Summary != "";
    }

    /// <summary>Puts the checked answer on the call. What the CRM lead already says about the person and the home wins.</summary>
    public static void Apply(CallRecord c, Raw r)
    {
        var all = string.Join("\n", c.Lines.Select(l => l.Text));
        var said = Grounding.Numbers(string.Join(" . ", c.Lines.Select(l => l.Text)));
        /* A name nobody said takes its sentence with it. */
        var wrong = string.IsNullOrWhiteSpace(r.Name) || Grounding.NameSaid(r.Name, all) || c.Name.Contains(r.Name.Trim(), StringComparison.OrdinalIgnoreCase) ? null : r.Name.Trim();
        string Clean(string? s) => Grounding.Keep((s ?? "").Replace('\u2014', ',').Replace('\u2013', '-'), said, wrong);
        c.Facts = (r.Facts ?? new()).Where(f => !string.IsNullOrWhiteSpace(f?.Fact))
            .Select(f => (Text: LineNumber().Replace(f.Fact.Trim(), "").TrimEnd('.', ' '), f.Line))
            .Select(f => (f.Text, From: wrong != null && f.Text.Contains(wrong) ? null : Grounding.Source(f.Text, c.Lines, f.Line - 1)))
            /* On your side alone a question must not turn into a fact. */
            .Where(f => f.From != null && !(Alone(c.Lines) && f.From.Text.TrimEnd().EndsWith('?'))).DistinctBy(f => f.Text.ToLowerInvariant()).Take(6)
            .Select(f => new Fact { Text = f.Text, T = f.From!.T }).OrderBy(f => f.T).ToList();
        c.Summary = Clean(r.Summary);
        c.Next = Clean(r.Next);
        /* An agent can start about one house and go on about another. Then a person has to look. */
        string House(string a) => Grounding.Meaning(a).FirstOrDefault(w => w.All(char.IsAsciiDigit)) ?? "";
        c.SureLead = c.LeadId != "" && (House(r.Address ?? "") is not { Length: > 0 } h || !Grounding.Said(h, said) || h == House(c.Address));
        /* A next step with words nobody used ("send the contract") was made up. */
        if (c.Next != "" && Grounding.Source(c.Next, c.Lines, -1, 0.6, c.Name) == null) c.Next = "";
        /* "I will take it to him tonight" when they said it: that is their step, not yours. */
        if (c.Next != "" && Grounding.TheirPromise(c.Next, c.Lines)) c.Next = "";
        if (c.Next == "") c.Next = Promise(c.Lines);
        /* "Seller wants $125k; no work needed" keeps only the part somebody said. */
        var main = string.Join("; ", Clean(r.Main).Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Where(m => Grounding.Denied(m, c.Lines))).TrimEnd('.');
        /* "Agent offers a cash deal" when it was you who offered it. */
        if (!Alone(c.Lines) && Grounding.OnlyYou(main, c.Lines)) main = "";
        if (main == "" && c.Facts.Count > 0) main = (c.Facts.FirstOrDefault(f => f.Text.Contains('$')) ?? c.Facts[0]).Text;
        c.Main = string.Join(" ", main.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(9));
        c.Label = r.Label == "followup" || r.Label == "hot" && !Alone(c.Lines) ? r.Label : "";
        if (c.Name == "" && Grounding.NameSaid(r.Name ?? "", all)) c.Name = r.Name!.Trim();
        if (c.Who == "" && !Alone(c.Lines)) c.Who = r.Role is "agent" or "seller" ? r.Role : "";
        if (c.Address == "" && Grounding.Meaning(r.Address ?? "") is { Count: >= 2 } a && a.All(w => w.Length < 3 || all.Contains(w, StringComparison.OrdinalIgnoreCase)) && Grounding.Said(r.Address!, said))
        {
            c.Address = r.Address!.Trim();
            if (c.City == "" && Grounding.NameSaid(r.City ?? "", all)) c.City = r.City!.Trim();
        }
    }
}
