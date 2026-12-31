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
    public readonly Session S;
    public readonly List<string> Log = new();
    public DateTimeOffset Now = new(2026, 12, 23, 12, 0, 0, TimeSpan.Zero);
    public Sim(string agreed = "")
    {
        S = new() { AgreedBefore = p => Consent.Digits(p) == agreed };
        S.StartRecording += () => Log.Add("start");
        S.StopRecording += w => Log.Add("stop");
        S.AddThem += () => Log.Add("them");
        S.DropThem += () => Log.Add("drop");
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
        Steps();
        NewVersions();
        Files();
        Numbers();
        Sources();
        await Web();
        await OffThePhone();
        return T.Failed;
    }

    static void Sessions()
    {
        T.Eq(new Sim().Run(1, true).S.Phase, Phase.Recording, "every call starts within a second");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(60, true).Run(4, false, true).Run(6, false).Did, "start them stop", "Ohio: both sides, start and stop by themselves");
        T.Eq(new Sim().Run(0.4, true).Run(3, false).Did, "", "a microphone blip is not a call");
        T.Eq(new Sim().Run(3, true).Run(8, false).Did, "start stop", "a very short call is kept too");
        var again = new Sim("3135550199").Run(2, true).Crm("ringing", "3135550199").Run(5, true);
        T.Eq((again.Did, again.S.ConsentGiven), ("start them", "agreed"), "Michigan: somebody who agreed before is recorded by itself");
        again.S.Refused(); again.Run(20, true);
        T.Eq((again.Did, again.S.OnlyYou), ("start them drop", true), "They said no: only your side, for the rest of the call");
        var s = new Sim().Run(2, true).Crm("ringing", "9415550117", "FL").Run(60, true);
        T.Eq((s.Did, s.S.OnlyYou), ("start", true), "Florida: only your side");
        T.Is(s.S.Why.Contains("Florida"), "and says why");
        T.Eq(s.Run(6, false).Did, "start stop", "and it is saved");
        s = new Sim().Run(2, true).Crm("ringing", "3135550199").Run(5, true); s.S.Agreed(); s.Run(30, true);
        T.Eq((s.Did, s.S.ConsentGiven), ("start them", "agreed"), "Michigan: their side is added after They said yes");
        T.Eq(s.Run(6, false).S.Phase, Phase.Idle, "and it is ready for the next call");
        foreach (var (phone, home, what) in new[] { ("3305550142", "FL", "an Ohio number with a Florida home"), ("9415550117", "OH", "a Florida number with an Ohio home"), ("+442071234567", "", "a number outside the US"), ("8005550100", "", "a toll-free number") })
            T.Eq(new Sim().Run(2, true).Crm("ringing", phone, home).Run(9, true).S.OnlyYou, true, what + ": only your side");
        s = new Sim().Run(12, true); T.Eq((s.Did, s.S.OnlyYou), ("start", true), "nobody knows who is calling: only your side");
        T.Eq(s.Crm("live", "3305550142", "OH").Run(5, true).Did, "start them", "a number that comes in late adds their side when nobody has to be asked");
        T.Eq(new Sim().Run(12, true).Crm("ended", "3305550142", "OH").Run(1, true).S.OnlyYou, true, "but not once the call is over");
        s = new Sim().Run(2, true); s.S.Know(new CrmCall("AC1", true, false, s.Now, "3305550142", new(), true)); T.Eq(s.Run(3, true).S.OnlyYou, true, "it waits while the homes are looked up");
        s = new Sim().Run(1, true); s.S.Know("+13305550142", []); T.Eq(s.Run(0.6, true).Did, "start them", "the number from Quo's card: their side starts at once");
        s.S.Know(new CrmCall("AC1", true, false, s.Now, "3305550142", new(), true)); T.Eq(s.Run(3, true).Did, "start them", "and goes on while the CRM looks up the homes");
        T.Eq((s.Crm("live", "3305550142", "PA").Run(3, true).Did, s.S.OnlyYou), ("start them drop", true), "a new home in Pennsylvania takes their side off again");
        s = new Sim().Run(1, true); s.S.Know("+13305550142", [new Lead { Id = "8", State = "PA" }]); T.Eq(s.Run(9, true).Did, "start", "the number from Quo's card with a home in Pennsylvania: only your side");
        s = new Sim().Run(1, true); s.S.Know("+13305550142", [], true); s.Run(1, true); s.S.Know(new CrmCall("AC1", true, false, s.Now, "9415550117", new(), true, ["+19415550117"])); T.Eq((s.S.Phone, s.S.OnlyYou), ("9415550117", true), "Quo says it is somebody else, in Florida: their side stops");
        var book = CardName.Index(new() { ["🔵 QS 12 Sample Ave"] = ["3305550144"], ["Pat"] = ["3305550145"], ["Pat Two"] = ["3305550146", "3305550147"], ["Lee Abroad"] = ["+6512345678"], ["Same Name"] = ["3305550148"], ["same  name!"] = ["3305550149"] });
        T.Eq(CardName.Find(book, ["Operations", "0:05", "QS 12 Sample Ave", "Mute"]), "3305550144", "a contact's name gives the number, also when its sign is a picture");
        foreach (var no in new[] { "Pat", "Pat Two", "Lee Abroad", "Same Name", "QS 12 Sample" }) T.Eq(CardName.Find(book, [no]), "", "not clear who it is: " + no);
        foreach (var (text, want) in new[] { ("(303) 499-7111", "3034997111"), ("Operations  0:05\n\n(330) 555-0142", "3305550142"), ("+1 330 555 0142", "3305550142"), ("+44 207 946 0958", ""), ("+52 330 555 0142", ""), ("+13305550142", "3305550142"), ("Leo Martinez", ""), ("813 Beardsley St", ""), ("0:05", "") })
            T.Eq(string.Join(",", Consent.Numbers(text)), want, "number in \"" + text.Replace("\n", " ") + "\"");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(90, false).Did, "start them", "a muted call goes on while the CRM says it is open");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(90, false).Run(20, true).Crm("ended", "3305550142", "OH").Run(2, false).Did, "start them stop", "and stops when the CRM says it ended");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Crm("live", "3305550142", "OH").Run(1900, false).Did, "start them stop", "but not for ever");
        T.Eq(new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(20, true).Run(40, false, true).Did, "start them", "a muted call goes on while they talk");
        s = new Sim().Run(2, true).Crm("live", "3305550142", "OH").Run(20, true).Crm("ended", "3305550142", "OH").Run(60, true);
        T.Eq((s.Did, s.S.Phase), ("start them stop", Phase.Finished), "a microphone left open after the call does not start another recording");
        T.Eq(s.Crm("live", "2165550100", "OH", "AC2").Run(2, true).Crm("live", "2165550100", "OH", "AC2").Run(5, true).Did, "start them stop start them", "but the next call does");
        s = new Sim().Run(2, true).Crm("ringing", "3305550142", "OH").Run(5, true); s.S.StopByHand(); s.Run(30, true);
        T.Eq(s.Did, "start them stop", "Stop is final for that call");
        s = new Sim(); s.S.RecordNow(s.Now, false); s.Run(60, false);
        T.Eq(s.Did, "start", "Record now works with no call noticed and waits for Stop");
        s.S.StopByHand(); T.Eq(s.Did, "start stop", "and stops by hand");
        s = new Sim(); s.S.RecordNow(s.Now, false); s.Run(3, false).Run(20, true).Run(7, false);
        T.Eq(s.Did, "start stop", "Record now before a call stops when that call ends");
        s = new Sim(); s.Run(1, true); s.S.Know(new CrmCall("OLD", false, true, s.Now.AddMinutes(-10), "3305550142", [new Lead { State = "OH" }])); s.Run(10, true);
        T.Eq(s.S.OnlyYou, true, "an old call in the CRM is not taken for this one");
        s = new Sim().Run(1, true).Crm("ended", "", ""); T.Eq(s.S.Phase, Phase.Recording, "an end without a number does no harm");
    }

    static void History(Store store)
    {
        var t0 = DateTimeOffset.Now.AddHours(-2);
        double Ms(double s) => t0.AddSeconds(s).ToUnixTimeMilliseconds();
        QuoCall Q(string id, double at, double seconds, string phone, bool answered = true) => new() { Id = id, At = Ms(at), Answered = answered ? Ms(at + 5) : 0, Ended = Ms(at + 5 + seconds), Seconds = seconds, Phone = phone, Mine = "+15705550100", Direction = "outgoing" };
        CallRecord Rec(double at, double seconds, string phone, Action<CallRecord>? more = null)
        {
            var c = store.New("Quo", t0.AddSeconds(at));
            return store.Update(c.Id, x => { (x.Seconds, x.Phone, x.Status, x.ThemFrom) = (seconds, phone, "done", 2); more?.Invoke(x); })!;
        }
        var full = Rec(1, 66, "3305550142"); var unknown = Rec(301, 66, ""); var late = Rec(630, 40, "3305550142"); var cut = Rec(901, 30, "3305550142");
        var only = Rec(1201, 66, "9415550117", x => (x.Consent, x.ThemFrom) = (Session.YourSide, -1)); var them = Rec(1501, 66, "3305550142", x => x.ThemFrom = 30); var rang = Rec(1801, 20, "3305550142");
        var quo = new[] { Q("A", 0, 60, "+13305550142"), Q("B", 300, 60, "+13305550199"), Q("C", 600, 60, "+13305550142"), Q("D", 900, 60, "+13305550142"), Q("E", 1200, 60, "+19415550117"), Q("F", 1500, 60, "+13305550142"), Q("G", 1800, 20, "+13305550142", false), Q("H", 2100, 60, "+13305550142"), Q("I", 6000, 60, "+13305550142"), Q("J", 2400, 9, "+13305550142", false), Q("K", 7170, 0, "+13305550142") };
        var lost = CallLog.Match(store, quo, t0.AddSeconds(5000), DateTimeOffset.Now);
        T.Eq(string.Join(" ", new[] { full, unknown, late, cut, only, them, rang }.Select(c => store.Get(c.Id)!.Coverage)), "full full partial partial consent partial noanswer", "full only when both sides cover the whole call");
        var u = store.Get(unknown.Id)!; T.Eq((u.Phone, u.Mine, u.Direction), ("+13305550199", "+15705550100", "outgoing"), "Quo fills in the numbers");
        T.Is(store.Get(late.Id)!.Note.Contains("first 25"), "and it says what is missing: " + store.Get(late.Id)!.Note + " " + store.Get(cut.Id)!.Note + " " + store.Get(them.Id)!.Note);
        T.Eq(string.Join("|", lost.Select(c => c.QuoId + c.Coverage + c.Error.Contains("not open"))), "HnoneTrue|InoneFalse", "calls without a recording are found, with the reason");
        T.Eq(CallLog.Match(store, quo, t0.AddSeconds(5000), DateTimeOffset.Now).Count, 0, "and told once");
        T.Eq(store.All().Count(c => c.QuoId == "J" && c.Coverage == "noanswer"), 1, "a call nobody answered is not a missing one");
        var ghost = Rec(4000, 8, "3305550142"); var fresh = store.New("Quo", DateTimeOffset.Now.AddMinutes(-5));
        store.Update(fresh.Id, x => x.Status = "done");
        T.Eq((CallLog.NeverPlaced(store, quo, DateTimeOffset.Now), store.Get(ghost.Id)!.Note, store.Get(fresh.Id)!.Note), (1, CallLog.Never, ""), "a recorded call that Quo does not know is marked, a fresh one waits");
        T.Eq(CallLog.NeverPlaced(store, quo, DateTimeOffset.Now), 0, "and told once");
        CallLog.Match(store, [Q("Z", 3999, 8, "+13305550142")], t0, DateTimeOffset.Now); T.Eq((store.Get(ghost.Id)!.QuoId, store.Get(ghost.Id)!.Note), ("Z", ""), "when Quo writes it down late, the mark goes");
        var end = Rec(4501, 46, "3305550142"); var told = Rec(4601, 20, "3305550142", x => x.EndTold = true); QuoCall late15 = Q("V", 4500, 57, "+13305550142"), toldBefore = Q("U", 4600, 57, "+13305550142");
        store.Update(end.Id, x => (x.QuoId, x.Checked, x.Note) = ("V", true, "The last 15 seconds are missing."));
        CallLog.Match(store, [late15, toldBefore], t0, DateTimeOffset.Now);
        T.Eq((store.Get(end.Id)!.Coverage, store.Get(told.Id)!.Coverage), ("full", "full"), "Quo writes the end down late: nothing is missing, also on one that was marked before");
        /* They call back during the call: one recording, two calls at Quo. */
        var pair = Rec(5001, 280, "3305550142"); var back = Q("Y", 5053, 230, "+13305550142"); back.Direction = "incoming"; var firstOne = Q("X", 5000, 45, "+13305550142");
        T.Eq(CallLog.Match(store, [firstOne, back], t0, DateTimeOffset.Now).Count, 0, "a call that came during another one is not called missing");
        T.Eq(string.Join(" ", store.All().Where(c => c.QuoId is "X" or "Y").OrderBy(c => c.StartedAt).Select(c => c.QuoId + c.Coverage)), "Xfull Yinside", "it says which recording holds it: " + store.All().First(c => c.QuoId == "Y").Error);
        store.Update(store.All().First(c => c.QuoId == "Y").Id, x => (x.Status, x.Error) = ("missing", "x")); CallLog.Match(store, [firstOne, back], t0, DateTimeOffset.Now);
        T.Eq(store.All().Single(c => c.QuoId == "Y").Coverage, "inside", "one that an older version called missing is put right");
        store.Delete(full.Id); CallLog.Match(store, quo, t0, DateTimeOffset.Now); T.Eq(store.All().Count(c => c.QuoId == "A"), 1, "a deleted one does not come back as missing");
        T.Eq(store.Update(store.New("Quo").Id, x => (x.Status, x.Error) = ("failed", "x"))!.Coverage, "failure", "a failed one stays in the log");
    }

    static void NewVersions()
    {
        static string J(string tag, string url, string digest) => Json.To(new { tag_name = tag, assets = new[] { new { name = "QuickSellCallRecorderSetup.exe", browser_download_url = url, digest } } });
        const string own = "https://github.com/LeoMartinezQS/qs-crm/releases/download/recorder-1.0.20/QuickSellCallRecorderSetup.exe";
        var hash = new string('a', 64);
        bool Refused(string j) { try { Updates.Read(j, new(1, 0, 13)); return false; } catch (InvalidOperationException) { return true; } }
        T.Eq(Updates.Read(J("recorder-1.0.20", own, "sha256:" + hash), new(1, 0, 13)), new NewVersion(new(1, 0, 20), own, hash), "a newer version is found");
        T.Eq(Updates.Read(J("recorder-1.0.20", own, "sha256:" + hash), new(1, 0, 20)), null, "the same version is not");
        T.Eq(Updates.Read(J("recorder-1.0.9", own, "sha256:" + hash), new(1, 0, 13)), null, "nor an older one");
        T.Eq(Updates.Read(J("site-9.9.9", own, "sha256:" + hash), new(1, 0, 13)), null, "nor another kind of release");
        T.Is(Refused(J("recorder-1.0.20", "https://example.com/QuickSellCallRecorderSetup.exe", "sha256:" + hash)), "a file from somewhere else is refused");
        T.Is(Refused(J("recorder-1.0.20", own.Replace("LeoMartinezQS", "Other"), "sha256:" + hash)), "also from another GitHub account");
        T.Is(Refused(J("recorder-1.0.20", own, "")), "and one without a fingerprint");
    }

    static void Steps()
    {
        List<Line> l = [new() { Who = "you", Text = "Alright. I'll email you a cash offer today." }, new() { Who = "them", Text = "Sounds good. I will take it to him tonight. Call me back in May." }];
        string Next(string said) { var c = new CallRecord { Lines = l }; Summarizer.Apply(c, new Summarizer.Raw { Next = said }); return c.Next; }
        T.Eq(Next("I will take it to him tonight."), "I'll email you a cash offer today.", "what they will do is not your next step");
        T.Eq(Next("Call back in May."), "Call back in May.", "what they asked you to do is");
        T.Eq(Next("Email a cash offer today."), "Email a cash offer today.", "and so is what you promised");
    }

    static void Consents()
    {
        T.Is(Consent.Why([], "+14165550100") != null && Consent.Why([], "+18765550100") != null, "Canada and Jamaica share +1 with the US: their side needs a yes");
        var s = new Sim().Run(2, true).Crm("live", "3305550142", "OH").Run(5, true); s.S.Know(new CrmCall("AC1", true, false, s.Now, "3305550142", new(), false, ["+13305550142", "+12135550100"])); s.Run(5, true);
        T.Eq((s.Did, s.S.OnlyYou, s.S.Why.Contains("California")), ("start them drop", true, true), "somebody from California joins: only your side from there");
        ConsentStates();
    }

    static void ConsentStates()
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
        store.Delete(c2.Id); T.Eq((Directory.GetFiles(store.PathOf(c2.Id)).Length, store.Get(c2.Id)!.Coverage), (1, "deleted"), "delete removes the sound, the log line stays"); History(store);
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
        SellerCalls();
        CallBack();
        foreach (var (lead, house, sure) in new[] { ("7", "", true), ("7", "123 Sample Ave", true), ("7", "45 Maple Drive", false), ("", "", false) })
        {
            c = new CallRecord { LeadId = lead, Address = "123 Sample Ave", Lines = [new() { Who = "them", Text = "It is 45 Maple Drive, and I also have 123 Sample Avenue." }] };
            Summarizer.Apply(c, new Summarizer.Raw { Address = house }); T.Eq(c.SureLead, sure, $"lead \"{lead}\", house \"{house}\": {(sure ? "goes on the lead by itself" : "waits")}");
        }
        c = new CallRecord(); Summarizer.Finish(c); T.Eq((c.Status, c.CrmPending, c.Error != ""), ("done", false, true), "a blank summary is not sent to the CRM");
        c = new CallRecord { Summary = "The roof is new." }; Summarizer.Finish(c); T.Eq((c.Status, c.CrmPending, c.Error), ("done", true, ""), "a summary with words is");
        c = new CallRecord { Summary = "They are not selling.", Main = "Not selling", Label = "followup", Report = new() { Outcome = "Not Interested" }, Crm = "waiting", LeadId = "7", SureLead = true }; Summarizer.Blank(c);
        T.Eq((c.Summary + c.Main + c.Label, c.Report, c.SureLead, c.CrmPending, c.Error), ("", null, false, true, Summarizer.Machine), "nobody was reached: no summary, no outcome, and the one waiting in the CRM is emptied");
        T.Eq((Summarizer.MaybeMachine([new() { Who = "them", Text = "Please enter the house number, then press pound." }]), Summarizer.MaybeMachine([new() { Who = "you", Text = "Press one?" }]), Summarizer.MaybeMachine(lines)), (true, false, false), "words of a phone menu, on their side only");
        List<Line> beep = [new() { Who = "them", Text = "You've reached Pat. Leave a message after the tone." }, new() { Who = "you", Text = "Hi Pat, please call me back." }];
        T.Eq((Summarizer.Voicemail(beep), Summarizer.Voicemail([.. beep, new() { Who = "them", Text = "Hello? Sorry, I just picked up." }]), Summarizer.Voicemail(lines)), (true, false, false), "a voicemail, but not when they pick up after all");
        T.Eq((Summarizer.Voicemail([new() { Who = "you", Text = "Hello?" }, .. beep]), Summarizer.Voicemail([.. lines, new() { Who = "them", Text = "Leave me your number." }, new() { Who = "you", Text = "Okay, bye." }])), (true, false), "a talk that ends with \"leave me your number\" is not a voicemail");
        foreach (var (said, yes) in new[] { ("I can't get to the phone, so leave me a message with your name.", true), ("Please leave your name and number.", true), ("She is out. Do you want to leave a message?", false), ("Send me a message with your number.", false) })
            T.Eq(Summarizer.Voicemail([new() { Who = "them", Text = said }, new() { Who = "you", Text = "It's about 45 Maple Drive." }]), yes, "voicemail greeting: \"" + said + "\"");
        c = new CallRecord { Lines = work }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Seller wants $125k; no work needed yet" }); T.Eq(c.Main, "Seller wants $125k", "a no that nobody said is dropped");
        c = new CallRecord { Lines = [work[0], new() { T = 5, Who = "them", Text = "No, nothing." }] }; Summarizer.Apply(c, new Summarizer.Raw { Main = "No work needed" }); T.Eq(c.Main, "No work needed", "a no that was said stays");
        List<Line> deal = [new() { T = 1, Who = "them", Text = "It is available. The tenant is moving out in January." }, new() { T = 5, Who = "you", Text = "Alright. I'll email you a cash offer today." }, new() { T = 9, Who = "them", Text = "Sounds good." }];
        c = new CallRecord { Lines = deal }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Agent confirms availability and offers cash deal today", Facts = [new() { Fact = "The tenant is moving out in January", Line = 1 }] });
        T.Eq((c.Main, c.Next), ("The tenant is moving out in January", "I'll email you a cash offer today."), "your own offer is not put in their mouth, and your promise is the next step");
        c = new CallRecord { Lines = deal }; Summarizer.Apply(c, new Summarizer.Raw { Main = "Tenant moving out in January" }); T.Eq(c.Main, "Tenant moving out in January", "what they said stays the headline");
        c = new CallRecord { Lines = lines, Name = "Chris Lead", Address = "1 Test St" }; Summarizer.Apply(c, new Summarizer.Raw { Name = "Pat", Address = "2 Other St" });
        T.Eq((c.Name, c.Address), ("Chris Lead", "1 Test St"), "what the CRM lead says stays");
        T.Eq((Live.Trust("the roof was replays in two thousand", "The roof was replaced in two thousand"), Live.Trust("the roof was replaced last year by a company", "The roof."), Live.Trust("yes", ""), Live.Trust("okay", "Okay, I will send it over to you today.")), (true, false, false, false), "a second hearing counts only when it is about as long as the first");
        T.Eq(Transcriber.Tidy(" It was$70,000 to him to night, not to days. Day to day. "), "It was $70,000 to him tonight, not to days. Day to day.", "words are written the normal way");
        Motion();
        float[] Hum(double db, int from = 0) => Enumerable.Range(0, 16000).Select(i => i < from ? 0f : (float)(Math.Pow(10, db / 20) * Math.Sqrt(2) * Math.Sin(i * 0.1))).ToArray();
        T.Eq((Transcriber.Quiet(Hum(-90)), Transcriber.Quiet(Hum(-50)), Transcriber.Quiet(Hum(-35, 15000)), Transcriber.Quiet(new float[100])), (true, false, false, true), "a microphone that picked up next to nothing gives no words, soft or short speech does");
        var merged = Transcriber.Merge([new Line { T = 4.2, End = 6, Who = "you", Text = "it was replaced in 2021" }, new Line { T = 20, End = 21, Who = "you", Text = "Okay great thanks" }], [new Line { T = 4, End = 6, Who = "them", Text = lines[1].Text }]);
        T.Eq(Transcriber.Merge([new Line { T = 4.2, End = 6, Who = "you", Text = "The roof was replaced in two thousand twenty one, so it is good" }, new Line { T = 4.5, End = 6, Who = "you", Text = "Okay, and who did the roof?" }], [new Line { T = 4, End = 6, Who = "them", Text = "The roof was replaced in 2021, so it is good." }]).Count, 2, "also when a number is written another way, but a real question stays");
        T.Eq(string.Join("|", merged.Select(l => l.Who)), "them|you", "speaker sound on your side is not written twice");
    }

    sealed class Host : Api.IHost
    {
        public string Did = "";
        public object Status() => new { app = "test" };
        public void Pair(string api, string key) => Did += "pair ";
        public string Dial(string phone, Lead lead) { Did += "dial:" + Consent.Digits(phone) + " "; return phone.EndsWith('9') ? "You are already on a call." : ""; }
        public object Captions() => new { lines = Array.Empty<Line>() };
        public void Expect(string phone, Lead lead) => Did += "expect:" + lead.State + " ";
        public void RecordNow() => Did += "record "; public void StopNow() => Did += "stop "; public void ShowFile(string p) => Did += "show "; public void SetUpSummaries() => Did += "ollama ";
        public bool Busy(string id) => false;
        public bool MayStop => true; public void Update() => Did += "update ";
    }

    /// <summary>A pretend Ollama: its first answer never comes, because a call starts.</summary>
    static async Task OffThePhone()
    {
        var port = Random.Shared.Next(20000, 40000);
        using var web = new System.Net.HttpListener { Prefixes = { $"http://127.0.0.1:{port}/" } };
        web.Start();
        int chats = 0, hang = 0, unloads = 0;
        var says = """{"summary":"The furnace is not working."}""";
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var x = await web.GetContextAsync();
                var path = x.Request.Url!.AbsolutePath;
                if (path == "/api/chat" && Interlocked.Increment(ref chats) is var n && (n == 1 || n == hang)) continue;
                if (path == "/api/generate") unloads++;
                var answer = path == "/api/chat" ? Json.To(new { message = new { content = says } }) : "{\"models\":[{\"name\":\"x\"}]}";
                x.Response.ContentType = "application/json";
                x.Response.Close(System.Text.Encoding.UTF8.GetBytes(answer), false);
            }
        });
        var store = new Store(Directory.CreateTempSubdirectory("phone").FullName);
        var id = store.New("Quo").Id;
        store.Update(id, c => { c.Status = "summary"; c.Lines = Speech.Call.Select((x, i) => new Line { T = i, Who = x.Who, Text = x.Text }).ToList(); });
        var p = new Pipeline(store, new Crm(() => ("", "")), () => new Summarizer("x", $"http://127.0.0.1:{port}"), "") { Rest = TimeSpan.FromSeconds(2) };
        using var stop = new CancellationTokenSource();
        async Task<bool> Until(Func<bool> ok) { for (var i = 0; i < 100 && !ok(); i++) await Task.Delay(50); return ok(); }
        var run = Task.Run(() => p.Run(stop.Token));
        p.Add(id, true);
        T.Is(await Until(() => chats == 1), "the summary is being written");
        p.Add(id, true); p.Add(id, true);
        p.Call(true);
        T.Is(await Until(() => unloads == 1), "a new call starts: the summary model leaves the memory");
        await Task.Delay(1200);
        T.Eq((chats, p.Working), (1, true), "nothing is written during the call");
        p.Call(false);
        await Task.Delay(1200);
        T.Eq((chats, p.Working), (1, true), "nor right after it, because the next call often comes soon");
        T.Is(await Until(() => store.Get(id)!.Status == "done"), "after the call the summary is written");
        var chatted = chats; await Task.Delay(700); T.Eq((chats, p.Working), (chatted, false), "and not a second time, though it was asked for again meanwhile");
        T.Is(store.Get(id)!.Summary.Contains("furnace"), "and it is there");
        says = """{"summary":"The furnace is not working.","interest":"yes","important":[6,99999999999,2.5]}""";
        store.Update(id, c => { c.Status = "error"; c.Error = "The summary could not be written. The transcript is ready. Press Try again."; c.Summary = ""; c.Report = null; });
        p.Resume();
        T.Is(await Until(() => store.Get(id)!.Status == "done") && store.Get(id)!.Summary != "" && store.Get(id)!.Report != null, "a summary that failed is written after a restart, a number that is no line does not stop it");
        store.Update(id, c => { c.Status = "error"; c.Error = "The summary could not be written. The transcript is ready. Press Try again."; c.Summary = ""; c.Report = null; });
        var from = chats; hang = from + 2;
        p.Resume();
        T.Is(await Until(() => chats == hang), "the short summary is there and the full report is being written");
        p.Call(true); await Task.Delay(700); p.Call(false);
        T.Is(await Until(() => store.Get(id)!.Status == "done") && store.Get(id)!.Report != null, "a call comes in between, and it is finished after that call");
        T.Eq(chats - from, 3, "without writing the first part a second time");
        says = """{"summary":"The furnace is not working.","important":"cut o""";
        store.Update(id, c => { c.Status = "error"; c.Error = "The summary could not be written. The transcript is ready. Press Try again."; });
        var before = chats;
        p.Resume();
        T.Is(await Until(() => chats > before && !p.Working) && store.Get(id)!.Status == "error", "an answer that was cut off ends in an error, not in a hang");
        stop.Cancel();
        try { await run; } catch (OperationCanceledException) { }
    }

    /// <summary>Which home a call back is about, and a yes that nobody gave.</summary>
    static void CallBack()
    {
        var store = new Store(Directory.CreateTempSubdirectory("back").FullName);
        var at = new DateTimeOffset(2026, 12, 30, 18, 0, 0, TimeSpan.Zero);
        const string pat = "+13305550142";
        Lead a = new() { Id = "7", Address = "123 Sample Ave" }, b = new() { Id = "8", Address = "45 Maple Drive" };
        T.Eq(store.CalledAbout(pat, at, [a, b]), null, "a first call with a number that is on two homes: not known which");
        var first = store.New("Quo", at).Id;
        store.Update(first, c => { c.Phone = pat; c.LeadId = "7"; c.Address = "123 Sample Ave"; c.Seconds = 100; c.Consent = "agreed"; c.Status = "transcript"; });
        T.Eq(store.CalledAbout("(330) 555-0142", at.AddMinutes(12), [b, a])?.Id, "7", "they call back 12 minutes later: about the same home");
        T.Eq(store.CalledAbout(pat, at.AddMinutes(12), [])?.Address, "123 Sample Ave", "also when the number itself is on no home");
        T.Eq((store.CalledAbout(pat, at.AddMinutes(12), [b]), store.CalledAbout(pat, at.AddDays(2), [a, b]), store.CalledAbout("", at.AddMinutes(12), [a, b])), (null, null, null), "not when the number is on another home now, not two days later, not without a number");
        double Ms(int minutes) => at.AddMinutes(minutes).ToUnixTimeMilliseconds();
        CallLog.Match(store, [new() { Id = "MISS", Direction = "incoming", Phone = pat, At = Ms(20), Ended = Ms(21) }], at, at.AddHours(1));
        T.Eq(store.All()[0] is { Status: "noanswer" } m ? m.LeadId : "", "7", "a call of theirs that nobody answered shows the same home");
        var yes = at.AddSeconds(101);
        T.Is(!store.YesCounts(pat, yes), "a yes does not count for the next call while it is not known if a person was there");
        store.Update(first, c => { c.Status = "summary"; c.Lines = [new() { Who = "them", Text = "Yes, that is fine." }]; });
        T.Is(store.YesCounts(pat, yes), "it does once a person was heard");
        store.Update(first, c => c.Lines = [new() { Who = "them", Text = "Press one for a showing." }]);
        T.Is(!store.YesCounts(pat, yes), "not when it may have been a phone menu");
        store.Update(first, Summarizer.Blank);
        T.Is(!store.YesCounts(pat, yes), "and not when it was one");
        T.Is(store.YesCounts(pat, at.AddDays(-3)), "a yes from another day still counts");
        store.Update(store.New("Quo", at.AddMinutes(30)).Id, c => { c.Phone = pat; c.Status = "noanswer"; });
        T.Eq(store.CalledAbout(pat, at.AddMinutes(35), [a, b])?.Id, "7", "a call nobody answered in between changes nothing");
        store.Update(store.New("Quo", at.AddMinutes(36)).Id, c => { c.Phone = pat; c.Status = "done"; });
        T.Eq(store.CalledAbout(pat, at.AddMinutes(40), [a, b]), null, "a call without a home in between: he picks it");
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
        var srv = new LocalServer(0, "secret", [page], api.Handle, () => "crm-key");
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
        var screen = Console.Out;
        var log = new StringWriter();
        Console.SetOut(TextWriter.Synchronized(log));
        for (var i = 0; i < 3; i++) await Ask(HttpMethod.Get, "calls/7/audio?t=private", token: "alsoprivate");
        await Ask(HttpMethod.Post, "dial", origin: "https://www.zillow.com", body: "{}");
        Console.SetOut(screen);
        T.Is(log.ToString().Split("token is wrong (GET /calls/7/audio").Length == 2 && log.ToString().Contains("(POST /dial from https://www.zillow.com)") && !log.ToString().Contains("private"), "a refused page is in the log once, without the token");
        T.Eq((await Ask(HttpMethod.Get, "calls", token: "wrong")).StatusCode, HttpStatusCode.Unauthorized, "a wrong token is refused");
        T.Eq((await Ask(HttpMethod.Get, "calls", token: null)).StatusCode, HttpStatusCode.Unauthorized, "no token is refused");
        var hello = LocalServer.Proof("crm-key");
        T.Eq(hello, "c774bcd52814e142170aa43ee3cbe6643eac92c327ea2954bfd7efac740f580a", "the page works out the same proof");
        T.Eq(JsonNode.Parse(await (await Ask(HttpMethod.Get, "hello", token: hello)).Content.ReadAsStringAsync())!["token"]!.ToString(), "secret", "a browser signed in to the same CRM gets connected by itself");
        T.Eq((await Ask(HttpMethod.Get, "hello", token: LocalServer.Proof("other"))).StatusCode, HttpStatusCode.Unauthorized, "another CRM's key does not connect");
        T.Eq((await Ask(HttpMethod.Get, "hello", token: hello, origin: null)).StatusCode, HttpStatusCode.Unauthorized, "only the CRM's page can ask for that");
        T.Eq((await Ask(HttpMethod.Get, "hello", token: hello, origin: "https://evil.example")).StatusCode, HttpStatusCode.Forbidden, "no other website");
        T.Eq((await Ask(HttpMethod.Get, "calls", token: hello)).StatusCode, HttpStatusCode.Unauthorized, "and it opens nothing else");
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
        T.Eq((await Ask(HttpMethod.Post, $"calls/{id}/delete")).StatusCode, HttpStatusCode.OK, "delete"); T.Eq(store.Get(id)!.Status, "deleted", "is done, the log line stays");
        stop.Cancel();
        T.Is(Crm.Read(JsonNode.Parse("""{"id":"AC1","state":"ended","at":1798000000000,"phone":"+13305550142","leads":[{"id":"7","address":"1 A St","city":"Akron","state":"OH","name":"Pat"}]}""")) is { Ended: true, Leads: [{ State: "OH" }] }, "the CRM's answer about a call is understood");
        T.Is(Crm.Read(JsonNode.Parse("""{"state":"idle","at":0}""")) == null, "no call is no call");
    }

    /// <summary>The captions move softly, and what stays does not move at all.</summary>
    static void Motion()
    {
        List<Flow.Word> Row(int row, params string[] w) => w.Select((t, i) => new Flow.Word(t, 60 + i * 80, row, 70, 0)).ToList();
        var f = new Flow();
        f.Set(Row(0, "the", "roof"), 10);
        var a = f.Look(10.02).ToList();
        T.Is(a[0].Seen is > 0 and < 1 && a[1].Seen == 0 && f.Moving(10.02), "words come up one after the other");
        T.Is(f.Look(10.5).All(p => p.Seen == 1 && p.Up == 0) && !f.Moving(10.5), "and then stand still");
        f.Set(Row(0, "the", "roof", "is"), 11);
        a = f.Look(11.01).ToList();
        T.Is(a[0].Seen == 1 && a[1].Seen == 1 && a[2].Seen < 1, "only the new word moves");
        f.Set(Row(0, "the", "proof", "is"), 12);
        T.Eq(string.Join(" ", f.Look(12).Select(p => p.Seen)), "1 0.5 1", "a corrected word leaves no hole");
        f.Set([.. Row(0, "the", "proof", "is"), .. Row(1, "new", "and")], 13);
        T.Is(f.Rows(13) == 1 && f.Rows(13.1) is > 1 and < 2 && f.Rows(13.3) == 2, "room for the second row opens softly");
        f.Set([.. Row(0, "new", "and"), .. Row(1, "good")], 14);
        a = f.Look(14).ToList();
        T.Is(a.Any(p => p.Word.Text == "proof" && p.Up == 0) && a.Any(p => p.Word.Text == "new" && p.Up == 1 && p.Seen == 1), "a full row starts from where it was");
        a = f.Look(14.3).ToList();
        T.Is(a.All(p => p.Word.Text != "proof") && a.Any(p => p.Word.Text == "new" && p.Up == 0) && f.Rows(14.3) == 2, "and ends one higher, the old one is gone");
        f.Clear();
        T.Is(!f.Look(15).Any() && f.Rows(15) == 1, "a new call starts empty");
    }

    static void SellerCalls()
    {
        static List<Line> L(params string[] c) => c.Select((x, i) => new Line { T = i * 5, Who = x.StartsWith("Y: ") ? "you" : "them", Text = x[3..] }).ToList();
        static string Get(List<SellerFact> f, string name) => f.FirstOrDefault(x => x.Name == name)?.Value ?? "";
        T.Eq(Seller.Read(L("Y: Hi, how are you?", "S: Good, thanks.")).Count, 0, "small talk gives nothing");
        var f = Seller.Read(L("Y: Hey, I was calling about your property.", "S: Yeah, I'm actually thinking about selling it. We are behind on the payments.", "Y: What price do you want for it?", "S: One hundred and eighty five thousand dollars.", "Y: And how old is the roof?", "S: It is about twenty years old and it leaks.",
            "Y: Is anybody living there?", "S: No, it is empty now.", "Y: When would you like to close?", "S: In thirty days would be great.", "Y: Do you still owe anything?", "S: About forty thousand."));
        Console.WriteLine(string.Join("\n", f.Select(x => $"      {x.Name}: {x.Value}{(x.Said ? "" : " (guess)")}")));
        T.Eq(Get(f, "Asking price"), "$185,000", "asking price in words"); T.Eq(Get(f, "Motivation"), "High", "behind on payments"); T.Eq(Get(f, "Owed on it"), "$40,000", "what they owe is not the price");
        T.Is(Get(f, "Roof").Contains("twenty years"), "an answer without the word roof"); T.Eq(Get(f, "Who lives there"), "Vacant", "empty"); T.Is(Get(f, "When").Contains("thirty days"), "when"); T.Is(f.Where(x => !x.Said).Select(x => x.Name).SequenceEqual(["Motivation", "Next"]), "only two guesses, and they are marked");
        f = Seller.Read(L("Y: Would you sell the house?", "S: Not really, I'm just curious what it's worth."));
        T.Eq((Get(f, "Motivation"), Get(f, "Asking price")), ("Just curious", ""), "curious is not motivated");
        f = Seller.Read(L("Y: Has he had other offers?", "S: Just one. It was seventy thousand dollars, and he said no.", "S: The furnace is not working. He got a quote for eight thousand."));
        T.Eq((Get(f, "Asking price"), Get(f, "Other offers")), ("", "$70,000, they said no"), "a refused offer is not the asking price"); T.Is(Get(f, "Heating and air").Contains("not working"), "furnace");
        f = Seller.Read(Speech.Call.Select((x, i) => new Line { T = i, Who = x.Who, Text = x.Text }).ToList());
        Console.WriteLine(string.Join("\n", f.Select(x => $"      {x.Name}: {x.Value}{(x.Said ? "" : " (guess)")}")));
        T.Is(Get(f, "Roof").Contains("2021") && Get(f, "Motivation") == "Not clear yet", "the listing agent call");
        (DateOnly?, string) Day(string t) => Summarizer.FollowDay(L("S: " + t), new DateOnly(2026, 12, 24));
        T.Eq(Day("Call me back in May.").Item1, new DateOnly(2027, 5, 3), "back in May"); T.Eq(Day("Can you call me tomorrow?").Item1, new DateOnly(2026, 12, 25), "tomorrow"); T.Eq(Day("Try me again on Tuesday.").Item1, new DateOnly(2026, 12, 29), "Tuesday"); T.Eq(Day("The tenant moves out in January.").Item1, null, "a month that is not about calling");
        List<Line> a = [new() { T = 1, End = 4, Who = "them", Text = "The furnace is not working at the moment" }], b = [new() { T = 1, End = 4, Who = "them", Text = "Let her in his nut working it the mermaid" }];
        Summarizer.MarkUnsure(a, a.Select(x => x.Copy()).ToList()); T.Eq(a[0].Unsure, false, "heard the same twice"); Summarizer.MarkUnsure(a, b); T.Eq(a[0].Unsure, true, "heard differently: marked as unsure");
        Report R(string interest, string condition, params string[] c) => Summarizer.Build(new CallRecord { Lines = L(c) }, new() { Interest = interest, Condition = condition }, new DateOnly(2026, 12, 24));
        var two = R("maybe", "The furnace is not working; the tenant does not want to spend more money on it.", "S: The tenant is moving out in January.", "Y: Does anything need work?", "S: The furnace is not working at the moment. He got a quote but he does not want to put more money into it.");
        T.Eq(two.Condition, "The furnace is not working", "the owner's words are not given to the tenant");
        string[] dana = ["Y: Would you think about selling it?", "S: Maybe. I would want at least a hundred and twenty five thousand for it.", "Y: Does it need any work?", "S: The kitchen is old.", "Y: When would you like to sell?", "S: Not before summer. Call me back in May."];
        T.Eq((R("maybe", "The kitchen is old.", dana).Outcome, R("maybe", "The kitchen is old.", dana).Level), ("Qualified Lead", "Medium"), "a price, a time to sell and the condition make a qualified lead");
        T.Eq(R("no", "The kitchen is old.", dana).Outcome, "Not Interested", "but not when they refused");
        T.Eq((Contrast.Light(255, 255, 255, false), Contrast.Light(16, 16, 24, true), Contrast.Light(120, 120, 120, true), Contrast.Light(120, 120, 120, false)), (true, false, true, false), "dark letters on light, light on dark, no flicker on grey");
        foreach (var (label, yes) in new[] { ("Call (330) 555-0142 (330) 555-0142", true), ("Call 1104 Sample Ave (330) 555-0142", true), ("Call 6716 3rd Ave S +1 330-555-0142", true), ("Call 3305550142", true), ("Call", false), ("Call 1104 Sample Ave", false), ("Call 3305 Sample Ave (330) 555-0199", false), ("Call (330) 555-0142 (330) 555-0199", false), ("Call back (330) 555-01425", false), ("End call (330) 555-0142", false) })
            T.Eq(Consent.IsCallButton(label, "3305550142"), yes, "button \"" + label + "\"");
        var many = Enumerable.Range(0, 50).SelectMany(n => Speech.Call.Select((x, i) => new Line { T = n * 100 + i, Who = x.Who, Text = x.Text })).ToList();
        var took = System.Diagnostics.Stopwatch.StartNew(); Seller.Read(many); Console.WriteLine($"      seller facts of a {many.Count} line call: {took.ElapsedMilliseconds} ms");
        var held = Path.GetTempFileName();
        File.WriteAllText(held, "kept");
        var hold = new FileStream(held, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        _ = Task.Run(async () => { await Task.Delay(400); hold.Dispose(); });
        T.Eq(Busy.Wait(() => File.ReadAllText(held)), "kept", "a file another program holds for a moment is read a little later");
        File.Delete(held);
        T.Is(Seller.Read(L("S: It is not vacant.", "S: I don't have to sell.")).All(x => x.Value is not ("Vacant" or "High")), "a no stays a no");
        Note();
    }

    /// <summary>The follow-up note: what it says, and that a press can be taken back and goes out once.</summary>
    static void Note()
    {
        var now = new DateTimeOffset(2026, 12, 28, 17, 0, 0, TimeSpan.Zero);
        long Before(double hours) => now.AddHours(-hours).ToUnixTimeMilliseconds();
        NoteRow Row(string id, string kind, string why, string say = "", double hours = 1, int days = 0) => new() { Id = id, Address = id + " Sample Ave", State = "OH", Name = "Pat Example", Phone = "3305550142", Kind = kind, Why = why, Say = say, At = Before(hours), Days = days, Asked = 1 };
        var back = Row("1", "dispo", "back", "Yes, it is available.", 0.2);
        var ask = Row("2", "ask", "text", "Is it still available?", 100, 4);
        T.Eq(NoteWords.Line(back, "2026-12-28"), "Pat Example: Yes, it is available.", "note: a reply shows their words");
        T.Eq(NoteWords.Tag(back, "2026-12-28", now), ("12 min", Tone.Red), "note: and how long ago");
        T.Eq(NoteWords.Line(ask, "2026-12-28"), "You asked: Is it still available?", "note: no answer shows what he asked");
        T.Eq(NoteWords.Mine(new NoteRow { Mine = "Is it available?", MineHow = "text", MineAt = 5 }, "Dec 22"), "You wrote, Dec 22: Is it available?", "note: what he wrote last");
        T.Eq(NoteWords.Mine(new NoteRow { MineHow = "offer", MineAt = 5 }, "Dec 22"), "You emailed your offer, Dec 22", "note: his last word was an offer");
        T.Eq(NoteWords.Mine(new NoteRow(), "Dec 22"), "", "note: he never wrote");
        T.Eq(NoteWords.Tag(ask, "2026-12-28", now), ("4 days", Tone.Red), "note: and since when");
        T.Eq(NoteWords.Suggest(ask), "Hi, following up on 2 Sample Ave. Is it still available?", "note: the question again stands ready");
        T.Eq(NoteWords.Suggest(back), "", "note: no answer is written for him");
        T.Is(NoteWords.HasPrice("I can do $95,000") && NoteWords.HasPrice("95k works") && !NoteWords.HasPrice("Is 1104 Sample Ave available?"), "note: a price in a text is noticed");
        T.Eq(NoteWords.Clock("OH", now), ("12:00 PM", false), "note: the clock in Ohio");
        T.Eq(NoteWords.Clock("CA", now.AddHours(-3)), ("6:00 AM", true), "note: too early in California");

        var b = new NoteBook();
        NoteFeed Feed(params NoteRow[] rows) => new() { Rows = [.. rows], Sent = [] };
        T.Is(!b.Take(Feed(back, ask), now), "note: on the very first day nothing is news");
        T.Is(!b.Take(Feed(back, ask), now), "note: a reply is news only once");
        var late = Row("3", "dispo", "back", "Call me", 0);
        T.Is(b.Take(Feed(late, back, ask), now) && b.Fresh.SetEquals(["3"]), "note: a new reply is news");
        T.Is(!b.Take(Feed(Row("4", "dispo", "back", "Liked \u201CI just sent it\u201D", -0.1), late, back, ask), now), "note: a reaction is not news");
        foreach (var x in new[] { "Loved \"See you then\"", "Liked an image", "Laughed at \u201Cok\u201D", "Emphasized \u201Cok\u201D", "Removed a heart from \u201Cok\u201D", "Reacted \U0001F44D to \u201Cok\u201D", "\U0001F44D to \u201Cok\u201D", "\U0001F44D", "\u2764\uFE0F" })
            T.Is(NoteWords.Reaction(x), "note: only a reaction: " + x);
        foreach (var x in new[] { "Liked the house, send your offer", "Loved it! Call me", "Yes", "?", "$95,000", "Is \u201C2 Sample Ave\u201D still yours?", "\U0001F44D sounds good", "" })
            T.Is(!NoteWords.Reaction(x), "note: a real text: " + x);
        b.Take(Feed(late, back, ask), now);
        var d = b.Do(late, "text", now, "Will do");
        T.Is(b.Turn.All(r => r.Id != "3") && b.Waiting, "note: a press takes the lead off the list at once");
        T.Eq(b.Due(now.AddSeconds(7)).Count, 0, "note: nothing goes out for 8 seconds");
        T.Is(b.Undo(d) && b.Turn.Any(r => r.Id == "3") && b.Drafts["3"] == "Will do" && b.Due(now.AddHours(1)).Count == 0, "note: Undo brings back the lead and the text, and nothing goes out");
        d = b.Do(late, "text", now, "Will do");
        T.Is(b.Due(now.AddSeconds(8)).Count == 1 && b.Due(now.AddSeconds(9)).Count == 0, "note: then it goes out once");
        T.Is(!b.Undo(d), "note: and can not be taken back any more");
        b.Take(Feed(late, back, ask), now.AddSeconds(8));
        T.Is(b.Turn.All(r => r.Id != "3"), "note: a list asked for before does not bring it back");
        b.Worked(d, now.AddSeconds(10));
        b.Take(Feed(late, back, ask), now.AddSeconds(9));
        T.Is(b.Turn.All(r => r.Id != "3") && !b.Waiting, "note: nor one that was on its way");
        b.Take(Feed(late, back, ask), now.AddSeconds(11));
        T.Is(b.Turn.Any(r => r.Id == "3"), "note: after that the CRM decides");
        d = b.Do(ask, "text", now, "Hello?");
        b.Due(now.AddSeconds(8));
        b.Failed(d, "Quo said no");
        T.Is(b.Asks.Count == 1 && b.Wrong["2"] == "Quo said no" && b.Drafts["2"] == "Hello?", "note: a text that failed comes back with the reason and its words");
    }
}
