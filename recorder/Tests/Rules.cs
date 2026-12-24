using System.Net;
using System.Text;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder.Tests;

static class T
{
    public static int Failed;
    public static void Is(bool ok, string what) { if (!ok) Failed++; Console.WriteLine((ok ? "ok    " : "FAIL  ") + what); }
    public static void Eq<V>(V got, V want, string what) => Is(EqualityComparer<V>.Default.Equals(got, want), Equals(got, want) ? what : $"{what}: got <{got}>, wanted <{want}>");
}

/// <summary>A pretend call on a pretend clock.</summary>
sealed class Sim
{
    public readonly Session S = new();
    public readonly List<string> Log = new();
    public DateTimeOffset Now = new(2026, 12, 23, 12, 0, 0, TimeSpan.Zero);
    public Sim()
    {
        S.StartRecording += () => Log.Add("start");
        S.StopRecording += w => Log.Add("stop");
        S.NotRecorded += w => Log.Add("none");
    }
    public Sim Run(double seconds, bool mic, bool them = false)
    {
        for (var i = 0; i < seconds * 5; i++) { Now = Now.AddSeconds(0.2); S.Tick(Now, mic, them); }
        return this;
    }
    public Sim Crm(string state, string phone, string lead = "", string id = "AC1")
    {
        S.Know(new CrmCall(id, state == "live", state == "ended", Now, phone, lead == "" ? new() : [new Lead { Id = "1", State = lead, Address = "1 Test St" }]));
        return this;
    }
    public string Did => string.Join(" ", Log);
}

static class Rules
{
    public static async Task<int> Run()
    {
        Sessions();
        Consents();
        Files();
        Numbers();
        Sources();
        await Web();
        return T.Failed;
    }

    static void Sessions()
    {
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(60, true).Run(4, false, true).Run(6, false).Did, "start stop", "a call in Ohio starts and stops by itself");
        T.Eq(new Sim().Run(0.4, true).Run(3, false).Did, "", "a microphone blip is not a call");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "9415550117", "FL").Run(60, true).Did, "", "Florida: nothing is recorded before they agree");
        var s = new Sim().Run(2, true).Crm("ringing", "3135550199").Run(5, true);
        T.Eq(s.S.Phase, Phase.Asking, "a Michigan number waits");
        T.Is(s.S.Why.Contains("Michigan"), "and says why");
        s.S.Agreed(); s.Run(30, true).Run(6, false);
        T.Eq(s.Did, "start stop", "it records after They said yes");
        T.Eq(s.S.Phase, Phase.Idle, "and is ready for the next call");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "FL").Run(9, true).S.Phase, Phase.Asking, "an Ohio number with a Florida home waits");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "9415550117", "OH").Run(9, true).S.Phase, Phase.Asking, "a Florida number with an Ohio home waits");
        T.Eq(new Sim().Run(12, true).S.Phase, Phase.Asking, "nobody knows who is calling: it waits");
        T.Eq(new Sim().Run(12, true).Crm("live", "3305550142", "OH").Run(20, true).Did, "start", "a number that comes in late starts the recording when nobody has to be asked");
        T.Eq(new Sim().Run(12, true).Crm("live", "3135550142", "OH").Run(20, true).Did, "", "a late Michigan number still waits");
        T.Eq(new Sim().Run(12, true).Crm("ended", "3305550142", "OH").Run(1, true).Did, "", "a call that is already over is not recorded");
        T.Is(Consent.Why([], "+442071234567") != null, "outside the US: ask"); T.Is(Consent.Why([], "8005550100") != null, "toll-free: ask"); T.Eq(Consent.Why(["OH"], "8005550100"), null, "toll-free with an Ohio home may start"); T.Eq(Consent.Why([], "+13034997111"), null, "Colorado may start");
        T.Eq(new Sim().Run(12, true).Run(8, false).Did, "none", "a call that ends unanswered leaves nothing");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(90, false).Did, "start", "a muted call goes on while the CRM says it is open");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(90, false).Run(20, true).Crm("ended", "3305550142", "OH").Run(2, false).Did, "start stop", "and stops when the CRM says it ended");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(320, false).Did, "start stop", "but not for ever");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Run(40, false, true).Did, "start", "a muted call goes on while they talk, even without the CRM");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("ended", "3305550142", "OH").Run(4, true).Did, "start", "ended in the CRM, sound still open: waits a moment");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("ended", "3305550142", "OH").Run(7, true).Did, "start stop", "then stops even if Quo keeps the microphone");
        s = new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true);
        s.S.StopByHand(); s.Run(30, true);
        T.Eq(s.Did, "start stop", "after Stop it does not start again on the same call");
        s.Run(3, false).Run(2, true).Crm("ringing", "3305550142", "OH", "AC2").Run(5, true);
        T.Eq(s.Did, "start stop start", "the next call is recorded");
        s = new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(10, true).Crm("ringing", "3305550199", "OH", "AC2").Run(10, true);
        T.Eq(s.Did, "start", "somebody waiting in line does not cut the call");
        s.Run(4, false).Crm("ringing", "3305550199", "OH", "AC2").Run(2, true).Crm("ringing", "3305550199", "OH", "AC2").Run(5, true);
        T.Eq((s.Did, s.S.Phone), ("start stop start", "3305550199"), "the next call never lands in the same recording");
        s = new Sim().Run(9, true); s.S.Refuse(); s.Run(30, true);
        T.Eq(s.Did, "none", "Don't record is final for that call");
        s = new Sim(); s.S.RecordNow(s.Now, false); s.Run(60, false);
        T.Eq(s.Did, "start", "Record now works with no call noticed and waits for Stop");
        s.S.StopByHand(); T.Eq(s.Did, "start stop", "and stops by hand");
        s = new Sim(); s.S.RecordNow(s.Now, false); s.Run(3, false).Run(20, true).Run(7, false);
        T.Eq(s.Did, "start stop", "Record now before a call stops when that call ends");
        s = new Sim(); s.Run(1, true); s.S.Know(new CrmCall("OLD", false, true, s.Now.AddMinutes(-10), "3305550142", [new Lead { State = "OH" }])); s.Run(10, true);
        T.Eq(s.S.Phase, Phase.Asking, "an old call in the CRM is not taken for this one");
        s = new Sim().Run(1, true).Crm("ended", "", ""); T.Eq(s.S.Phase is Phase.Looking or Phase.Recording, true, "an end without a number does no harm");
    }

    static void Consents()
    {
        T.Eq(Consent.Why(["OH"], "+1 (330) 555-0142"), null, "Ohio may start");
        T.Is(Consent.Why(["OH", "PA"], "3305550142") != null, "one of several homes in Pennsylvania: ask");
        T.Is(Consent.Why([], "") != null, "unknown: ask");
        T.Eq(Consent.Why([], "2165550100"), null, "Cleveland number without a lead may start");
        foreach (var a in new[] { "213", "305", "312", "410", "617", "603", "570", "206", "203", "302", "313", "702", "503", "406" }) T.Is(Consent.Why([], a + "5550100") != null, a + " asks first");
        T.Eq(Consent.Pretty("+13305550142"), "(330) 555-0142", "phone looks right");
    }

    static void Files()
    {
        var dir = Directory.CreateTempSubdirectory("rec").FullName;
        var f = Path.Combine(dir, "a.wav");
        using (var w = new SideWriter(f))
        {
            var tone = Enumerable.Range(0, 1600).Select(i => (short)(Math.Sin(i * 0.2) * 9000)).ToArray();
            w.Write(tone, 0.1); w.Write(tone, 0.2);
            w.Write(tone, 3.0);
            T.Eq(Math.Round(w.Seconds, 2), 3.0, "a silent gap is filled so both sides stay in step");
            for (var i = 1; i <= 50; i++) w.Write(tone, 3.0 + i * 0.1 + (i % 2) * 0.03);
            T.Eq(Math.Round(w.Seconds, 1), 8.0, "small delays do not add silence");
        }
        var bytes = File.ReadAllBytes(f);
        T.Eq(BitConverter.ToInt32(bytes, 24), 16000, "16 kHz"); T.Eq((int)BitConverter.ToInt16(bytes, 34), 16, "16 bit"); T.Eq(BitConverter.ToInt32(bytes, 40), bytes.Length - 44, "header has the right size");
        /* As after a power cut: old header, odd number of bytes. */
        var cut = bytes[..(bytes.Length - 3001)]; BitConverter.GetBytes(0).CopyTo(cut, 40); File.WriteAllBytes(f, cut);
        T.Is(Wav.Repair(f) > 7.8, "a recording that was cut off is repaired");
        T.Is(Wav.Read(f).Length > 7.8 * 16000, "and can be read");
        var b = Path.Combine(dir, "b.wav"); Wav.Write(b, Enumerable.Range(0, 32000).Select(i => 0.5f).ToArray());
        var j = Path.Combine(dir, "j.wav"); Wav.Join(f, b, j);
        T.Eq((int)BitConverter.ToInt16(File.ReadAllBytes(j), 22), 2, "both sides are two channels in one file");
        T.Is(Math.Abs(Wav.Read(j, 1)[100] - 0.5) < 0.01 && Wav.Read(j, 1)[40000] == 0, "them is on the right side, silence after the shorter one");
        T.Eq(Wav.Peaks(j, 1, 10)[0], 71, "sound line heights");
        var d = new Downsampler();
        double Level(double hz) { var x = Enumerable.Range(0, 48000).Select(i => (float)(0.5 * Math.Sin(2 * Math.PI * hz * i / 48000))).ToArray(); var o = new Downsampler().Process(x); return Math.Sqrt(o.Skip(1000).Average(v => (double)v * v)) / 32767; }
        T.Is(Math.Abs(Level(1000) - 0.354) < 0.01, "voice passes the 48 to 16 kHz step"); T.Is(Level(12000) < 0.004, "high noise does not fold back");
        T.Eq(d.Process(new float[480]).Length, 160, "a third of the samples");

        var store = new Store(Path.Combine(dir, "calls"));
        var c = store.New("Quo"); var c2 = store.New("Quo");
        T.Is(c.Id != c2.Id, "two calls in one second do not mix");
        store.Update(c.Id, x => { x.Address = "123 Sample Ave"; x.Lines.Add(new Line { Who = "you", Text = "Hi" }); });
        var again = new Store(Path.Combine(dir, "calls"));
        T.Eq(again.Get(c.Id)?.Address, "123 Sample Ave", "calls are there after a restart"); T.Eq(again.Get(c.Id)?.Status, "recording", "and an unfinished one is known");
        store.Delete(c2.Id); T.Is(!Directory.Exists(store.PathOf(c2.Id)), "delete removes the folder");
        Directory.Delete(dir, true);
    }

    static void Numbers()
    {
        bool Has(string t, double n) => Grounding.Numbers(t).Contains(n);
        foreach (var (t, n) in new (string, double)[] { ("He wants $89,900", 89900), ("eighty nine thousand nine hundred", 89900), ("around 89.5k", 89500), ("a hundred and twenty thousand", 120000), ("one hundred twenty", 120),
            ("built in nineteen fifty four", 1954), ("in twenty twenty one", 2021), ("two million", 2e6), ("eighty nine nine", 89900), ("ninety five", 95), ("the 3rd", 3), ("sixty days", 60) })
            T.Is(Has(t, n), $"'{t}' is {n}");
        var said = Grounding.Numbers("He wants eighty nine thousand nine hundred. The roof was done in 2021. It's a three bed. I have two offers.");
        T.Is(Grounding.Said("Asking $89,900", said), "a price said in words may be written in digits");
        T.Is(!Grounding.Said("He would take $85,000", said), "a price nobody said is refused");
        T.Is(Grounding.Said("One other offer", said) && Grounding.Said("3 bedrooms, 2 offers", said), "small numbers");
        T.Is(!Grounding.Said("5 bedrooms", said), "wrong bedrooms are refused");
        T.Eq(Grounding.Keep("The seller wants $89,900. He owes $40,000 on it. The roof is from 2021.", said), "The seller wants $89,900. The roof is from 2021.", "only the bad sentence is dropped");
        T.Eq(Grounding.Keep("Seller wants at least $125k and owes $40k.", Grounding.Numbers("at least a hundred and twenty five thousand for it. I still owe about forty thousand")), "Seller wants at least $125k and owes $40k.", "$125k is the same as a hundred and twenty five thousand");
        T.Is(!Grounding.Said("Rent is $1,200", Grounding.Numbers("it needs 12 windows")), "12 is not 1,200");
        T.Is(!Grounding.Said("Needs $50 repairs", Grounding.Numbers("about 50,000")), "$50 is not 50,000");
    }

    static void Sources()
    {
        var lines = new List<Line>
        {
            new() { T = 1, Who = "you", Text = "How old is the roof?" }, new() { T = 4, Who = "them", Text = "It was replaced in 2021." },
            new() { T = 9, Who = "you", Text = "Anything not working?" }, new() { T = 12, Who = "them", Text = "Yeah, the furnace is broken. My name is Pat by the way." },
        };
        T.Eq(Grounding.Source("Roof replaced in 2021", lines, 1)?.T, 4, "fact points to its line");
        T.Eq(Grounding.Source("Furnace not working", lines, 0)?.T, 12, "a wrong line number is put right");
        T.Eq(Grounding.Source("Seller is getting divorced", lines, 3), null, "a made-up fact is dropped");
        T.Eq(Grounding.Source("Roof replaced in 2019", lines, 1), null, "a fact with a wrong year is dropped");
        var c = new CallRecord { Lines = lines };
        Summarizer.Apply(c, new Summarizer.Raw { Name = "Pat", Role = "agent", Address = "55 Nowhere St", Main = "Roof is new but the furnace is broken and more words", Summary = "The roof is from 2021. They want $70,000.", Label = "none", Next = "Call back in 3 days.", Facts = [new() { Fact = "Roof replaced in 2021.", Line = 2 }, new() { Fact = "Asking $70,000", Line = 2 }] });
        T.Eq((c.Name, c.Address, c.Summary, c.Next, c.Label, c.Facts.Count), ("Pat", "", "The roof is from 2021.", "", "", 1), "the summary keeps only what was said");
        T.Eq(c.Main.Split(' ').Length, 9, "main point has at most 9 words");
        c = new CallRecord { Lines = lines }; Summarizer.Apply(c, new Summarizer.Raw { Name = "David", Summary = "David has a new roof. The furnace is broken.", Facts = [new() { Fact = "The furnace is broken. line 4", Line = 4 }, new() { Fact = "David has a broken furnace", Line = 4 }] });
        T.Eq((c.Name, c.Summary, string.Join(",", c.Facts.Select(f => f.Text))), ("", "The furnace is broken.", "The furnace is broken"), "a name nobody said takes its sentence with it");
        List<Line> promise = [new() { T = 1, Who = "you", Text = "I'll email you a cash offer today." }, new() { T = 5, Who = "them", Text = "Sounds good. I will take it to him tonight." }];
        c = new CallRecord { Lines = promise, Name = "Pat Example" }; Summarizer.Apply(c, new Summarizer.Raw { Next = "Send the contract to Pat tonight." }); T.Eq(c.Next, "I'll email you a cash offer today.", "a next step nobody talked about makes way for what you promised");
        Summarizer.Apply(c, new Summarizer.Raw { Next = "Email Pat a cash offer today." }); T.Eq(c.Next, "Email Pat a cash offer today.", "one that was promised stays");
        List<Line> work = [new() { T = 1, Who = "you", Text = "Does it need any work?" }, new() { T = 5, Who = "them", Text = "The kitchen is old. I want 125,000." }];
        c = new CallRecord { Lines = work }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Seller wants $125k; no work needed yet" }); T.Eq(c.Main, "Seller wants $125k", "a no that nobody said is dropped");
        c = new CallRecord { Lines = [work[0], new() { T = 5, Who = "them", Text = "No, nothing." }] }; Summarizer.Apply(c, new Summarizer.Raw { Main = "No work needed" }); T.Eq(c.Main, "No work needed", "a no that was said stays");
        List<Line> deal = [new() { T = 1, Who = "them", Text = "It is available. The tenant is moving out in January." }, new() { T = 5, Who = "you", Text = "Alright. I'll email you a cash offer today." }, new() { T = 9, Who = "them", Text = "Sounds good." }];
        c = new CallRecord { Lines = deal }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Agent confirms availability and offers cash deal today", Facts = [new() { Fact = "The tenant is moving out in January", Line = 1 }] });
        T.Eq((c.Main, c.Next), ("The tenant is moving out in January", "I'll email you a cash offer today."), "your own offer is not put in their mouth, and your promise is the next step");
        c = new CallRecord { Lines = deal }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Tenant moving out in January" }); T.Eq(c.Main, "Tenant moving out in January", "what they said stays the headline");
        c = new CallRecord { Lines = lines, Name = "Chris Lead", Address = "1 Test St" }; Summarizer.Apply(c, new Summarizer.Raw { Name = "Pat", Address = "2 Other St" });
        T.Eq((c.Name, c.Address), ("Chris Lead", "1 Test St"), "what the CRM lead says stays");
        var merged = Transcriber.Merge([new Line { T = 4.2, End = 6, Who = "you", Text = "it was replaced in 2021" }, new Line { T = 20, End = 21, Who = "you", Text = "Okay great thanks" }], [new Line { T = 4, End = 6, Who = "them", Text = lines[1].Text }]);
        T.Eq(Transcriber.Merge([new Line { T = 4.2, End = 6, Who = "you", Text = "The roof was replaced in two thousand twenty one, so it is good" }, new Line { T = 4.5, End = 6, Who = "you", Text = "Okay, and who did the roof?" }], [new Line { T = 4, End = 6, Who = "them", Text = "The roof was replaced in 2021, so it is good." }]).Count, 2, "also when a number is written another way, but a real question stays");
        T.Eq(string.Join("|", merged.Select(l => l.Who)), "them|you", "speaker sound on your side is not written twice");
    }

    sealed class Host : Api.IHost
    {
        public string Did = "";
        public object Status() => new { app = "test" };
        public void Pair(string api, string key) => Did += "pair ";
        public void Expect(string phone, Lead lead) => Did += "expect:" + lead.State + " ";
        public void RecordNow() => Did += "record "; public void StopNow() => Did += "stop "; public void ShowFile(string p) => Did += "show "; public void SetUpSummaries() => Did += "ollama ";
        public bool Busy(string id) => false;
    }

    static async Task Web()
    {
        var dir = Directory.CreateTempSubdirectory("web").FullName;
        var store = new Store(dir);
        var id = store.New("Quo").Id;
        store.Update(id, c => { c.Status = "done"; c.Summary = "Old"; });
        Wav.Write(store.You(id), new float[16000]); Wav.Write(store.Them(id), new float[16000]); Wav.Join(store.You(id), store.Them(id), store.Both(id));
        var host = new Host();
        var crm = new Crm(() => ("", ""));
        var api = new Api(store, new Pipeline(store, crm, () => new Summarizer("x"), dir), host);
        using var stop = new CancellationTokenSource();
        const string page = "https://crm.example";
        var srv = new LocalServer(0, "secret", [page], api.Handle);
        srv.Start(stop.Token);
        using var http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{srv.Port}/") };
        async Task<HttpResponseMessage> Ask(HttpMethod m, string path, string? token = "secret", string? origin = page, string? body = null, string? hostName = null, string? range = null)
        {
            var r = new HttpRequestMessage(m, path);
            if (token != null) r.Headers.Add("X-Token", token);
            if (origin != null) r.Headers.Add("Origin", origin);
            if (hostName != null) r.Headers.Host = hostName;
            if (range != null) r.Headers.TryAddWithoutValidation("Range", range);
            if (body != null) r.Content = new StringContent(body, Encoding.UTF8, "application/json");
            return await http.SendAsync(r);
        }
        var ok = await Ask(HttpMethod.Get, "calls");
        T.Eq(ok.StatusCode, HttpStatusCode.OK, "the CRM page can read the calls"); T.Eq(ok.Headers.GetValues("Access-Control-Allow-Origin").Single(), page, "and the browser lets it");
        T.Eq((await Ask(HttpMethod.Get, "calls", token: "wrong")).StatusCode, HttpStatusCode.Unauthorized, "a wrong token is refused");
        T.Eq((await Ask(HttpMethod.Get, "calls", token: null)).StatusCode, HttpStatusCode.Unauthorized, "no token is refused");
        T.Eq((await Ask(HttpMethod.Get, "calls", origin: "https://evil.example")).StatusCode, HttpStatusCode.Forbidden, "another website is refused");
        T.Eq((await Ask(HttpMethod.Get, "calls", hostName: "evil.example")).StatusCode, HttpStatusCode.Forbidden, "a renamed address is refused");
        T.Eq((await Ask(HttpMethod.Options, "calls", token: null)).StatusCode, HttpStatusCode.NoContent, "the browser's question before a request is answered");
        var part = await Ask(HttpMethod.Get, $"calls/{id}/audio?t=secret", token: null, range: "bytes=44-143");
        T.Eq((part.StatusCode, (await part.Content.ReadAsByteArrayAsync()).Length), (HttpStatusCode.PartialContent, 100), "the player can jump inside a recording");
        T.Eq((await Ask(HttpMethod.Get, "calls/..%2f..%2fsecret/audio")).StatusCode, HttpStatusCode.NotFound, "no other file can be read");
        var edited = JsonNode.Parse(await (await Ask(HttpMethod.Post, "calls/" + id, body: """{"summary":"New é","address":"9 Oak St","label":"hot","status":"hacked"}""")).Content.ReadAsStringAsync())!;
        T.Eq((edited["summary"]!.ToString(), edited["address"]!.ToString(), edited["label"]!.ToString(), edited["status"]!.ToString(), (bool)edited["crmPending"]!), ("New é", "9 Oak St", "hot", "done", true), "edits are saved and sent on");
        T.Eq((await Ask(HttpMethod.Post, "pair", body: """{"api":"https://evil.example/exec","key":"k"}""")).StatusCode, HttpStatusCode.BadRequest, "summaries only ever go to a Google script address");
        await Ask(HttpMethod.Post, "pair", body: """{"api":"https://script.google.com/macros/s/abc/exec","key":"k"}"""); await Ask(HttpMethod.Post, "expect", body: """{"phone":"3305550142","state":"OH"}""");
        T.Eq(host.Did, "pair expect:OH ", "connecting and Call agent reach the recorder");
        T.Eq((await Ask(HttpMethod.Post, $"calls/{id}/delete")).StatusCode, HttpStatusCode.OK, "delete"); T.Eq(store.All().Count, 0, "is done");
        stop.Cancel();
        T.Is(Crm.Read(JsonNode.Parse("""{"id":"AC1","state":"ended","at":1798000000000,"phone":"+13305550142","leads":[{"id":"7","address":"1 A St","city":"Akron","state":"OH","name":"Pat"}]}""")) is { Ended: true, Leads: [{ State: "OH" }] }, "the CRM's answer about a call is understood");
        T.Is(Crm.Read(JsonNode.Parse("""{"state":"idle","at":0}""")) == null, "no call is no call");
    }
}
