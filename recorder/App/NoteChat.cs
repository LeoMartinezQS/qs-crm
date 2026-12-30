using System.Diagnostics;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace QuickSell.Recorder.App;

/// <summary>The last messages with one person, in the opened lead: who wrote what and when, with the photos, files, links, voicemails and
/// recordings. Leo, Dec 29 2026: "see the past 5 messages on the sticky note", "play recording and show file and photos, links".</summary>
sealed partial class NoteWindow
{
    sealed class Talk { public List<ChatItem>? Items; public string Wrong = ""; public DateTime AskedAt; public long Upto; public bool Asking; }
    readonly Dictionary<string, Talk> talks = [];
    readonly Dictionary<string, Image?> photos = [];
    readonly Sound sound = new();
    string busy = "", fault = "", faultAt = "";
    static readonly string Files = Path.Combine(Config.Folder, "files");
    static readonly HttpClient web = new() { Timeout = TimeSpan.FromMinutes(3) };
    const long Most = 200 << 20;

    /// <summary>What is known of the talk with this lead. It is read again when they wrote, and after a minute.</summary>
    Talk? Said(NoteRow r)
    {
        if (r.Phone == "") return null;
        if (!talks.TryGetValue(r.Phone, out var t)) talks[r.Phone] = t = new();
        var old = DateTime.UtcNow - t.AskedAt;
        if (!t.Asking && (old.TotalSeconds > 60 || r.At > t.Upto && old.TotalSeconds > 5)) Ask(r.Phone, t, r.At);
        return t;
    }
    async void Ask(string phone, Talk t, long upto)
    {
        (t.Asking, t.AskedAt, t.Upto) = (true, DateTime.UtcNow, upto);
        try { (t.Items, t.Wrong) = (await crm.Chat(phone), ""); }
        catch (Exception e)
        {
            /* A CRM without this part yet: the note shows what it showed before. */
            t.Wrong = "The past messages could not be read";
            Log.Write("The follow-up note could not read the past messages: " + e.Message);
        }
        t.Asking = false;
        if (!leaving) list.Invalidate();
    }

    int PaintTalk(Graphics g, NoteRow r, Talk t, int y, int m, int wide)
    {
        void Say(string s, Color c) { TextRenderer.DrawText(g, s, normal, new Rectangle(m, y, wide, U(20)), c, One); y += U(24); }
        if (t.Items == null) { Say(t.Wrong != "" ? t.Wrong + "." : "Reading the past messages", C.Soft); return y; }
        if (t.Items.Count == 0) Say("No messages with this number in Quo.", C.Soft);
        var them = r.Name != "" ? NoteWords.Who(r) : "Them";
        foreach (var i in t.Items)
        {
            var when = Clock(i.At);
            var w = Wide(g, when, small);
            TextRenderer.DrawText(g, i.Mine ? "You" : them, bold, new Rectangle(m, y, wide - w - U(8), U(19)), i.Mine ? C.Soft : C.Ink, One);
            TextRenderer.DrawText(g, when, small, new Rectangle(m + wide - w, y, w, U(19)), C.Soft, One | TextFormatFlags.Right);
            y += U(20);
            if (i.Say != "")
            {
                var h = Math.Min(U(230), TextRenderer.MeasureText(g, i.Say, normal, new Size(wide, 9999), Many).Height);
                /* What is out of sight is only measured, so gliding along stays smooth. */
                if (y + h > 0 && y < list.Height) TextRenderer.DrawText(g, i.Say, normal, new Rectangle(m, y, wide, h), C.Ink, Many);
                y += h + U(4);
            }
            var n = 0;
            foreach (var link in i.Links) y = Strip(g, $"link-{i.Id}-{n++}", new Uri(link).Host, "Open", m, y, wide, () => Open(link));
            y = Attached(g, i, i.Mine ? "you" : them, m, y, wide);
            if (i.Kind == "call" && engine.Store.All().FirstOrDefault(c => c.QuoId == i.Id) is { } c && !engine.Busy(c.Id) && File.Exists(engine.Store.Both(c.Id)))
                y = Player(g, "call-" + i.Id, "Recording", c.Seconds, m, y, wide, () => Task.FromResult(engine.Store.Both(c.Id)));
            if (fault != "" && faultAt.StartsWith(i.Id)) { TextRenderer.DrawText(g, fault, small, new Rectangle(m, y, wide, U(18)), C.Red, One); y += U(20); }
            y += U(7);
        }
        using (var pen = new Pen(C.Line)) g.DrawLine(pen, m, y, m + wide, y);
        return y + U(9);
    }

    int Attached(Graphics g, ChatItem i, string who, int m, int y, int wide)
    {
        int x = m, tall = 0, n = 0;
        foreach (var f in i.Files)
        {
            var id = $"{i.Id}-{n++}";
            if (f.Photo && Photo(id, f) is { } p)
            {
                /* Photos stand side by side, never cut off and never made bigger than they are. */
                var k = Math.Min(1f, Math.Min(U(170) / (float)p.Width, U(130) / (float)p.Height));
                var at = new Rectangle(x, y, Math.Max(1, (int)(p.Width * k)), Math.Max(1, (int)(p.Height * k)));
                if (x > m && at.Right > m + wide) { y += tall + U(6); tall = 0; at.Location = new(x = m, y); }
                if (at.Bottom < 0 || at.Y > list.Height) { (x, tall) = (at.Right + U(6), Math.Max(tall, at.Height)); continue; }
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.DrawImage(p, at);
                if (list.Over(at)) using (var pen = new Pen(Press, U(2))) g.DrawRectangle(pen, at);
                list.Hit(at, "photo-" + id, () => See(id, f, who));
                (x, tall) = (at.Right + U(6), Math.Max(tall, at.Height));
                continue;
            }
            if (tall > 0) { y += tall + U(6); (x, tall) = (m, 0); }
            y = f.Sound ? Player(g, "sound-" + id, i.Kind == "voicemail" ? "Voicemail" : "Sound", i.Kind == "voicemail" ? i.Seconds : 0, m, y, wide, () => Get(id, f))
                : Strip(g, "file-" + id, f.Name, "Open", m, y, wide, () => See(id, f, who));
        }
        return tall > 0 ? y + tall + U(6) : y;
    }

    /* One line in a box: what it is on the left, what a press does on the right. */
    int Strip(Graphics g, string name, string text, string does, int m, int y, int wide, Action go)
    {
        var r = new Rectangle(m, y, wide, U(30));
        Fill(g, r, list.Over(r) ? C.Line : C.Over, U(5));
        var w = Wide(g, does, small);
        TextRenderer.DrawText(g, text, normal, new Rectangle(m + U(10), y, wide - w - U(30), r.Height), C.Ink, One);
        TextRenderer.DrawText(g, does, small, new Rectangle(r.Right - w - U(10), y, w, r.Height), C.Soft, One);
        list.Hit(r, name, go);
        return y + r.Height + U(6);
    }

    /* Play and stop, how far it is, and a line to jump along. */
    int Player(Graphics g, string name, string text, double seconds, int m, int y, int wide, Func<Task<string>> file)
    {
        var on = sound.Id == name;
        if (on && sound.Length > 0) seconds = sound.Length;
        var r = new Rectangle(m, y, wide, U(38));
        Fill(g, r, C.Over, U(5));
        var b = new Rectangle(m + U(6), y + U(6), U(26), U(26));
        Fill(g, b, list.Over(b) ? C.Soft : Press, U(13));
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        using (var white = new SolidBrush(Color.White))
            if (on) g.FillRectangle(white, b.X + U(9), b.Y + U(9), U(8), U(8));
            else g.FillPolygon(white, [new Point(b.X + U(10), b.Y + U(7)), new Point(b.X + U(19), b.Y + U(13)), new Point(b.X + U(10), b.Y + U(19))]);
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.None;
        static string T(double s) => $"{(int)s / 60}:{(int)s % 60:00}";
        var says = busy == name ? "Opening" : on ? $"{T(sound.At)} / {T(seconds)}" : seconds > 0 ? T(seconds) : "";
        var w = Wide(g, says, small);
        TextRenderer.DrawText(g, text, normal, new Rectangle(b.Right + U(10), y, wide - U(60) - w, U(26)), C.Ink, One);
        TextRenderer.DrawText(g, says, small, new Rectangle(r.Right - w - U(10), y, w, U(26)), C.Soft, One);
        var bar = new Rectangle(b.Right + U(10), y + U(27), r.Right - U(20) - b.Right, U(3));
        Fill(g, bar, C.Line, U(1));
        if (on && seconds > 0)
        {
            if (sound.At > 0) Fill(g, bar with { Width = Math.Max(U(3), (int)(bar.Width * Math.Min(1, sound.At / seconds))) }, Press, U(1));
            list.Hit(Rectangle.Inflate(bar, 0, U(7)), "jump", () => { sound.Go(seconds * Math.Clamp((list.PointToClient(Cursor.Position).X - bar.X) / (double)bar.Width, 0, 1)); list.Invalidate(); });
        }
        list.Hit(b, name, () => Play(name, file));
        return y + r.Height + U(6);
    }

    async void Play(string name, Func<Task<string>> file)
    {
        var was = sound.Id;
        sound.Stop();
        (fault, faultAt) = ("", name[(name.IndexOf('-') + 1)..]);
        list.Invalidate();
        if (was == name || busy == name) return;
        /* Nothing plays into a call. */
        if (engine.IsRecording) { fault = "A call is going on. Play it after the call."; return; }
        busy = name;
        try { var from = await file(); if (busy == name && !leaving) sound.Play(name, from); }
        catch (Exception e) { fault = e.HResult == unchecked((int)0x80070490) ? "There is no speaker or headset to play this on." : "This could not be played."; Log.Write("The follow-up note could not play a sound: " + e.Message); }
        if (busy == name) busy = "";
        list.Invalidate();
    }
    /* Ten times a second while the note stands: the line moves, and a call stops the sound. */
    void Playing()
    {
        if (sound.Id == "") return;
        if (engine.IsRecording || sound.Done) sound.Stop();
        list.Invalidate();
    }

    NoteViewer? viewer;
    /* The file opens in a window beside the note, the same one the Slack note has (NoteFiles.cs). */
    async void See(string id, ChatFile f, string who)
    {
        /* A kind that is not known goes to the browser, which has its own guard against bad files. */
        if (f.End == "") { Open(f.Url); return; }
        if (viewer is { Gone: false }) viewer.Close();
        var v = viewer = new NoteViewer("Follow-ups", $"{f.Name} from {who}{f.End}", f.Type, Neon);
        v.FormClosed += (_, _) => { if (viewer == v) viewer = null; Told(); };
        v.Beside(Bounds, Screen.PrimaryScreen!.WorkingArea);
        v.Show();
        try { var file = await Get(id, f); if (!v.Gone) v.Open(file); }
        catch (Exception e) { if (!v.Gone) v.Fail("This file could not be fetched. Check the internet and try again."); Log.Write("The follow-up note could not open a file: " + e.Message); }
        Told();
    }
    static readonly Color Neon = Color.FromArgb(54, 205, 255);
    static void Open(string url) { if (Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "https" or "http") Process.Start(new ProcessStartInfo(u!.AbsoluteUri) { UseShellExecute = true }); }

    Image? Photo(string id, ChatFile f)
    {
        if (photos.TryGetValue(id, out var p)) return p;
        photos[id] = null;
        Load();
        return null;
        async void Load()
        {
            try
            {
                var file = await Get(id, f);
                var small = await Task.Run(() => Small(file, U(170) * 2));
                if (leaving) small.Dispose(); else photos[id] = small;
            }
            catch (Exception e) { Log.Write($"The follow-up note could not show a photo ({f.Type}): {e.Message}"); }
            if (!leaving) list.Invalidate();
        }
    }
    static Bitmap Small(string file, int most)
    {
        using var all = NoteFiles.Picture(File.ReadAllBytes(file));
        var k = Math.Min(1f, most / (float)Math.Max(all.Width, all.Height));
        return new Bitmap(all, Math.Max(1, (int)(all.Width * k)), Math.Max(1, (int)(all.Height * k)));
    }

    /// <summary>The file on this laptop. It is fetched once and kept for 30 days.</summary>
    static async Task<string> Get(string id, ChatFile f)
    {
        var to = Path.Combine(Files, Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(id)))[..24] + f.End);
        if (File.Exists(to)) return to;
        if (f.End == "" || !Uri.TryCreate(f.Url, UriKind.Absolute, out var u) || u.Scheme != "https" && !Config.Testing) throw new InvalidOperationException("Not a file for the note");
        Directory.CreateDirectory(Files);
        foreach (var old in new DirectoryInfo(Files).GetFiles().Where(o => o.LastWriteTimeUtc < DateTime.UtcNow.AddDays(-30))) try { old.Delete(); } catch (IOException) { }
        var part = $"{to}.{Guid.NewGuid():N}.part";
        try
        {
            using (var res = await web.GetAsync(u, HttpCompletionOption.ResponseHeadersRead))
            {
                res.EnsureSuccessStatusCode();
                using var from = await res.Content.ReadAsStreamAsync();
                using var file = File.Create(part);
                var some = new byte[81920];
                for (int n; (n = await from.ReadAsync(some)) > 0;) { await file.WriteAsync(some.AsMemory(0, n)); if (file.Length > Most) throw new InvalidOperationException("The file is too big"); }
            }
            File.Move(part, to, true);
            /* Marked as coming from the internet, so Word and Excel open it protected. */
            NoteFiles.Mark(to);
        }
        finally { File.Delete(part); }
        return to;
    }

    static string Clock(long at)
    {
        var t = DateTimeOffset.FromUnixTimeMilliseconds(at).LocalDateTime;
        var en = System.Globalization.CultureInfo.GetCultureInfo("en-US");
        return t.Date >= DateTime.Today.AddDays(-1) ? Time(at) : t.ToString("MMM d, h:mm tt", en);
    }

    /// <summary>Plays one sound at a time through the speaker or headset Windows uses.</summary>
    sealed class Sound
    {
        WaveStream? from;
        WasapiPlayer? player;
        public string Id { get; private set; } = "";
        public double Length => from?.TotalTime.TotalSeconds ?? 0;
        public double At => from?.CurrentTime.TotalSeconds ?? 0;
        public bool Done => player == null || player.PlaybackState == PlaybackState.Stopped;
        public void Play(string id, string file)
        {
            Stop();
            try
            {
                from = file.EndsWith(".wav", StringComparison.OrdinalIgnoreCase) ? new WaveFileReader(file) : new MediaFoundationReader(file);
                using var devices = new MMDeviceEnumerator();
                player = new WasapiPlayerBuilder().WithDevice(devices.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia)).WithSharedMode().Build();
                player.Init(from);
                player.Play();
                Id = id;
            }
            catch { Stop(); throw; }
        }
        public void Go(double to) { if (from != null) from.CurrentTime = TimeSpan.FromSeconds(Math.Min(to, Math.Max(0, Length - 0.2))); }
        public void Stop() { Id = ""; player?.Dispose(); from?.Dispose(); (player, from) = (null, null); }
    }
}
