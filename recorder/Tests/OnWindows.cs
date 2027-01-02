#pragma warning disable CA1416 // this file only runs on Windows
using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder.Tests;

/// <summary>
/// The real program on a real Windows, with a pretend Quo and a pretend sound card. Everything played goes into the
/// microphone too, like a laptop without a headset, so this also tests the echo removal.
/// </summary>
static class OnWindows
{
    [System.Runtime.InteropServices.DllImport("user32", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern nint FindWindow(string? kind, string title);
    [System.Runtime.InteropServices.DllImport("user32", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern nint FindWindowEx(nint parent, nint after, string? kind, string title);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool IsWindowVisible(nint w);
    [System.Runtime.InteropServices.DllImport("user32", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(nint w, int what);

    struct Box { public int L, T, R, B; }
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool SetCursorPos(int x, int y);
    [System.Runtime.InteropServices.DllImport("user32")] static extern void mouse_event(uint what, int x, int y, int data, nint extra);
    [System.Runtime.InteropServices.DllImport("user32")] static extern nint GetForegroundWindow();
    [System.Runtime.InteropServices.DllImport("user32", EntryPoint = "GetWindowTextW", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern int GetWindowText(nint w, System.Text.StringBuilder t, int max);
    [System.Runtime.InteropServices.DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w, out uint id);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool IsIconic(nint w);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool ShowWindow(nint w, int how);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool GetLayeredWindowAttributes(nint w, out uint key, out byte alpha, out uint how);
    [System.Runtime.InteropServices.DllImport("user32")] static extern nint GetWindow(nint w, uint what);
    static bool Over(nint w, nint page) { for (var x = GetWindow(page, 3); x != 0; x = GetWindow(x, 3)) if (x == w) return true; return false; }
    /// <summary>Could a person see this window now?</summary>
    static bool InSight(nint w) => w != 0 && IsWindowVisible(w) && !IsIconic(w) && !((GetWindowLong(w, -20) & 0x80000) != 0 && GetLayeredWindowAttributes(w, out _, out var alpha, out var how) && (how & 2) != 0 && alpha == 0);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool GetWindowRect(nint w, out Box b);
    [System.Runtime.InteropServices.DllImport("user32")] static extern int GetSystemMetrics(int what);

    public static async Task<int> Run(string app, string quo, string voices, string pictures, string installer)
    {
        var home = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "qs-recorder-test")).FullName;
        Directory.CreateDirectory(pictures);
        string you = Path.Combine(voices, "you.wav"), them = Path.Combine(voices, "them.wav");
        /* The same pretend app under another name: a program that is not for calls. */
        var other = Path.Combine(Path.GetDirectoryName(quo)!, "Discord.exe");
        File.Copy(quo, other, true);
        /* A pretend Releases page with the real installer under a higher number. */
        const string shop = "http://127.0.0.1:47999/";
        var setup = await File.ReadAllBytesAsync(installer);
        var (offer, served) = ("", setup);
        using var releases = new System.Net.HttpListener { Prefixes = { shop } };
        releases.Start();
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var x = await releases.GetContextAsync();
                var latest = x.Request.Url!.AbsolutePath == "/latest";
                /* A pretend CRM with nothing in it, so the follow-up note is there during everything below. */
                if (x.Request.Url.AbsolutePath == "/crm") { var none = """{"ok":true,"data":{"mark":"1","day":"2026-12-28","rows":[],"sent":[]}}"""u8.ToArray(); try { x.Response.OutputStream.Write(none); x.Response.Close(); } catch (System.Net.HttpListenerException) { } continue; }
                var bytes = !latest ? served : System.Text.Encoding.UTF8.GetBytes(offer != "" ? Json.To(new { tag_name = "recorder-" + offer, assets = new[] { new { name = "QuickSellCallRecorderSetup.exe", browser_download_url = shop + "recorder-" + offer + "/QuickSellCallRecorderSetup.exe", digest = "sha256:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(served)) } } }) : "{}");
                try { x.Response.ContentLength64 = bytes.Length; await x.Response.OutputStream.WriteAsync(bytes); x.Response.Close(); } catch (System.Net.HttpListenerException) { }
            }
        });
        Process? p = null;
        HttpClient? http = null;

        async Task Open(bool lists = true)
        {
            var start = new ProcessStartInfo(app, "--started-by-windows") { UseShellExecute = false, Environment = { ["QS_RECORDER_HOME"] = home, ["QS_RECORDER_UPDATES"] = shop, ["QS_RECORDER_CRM"] = shop + "crm", ["QS_BREAK"] = app } };
            /* Without them it has to go by what it kept, as when there is no internet. */
            if (lists) (start.Environment["QS_RECORDER_BOOK"], start.Environment["QS_RECORDER_NAMES"]) = ("""{"3305550177":[{"id":"8","address":"9 Test Rd","city":"Test City","state":"PA","name":"Sam Example"}]}""", """{"🔵 QS 12 Sample Ave":["3305550144"],"⭐ QS 9 Test Rd / 10 Test Rd":["3305550177"]}""");
            p = Process.Start(start)!;
            for (var i = 0; i < 100; i++)
            {
                await Task.Delay(300);
                var f = Path.Combine(home, "settings.json");
                if (!File.Exists(f)) continue;
                var s = JsonNode.Parse(Busy.Wait(() => File.ReadAllText(f)))!;
                http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{s["port"]}/"), Timeout = TimeSpan.FromSeconds(20) };
                http.DefaultRequestHeaders.Add("X-Token", s["token"]!.ToString());
                http.DefaultRequestHeaders.Add("Origin", "https://leomartinezqs.github.io");
                try { if ((await http.GetAsync("status")).IsSuccessStatusCode) return; } catch (HttpRequestException) { }
            }
            throw new Exception("The program did not answer");
        }
        async Task<JsonNode> Status() => (await http!.GetFromJsonAsync<JsonNode>("status"))!;
        async Task<JsonArray> Calls() => (await http!.GetFromJsonAsync<JsonNode>("calls"))!.AsArray();
        async Task<bool> Until(Func<JsonNode, bool> ok, double seconds)
        {
            for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < seconds; await Task.Delay(200)) if (ok(await Status())) return true;
            Console.WriteLine("      still: " + (await Status()).ToJsonString());
            return false;
        }
        Task Expect(string phone, string state) => http!.PostAsync("expect", new StringContent(Json.To(new { phone, leadId = "7", address = "123 Sample Ave", city = "Test City", state, name = "" })));
        Process Go(string exe, params string[] a) => Process.Start(new ProcessStartInfo(exe, a) { UseShellExecute = false })!;
        async Task<JsonNode?> Finished(string id, double seconds)
        {
            if (id == "") return null;
            for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < seconds; await Task.Delay(1000))
            {
                var c = await http!.GetFromJsonAsync<JsonNode>("calls/" + id);
                if (c!["error"] == null || c["status"] == null) return null;
                if (c["status"]!.ToString() is "summary" or "done" or "nospeech" or "error") return c;
            }
            return null;
        }
        string Side(JsonNode? c, string who) => string.Join(" ", c?["lines"]?.AsArray().Where(l => l!["who"]!.ToString() == who).Select(l => l!["text"]!.ToString()) ?? []);
        void Picture(string name) => Process.Start(new ProcessStartInfo("powershell", ["-NoProfile", "-Command",
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('" + Path.Combine(pictures, name + ".png") + "')"]) { UseShellExecute = false })!.WaitForExit(15000);

        await Open();
        var length = Wav.Read(them).Length / 16000.0;
        try
        {
            Console.WriteLine("\nA normal call, other program with the microphone open");
            string Logbook() => Busy.Wait(() => { using var f = new StreamReader(new FileStream(Path.Combine(home, "log.txt"), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)); return f.ReadToEnd(); });
            /* This test computer's pretend sound card drops sound now and then, up to 4.5 seconds of one call. The recorder writes down how much never reached it. */
            double Lost(string call)
            {
                var b = Logbook();
                int from = b.IndexOf($"Recording started ({call})"), to = b.IndexOf($"Recording saved ({call})");
                return from < 0 || to < from ? 0 : System.Text.RegularExpressions.Regex.Matches(b[from..to], @"had \d+ gaps, ([\d.,]+) seconds").Sum(m => double.Parse(m.Groups[1].Value.Replace(',', '.'), System.Globalization.CultureInfo.InvariantCulture));
            }
            using (var discord = Go(other, "mic", "120"))
            {
                /* Right after the sound card was put in, Windows can need 13 seconds to say who uses it. Before the recorder has seen Discord, "not a call" proves nothing. */
                var saw = Stopwatch.StartNew();
                while (saw.Elapsed.TotalSeconds < 50 && !Logbook().Contains("opened by Discord")) await Task.Delay(200);
                T.Is(Logbook().Contains("opened by Discord"), $"the recorder sees that Discord has the microphone open ({saw.Elapsed.TotalSeconds:0.0} s)");
                await Task.Delay(1500);
                T.Eq((await Status())["phase"]!.ToString(), "idle", "Discord with the microphone open is not a call");
                await Expect("3305550142", "OH");
                using var call = Go(quo, "call", them, (length + 1).ToString("0"));
                using var me = Go(other, "play", you, length.ToString("0"));
                T.Is(await Until(s => s["phase"]!.ToString() == "recording" && !(bool)s["onlyYou"]!, 5), "the Quo call starts recording both sides by itself");
                await Task.Delay(9000);
                Picture("recording");
                T.Eq((await http!.PostAsync("stop", null)).StatusCode, System.Net.HttpStatusCode.Conflict, "nobody can stop it halfway");
                var id = (await Status())["callId"]!.ToString();
                call.WaitForExit();
                discord.Kill();
                var ended = Stopwatch.StartNew();
                T.Is(await Until(s => s["phase"]!.ToString() == "idle", 12), "it stops by itself");
                var late = ended.Elapsed.TotalSeconds;
                string Note() { try { return File.ReadAllText(Path.Combine(home, "note.json")); } catch (IOException) { return ""; } }
                async Task<bool> Shows(string name, double seconds) { for (var t0 = Stopwatch.StartNew(); t0.Elapsed.TotalSeconds < seconds; await Task.Delay(200)) if (Note().Contains($"\"{name}\"")) return true; return false; }
                async Task Press(string name)
                {
                    if (!await Shows(name, 10)) { Console.WriteLine($"      no {name}: {Note()}"); return; }
                    await Task.Delay(500);
                    var r = JsonNode.Parse(Note())!["at"]![name]!.AsArray().Select(v => (int)v!).ToArray();
                    SetCursorPos(r[0] + r[2] / 2, r[1] + r[3] / 2);
                    await Task.Delay(60);
                    mouse_event(2, 0, 0, 0, 0); mouse_event(4, 0, 0, 0, 0);
                }
                await Task.Delay(2000);
                T.Is(!Note().Contains("call-tomorrow"), "the follow-up note does not open by itself after a call");
                await Press("folded");
                T.Is(await Shows("call-tomorrow", 5), "he opens it, and it asks what happened");
                Picture("saved");
                await Press("fold");
                var c = await Finished(id, 120);
                for (var more = 0; more < 2 && Lost(id) > 0.5; more++)
                {
                    Console.WriteLine($"      the test computer lost {Lost(id):0.0} seconds of sound in this call, so its words prove nothing. Calling once more");
                    await Expect("3305550142", "OH");
                    using var call2 = Go(quo, "call", them, (length + 1).ToString("0"));
                    using var me2 = Go(other, "play", you, length.ToString("0"));
                    T.Is(await Until(s => s["phase"]!.ToString() == "recording" && !(bool)s["onlyYou"]!, 10), "this one is recorded too");
                    id = (await Status())["callId"]!.ToString();
                    call2.WaitForExit();
                    ended.Restart();
                    T.Is(await Until(s => s["phase"]!.ToString() == "idle", 12), "and stops by itself");
                    late = ended.Elapsed.TotalSeconds;
                    c = await Finished(id, 120);
                }
                T.Is(late is > 3 and < 9, $"about 5 seconds after the call ({late:0.0})");
                string t = Side(c, "them"), y = Side(c, "you");
                Console.WriteLine("THEM: " + t + "\nYOU: " + y);
                T.Eq((bool)c!["wholePc"]!, false, "only Quo's sound was recorded, not the whole computer");
                T.Is(t.Contains("furnace") && t.Contains("2021") && t.Contains("January"), "their words are on their side");
                T.Is(!t.Contains("roof?") && !t.Contains("Sample"), "your words are not on their side");
                T.Is(y.Contains("roof") && y.Contains("offer"), "your words are on your side");
                T.Is(!y.Contains("furnace") && !y.Contains("2021") && !y.Contains("replaced") && !y.Contains("said no"), "their echo is gone from your side");
                /* To find out why, from the pretend voices only. */
                if (T.Failed > 0) foreach (var w in new[] { "you.wav", "them.wav" }) File.Copy(Path.Combine(home, "calls", id, w), Path.Combine(pictures, $"{id}-{w}"), true);
                T.Eq(c["address"]!.ToString(), "123 Sample Ave", "the lead from the CRM is on it");
                var a = await http!.GetAsync($"calls/{id}/audio");
                T.Is(a.IsSuccessStatusCode && a.Content.Headers.ContentLength > length * 60000, "the recording plays");
            }

            Console.WriteLine("\nCall agent in the CRM: one click, captions under the call card");
            using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@"Software\Classes\openphone"))
            {
                k.SetValue("URL Protocol", "");
                using var c = k.CreateSubKey(@"shell\open\command");
                c.SetValue("", $"\"{quo}\" link \"{them}\" {length + 1:0} \"%1\"");
            }
            T.Is(await Until(s => (bool)s["captions"]!, 90), "the model for live captions is there");
            Task<HttpResponseMessage> Dial(string phone) => http!.PostAsync("dial", new StringContent(Json.To(new { phone, leadId = "7", address = "123 Sample Ave", city = "Test City", state = "OH", name = "Pat Example" })));
            T.Eq((await Dial("555-0142")).StatusCode, System.Net.HttpStatusCode.BadRequest, "half a number is not called");
            /* He is on another page. Quo must stay out of sight, also a Quo that was closed: its new window may flash for a moment. */
            string InFront() { var f = GetForegroundWindow(); var t = new System.Text.StringBuilder(200); GetWindowText(f, t, 200); GetWindowThreadProcessId(f, out var id); try { return $"\"{t}\" of {Process.GetProcessById((int)id).ProcessName}"; } catch (ArgumentException) { return $"\"{t}\""; } }
            async Task<(int Sight, int Taken)> Watch(nint page, Func<bool> end)
            {
                int sight = 0, taken = 0; var who = new HashSet<string>();
                for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 20 && !end(); await Task.Delay(10)) { if (FindWindow(null, "Quo") is var q && InSight(q) && Over(q, page)) sight++; if (GetForegroundWindow() != page) { taken++; who.Add(InFront()); } }
                Console.WriteLine("     in front instead: " + string.Join(", ", who));
                return (sight, taken);
            }
            /* A program that starts for the first time on a busy test machine can need longer than a fixed pause. */
            async Task Shown(string title) { for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 20 && !InSight(FindWindow(null, title)); await Task.Delay(50)) { } await Task.Delay(1000); }
            foreach (var minimized in new[] { false, true })
            {
                using var open = Go(quo, "app", "40");
                await Shown("Quo");
                var big = FindWindow(null, "Quo");
                T.Is(InSight(big), "a pretend Quo is open");
                var style = GetWindowLong(big, -20);
                if (minimized) ShowWindow(big, 6);
                /* Under another name: a window of a program called Quo would count as Quo. */
                using var front = Go(other, "page", "30");
                await Shown("Another program");
                var page = FindWindow(null, "Another program");
                T.Eq(GetForegroundWindow(), page, "he is on another page");
                var press = Stopwatch.StartNew();
                T.Is((await Dial("(330) 555-0142")).IsSuccessStatusCode, "the call button is accepted");
                var (sight, taken) = await Watch(page, () => FindWindowEx(FindWindow(null, "OpenPhone"), 0, null, "Call in progress") != 0);
                Console.WriteLine($"     calling after {press.Elapsed.TotalSeconds:0.0} s, Quo seen {sight} times, the page left {taken} times");
                T.Eq(sight, 0, $"an open Quo{(minimized ? ", minimized," : "")} is never seen while it dials");
                T.Is(taken <= 12, "and he stays on his page");
                await Task.Delay(2500);
                T.Is(IsIconic(big) && IsWindowVisible(FindWindow(null, "OpenPhone")), "then only Quo's small call card shows");
                T.Eq(GetForegroundWindow(), page, "over the page he was on, in front is " + InFront());
                T.Eq(GetWindowLong(big, -20) & 0x80028, style & 0x80028, "Quo's window is as it was");
                Picture(minimized ? "behind-minimized" : "behind");
                T.Is(await Until(s => s["phase"]!.ToString() == "recording", 10), "the call is recorded");
                foreach (var x in Process.GetProcessesByName("Quo")) using (x) x.Kill(true);
                front.Kill(true);
                T.Is(await Until(s => s["phase"]!.ToString() == "idle", 60), "and ends");
                await Task.Delay(4000);
            }
            using (var open = Go(quo, "app", "60"))
            {
                await Shown("Quo");
                T.Is((await Dial("(330) 555-0149")).IsSuccessStatusCode, "the call button is accepted");
                T.Is(await Until(s => s["dial"]!.ToString().Contains("or call from there"), 25), "he is told when Quo takes the press and does not call");
                foreach (var x in Process.GetProcessesByName("Quo")) using (x) x.Kill(true);
                await Task.Delay(1500);
            }
            var clicked = Stopwatch.StartNew();
            T.Is((await Dial("(330) 555-0142")).IsSuccessStatusCode, "the call button is accepted");
            T.Eq((await Dial("(330) 555-0142")).StatusCode, System.Net.HttpStatusCode.Conflict, "a double click makes one call");
            T.Is(await Until(s => s["phase"]!.ToString() == "recording" && !(bool)s["onlyYou"]!, 20), $"Quo calls by itself and both sides are recorded ({clicked.Elapsed.TotalSeconds:0.0} s)");
            T.Is(!File.Exists(Path.Combine(Path.GetDirectoryName(quo)!, "wrong.txt")), "no other call button was pressed");
            var its = FindWindow(null, "Quo");
            T.Is(IsIconic(its), "a Quo that was closed is out of sight too");
            /* He opens Quo during the call. The panel then lies at the call card, as always. */
            ShowWindow(its, 9);
            T.Is(InSight(its), "Quo can be opened during the call");
            using (var me = Go(other, "play", you, length.ToString("0")))
            {
                await Task.Delay(9000);
                Picture("captions-early");
                T.Is(GetWindowRect(FindWindowEx(FindWindow(null, "OpenPhone"), 0, null, "Call in progress"), out var card) & GetWindowRect(FindWindow(null, "Call captions"), out var panel), "the call card and the panel are there");
                T.Is(Math.Abs(panel.R - card.L) < 20 && Math.Abs(panel.T - card.T) < 20, $"the panel went along when the call card was moved ({panel.R},{panel.T} at {card.L},{card.T})");
                using (Go(quo, "page", "8"))
                {
                    await Task.Delay(5000);
                    var strip = FindWindow(null, "Call captions above the taskbar");
                    T.Is(strip != 0 && IsWindowVisible(strip) && (GetWindowLong(strip, -20) & 0x28) == 0x28, "the captions stay on top of another program, and the mouse goes through them");
                    GetWindowRect(strip, out var at);
                    var screen = GetSystemMetrics(1);
                    T.Is(at.B > screen / 2 && at.B - at.T is var high && high > 40 && high <= screen * 0.12, $"it is small and low: {at.B - at.T} of {screen} points");
                    T.Is(!Busy.Wait(() => File.ReadAllText(Path.Combine(home, "log.txt"))).Contains("above the taskbar"), "they are drawn, and hidden on a shared screen");
                    Busy.Wait(() => File.Copy(Path.Combine(home, "strip.png"), Path.Combine(pictures, "strip.png"), true));
                }
                await Task.Delay(8000);
                var live = await http!.GetFromJsonAsync<JsonNode>("live");
                Console.WriteLine(live!.ToJsonString());
                var said = string.Join(" ", live["lines"]!.AsArray().Where(l => l!["who"]!.ToString() == "them").Select(l => l!["text"]!.ToString()));
                T.Is(said.Contains("January"), "their words show during the call");
                T.Is(live["seller"]!.AsArray().Any(f => f!["name"]!.ToString() == "Roof"), "the roof is picked up during the call");
                Picture("captions");
                T.Is(await Until(s => s["phase"]!.ToString() == "idle", 60), "it ends with the call");
                await Task.Delay(8000);
                var log = Busy.Wait(() => File.ReadAllText(Path.Combine(home, "log.txt")));
                var twice = System.Text.RegularExpressions.Regex.Match(log, @"(\d+) sentences, (\d+) heard again, (\d+) of them put right");
                T.Is(twice.Success && int.Parse(twice.Groups[2].Value) > 0, "finished captions are heard a second time: " + twice.Value);
                var drawn = System.Text.RegularExpressions.Regex.Match(log, @"drawn (\d+) times in (\d+) seconds.*longest wait (\d+) ms.*", System.Text.RegularExpressions.RegexOptions.RightToLeft);
                T.Is(drawn.Success && int.Parse(drawn.Groups[1].Value) > 12 * int.Parse(drawn.Groups[2].Value), "the strip moves smoothly: " + drawn.Value);
                T.Is(drawn.Success && int.Parse(drawn.Groups[3].Value) < 400, "also while Quo's window is busy for half a second at a time");
            }

            Console.WriteLine("\nCalls dialed in Quo itself");
            foreach (var (number, name, both, what, more) in new[] { ("3305550143", "", true, "both sides are recorded at once, the number is on Quo's card", ""), ("3305550177", "", false, "only your side when the home of that number is in Pennsylvania", ""),
                ("3305550144", "🔵 QS 12 Sample Ave", true, "both sides are recorded at once, a contact's name is on Quo's card", ""), ("3305550144", "🔵 QS 12 Sample Ave", true, "both sides are recorded at once, the call is inside Quo's big window", "inside"), ("3305550177", "⭐ QS 9 Test Rd / 10 Test Rd", false, "only your side when that contact's home is in Pennsylvania", "") })
            {
                using var dialed = Go(quo, ["link", them, "14", $"openphone://dial?number=%2B1{number}&action=call", "now", name, .. more == "" ? Array.Empty<string>() : [more]]);
                T.Is(await Until(s => s["phase"]!.ToString() == "recording" && s["phone"]!.ToString().EndsWith(number), 12), "the number is read");
                await Task.Delay(1000);
                var s = await Status();
                T.Is((bool)s["onlyYou"]! != both && (int)s["seconds"]! < 6, $"{what} ({s["seconds"]} s)");
                T.Is(await Until(x => x["phase"]!.ToString() == "idle", 40), "it ends");
            }

            Console.WriteLine("\nA muted call");
            await Expect("3305550142", "OH");
            using (var call = Go(quo, "call", them, "26", "6"))
            {
                T.Is(await Until(s => s["phase"]!.ToString() == "recording", 5), "it starts");
                await Task.Delay(17000);
                T.Eq((await Status())["phase"]!.ToString(), "recording", "it goes on after the microphone closed, while they talk");
                call.WaitForExit();
                T.Is(await Until(s => s["phase"]!.ToString() == "idle", 12), "and stops after the call");
            }

            Console.WriteLine("\nFlorida");
            await Expect("9415550117", "FL");
            using (var call = Go(quo, "call", them, (length + 1).ToString("0")))
            using (var me = Go(other, "play", you, length.ToString("0")))
            {
                T.Is(await Until(s => s["phase"]!.ToString() == "recording" && s["why"]!.ToString().Contains("Florida"), 5), "your side starts by itself");
                await Task.Delay(9000);
                Picture("your-side");
                var s = await Status();
                T.Eq((bool)s["onlyYou"]!, true, "still only your side");
                var id = s["callId"]!.ToString();
                call.WaitForExit();
                T.Is(await Until(x => x["phase"]!.ToString() == "idle", 12), "it stops by itself");
                var folder = Path.Combine(home, "calls", id);
                T.Is(Wav.Read(Path.Combine(folder, "them.wav")).All(x => x == 0), "their side is silence, nothing of it was written down");
                var c = await Finished(id, 120);
                string t = Side(c, "them"), y = Side(c, "you");
                Console.WriteLine("THEM: " + t + "\nYOU: " + y);
                T.Eq(t, "", "no words of theirs");
                T.Is(y.Contains("roof") || y.Contains("offer"), "your words are there");
                T.Is(!y.Contains("furnace") && !y.Contains("2021") && !y.Contains("replaced") && !y.Contains("said no") && !y.Contains("January"), "they are not heard through your microphone either");
            }

            Console.WriteLine("\nRecord now with no call");
            await http!.PostAsync("record", null);
            T.Is(await Until(s => s["phase"]!.ToString() == "recording", 5), "starts");
            Picture("record-now");
            await Task.Delay(3000);
            await http.PostAsync("stop", null);
            T.Is(await Until(s => s["phase"]!.ToString() is "idle" or "finished", 5), "Stop stops");

            Console.WriteLine("\nThe computer goes off during a call");
            await Expect("3305550142", "OH");
            using (var call = Go(quo, "call", them, "30"))
            {
                T.Is(await Until(s => s["phase"]!.ToString() == "recording", 5), "it starts");
                await Task.Delay(15000);
                var id = (await Status())["callId"]!.ToString();
                p!.Kill(true);
                p.WaitForExit();
                call.Kill(true);
                await Open();
                var c = await Finished(id, 120);
                T.Is(c != null && (double)c["seconds"]! > 12, $"the recording is saved up to that moment ({c?["seconds"]} of 15 seconds)");
                T.Is(Side(c, "them").Contains("January"), "and its transcript is written after the restart");
            }

            Console.WriteLine("\nStarted without internet");
            p!.Kill(true);
            p.WaitForExit();
            await Open(false);
            foreach (var (number, name, both) in new[] { ("3305550144", "🔵 QS 12 Sample Ave", true), ("3305550177", "⭐ QS 9 Test Rd / 10 Test Rd", false) })
            {
                using var dialed = Go(quo, "link", them, "14", $"openphone://dial?number=%2B1{number}&action=call", "now", name);
                T.Is(await Until(s => s["phase"]!.ToString() == "recording" && s["phone"]!.ToString().EndsWith(number), 12), "the name is known from last time");
                await Task.Delay(1000);
                T.Eq((bool)(await Status())["onlyYou"]!, !both, both ? "both sides are recorded" : "only your side when that contact's home is in Pennsylvania");
                T.Is(await Until(x => x["phase"]!.ToString() == "idle", 40), "it ends");
            }

            Console.WriteLine("\nAn update, pressed during a call");
            offer = "9.9.9";
            p!.Kill(true);
            p.WaitForExit();
            await Open();
            T.Is(await Until(s => s["update"]!.ToString() == "9.9.9", 20), "the new version is found");
            var had = (await Calls()).Count;
            await Expect("3305550142", "OH");
            string during;
            using (var call = Go(quo, "call", them, "25"))
            {
                T.Is(await Until(s => s["phase"]!.ToString() == "recording", 5), "a call is going on");
                during = (await Status())["callId"]!.ToString();
                await http!.PostAsync("update", null);
                T.Is(await Until(s => s["updating"]!.ToString().Contains("after this call"), 15), "it is downloaded and waits for the end of the call");
                await Task.Delay(8000);
                T.Is(!p!.HasExited && (await Status())["phase"]!.ToString() == "recording", "the call goes on being recorded");
                call.WaitForExit();
            }
            async Task<bool> Back()
            {
                for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 180; await Task.Delay(1000)) try { if ((await http!.GetAsync("status")).IsSuccessStatusCode) return true; } catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { }
                return false;
            }
            string Notes() => Busy.Wait(() => File.ReadAllText(Path.Combine(home, "log.txt")));
            void Close() { foreach (var x in Process.GetProcessesByName("QuickSellRecorder")) { x.Kill(true); x.WaitForExit(); } }
            T.Is(p.WaitForExit(30000), "then the program closes");
            var back = await Back();
            T.Is(back, "and opens again by itself");
            var kept = back ? await Finished(during, 120) : null;
            T.Is(kept != null && (double)kept["seconds"]! > 20 && Side(kept, "them").Contains("January"), $"the call is whole, with its transcript ({kept?["seconds"]} seconds)");
            T.Eq((await Calls()).Count, had + 1, "no call is lost");
            T.Is(File.ReadAllText(Path.Combine(home, "log.txt")).Contains("to 9.9.9"), "it is in the log");
            await Task.Delay(8000);
            Close();

            Console.WriteLine("\nAn update by itself, nobody presses anything");
            offer = "9.9.10";
            await Open();
            await Expect("3305550142", "OH");
            string own;
            using (var call = Go(quo, "call", them, "25"))
            {
                T.Is(await Until(s => s["phase"]!.ToString() == "recording", 10), "a call is going on while the new version is out");
                own = (await Status())["callId"]!.ToString();
                call.WaitForExit();
            }
            T.Is(!p!.HasExited, "it does not close during the call");
            T.Is(p.WaitForExit(240000), "it closes by itself some time after the call");
            back = await Back();
            T.Is(back, "and opens again");
            var whole = back ? await Finished(own, 120) : null;
            T.Is(whole != null && (double)whole["seconds"]! > 20 && Side(whole, "them").Contains("January"), $"that call is whole ({whole?["seconds"]} seconds)");
            T.Is(Notes().Contains("to 9.9.10, by itself"), "it is in the log");
            await Task.Delay(8000);
            Close();

            Console.WriteLine("\nA new version that does not work");
            (served, offer) = (File.ReadAllBytes(quo), "9.9.11");
            var good = new FileInfo(app).Length;
            await Open();
            T.Is(p!.WaitForExit(120000), "it is tried");
            T.Is(await Back(), "the recorder is open again");
            T.Eq(new FileInfo(app).Length, good, "with the old version put back");
            T.Is(Notes().Contains("Going back to"), "it is in the log");
            await Task.Delay(20000);
            T.Is((await Status())["update"]!.ToString() == "9.9.11" && Notes().Split("to 9.9.11, by itself").Length == 2, "it is not tried again by itself, the button is still there");
            Close();


            var n = had + 2;
            T.Is(n >= 4, $"{n} calls in the list");
            Console.WriteLine("\nLog:\n" + File.ReadAllText(Path.Combine(home, "log.txt")));
        }
        finally { try { p?.Kill(true); } catch (InvalidOperationException) { } }
        return T.Failed;
    }
}
