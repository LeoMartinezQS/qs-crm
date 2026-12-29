#pragma warning disable CA1416 // this file only runs on Windows
using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder.Tests;

/// <summary>The follow-up note in the real program, with a pretend CRM. A pretend mouse presses what the program says is there.</summary>
static class OnNote
{
    [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32")] static extern void mouse_event(uint what, int x, int y, int data, nint extra);
    [DllImport("user32")] static extern nint GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(nint w);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern nint FindWindow(string? kind, string title);
    [DllImport("user32", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)] static extern int GetWindowText(nint w, StringBuilder t, int max);
    [DllImport("user32", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(nint w, int what);

    [DllImport("user32", EntryPoint = "CreateWindowExW", CharSet = CharSet.Unicode)] static extern nint CreateWindowEx(uint more, string kind, string title, uint style, int x, int y, int w, int h, nint parent, nint menu, nint program, nint data);
    [DllImport("user32")] static extern bool DestroyWindow(nint w);
    [DllImport("user32")] static extern nint GetDC(nint w);
    [DllImport("user32")] static extern int ReleaseDC(nint w, nint c);
    [DllImport("gdi32")] static extern int GetPixel(nint c, int x, int y);

    static void Picture(string file) => Process.Start(new ProcessStartInfo("powershell", ["-NoProfile", "-Command",
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('" + file + "')"]) { UseShellExecute = false })!.WaitForExit(15000);

    public static async Task<int> Run(string app, string pictures)
    {
        Directory.CreateDirectory(pictures);
        var home = Path.Combine(Path.GetTempPath(), "qs-note-test");
        if (Directory.Exists(home)) Directory.Delete(home, true);
        Directory.CreateDirectory(home);
        File.WriteAllText(Path.Combine(home, "settings.json"), """{"welcomed":true}""");

        /* A pretend Quo that is installed, with a logo of its own: a yellow-green circle. The tab takes the logo from there. */
        const string links = @"Software\Classes\openphone";
        var hadQuo = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(links) != null;
        if (!hadQuo)
        {
            File.WriteAllBytes(Path.Combine(home, "quo.ico"), Circle());
            using var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(links + @"\shell\open\command");
            k.SetValue("", $"\"{Path.Combine(home, "quo.ico")}\" \"%1\"");
        }
        static byte[] Circle()
        {
            const int n = 64;
            var m = new MemoryStream();
            using var w = new BinaryWriter(m);
            foreach (var v in new short[] { 0, 1, 1 }) w.Write(v);
            w.Write(new byte[] { n, n, 0, 0 }); w.Write((short)1); w.Write((short)32); w.Write(40 + n * n * 4 + n * 8); w.Write(22);
            w.Write(40); w.Write(n); w.Write(n * 2); w.Write((short)1); w.Write((short)32);
            for (var i = 0; i < 6; i++) w.Write(0);
            for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) w.Write(Math.Pow(x - 31.5, 2) + Math.Pow(y - 31.5, 2) < 1024 ? 0xFFEDFC47 : 0u);
            w.Write(new byte[n * 8]);
            return m.ToArray();
        }

        /* The pretend CRM: a list that can change, and everything it was told. */
        var told = new List<(string Fn, string Args)>();
        var gone = new HashSet<string>();
        var (mark, news, refuse, down) = (1, false, false, false);
        var born = DateTimeOffset.UtcNow;
        long Ago(double hours) => born.AddHours(-hours).ToUnixTimeMilliseconds();
        object Row(string id, string address, string name, string kind, string why, string say, double hours, int days = 0, bool star = false, string mine = "", string phone = "3305550142", string due = "", string status = "Contacted", int asked = 1) =>
            new { id, address, city = "Test City", state = "OH", name, owner = false, phone, star, kind, why, days, say, mine, asked, at = Ago(hours), status, due, queued = false };
        object Sent(string id, string address, string name, double hours, string how, string say, string got) => new { id, address, city = "Test City", state = "OH", name, phone = "3305550142", star = false, at = Ago(hours), how, say, got };
        object Feed()
        {
            var rows = new List<object>();
            if (news) rows.Add(Row("n", "77 Fresh Reply Rd", "Dana Sample", "dispo", "back", "Yes, still available. What are you thinking?", 0.01, mine: "Is 77 Fresh Reply Rd still available?"));
            rows.AddRange([
                Row("a", "318 Sample Ave", "Pat Example", "dispo", "back", "Yes it is, price is firm, upper unit occupied. 950 a month until next July", 3, star: true, mine: "Is 318 Sample Ave still available?"),
                Row("b", "2566 Example Dr NW", "Sam Tester", "dispo", "due", "", 60, due: DateTime.Today.ToString("yyyy-MM-dd")),
                Row("c", "7020 Pretend Ct SE", "", "dispo", "talk", "", 26, 1),
                Row("d", "14 Nowhere St", "Lee Nobody", "dispo", "none", "", 120, 5, phone: ""),
                Row("e", "1104 Quiet Ln", "Alex Silent", "ask", "text", "Is 1104 Quiet Ln still available?", 98, 4, asked: 2),
                Row("f", "52 Waiting Rd", "Jo Patient", "ask", "offer", "", 50, 2),
                Row("g", "9 Starred Blvd", "Kim Bright", "", "", "", 20, star: true, due: DateTime.Today.AddDays(3).ToString("yyyy-MM-dd"))]);
            for (var i = 1; i <= 12; i++) rows.Add(Row("m" + i, $"{i}00 Many Homes Ave", "Agent Number " + i, "ask", "text", "Is the property vacant right now?", 30 + i * 9, 1 + i / 3));
            return new { mark = "m" + mark, day = DateTime.Today.ToString("yyyy-MM-dd"), rows = rows.Where(r => !gone.Contains((string)r.GetType().GetProperty("id")!.GetValue(r)!)).ToArray(),
                sent = new[] { Sent("a", "318 Sample Ave", "Pat Example", 6, "text", "Is 318 Sample Ave still available?", "answer"), Sent("e", "1104 Quiet Ln", "Alex Silent", 20, "text", "Is 1104 Quiet Ln still available?", ""), Sent("f", "52 Waiting Rd", "Jo Patient", 50, "offer", "", "") } };
        }
        const string at = "http://127.0.0.1:47998/";
        using var crm = new HttpListener { Prefixes = { at } };
        crm.Start();
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var x = await crm.GetContextAsync();
                /* The program also looks for updates here. There are none. */
                if (x.Request.HttpMethod != "POST") { x.Response.StatusCode = 404; x.Response.Close(); continue; }
                var ask = JsonNode.Parse(await new StreamReader(x.Request.InputStream, Encoding.UTF8).ReadToEndAsync())!;
                var fn = ask["fn"]!.ToString();
                object answer = new { ok = true, data = new { } };
                lock (told)
                {
                    if (fn == "notes") answer = new { ok = true, data = ask["args"]![0]!.ToString() == "m" + mark ? new { mark = "m" + mark } : Feed() };
                    else if (fn == "textSetup") answer = new { ok = true, data = new { lines = new[] { new { id = "LINE1", name = "Test" } } } };
                    else
                    {
                        told.Add((fn, ask["args"]!.ToJsonString()));
                        if (refuse) answer = new { ok = false, error = "Quo said no" };
                        else { gone.Add(ask["args"]![0]!.ToString()); mark++; }
                    }
                }
                if (down) x.Response.StatusCode = 500;
                var bytes = JsonSerializerBytes(answer);
                try { await x.Response.OutputStream.WriteAsync(bytes); x.Response.Close(); } catch (HttpListenerException) { }
            }
        });
        static byte[] JsonSerializerBytes(object o) => System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(o);
        List<(string Fn, string Args)> Told() { lock (told) return [.. told]; }

        (string Fn, string Args) Last() => Told().LastOrDefault();
        Process Open() => Process.Start(new ProcessStartInfo(app, "--started-by-windows") { UseShellExecute = false, Environment = { ["QS_RECORDER_HOME"] = home, ["QS_RECORDER_CRM"] = at, ["QS_RECORDER_UPDATES"] = at + "none/", ["QS_RECORDER_BOOK"] = "{}", ["QS_RECORDER_NAMES"] = "{}" } })!;
        JsonNode? Seen() { try { return JsonNode.Parse(Busy.Wait(() => File.ReadAllText(Path.Combine(home, "note.json")))); } catch (Exception e) when (e is IOException or System.Text.Json.JsonException) { return null; } }
        bool Has(string name) => Seen()?["at"]?[name] != null;
        async Task<bool> Until(Func<bool> ok, double seconds) { for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < seconds; await Task.Delay(100)) if (ok()) return true; Console.WriteLine("      still: " + Seen()?.ToJsonString()); return false; }
        async Task Press(string name)
        {
            if (!await Until(() => Has(name), 6)) { T.Is(false, $"there is a button \"{name}\""); return; }
            await Task.Delay(550);
            var r = Seen()!["at"]![name]!.AsArray().Select(v => (int)v!).ToArray();
            SetCursorPos(r[0] + Math.Min(r[2] / 2, 60), r[1] + Math.Min(r[3] / 2, 20));
            await Task.Delay(60);
            mouse_event(2, 0, 0, 0, 0); mouse_event(4, 0, 0, 0, 0);
            await Task.Delay(400);
        }
        async Task Shot(string name) { SetCursorPos(5, 5); await Task.Delay(400); Picture(Path.Combine(pictures, name + ".png")); }
        async Task Setting(string name, string value) { var f = Path.Combine(home, "settings.json"); var s = JsonNode.Parse(File.ReadAllText(f))!; s[name] = JsonNode.Parse(value); File.WriteAllText(f, s.ToJsonString()); await Task.CompletedTask; }

        SetCursorPos(5, 5);
        /* A plain window he is working in. */
        using var work = Process.Start(new ProcessStartInfo("notepad") { UseShellExecute = false })!;
        await Task.Delay(5000);
        work.Refresh();
        SetForegroundWindow(work.MainWindowHandle);
        await Task.Delay(500);
        var mine = GetForegroundWindow();
        nint Front() { var f = GetForegroundWindow(); if (f != mine) { var t = new StringBuilder(200); GetWindowText(f, t, 200); Console.WriteLine($"      in front: \"{t}\""); } return f; }
        var p = Open();
        try
        {
            Console.WriteLine("\nThe follow-up note");
            T.Is(await Until(() => Has("row-a"), 40), "it opens by itself and shows who waits for him");
            T.Eq(Front(), mine, "without taking the keyboard");
            T.Is((GetWindowLong(FindWindow(null, "Follow-ups"), -20) & 0x88) == 0x88, "on top of the other windows, not in the taskbar");
            await Shot("note-turn");
            T.Is(await Until(() => Has("folded"), 40), "nobody touched it, so it folds");
            await Shot("note-folded");
            var tab = Seen()!["at"]!["folded"]!.AsArray().Select(v => (int)v!).ToArray();
            int Dot(int x, int y) { var c = GetDC(0); var v = GetPixel(c, tab[0] + tab[2] * x / 98, tab[1] + tab[3] * y / 48); ReleaseDC(0, c); return (v & 255) << 16 | v & 0xFF00 | v >> 16; }
            T.Eq($"{Dot(18, 24):X6} {Dot(7, 13):X6} {Dot(90, 40):X6}", hadQuo ? $"{Dot(18, 24):X6} 0B0E10 0B0E10" : "EDFC47 0B0E10 0B0E10", "the folded tab is dark and shows the logo of the Quo that is installed, round corners and all");
            T.Is(Seen()!["bell"]?.GetValue<bool>() == false, "no bell when nobody wrote back");
            T.Eq(Front(), mine, "he can go on typing");

            lock (told) { news = true; mark++; }
            T.Is(await Until(() => Has("row-n"), 8), "somebody wrote back: it opens");
            T.Eq(Front(), mine, "again without taking the keyboard");
            await Shot("note-reply");
            T.Is(await Until(() => Has("folded"), 40), "he did not look, so it folds again");
            await Task.Delay(2500);
            await Shot("note-bell");
            T.Eq($"{Dot(18, 24):X6} {Seen()!["bell"]?.GetValue<bool>()}", "ECB22E True", "with a bell in place of the logo");

            /* The Slack note lies just above it, too near. He drags his tab a little, then to the top edge, to the left one and back. */
            int[] Tab() => Seen()!["at"]!["folded"]!.AsArray().Select(v => (int)v!).ToArray();
            async Task Drag(int x, int y)
            {
                var t = Tab();
                SetCursorPos(t[0] + 50, t[1] + 20); await Task.Delay(80);
                mouse_event(2, 0, 0, 0, 0); await Task.Delay(80);
                for (var i = 1; i <= 10; i++) { SetCursorPos(t[0] + 50 + (x - t[0]) * i / 10, t[1] + 20 + (y - t[1]) * i / 10); await Task.Delay(30); }
                mouse_event(4, 0, 0, 0, 0); await Task.Delay(500);
            }
            var home0 = Tab();
            var slack = CreateWindowEx(0x88, "Static", "Slack Note", 0x90000000, home0[0], home0[1] - 50, home0[2], home0[3], 0, 0, 0, 0);
            await Drag(home0[0], home0[1] + 5);
            T.Eq((Tab()[0], Tab()[1]), (home0[0], home0[1] - 50 + home0[3] + 12), "dropped next to the Slack tab, it keeps 12 pixels away");
            await Shot("note-two-tabs");
            await Drag(300, 30);
            T.Eq((Tab()[0], Tab()[1]), (300, 0), "it can lie on the top edge");
            await Shot("note-top");
            await Drag(40, 200);
            T.Eq((Tab()[0], Tab()[1]), (0, 200), "and on the left one");
            await Shot("note-left");
            await Drag(home0[0] - 30, home0[1]);
            T.Eq(Tab()[0], home0[0], "and on the right one again");
            await Press("folded");
            T.Is(await Until(() => Has("note"), 5), "it opens");
            var note = Seen()!["at"]!["note"]!.AsArray().Select(v => (int)v!).ToArray();
            T.Is(note[0] + note[2] + 12 <= home0[0], "and the open note leaves the Slack tab free");
            DestroyWindow(slack);
            T.Is(await Until(() => Has("row-n") && Seen()!["bell"]?.GetValue<bool>() == false, 5), "he looks, and the bell is gone");
            await Press("row-n");
            T.Is(await Until(() => Has("box"), 5), "a press on it opens the lead with a box to write in");
            await Shot("note-open");

            /* He goes on in his own window. */
            SetForegroundWindow(mine);
            T.Is(await Until(() => Has("folded"), 5), "it folds when he goes on somewhere else");
            await Press("folded");
            T.Is(await Until(() => Has("pin"), 5), "a press on the tab opens it");
            await Press("pin");
            SetForegroundWindow(mine);
            await Task.Delay(1500);
            T.Is(Has("pin") && !Has("folded"), "pinned, it stays open");

            await Press("tab-ask");
            await Shot("note-no-answer");
            if (!Has("box")) await Press("row-e");
            T.Eq(Seen()!["text"]!.ToString(), "Is 1104 Quiet Ln still available?", "the question stands ready to be asked again");
            await Shot("note-ask-open");
            await Press("send");
            T.Is(await Until(() => Has("undo"), 3), "Send text can be taken back");
            await Shot("note-undo");
            await Press("undo");
            await Task.Delay(9500);
            T.Eq(Told().Count, 0, "Undo: nothing was sent");
            T.Is(Has("row-e") && Seen()!["text"]!.ToString() == "Is 1104 Quiet Ln still available?", "and the text is still there");
            var clock = Stopwatch.StartNew();
            await Press("send");
            T.Is(!Has("row-e"), "sent: the lead leaves the list at once");
            T.Is(await Until(() => Told().Count > 0, 15) && clock.Elapsed.TotalSeconds > 7.5, $"the text goes out after 8 seconds ({clock.Elapsed.TotalSeconds:0.0})");
            await Task.Delay(3000);
            T.Eq(string.Join(" ", Told()), """(sendText, ["e",{"to":"3305550142","from":"LINE1","text":"Is 1104 Quiet Ln still available?"}])""", "once, to the right number");

            await Press("row-f");
            await Press("tomorrow");
            T.Is(await Until(() => Told().Count == 2, 15), "a next date is saved");
            T.Eq(Last(), ("updateLead", $$"""["f",{"Follow Up":"{{DateTime.Today.AddDays(1):yyyy-MM-dd}}"}]"""), "the right one");
            await Press("tab-turn");
            await Press("row-a");
            await Shot("note-turn-open");
            await Press("skip");
            T.Is(await Until(() => Told().Count == 3, 15) && Last().Fn == "addActivity", "a reply that skipped the question is marked");
            await Press("row-d");
            T.Is(!Has("send") && !Has("call") && Has("tomorrow"), "no number: no text and no call");
            await Press("pass");
            T.Is(await Until(() => Told().Count == 4, 15) && Last().Args.Contains("Dead"), "Pass is saved");

            refuse = true;
            await Press("row-c");
            await Press("week");
            T.Is(await Until(() => Told().Count == 5, 15) && await Until(() => Has("row-c"), 5), "when the CRM says no, the lead comes back");
            await Press("row-c");
            await Shot("note-refused");
            refuse = false;
            await Press("tab-star");
            T.Is(await Until(() => Has("row-g"), 3), "starred homes have their own list");
            await Shot("note-starred");
            await Press("tab-sent");
            await Press("row-f");
            await Shot("note-sent");

            Console.WriteLine("\nClosed while something waits");
            await Press("tab-turn");
            await Press("row-n");
            await Press("days");
            p.Kill(); p.WaitForExit();
            await Setting("noteDark", "false");
            await Setting("notePin", "false");
            down = true;
            p = Open();
            T.Is(await Until(() => Has("folded") || Has("row-n"), 30), "started without the CRM it is there");
            down = false;
            await Task.Delay(3000);
            if (!Has("row-n")) await Press("folded");
            await Press("tab-ask");
            await Press("row-m1");
            await Shot("note-light");
            await Press("fold");
            T.Is(await Until(() => Has("folded"), 3), "Fold folds it");
            await Shot("note-light-folded");
            var cpu = p.TotalProcessorTime;
            await Task.Delay(10000);
            p.Refresh();
            Console.WriteLine($"      folded, the whole program uses {(p.TotalProcessorTime - cpu).TotalMilliseconds / 100:0.0}% of one processor");
            var log = File.ReadAllText(Path.Combine(home, "log.txt"));
            T.Is(!log.Contains("went wrong in the follow-up note"), "nothing went wrong inside");
            Console.WriteLine("\nLog:\n" + log);
        }
        finally { if (!hadQuo) Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(links, false); try { p.Kill(true); } catch (InvalidOperationException) { } try { work.Kill(true); } catch (InvalidOperationException) { } }
        return T.Failed;
    }
}
