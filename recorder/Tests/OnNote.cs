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
    [DllImport("user32")] static extern void keybd_event(byte key, byte scan, uint what, nint extra);
    [DllImport("user32")] static extern nint GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(nint w);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern nint FindWindow(string? kind, string title);
    [DllImport("user32", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)] static extern int GetWindowText(nint w, StringBuilder t, int max);
    [DllImport("user32", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(nint w, int what);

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

        var place = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Notes Layout", "place.txt");
        if (File.Exists(place)) File.Delete(place);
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
        var (mark, news, more, refuse, down, liked) = (1, false, false, false, false, false);
        var born = DateTimeOffset.UtcNow;
        long Ago(double hours) => born.AddHours(-hours).ToUnixTimeMilliseconds();
        object Row(string id, string address, string name, string kind, string why, string say, double hours, int days = 0, bool star = false, string mine = "", string phone = "3305550142", string due = "", string status = "Contacted", int asked = 1) =>
            new { id, address, city = "Test City", state = "OH", name, owner = false, phone, star, kind, why, days, say, mine, asked, at = Ago(hours), status, due, queued = false };
        object Sent(string id, string address, string name, double hours, string how, string say, string got) => new { id, address, city = "Test City", state = "OH", name, phone = "3305550142", star = false, at = Ago(hours), how, say, got };
        object Feed()
        {
            var rows = new List<object>();
            if (news) rows.Add(Row("n", "77 Fresh Reply Rd", "Dana Sample", "dispo", "back", "Yes, still available. What are you thinking?", 0.01, mine: "Is 77 Fresh Reply Rd still available?"));
            if (more) rows.Add(Row("n2", "8 Second Reply St", "Max Sample", "dispo", "back", "Seller wants to know when you can close", 0.005, mine: "Is 8 Second Reply St still available?"));
            if (liked) rows.Add(Row("r", "5 Thumbs Up Way", "Ray Sample", "dispo", "back", "Liked \u201CI just sent it\u201D", 0.02));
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
        var oldCrm = false;
        /* The newest message and the 5 before it: a call with a recording on this laptop, a voicemail, a photo, a PDF, a link. */
        object[] Chat()
        {
            object One(string id, string kind, bool mine, double hours, string text, double seconds = 0, bool answered = false, params (string, string)[] files) => new { id, kind, mine, at = Ago(hours), text, failed = false, seconds, answered, files = files.Select(f => new { url = f.Item1, type = f.Item2 }).ToArray() };
            return [One("T1", "text", true, 50, "Is 77 Fresh Reply Rd still available?"), One("C1", "call", true, 49, "", 6, true), One("V1", "voicemail", false, 30, "Hi, call me back about the house", 3, false, (at + "voice", "audio/wav")),
                One("T2", "text", false, 29, "Here is the roof", 0, false, (at + "photo", "image/bmp"), (at + "pdf", "application/pdf")), One("T3", "text", true, 28, "Thanks, more here: https://example.com/listing."), One("T4", "text", false, 0.01, "Yes, still available. What are you thinking?")];
        }
        static byte[] Paper()
        {
            const string draw = "BT /F1 40 Tf 60 700 Td (Rent roll) Tj ET";
            var parts = new[] { "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", $"<</Length {draw.Length}>>stream\n{draw}\nendstream", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>" };
            var (s, spots) = ("%PDF-1.4\n", new List<int>());
            for (var i = 0; i < parts.Length; i++) { spots.Add(s.Length); s += $"{i + 1} 0 obj{parts[i]}endobj\n"; }
            var x = s.Length;
            return Encoding.ASCII.GetBytes(s + $"xref\n0 6\n0000000000 65535 f \n{string.Concat(spots.Select(o => $"{o:0000000000} 00000 n \n"))}trailer<</Size 6/Root 1 0 R>>\nstartxref\n{x}\n%%EOF");
        }
        static byte[] Beep()
        {
            var m = new MemoryStream();
            using var w = new BinaryWriter(m);
            const int rate = 16000, n = rate * 6;
            w.Write("RIFF"u8); w.Write(36 + n * 2); w.Write("WAVEfmt "u8); w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(rate); w.Write(rate * 2); w.Write((short)2); w.Write((short)16); w.Write("data"u8); w.Write(n * 2);
            for (var i = 0; i < n; i++) w.Write((short)(3000 * Math.Sin(i * 0.17)));
            return m.ToArray();
        }
        using var crm = new HttpListener { Prefixes = { at } };
        crm.Start();
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var x = await crm.GetContextAsync();
                /* The program also looks for updates here. There are none. */
                if (x.Request.Url!.AbsolutePath is "/photo" or "/voice" or "/pdf")
                {
                    var file = x.Request.Url.AbsolutePath switch { "/photo" => Circle(), "/pdf" => Paper(), _ => Beep() };
                    try { await x.Response.OutputStream.WriteAsync(file); x.Response.Close(); } catch (HttpListenerException) { }
                    continue;
                }
                if (x.Request.HttpMethod != "POST") { x.Response.StatusCode = 404; x.Response.Close(); continue; }
                var ask = JsonNode.Parse(await new StreamReader(x.Request.InputStream, Encoding.UTF8).ReadToEndAsync())!;
                var fn = ask["fn"]!.ToString();
                object answer = new { ok = true, data = new { } };
                lock (told)
                {
                    if (fn == "notes") answer = new { ok = true, data = ask["args"]![0]!.ToString() == "m" + mark ? new { mark = "m" + mark } : Feed() };
                    else if (fn == "textSetup") answer = new { ok = true, data = new { lines = new[] { new { id = "LINE1", name = "Test" } } } };
                    else if (fn == "quoChat") answer = oldCrm ? new { ok = false, error = "No such function" } : new { ok = true, data = Chat() };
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
        /* Turns the wheel until this is fully in sight. */
        async Task<bool> Find(string name)
        {
            for (var i = 0; i < 40; i++)
            {
                var at = Seen()?["at"];
                int[] Of(string n) => at?[n]?.AsArray().Select(v => (int)v!).ToArray() ?? [];
                var (r, n) = (Of(name), Of("note"));
                if (n.Length == 0) return false;
                if (r.Length > 0 && r[1] >= n[1] + 136 && r[1] + r[3] <= n[1] + n[3] - 40) return true;
                SetCursorPos(n[0] + 12, n[1] + n[3] / 2);
                mouse_event(0x800, 0, 0, i < 15 ? 120 : -120, 0);
                await Task.Delay(400);
            }
            Console.WriteLine($"      not in sight: {name}");
            return false;
        }
        async Task Shot(string name) { SetCursorPos(5, 5); await Task.Delay(400); Picture(Path.Combine(pictures, name + ".png")); }
        async Task Setting(string name, string value) { var f = Path.Combine(home, "settings.json"); var s = JsonNode.Parse(File.ReadAllText(f))!; s[name] = JsonNode.Parse(value); File.WriteAllText(f, s.ToJsonString()); await Task.CompletedTask; }

        /* A call that the recorder kept, which Quo knows as C1. */
        var kept = Path.Combine(home, "calls", "20261227-100000");
        Directory.CreateDirectory(kept);
        File.WriteAllBytes(Path.Combine(kept, "call.wav"), Beep());
        File.WriteAllText(Path.Combine(kept, "call.json"), Json.To(new CallRecord { Id = "20261227-100000", StartedAt = DateTimeOffset.Now.AddHours(-49), Seconds = 6, App = "Quo", QuoId = "C1", Status = "done" }));

        var proof = Path.Combine(home, "scroll.txt");
        using (var check = Process.Start(new ProcessStartInfo(app, ["--scroll-test", proof]) { UseShellExecute = false })!)
        {
            Console.WriteLine("\nThe scrolling all notes share");
            var ended = check.WaitForExit(60000);
            Console.WriteLine(File.Exists(proof) ? File.ReadAllText(proof) : "      nothing written");
            T.Is(ended && check.ExitCode == 0, "it passes its own test");
        }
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
            T.Is(await Until(() => Has("folded"), 40), "it starts as a folded tab");
            await Task.Delay(3000);
            T.Is(Has("folded") && !Has("note"), "and does not open by itself");
            T.Eq(Front(), mine, "nor take the keyboard");
            await Press("folded");
            T.Is(await Until(() => Has("row-a"), 10), "a press opens it and shows who waits for him");
            T.Is((GetWindowLong(FindWindow(null, "Follow-ups"), -20) & 0x88) == 0x88, "on top of the other windows, not in the taskbar");
            await Shot("note-turn");
            SetForegroundWindow(mine);
            T.Is(await Until(() => Has("folded"), 40), "he goes on somewhere else, so it folds");
            await Shot("note-folded");
            var tab = Seen()!["at"]!["folded"]!.AsArray().Select(v => (int)v!).ToArray();
            int Pixel(int x, int y) { var c = GetDC(0); var v = GetPixel(c, x, y); ReleaseDC(0, c); return (v & 255) << 16 | v & 0xFF00 | v >> 16; }
            int Dot(int x, int y) => Pixel(tab[0] + tab[2] * x / 98, tab[1] + tab[3] * y / 48);
            int Off(int a, int b) => Enumerable.Range(0, 3).Max(i => Math.Abs((a >> i * 8 & 255) - (b >> i * 8 & 255)));
            T.Is((hadQuo || Off(Dot(18, 24), 0xEDFC47) < 8) && Dot(7, 13) == 0x0B0E10 && Dot(90, 40) == 0x0B0E10, $"the folded tab is dark and shows the logo of the Quo that is installed, round corners and all ({Dot(18, 24):X6} {Dot(7, 13):X6} {Dot(90, 40):X6})");
            T.Is(Seen()!["bell"]?.GetValue<bool>() == false, "no bell when nobody wrote back");
            T.Eq(Front(), mine, "he can go on typing");

            lock (told) { liked = true; mark++; }
            await Task.Delay(4000);
            T.Is(!Has("card-reply") && Has("folded") && Seen()!["bell"]?.GetValue<bool>() == false, "a reaction: no card, no bell, and it stays folded");
            lock (told) { liked = false; news = true; mark++; }
            T.Is(await Until(() => Has("card-reply"), 8), "somebody wrote back: a card comes in");
            T.Eq(Front(), mine, "without taking the keyboard");
            await Shot("note-card");
            T.Is(Has("folded") && !Has("note"), "and the note stays folded");
            var reply = Seen()!["at"]!["card-reply"]!.AsArray().Select(v => (int)v!).ToArray();
            T.Is(Off(Pixel(reply[0] + reply[2] / 2, reply[1]), 0x36CDFF) < 60 && Off(Pixel(reply[0] + 12, reply[1] + 12), 0x060709) < 8, $"the card is where its buttons are ({Pixel(reply[0] + reply[2] / 2, reply[1]):X6} {Pixel(reply[0] + 12, reply[1] + 12):X6})");
            T.Is(await Until(() => !Has("card-reply"), 16), "nobody touched it, so it leaves");
            await Shot("note-bell");
            T.Eq($"{Dot(18, 24):X6} {Seen()!["bell"]?.GetValue<bool>()}", "ECB22E True", "the tab keeps a bell in place of the logo");

            /* Three notes share one layout. He drags this one's tab to other edges; then another note moves the row. */
            int[] Tab() => Seen()!["at"]!["folded"]!.AsArray().Select(v => (int)v!).ToArray();
            async Task Drag(int x, int y)
            {
                var t = Tab();
                SetCursorPos(t[0] + 50, t[1] + 20); await Task.Delay(80);
                mouse_event(2, 0, 0, 0, 0); await Task.Delay(80);
                for (var i = 1; i <= 10; i++) { SetCursorPos(t[0] + 50 + (x - t[0] - 50) * i / 10, t[1] + 20 + (y - t[1] - 20) * i / 10); await Task.Delay(30); }
                mouse_event(4, 0, 0, 0, 0); await Task.Delay(500);
            }
            var first = Tab();
            string Line() => File.ReadAllText(place).Trim();
            await Drag(420, 30);
            T.Eq(($"{Tab()[0]},{Tab()[1]}", Line()), ("370,0", "T,150"), "dragged to the top edge, the row of three stands there");
            await Shot("note-top");
            await Drag(30, 300);
            T.Eq((Tab()[0], Line()[0]), (0, 'L'), "to the left one");
            await Shot("note-left");
            await Drag(first[0] + 60, first[1] + 20);
            T.Eq((Tab()[0], Line()[0]), (first[0], 'R'), "and to the right one again");
            File.WriteAllText(place, "R,200");
            await Task.Delay(1000);
            T.Eq((Tab()[0], Tab()[1]), (first[0], 320), "another note moves the row: this tab goes with it, in the third place");
            await Shot("note-row-moved");
            await Press("folded");
            T.Is(await Until(() => Has("note"), 5), "it opens");
            int[] Spot() => Seen()?["at"]?["note"]?.AsArray().Select(v => (int)v!).ToArray() ?? [0, 0, 0, 0];
            var note = Spot();
            T.Eq(note[0] + note[2] + 12, first[0], "right beside the three tabs");
            await Press("fold");
            /* A window like the open Slack note, in the same spot. */
            using (var slack = Process.Start(new ProcessStartInfo("powershell", ["-NoProfile", "-Command",
                $"Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.Form; $f.Text='Slack Note'; $f.FormBorderStyle='None'; $f.StartPosition='Manual'; $f.SetBounds({note[0]},{note[1]},{note[2]},{note[3]}); $f.TopMost=$true; $f.ShowDialog()"]) { UseShellExecute = false, CreateNoWindow = true })!)
            {
                T.Is(await Until(() => FindWindow(null, "Slack Note") != 0, 30), "the Slack note is open");
                await Task.Delay(500);
                await Press("folded");
                T.Is(await Until(() => Has("note"), 5) && Spot()[0] + note[2] + 12 == note[0], "opened next to it, 12 pixels apart: " + string.Join(",", Spot()));
                await Shot("note-beside-slack");
                slack.Kill(true);
            }
            T.Is(await Until(() => Spot().SequenceEqual(note), 6), "the Slack note closes: it takes its place");
            File.WriteAllText(place, "T,150");
            T.Is(await Until(() => Spot()[0] == 260 && Spot()[1] == 60, 8), "the row goes to the top edge: the open note goes along, under it: " + string.Join(",", Spot()));
            await Shot("note-under-top");
            File.WriteAllText(place, "R,200");
            await Task.Delay(500);
            T.Is(await Until(() => Has("row-n") && Seen()!["bell"]?.GetValue<bool>() == false, 5), "he looks, and the bell is gone");
            await Press("row-n");
            T.Is(await Until(() => Has("box"), 5), "a press on it opens the lead with a box to write in");
            T.Is(await Until(() => Has("send") && Has("box") && Has("link-T3-0") && (int)Seen()!["photos"]! == 1, 8), "the newest messages stand over it, and the box and the buttons are in sight");
            await Shot("note-open");
            int Pos() => (int)Seen()!["pos"]!;
            var low = Pos();
            var field = Seen()!["at"]!["box"]!.AsArray().Select(v => (int)v!).ToArray();
            SetCursorPos(field[0] + 40, field[1] + 20); await Task.Delay(100);
            mouse_event(0x800, 0, 0, 120, 0); await Task.Delay(60);
            var half = Pos();
            await Task.Delay(700);
            T.Is(Pos() < low && half >= Pos(), $"the wheel glides, also over the box he writes in, and stays there ({low}, {half}, {Pos()})");
            T.Is(await Find("file-T2-1") && await Find("photo-T2-0") && await Find("sound-V1-0") && await Find("call-C1"), "further up a PDF, a photo, a voicemail and the recording of the call from this laptop");
            await Find("sound-V1-0");
            await Shot("note-further-up");
            await Press("sound-V1-0");
            T.Is(await Until(() => Seen()!["plays"]!.ToString() == "sound-V1-0" && (double)Seen()!["played"]! > 0.5, 6), $"the voicemail plays ({Seen()!["fault"]})");
            await Shot("note-plays");
            await Find("call-C1");
            await Press("call-C1");
            T.Is(await Until(() => Seen()!["plays"]!.ToString() == "call-C1", 5), "the recording plays, and the voicemail stops");
            await Press("call-C1");
            T.Eq(Seen()!["plays"]!.ToString(), "", "a second press stops it");
            await Find("file-T2-1");
            await Press("file-T2-1");
            T.Is(await Until(() => Seen()!["shows"]!.ToString() == "PageView", 15), "the PDF opens in a window beside the note: " + Seen()!["shows"]);
            await Task.Delay(1500);
            var (seen, beside) = (Seen()!["at"]!["viewer"]!.AsArray().Select(v => (int)v!).ToArray(), Spot());
            T.Is(Has("note") && (seen[0] + seen[2] + 12 <= beside[0] || seen[0] >= beside[0] + beside[2] + 12), $"12 pixels away or more, and the note stays open ({string.Join(",", seen)} and {string.Join(",", beside)})");
            await Shot("note-pdf");
            await Find("photo-T2-0");
            await Press("photo-T2-0");
            T.Is(await Until(() => Seen()!["shows"]!.ToString() == "PictureView", 10), "the photo opens big in its place: " + Seen()!["shows"]);
            await Shot("note-photo");
            keybd_event(27, 0, 0, 0); keybd_event(27, 0, 2, 0);
            T.Is(await Until(() => !Has("viewer"), 5) && Has("note"), "Esc closes it");

            /* He goes on in his own window. */
            SetForegroundWindow(mine);
            T.Is(await Until(() => Has("folded"), 5), "it folds when he goes on somewhere else");
            lock (told) { more = true; mark++; }
            await Press("card-reply");
            T.Is(await Until(() => Has("box") && Seen()!["opened"]!.ToString() == "n2", 5), "Reply on a card opens that lead with the box to write in");
            lock (told) { gone.Add("n2"); mark++; }
            SetForegroundWindow(mine);
            T.Is(await Until(() => Has("folded"), 5), "and it folds again");
            await Press("folded");
            T.Is(await Until(() => Has("pin"), 5), "a press on the tab opens it");
            await Press("pin");
            SetForegroundWindow(mine);
            await Task.Delay(1500);
            T.Is(Has("pin") && !Has("folded"), "pinned, it stays open");

            await Press("tab-ask");
            await Shot("note-no-answer");
            /* The bar at the right edge, dragging the list, and the keyboard. */
            var pane = Seen()!["at"]!["note"]!.AsArray().Select(v => (int)v!).ToArray();
            async Task Pull(int x, int y0, int y1)
            {
                SetCursorPos(x, y0); await Task.Delay(80);
                mouse_event(2, 0, 0, 0, 0); await Task.Delay(80);
                for (var i = 1; i <= 10; i++) { SetCursorPos(x, y0 + (y1 - y0) * i / 10); await Task.Delay(20); }
                await Task.Delay(200);
                mouse_event(4, 0, 0, 0, 0); await Task.Delay(500);
            }
            async Task Hit(byte key) { keybd_event(key, 0, 1, 0); keybd_event(key, 0, 3, 0); await Task.Delay(700); }
            var right = pane[0] + pane[2] - 6;
            await Pull(right, pane[1] + 90, pane[1] + 400);
            var bottom = Pos();
            await Shot("note-bar");
            T.Is(bottom > 200, "the bar can be pulled down: " + bottom);
            await Pull(pane[0] + 150, pane[1] + 200, pane[1] + 300);
            T.Is(Pos() < bottom - 60 && Seen()!["opened"]!.ToString() == "", $"the list itself can be pulled, and no lead opens by it: {Pos()}");
            await Hit(0x24);
            T.Eq(Pos(), 0, "Home goes to the top");
            await Hit(0x22);
            T.Is(Pos() > 100, "Page Down goes down: " + Pos());
            await Hit(0x24);
            Console.WriteLine($"      the slowest drawing of the list took {Seen()!["slow"]} ms");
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
