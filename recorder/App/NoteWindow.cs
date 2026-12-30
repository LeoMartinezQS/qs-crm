using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace QuickSell.Recorder.App;

/// <summary>
/// The follow-up note: who wrote back, who did not answer, the starred homes and what was sent. Most of the time it is a small dark tab at the
/// edge of the screen. A card comes in when somebody writes back. It opens by itself after a call, never takes the keyboard by itself, and folds again when he
/// goes on working somewhere else, unless it is pinned.
/// Everything is drawn from the copy on this computer. The CRM is asked beside it, so the note never waits for the internet.
/// </summary>
sealed partial class NoteWindow : Form
{
    static readonly Color Yellow = Rgb(0xF6C945), OnYellow = Rgb(0x231C05), Press = Rgb(0x2F5FD0);
    static Color Rgb(int c) => Color.FromArgb(255, Color.FromArgb(c));
    sealed record Look(Color Back, Color Ink, Color Soft, Color Line, Color Over, Color Field, Color New, Color Call, Color Red, Color RedBack, Color Amber, Color AmberBack, Color Green, Color GreenBack);
    static readonly Look Dark = new(Rgb(0x232427), Rgb(0xF1F1F2), Rgb(0xA9ADB5), Rgb(0x393B40), Rgb(0x2C2E32), Rgb(0x1B1C1F), Rgb(0x3A331B), Rgb(0x26324F), Rgb(0xFF9A90), Rgb(0x4A2623), Rgb(0xF3C36B), Rgb(0x453614), Rgb(0x86DBA8), Rgb(0x1F3F2C)),
        Light = new(Rgb(0xFFFFFF), Rgb(0x17181A), Rgb(0x5B5F66), Rgb(0xDCDEE2), Rgb(0xF4F5F7), Rgb(0xFFFFFF), Rgb(0xFFF6D6), Rgb(0xE6EDFF), Rgb(0xB3261E), Rgb(0xFDE7E4), Rgb(0x7D4E00), Rgb(0xFDEECB), Rgb(0x17663A), Rgb(0xE0F4E7));
    Look C => Config.S.NoteDark ? Dark : Light;

    readonly Engine engine;
    readonly Crm crm = new(() => Config.NoteLink);
    readonly NoteBook book = new();
    readonly Tab tab;
    readonly Pane list, top;
    readonly TextBox box = new() { Multiline = true, BorderStyle = BorderStyle.None, Visible = false, MaxLength = 1600, AcceptsReturn = true };
    readonly System.Windows.Forms.Timer timer = new() { Interval = 250 }, together = new() { Interval = 100 };
    static NoteWindow? only;

    string view = "turn", opened = "", footer = "";
    /* The same scrolling in all the notes: NoteScroll.cs, shared with the Slack note and never changed here. */
    NoteScroll scroll = null!;
    /* The call that just ended and is not decided yet. */
    CallRecord? call;
    (string Text, NoteDo? Undo, DateTime Until)? toast;
    DateTime foldAt = DateTime.MaxValue, askAt, goodAt;
    bool asking, again, ready, shown, leaving, sizing;
    /* Somebody wrote back and he has not looked yet: the tab shows a bell in place of the logo. */
    bool bell;
    int failed;
    string line = "";
    Font small = null!, normal = null!, bold = null!, title = null!, count = null!;

    /// <summary>On a thread of its own, like the captions strip, so a busy Quo window never slows it down.</summary>
    public static void Open(Engine engine)
    {
        var t = new Thread(() =>
        {
            Application.ThreadException += (_, e) => Log.Error("Something went wrong in the follow-up note. Recording is not affected", e.Exception);
            only = new NoteWindow(engine);
            Application.Run();
        }) { IsBackground = true, Name = "Note" };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
    }

    /// <summary>From the menu: shows it, or takes it away.</summary>
    public static void Switch()
    {
        Config.S.Note = !Config.S.Note;
        Config.Save();
        On(n => { n.askAt = DateTime.MinValue; if (Config.S.Note) n.Unfold(true); else n.Vanish(); });
    }
    public static void Recolor() { Config.S.NoteDark = !Config.S.NoteDark; Config.Save(); On(n => n.Restyle()); }
    static void On(Action<NoteWindow> what) { if (only is { IsHandleCreated: true } n) n.BeginInvoke(() => what(n)); }
    /// <summary>Something he pressed is still on its way to the CRM. An update waits for it.</summary>
    public static bool Working => only?.book.Waiting == true;

    /// <summary>The program closes. Dates and passes that wait for their 8 seconds still go to the CRM. A text does not: closing is not sending.</summary>
    public static void Finish()
    {
        if (only is not { IsHandleCreated: true } n) return;
        List<NoteDo> rest = [];
        try { n.Invoke(() => { n.leaving = true; n.sound.Stop(); n.viewer?.Close(); n.timer.Stop(); n.together.Stop(); n.Vanish(); var due = n.book.Due(DateTimeOffset.MaxValue); foreach (var d in due.Where(d => d.Kind == "text")) n.book.Drafts[d.Row.Id] = d.Text; rest = due.Where(d => d.Kind != "text").ToList(); Config.Keep("drafts", n.book.Drafts); }); } catch (InvalidOperationException) { return; }
        if (rest.Count > 0) Task.WaitAll(rest.Select(d => Task.Run(() => n.Send(d)).ContinueWith(t => { if (t.Exception != null) Log.Write("Not saved while closing: " + t.Exception.InnerException?.Message); })).ToArray(), 8000);
    }

    NoteWindow(Engine engine)
    {
        this.engine = engine;
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Text = "Follow-ups";
        KeyPreview = true;
        tab = new Tab(this);
        top = new Pane(PaintTop) { Dock = DockStyle.Fill };
        list = new Pane(PaintList);
        list.Controls.Add(box);
        Controls.Add(list);
        Controls.Add(top);
        list.BringToFront();
        list.MouseWheel += (_, e) => scroll.Wheel(e.Delta);
        box.TextChanged += (_, _) => { if (opened != "" && box.Visible) { book.Drafts[opened] = box.Text; list.Invalidate(); } foldAt = DateTime.MaxValue; };
        box.KeyDown += (_, e) => { if (e.Control && e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; if (book.Feed.Rows!.FirstOrDefault(r => r.Id == opened) is { } r) Do(r, "text"); } };
        KeyDown += (_, e) => { if (e.KeyCode == Keys.Escape) { e.Handled = true; Fold(); } };
        Activated += (_, _) => bell = away = false;
        Deactivate += (_, _) => { if (!Config.S.NotePin && !sizing) BeginInvoke(() => { if (!Visible || ContainsFocus) return; if (NotesDock.InUse()) away = true; else Fold(); }); };
        top.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left && e.Y < U(38) && !top.OnButton(e.Location)) Move(2); else if (e.Button == MouseButtons.Left && e.Y >= Height - U(6)) Move(15); };
        ResizeEnd += (_, _) => { sizing = false; Keep(); };
        _ = Handle;
        list.Scroll = scroll = new NoteScroll(list, DeviceDpi / 96f);
        Fonts();
        Restyle();
        if (Config.Kept<NoteFeed>("note") is { Rows: not null } kept) { book.Seen = Config.S.NoteSeen; book.Take(kept, DateTimeOffset.MinValue); book.Fresh.Clear(); ready = true; }
        book.Seen = Config.S.NoteSeen;
        foreach (var (id, words) in Config.Kept<Dictionary<string, string>>("drafts") ?? []) book.Drafts[id] = words;
        engine.Saved += (id, seconds) => { if (engine.Store.Get(id) is { LeadId: not "" } c && seconds >= 20) BeginInvoke(() => AfterCall(c)); };
        timer.Tick += (_, _) => Tick();
        timer.Start();
        together.Tick += (_, _) => Together();
        together.Start();
    }

    protected override bool ShowWithoutActivation => true;
    /* On top, no button in the taskbar and not in Alt+Tab, with a shadow. Not TopMost: with that, Show() takes the keyboard. */
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x88; p.ClassStyle |= 0x20000; return p; } }
    protected override void OnDpiChanged(DpiChangedEventArgs e) { base.OnDpiChanged(e); Fonts(); Arrange(); }

    int U(int x) => LogicalToDeviceUnits(x);

    void Fonts()
    {
        Font F(string name, int px) => new(name, U(px), GraphicsUnit.Pixel);
        (small, normal, bold, title, count) = (F("Segoe UI", 12), F("Segoe UI", 13), F("Segoe UI Semibold", 13), F("Segoe UI Semibold", 15), new("Segoe UI", U(17), FontStyle.Bold, GraphicsUnit.Pixel));
        box.Font = normal;
    }
    void Restyle()
    {
        BackColor = top.BackColor = list.BackColor = C.Back;
        (box.BackColor, box.ForeColor) = (C.Field, C.Ink);
        (scroll.Bar, scroll.BarOver) = (C.Soft, C.Ink);
        Redraw();
    }
    void Redraw() { top.Invalidate(); list.Invalidate(); tab.Invalidate(); }

    /* ---------------------------------------------------------------- the CRM */

    [StructLayout(LayoutKind.Sequential)] struct Idle { public int Size; public uint At; }
    [DllImport("user32")] static extern bool GetLastInputInfo(ref Idle i);
    /// <summary>Nobody has touched the computer for 5 minutes.</summary>
    static bool Away { get { var i = new Idle { Size = 8 }; return GetLastInputInfo(ref i) && (uint)Environment.TickCount - i.At > 300_000; } }

    async void Tick()
    {
        if (leaving) return;
        var now = DateTime.UtcNow;
        if (!Config.S.Note || !crm.Linked) { if (Visible || tab.Visible) Vanish(); }
        else if (!Visible && !tab.Visible && (ready || failed > 0)) Fold();
        if (toast is { } t && now > t.Until) { toast = null; Arrange(); }
        if (Visible && !Config.S.NotePin && now > foldAt)
        {
            if (Bounds.Contains(Cursor.Position) || ActiveForm == this) foldAt = now.AddSeconds(5); else Fold();
        }
        Footer();
        foreach (var d in book.Due(DateTimeOffset.Now)) Go(d);
        if (!Config.S.Note || !crm.Linked || asking || now < askAt) return;
        asking = true; again = false;
        try
        {
            var asked = DateTimeOffset.Now;
            var feed = await crm.Notes(book.Feed.Mark);
            if (failed > 0) Log.Write("The follow-up note can read the CRM again");
            (failed, goodAt) = (0, DateTime.UtcNow);
            if (feed != null) New(feed, asked);
            else if (!ready) { ready = true; Redraw(); }
        }
        catch (Exception e) { if (failed++ == 0) Log.Write("The follow-up note could not read the CRM: " + e.Message); }
        asking = false;
        askAt = again ? DateTime.MinValue : DateTime.UtcNow.AddSeconds(failed > 0 ? Math.Min(300, 15 << Math.Min(failed, 5)) : Config.Testing ? 1 : Away ? 60 : 15);
    }
    void AskSoon() { if (asking) again = true; askAt = DateTime.MinValue; }

    void New(NoteFeed feed, DateTimeOffset asked)
    {
        var first = !shown;
        ready = shown = true;
        var news = book.Take(feed, asked);
        /* At a start, what was already waiting is not news. Only what came in the last minutes is, so a restart loses nothing. */
        if (first) news = book.News.RemoveAll(r => asked - DateTimeOffset.FromUnixTimeMilliseconds(r.At) > TimeSpan.FromMinutes(5)) >= 0 && book.News.Count > 0;
        Config.Keep("note", feed);
        if (Config.S.NoteSeen != book.Seen) { Config.S.NoteSeen = book.Seen; Config.Save(); }
        /* A lead that is open and gone from the list closes, unless he is writing there. */
        if (opened != "" && !Now().Any(r => KeyOf(r) == opened)) Shut();
        if (news) bell = !Focused && !ContainsFocus;
        if (book.Turn.Count == 0) bell = false;
        if (news)
        {
            if (!box.Focused) { view = "turn"; Shut(); scroll.Reset(); }
            /* Open, the list shows it. Folded, a card tells him. The note never opens by itself. */
            if (Visible) Unfold(false); else foreach (var r in book.News.Take(3)) Tell(r);
        }
        /* He pinned it open, so it is open again after a start. */
        else if (first && !Visible && Config.S.NotePin) Unfold(false);
        Arrange();
        Redraw();
    }

    readonly List<NoteCard> cards = [];
    void Tell(NoteRow r)
    {
        foreach (var old in cards.Where(c => c.Lead == r.Id).ToList()) old.Close();
        var card = new NoteCard(r, tab.Mark, () => Reply(r.Id), () => { book.Fresh.Remove(r.Id); bell = false; tab.Invalidate(); OpenLead(r.Id); });
        cards.Add(card);
        card.FormClosed += (_, _) => { cards.Remove(card); card.Dispose(); Told(); };
        card.Come();
        if (tab.Visible) tab.Swing();
        Told();
    }
    /* The note opens at this lead, ready to write. */
    void Reply(string id)
    {
        view = "turn";
        scroll.Reset();
        Unfold(true);
        if (book.Turn.FirstOrDefault(r => r.Id == id) is { } row) Show(row);
        Redraw();
    }

    async void Go(NoteDo d)
    {
        try { await Send(d); }
        catch (Exception e)
        {
            var why = e is InvalidOperationException ? e.Message.Replace("The CRM said: ", "") : d.Kind == "text" ? "The CRM did not answer. Look in Quo if this text went out before you send it again" : "The CRM did not answer. Try again";
            Log.Write($"The follow-up note could not save a {d.Kind}: {e.Message}");
            book.Failed(d, why);
            toast = ((d.Kind == "text" ? "Text not sent: " : "Not saved: ") + d.Row.Address, null, DateTime.UtcNow.AddSeconds(15));
            /* The one time it opens by itself: his own press did not work, and he has to know. */
            Unfold(false);
        }
        AskSoon();
        Arrange();
        Redraw();
    }
    async Task Send(NoteDo d)
    {
        var id = d.Row.Id;
        if (d.Kind == "text") { if (line == "") line = await crm.TextLine(); await crm.Text(id, d.Row.Phone, line, d.Text); }
        else if (d.Kind == "date") await crm.NextDate(id, d.Date);
        else if (d.Kind == "pass") await crm.Pass(id);
        else await crm.Skipped(id);
        book.Worked(d, DateTimeOffset.Now);
        var today = DateTime.Today.ToString("yyyy-MM-dd");
        if (Config.S.NoteDay != today) (Config.S.NoteDay, Config.S.NoteDone) = (today, 0);
        Config.S.NoteDone++;
        Config.Save();
    }

    /* ---------------------------------------------------------------- what he presses */

    List<NoteRow> Now() => view switch { "turn" => book.Turn, "ask" => book.Asks, "star" => book.Stars, _ => book.Sent };
    /* A sent text has no number of its own, so the time tells two texts to one lead apart. */
    static string KeyOf(NoteRow r) => r is NoteSent ? r.Id + "/" + r.At : r.Id;

    void Do(NoteRow r, string kind, int days = 0)
    {
        var words = box.Text.Trim();
        if (kind == "text" && (words == "" || r.Phone == "")) return;
        var date = days > 0 ? DateTime.Today.AddDays(days).ToString("yyyy-MM-dd") : "";
        var d = book.Do(r, kind, DateTimeOffset.Now, kind == "text" ? words : "", date);
        toast = (kind switch { "text" => "The text goes out in 8 seconds", "pass" => "Passed on " + r.Address, "skip" => "Back under No answer", _ => $"{r.Address} comes back {(days == 1 ? "tomorrow" : NoteWords.Short(date))}" }, d, DateTime.UtcNow + NoteBook.Wait);
        Shut();
        Arrange();
        Redraw();
    }
    void Undo()
    {
        if (toast is not { Undo: { } d }) return;
        toast = book.Undo(d) ? null : ("It already went to the CRM", null, DateTime.UtcNow.AddSeconds(5));
        if (toast == null && d.Kind == "text" && Now().FirstOrDefault(r => r.Id == d.Row.Id) is { } r) Show(r);
        Arrange();
        Redraw();
    }
    void Show(NoteRow r)
    {
        if (opened == "") was = scroll.Pos;
        opened = KeyOf(r);
        book.Fresh.Remove(r.Id);
        box.Visible = false;
        box.Text = book.Drafts.GetValueOrDefault(r.Id) ?? NoteWords.Suggest(r);
        foldAt = DateTime.MaxValue;
        (settle, put) = (true, -1);
        list.Invalidate();
    }
    /* A lead that was just opened is shown down to its buttons: the newest message and the box to write in are in sight, older ones a turn of the wheel up. */
    bool settle;
    int fieldAt;
    /* Where that was. He scrolled away from it: then it stays where he put it. */
    int put;
    /* Where the list stood before a lead was opened, so it stands there again when the lead closes. */
    int was;
    void Shut() { if (opened != "") scroll.To(was, false); settle = false; opened = ""; box.Visible = false; list.Invalidate(); }
    void Call(NoteRow r)
    {
        var said = engine.Dial(r.Phone, new Lead { Id = r.Id, Address = r.Address, City = r.City, State = r.State, Name = r.Name });
        toast = (said == "" ? $"Quo is calling {NoteWords.Who(r)}" : said, null, DateTime.UtcNow.AddSeconds(5));
        Arrange();
    }
    void OpenLead(string id) => Process.Start(new ProcessStartInfo($"{Config.CrmPage}#/lead/{Uri.EscapeDataString(id)}") { UseShellExecute = true });

    void AfterCall(CallRecord c)
    {
        if (!Config.S.Note || !crm.Linked) return;
        /* The question waits in the note until he opens it. */
        call = c;
        Arrange();
        Redraw();
    }
    void Decide(string kind, int days)
    {
        var c = call!;
        call = null;
        var row = book.Feed.Rows!.FirstOrDefault(r => r.Id == c.LeadId) ?? new NoteRow { Id = c.LeadId, Address = c.Address, City = c.City, State = c.State, Name = c.Name, Phone = Consent.Digits(c.Phone) };
        if (kind == "") { Arrange(); Redraw(); return; }
        if (kind == "offer") { OpenLead(c.LeadId); Arrange(); Redraw(); return; }
        Do(row, kind, days);
    }

    /* ---------------------------------------------------------------- open, folded, where */

    void Vanish() { Hide(); tab.Hide(); foreach (var c in cards.ToList()) c.Close(); }
    void Fold()
    {
        foldAt = DateTime.MaxValue;
        if (!Config.S.Note || leaving) return;
        if (Visible) Config.Keep("drafts", book.Drafts);
        Hide();
        NotesDock.Load();
        tab.Place();
        if (!tab.Visible) tab.Show();
        if (bell) tab.Swing();
        Told();
    }
    /// <param name="asked">He pressed the tab. Then it takes the keyboard and stays until he goes on somewhere else.</param>
    void Unfold(bool asked, int seconds = 20)
    {
        if (!Config.S.Note || leaving) return;
        if (!Visible)
        {
            NotesDock.Load();
            /* Always where the Slack note opens, beside the row. When another note is open there, right next to it. */
            var area = Screen.PrimaryScreen!.WorkingArea;
            var size = new Size(U(344), Math.Clamp(U(Config.S.NoteHigh), U(300), area.Height - U(24)));
            Bounds = NotesDock.Open(size, area, Scaled, Handle);
            (dragged, away, waits) = (false, false, 0);
            Arrange();
            Show();
            tab.Hide();
            foldAt = asked ? DateTime.MaxValue : DateTime.UtcNow.AddSeconds(seconds);
        }
        else if (!asked && foldAt != DateTime.MaxValue) foldAt = DateTime.UtcNow.AddSeconds(seconds);
        if (asked) { bell = false; Activate(); }
        Redraw();
    }
    void Pin()
    {
        Config.S.NotePin = !Config.S.NotePin;
        Config.Save();
        if (!Config.S.NotePin) foldAt = DateTime.MaxValue;
        top.Invalidate();
    }
    /* The three notes on his screen (Wi-Fi, Slack, this one) share one layout: NotesDock.cs is the same file in all three. */
    float Scaled => DeviceDpi / 96f;
    int looks, waits;
    /* He put the open note somewhere: it stays there until it folds. */
    bool dragged;
    /* It lost the keyboard to one of the other notes. It folds when he goes on outside the three. */
    bool away;
    void Together()
    {
        if (leaving) return;
        Playing();
        if (Config.Testing && viewer != null) Told();
        if (tab.Held) return;
        var edge = NotesDock.Edge;
        var moved = NotesDock.Load();
        if (NotesDock.Edge != edge) dragged = false;
        if (tab.Visible) tab.Place();
        if (moved) Told();
        if (!Visible || sizing) return;
        if (away && !Config.S.NotePin && NotesDock.ClickedAway()) { Fold(); return; }
        if (++looks % 5 != 0) return;
        var to = NotesDock.Keep(Bounds, dragged, Screen.PrimaryScreen!.WorkingArea, Scaled, Handle, ref waits);
        if (to == Bounds) return;
        if (to.IsEmpty) { Fold(); return; }
        Bounds = to;
        Told();
    }
    /* Dropped, or made higher or lower. */
    void Keep()
    {
        var area = Screen.PrimaryScreen!.WorkingArea;
        Bounds = dragged ? NotesDock.Free(Location, Size, area, Scaled, Handle) : NotesDock.Open(Size, area, Scaled, Handle);
        Config.S.NoteHigh = Height * 96 / DeviceDpi;
        Config.Save();
        Arrange();
    }
    [DllImport("user32")] static extern bool ReleaseCapture();
    [DllImport("user32")] static extern nint SendMessage(nint w, int m, nint a, nint b);
    /* 2 moves the window, 15 moves its lower edge. Windows does the rest. */
    new void Move(int part) { sizing = true; if (part == 2) dragged = true; ReleaseCapture(); SendMessage(Handle, 0xA1, part, 0); sizing = false; }

    protected override void OnResize(EventArgs e)
    {
        if (sizing && Height < U(300)) Height = U(300);
        base.OnResize(e);
        if (list != null && small != null) Arrange();
    }

    int CallHigh => call == null ? 0 : U(132);
    void Arrange()
    {
        var y = U(38) + CallHigh + U(37);
        list.Bounds = new Rectangle(0, y, ClientSize.Width, Math.Max(0, ClientSize.Height - y - U(28) - (toast == null ? 0 : U(38))));
        top.Invalidate();
    }

    void Footer()
    {
        var old = DateTime.UtcNow - goodAt;
        var done = Config.S.NoteDay == DateTime.Today.ToString("yyyy-MM-dd") ? Config.S.NoteDone : 0;
        var s = (goodAt == default ? failed > 0 ? "No connection to the CRM" : "Reading your CRM" : old.TotalSeconds < 90 ? "Up to date" : $"Last read {goodAt.ToLocalTime():h:mm tt}") + "|" + $"{done} done today, {book.Turn.Count + book.Asks.Count} left";
        if (s == footer) return;
        footer = s;
        top.Invalidate();
        tab.Invalidate();
    }

    /* ---------------------------------------------------------------- drawing */

    const TextFormatFlags One = TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding, Many = TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak | TextFormatFlags.NoPadding | TextFormatFlags.TextBoxControl;

    static int Wide(Graphics g, string s, Font f) => TextRenderer.MeasureText(g, s, f, new Size(int.MaxValue, int.MaxValue), TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding).Width;

    void Fill(Graphics g, Rectangle r, Color c, int round)
    {
        using var b = new SolidBrush(c);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var p = Round(r, round);
        g.FillPath(b, p);
        g.SmoothingMode = SmoothingMode.None;
    }
    static GraphicsPath Round(Rectangle r, int d)
    {
        var p = new GraphicsPath();
        d = Math.Max(1, d * 2);
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d - 1, r.Y, d, d, 270, 90); p.AddArc(r.Right - d - 1, r.Bottom - d - 1, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d - 1, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    /// <summary>Buttons in a row that goes on below when it is full. Gives back where the next thing can stand.</summary>
    int Buttons(Graphics g, Pane on, int x, int y, int right, params (string Text, string Name, Action Go, bool Main)[] all)
    {
        int left = x, h = U(29);
        foreach (var (text, name, go, main) in all)
        {
            var w = Wide(g, text, normal) + U(20);
            if (x > left && x + w > right) { x = left; y += h + U(6); }
            var r = new Rectangle(x, y, w, h);
            Fill(g, r, main ? Press : on.Over(r) ? C.Line : C.Over, U(5));
            using (var pen = new Pen(main ? Press : C.Line)) using (var p = Round(r, U(5))) { g.SmoothingMode = SmoothingMode.AntiAlias; g.DrawPath(pen, p); g.SmoothingMode = SmoothingMode.None; }
            TextRenderer.DrawText(g, text, normal, r, main ? Color.White : C.Ink, One | TextFormatFlags.HorizontalCenter);
            on.Hit(r, name, go);
            x += w + U(6);
        }
        return y + h;
    }

    void PaintTop(Graphics g, Size s)
    {
        int m = U(12), y = U(38);
        using (var b = new SolidBrush(Yellow)) g.FillRectangle(b, 0, 0, s.Width, y);
        TextRenderer.DrawText(g, "Follow-ups", title, new Rectangle(m, 0, U(150), y), OnYellow, One);
        var x = s.Width - U(6);
        foreach (var (text, name, go) in new (string, string, Action)[] { ("Fold", "fold", Fold), (Config.S.NotePin ? "Unpin" : "Pin", "pin", Pin) })
        {
            var w = Wide(g, text, bold) + U(18);
            var r = new Rectangle(x -= w, U(5), w, y - U(10));
            if (top.Over(r) || name == "pin" && Config.S.NotePin) Fill(g, r, Rgb(0xE0B32F), U(5));
            TextRenderer.DrawText(g, text, bold, r, OnYellow, One | TextFormatFlags.HorizontalCenter);
            top.Hit(r, name, go);
        }

        if (call is { } c)
        {
            using (var b = new SolidBrush(C.Call)) g.FillRectangle(b, 0, y, s.Width, CallHigh);
            var who = c.Name != "" ? c.Name : "the " + (c.Who == "" ? "agent" : c.Who);
            TextRenderer.DrawText(g, "You were just on a call with " + who, bold, new Rectangle(m, y + U(8), s.Width - 2 * m, U(20)), C.Ink, One);
            TextRenderer.DrawText(g, $"{c.Address}, {(c.Seconds < 90 ? (int)c.Seconds + " seconds" : Math.Round(c.Seconds / 60) + " minutes")}. What happened?", normal, new Rectangle(m, y + U(29), s.Width - 2 * m, U(20)), C.Soft, One);
            Buttons(g, top, m, y + U(56), s.Width - m, ("Make an offer", "call-offer", () => Decide("offer", 0), false), ("Call back tomorrow", "call-tomorrow", () => Decide("date", 1), false), ("Wait 3 days", "call-wait", () => Decide("date", 3), false), ("Pass", "call-pass", () => Decide("pass", 0), false), ("Not now", "call-later", () => Decide("", 0), false));
            y += CallHigh;
        }

        var tabs = new (string Key, string Text, int N)[] { ("turn", "Your turn", book.Turn.Count), ("ask", "No answer", book.Asks.Count), ("star", "Starred", book.Stars.Count), ("sent", "Sent", book.Sent.Count) };
        var wide = tabs.Select(t => (W: Wide(g, t.Text, t.Key == view ? bold : normal), N: Wide(g, t.N.ToString(), bold))).ToArray();
        var gap = Math.Max(U(4), (s.Width - wide.Sum(t => t.W + t.N + U(4))) / 4);
        x = 0;
        for (var i = 0; i < 4; i++)
        {
            var (key, text, n) = tabs[i];
            var on = key == view;
            var r = new Rectangle(x, y, i == 3 ? s.Width - x : wide[i].W + wide[i].N + U(4) + gap, U(36));
            if (!on && top.Over(r)) using (var b = new SolidBrush(C.Over)) g.FillRectangle(b, r);
            var from = r.X + (r.Width - wide[i].W - wide[i].N - U(4)) / 2;
            TextRenderer.DrawText(g, text, on ? bold : normal, new Rectangle(from, r.Y, wide[i].W + 1, r.Height), on ? C.Ink : C.Soft, One);
            TextRenderer.DrawText(g, n.ToString(), bold, new Rectangle(from + wide[i].W + U(4), r.Y, wide[i].N + 1, r.Height), key == "turn" && n > 0 ? C.Red : on ? C.Ink : C.Soft, One);
            if (on) using (var b = new SolidBrush(C.Ink)) g.FillRectangle(b, from, r.Bottom - U(2), wide[i].W + wide[i].N + U(4), U(2));
            top.Hit(r, "tab-" + key, () => { if (view != key) { view = key; Shut(); scroll.Reset(); } foldAt = DateTime.MaxValue; Redraw(); });
            x = r.Right;
        }
        using (var pen = new Pen(C.Line)) { g.DrawLine(pen, 0, y + U(36), s.Width, y + U(36)); g.DrawLine(pen, 0, s.Height - U(28), s.Width, s.Height - U(28)); }

        if (toast is { } t)
        {
            var r = new Rectangle(0, s.Height - U(28) - U(38), s.Width, U(38));
            using (var b = new SolidBrush(C.Ink)) g.FillRectangle(b, r);
            var w = t.Undo == null ? 0 : U(60);
            TextRenderer.DrawText(g, t.Text, normal, new Rectangle(m, r.Y, s.Width - 2 * m - w, r.Height), C.Back, One);
            if (w > 0) { var u = new Rectangle(s.Width - w - U(4), r.Y + U(4), w, r.Height - U(8)); if (top.Over(u)) Fill(g, u, C.Soft, U(5)); TextRenderer.DrawText(g, "Undo", bold, u, C.Back, One | TextFormatFlags.HorizontalCenter); top.Hit(u, "undo", Undo); }
        }
        var foot = footer.Split('|');
        if (foot.Length < 2) return;
        var low = new Rectangle(m, s.Height - U(27), s.Width - 2 * m, U(26));
        TextRenderer.DrawText(g, foot[1], small, low, C.Soft, One);
        TextRenderer.DrawText(g, foot[0], small, low, C.Soft, One | TextFormatFlags.Right);
    }

    protected override bool ProcessCmdKey(ref Message m, Keys k) => scroll.Key(k) || base.ProcessCmdKey(ref m, k);

    void PaintList(Graphics g, Size s)
    {
        var rows = Now();
        int from0 = scroll.Pos, m = U(12), y = -from0, wide = s.Width - 2 * m;
        var now = DateTimeOffset.Now;
        var day = book.Feed.Day;
        var typed = false;
        if (rows.Count == 0)
        {
            var (a, b) = !ready ? ("Reading your CRM", "The first time takes about 20 seconds.") : view switch { "turn" => ("Nothing is waiting on you", "A new reply shows up here by itself."), "ask" => ("Everyone has answered you", ""), "star" => ("No starred homes", "Tap the star next to an address in the CRM."), _ => ("Nothing sent in the last 7 days", "") };
            TextRenderer.DrawText(g, a, title, new Rectangle(m, U(48), wide, U(24)), C.Ink, One | TextFormatFlags.HorizontalCenter);
            TextRenderer.DrawText(g, b, normal, new Rectangle(m, U(74), wide, U(24)), C.Soft, One | TextFormatFlags.HorizontalCenter);
        }
        foreach (var r in rows)
        {
            var key = KeyOf(r);
            var open = key == opened;
            /* Rows out of sight are only counted, so a long list costs nothing. */
            if (!open && (y > s.Height || y + U(56) < 0)) { y += U(56); continue; }
            var words = NoteWords.Line(r, day);
            var talk = open && r is not NoteSent ? Said(r) : null;
            var chat = talk != null && (talk.Items != null || talk.Wrong == "");
            var fresh = book.Fresh.Contains(r.Id) && r is not NoteSent;
            var wrong = r is NoteSent ? null : book.Wrong.GetValueOrDefault(r.Id);
            var head = new Rectangle(0, y, s.Width, U(56));
            var tall = open && !chat ? Math.Min(U(160), TextRenderer.MeasureText(g, words, normal, new Size(wide, 9999), Many).Height) : U(20);
            if (open && !chat) head.Height = U(32) + tall + U(4);
            var end = y + head.Height;
            if (open)
            {
                (end, typed) = Inside(g, r, end, m, s, wrong, chat ? talk : null);
                if (settle && put >= 0 && put != from0) settle = false;
                if (settle)
                {
                    put = from0;
                    var by = end - y > s.Height ? end - s.Height : y < 0 ? y : Math.Max(0, Math.Min(y, end - s.Height));
                    if (by != 0) { var to = from0 + by; BeginInvoke(() => { if (!settle || scroll.Pos != from0 || Math.Clamp(to, 0, scroll.Most) == from0) return; scroll.To(to, false); put = scroll.Pos; }); }
                }
                /* The address stays on top while the messages under it go by. */
                if (y < 0 && chat) y = Math.Min(0, (typed ? fieldAt : end) - head.Height - U(4));
                head.Y = y;
                using var plain = new SolidBrush(C.Back);
                g.FillRectangle(plain, head);
            }
            if (fresh) using (var b = new SolidBrush(C.New)) g.FillRectangle(b, head);
            else if (list.Over(head)) using (var b = new SolidBrush(C.Over)) g.FillRectangle(b, head);
            var (tag, tone) = NoteWords.Tag(r, day, now);
            if (wrong != null) (tag, tone) = ("Did not work", Tone.Red);
            var tw = Wide(g, tag, small) + (tone == Tone.None ? 0 : U(12));
            var box1 = new Rectangle(s.Width - m - tw, y + U(9), tw, U(19));
            var (ink, back) = tone switch { Tone.Red => (C.Red, C.RedBack), Tone.Amber => (C.Amber, C.AmberBack), Tone.Green => (C.Green, C.GreenBack), _ => (C.Soft, C.Back) };
            if (tone != Tone.None) Fill(g, box1, back, U(4));
            TextRenderer.DrawText(g, tag, small, box1, ink, One | (tone == Tone.None ? TextFormatFlags.Right : TextFormatFlags.HorizontalCenter));
            var from = m;
            if (r.Star && view != "star") { Star(g, new Rectangle(m, y + U(12), U(13), U(13))); from += U(18); }
            TextRenderer.DrawText(g, r.Address, bold, new Rectangle(from, y + U(8), box1.X - from - U(8), U(21)), C.Ink, One);
            var say = r is NoteSent sent && !open ? $"{Time(sent.At)}: {words}" : words;
            TextRenderer.DrawText(g, say, fresh ? bold : normal, new Rectangle(m, y + U(29), wide, tall), fresh ? C.Ink : C.Soft, open && !chat ? Many : One);
            list.Hit(head, "row-" + r.Id, () => { if (opened == key) Shut(); else Show(r); });
            if (open && y == 0 && from0 > 0) using (var pen = new Pen(C.Line)) g.DrawLine(pen, 0, head.Bottom - 1, s.Width, head.Bottom - 1);
            y = end;
            using (var pen = new Pen(C.Line)) g.DrawLine(pen, 0, y - 1, s.Width, y - 1);
        }
        if (!typed && box.Visible) box.Visible = false;
        scroll.Layout(new Rectangle(Point.Empty, s), y + from0);
        scroll.Paint(g);
    }

    (int Y, bool Typed) Inside(Graphics g, NoteRow r, int y, int m, Size s, string? wrong, Talk? talk)
    {
        var wide = s.Width - 2 * m;
        void Say(string text, Color c)
        {
            var h = Math.Min(U(110), TextRenderer.MeasureText(g, text, normal, new Size(wide, 9999), Many).Height);
            TextRenderer.DrawText(g, text, normal, new Rectangle(m, y, wide, h), c, Many);
            y += h + U(6);
        }
        var sent = r is NoteSent;
        if (wrong != null) Say(wrong + ".", C.Red);
        if (talk != null) y = PaintTalk(g, r, talk, y, m, wide);
        var wrote = sent || talk != null ? "" : NoteWords.Mine(r, Time(r.MineAt));
        /* In "No answer" the line above is that text already */
        if (wrote != "" && !(r.Kind == "ask" && r.Mine != "" && r.Mine == r.Say)) Say(wrote, C.Soft);
        if (r.Kind == "ask" && r.Asked > 1) Say($"Asked {r.Asked} times since {Time(r.At)}", C.Soft);
        if (sent) Say($"To {NoteWords.Who(r)}, {Time(r.At)}", C.Soft);
        var text = !sent && r.Phone != "";
        if (text)
        {
            var field = new Rectangle(m, y, wide, U(66));
            fieldAt = y;
            Fill(g, field, C.Field, U(5));
            using (var pen = new Pen(box.Focused ? Press : C.Line)) using (var p = Round(field, U(5))) { g.SmoothingMode = SmoothingMode.AntiAlias; g.DrawPath(pen, p); g.SmoothingMode = SmoothingMode.None; }
            var at = Rectangle.Inflate(field, -U(8), -U(6));
            if (box.Bounds != at || !box.Visible || box.PlaceholderText == "") BeginInvoke(() => { if (opened != KeyOf(r)) return; box.PlaceholderText = "Write your answer"; box.Bounds = at; box.Visible = true; Told(); });
            y += field.Height + U(6);
            var (clock, late) = NoteWords.Clock(r.State, DateTimeOffset.Now);
            if (NoteWords.HasPrice(box.Text)) Say("This text has a price in it. You send offers by email only.", C.Amber);
            Say($"It is {clock} for them{(late ? ", outside 8 AM to 8 PM" : "")}.", late ? C.Amber : C.Soft);
        }
        else if (!sent) Say("There is no phone number on this lead.", C.Soft);
        var all = new List<(string, string, Action, bool)>();
        if (text) { all.Add(("Send text", "send", () => Do(r, "text"), true)); all.Add(("Call", "call", () => Call(r), false)); }
        if (!sent)
        {
            all.Add(("Tomorrow", "tomorrow", () => Do(r, "date", 1), false));
            all.Add(("3 days", "days", () => Do(r, "date", 3), false));
            all.Add(("1 week", "week", () => Do(r, "date", 7), false));
            if (r.Why == "back" && r.Mine != "") all.Add(("Did not answer my question", "skip", () => Do(r, "skip"), false));
            all.Add(("Pass", "pass", () => Do(r, "pass"), false));
        }
        all.Add(("Open in CRM", "crm", () => OpenLead(r.Id), false));
        return (Buttons(g, list, m, y, s.Width - m, [.. all]) + U(12), text);
    }

    static string Time(long at)
    {
        var t = DateTimeOffset.FromUnixTimeMilliseconds(at).LocalDateTime;
        var en = System.Globalization.CultureInfo.GetCultureInfo("en-US");
        return t.Date == DateTime.Today ? t.ToString("h:mm tt", en) : t.Date == DateTime.Today.AddDays(-1) ? "Yesterday " + t.ToString("h:mm tt", en) : t.ToString("MMM d", en);
    }

    static void Star(Graphics g, Rectangle r)
    {
        var p = Enumerable.Range(0, 10).Select(i => { var a = Math.PI * (i / 5.0 - 0.5); var d = r.Width / 2f * (i % 2 == 0 ? 1 : 0.42f); return new PointF((float)(r.X + r.Width / 2f + d * Math.Cos(a)), (float)(r.Y + r.Height / 2f + d * Math.Sin(a))); }).ToArray();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var b = new SolidBrush(Yellow);
        g.FillPolygon(b, p);
        g.SmoothingMode = SmoothingMode.None;
    }

    /// <summary>Only for the tests: where everything that can be pressed is on the screen.</summary>
    void Told()
    {
        if (!Config.Testing || !IsHandleCreated) return;
        var all = new Dictionary<string, int[]>();
        void Add(string n, Rectangle r) => all[n] = [r.X, r.Y, r.Width, r.Height];
        if (Visible) foreach (var pane in new[] { top, list }) foreach (var (r, name) in pane.All()) Add(name, pane.RectangleToScreen(r));
        if (Visible) Add("note", Bounds);
        if (Visible && box.Visible) Add("box", box.RectangleToScreen(box.ClientRectangle));
        if (tab.Visible) Add("folded", tab.Bounds);
        if (viewer is { Gone: false }) Add("viewer", viewer.Bounds);
        foreach (var c in cards.Where(c => !c.Leaving)) foreach (var (name, r) in c.Places) Add(name, r);
        try { File.WriteAllText(Path.Combine(Config.Folder, "note.json"), Json.To(new { at = all, text = box.Text, opened, view, toast = toast?.Text ?? "", bell, plays = sound.Id, played = sound.At, fault, pos = scroll.Pos, slow = list.Slow, photos = photos.Values.Count(p => p != null), shows = viewer is { Gone: false } v ? v.Saying ?? v.Body.GetType().Name : "" })); } catch (IOException) { }
    }

    /// <summary>A plain area that draws itself in one go and knows what was drawn where. No child windows, so nothing flickers.</summary>
    sealed class Pane : Control
    {
        readonly Action<Graphics, Size> draw;
        readonly List<(Rectangle At, string Name, Action Go)> hits = [];
        Point mouse = new(-1, -1);
        int over = -1, down = -1;
        /// <summary>A drag along the list or on its bar is not a press on what is there.</summary>
        public NoteScroll? Scroll;
        /// <summary>How long the slowest drawing took, for the test.</summary>
        public double Slow;
        public Pane(Action<Graphics, Size> draw) { this.draw = draw; SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); }
        public void Hit(Rectangle r, string name, Action go) => hits.Add((r, name, go));
        public IEnumerable<(Rectangle, string)> All() => hits.Where(h => h.At.IntersectsWith(ClientRectangle)).Select(h => (h.At, h.Name));
        public bool Over(Rectangle r) => r.Contains(mouse);
        public bool OnButton(Point p) => Find(p) >= 0;
        int Find(Point p) => hits.FindLastIndex(h => h.At.Contains(p));
        protected override void OnPaint(PaintEventArgs e) { e.Graphics.Clear(BackColor); hits.Clear(); var t = Stopwatch.GetTimestamp(); draw(e.Graphics, ClientSize); Slow = Math.Max(Slow, Stopwatch.GetElapsedTime(t).TotalMilliseconds); over = Find(mouse); only?.Told(); }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            mouse = e.Location;
            if (Scroll?.Move(e) == true) return;
            var now = Find(mouse);
            if (now != over) { over = now; Cursor = now < 0 ? Cursors.Default : Cursors.Hand; Invalidate(); }
        }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); Scroll?.Leave(); mouse = new(-1, -1); if (over >= 0) { over = -1; Invalidate(); } }
        protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); down = Scroll?.Down(e) != true && e.Button == MouseButtons.Left ? Find(e.Location) : -1; }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            var (was, now) = (down, Find(e.Location));
            down = -1;
            if (Scroll?.Up(e) == true) return;
            /* A double press does one thing: what moved up under the mouse is not pressed. */
            if (now < 0 || was != now || e.Clicks > 1 || DateTime.UtcNow < calm) return;
            var name = hits[now].Name;
            hits[now].Go();
            if (name is "send" or "tomorrow" or "days" or "week" or "pass" or "skip" or "undo" or "call" || name.StartsWith("call-")) calm = DateTime.UtcNow.AddMilliseconds(500);
        }
        DateTime calm;
    }

    /// <summary>The folded note: a small yellow tab at the right edge of the screen. It can be dragged up and down.</summary>
    sealed class Tab : Form
    {
        readonly NoteWindow note;
        Point? from;
        Point start;
        bool moved, over;
        readonly System.Windows.Forms.Timer swing = new() { Interval = 33 };
        readonly Bitmap? logo = Logo();
        public Image? Mark => logo;
        DateTime rung;
        public bool Held => from != null;
        public Tab(NoteWindow note)
        {
            this.note = note;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            DoubleBuffered = true;
            Text = "Follow-ups, folded";
            Cursor = Cursors.Hand;
            swing.Tick += (_, _) => { if (!note.bell || !Visible) swing.Stop(); Invalidate(new Rectangle(0, 0, note.U(37), Height)); };
            MouseEnter += (_, _) => { over = true; Invalidate(); };
            MouseLeave += (_, _) => { over = false; Invalidate(); };
            MouseDown += (_, e) => { if (e.Button == MouseButtons.Left) (from, start, moved) = (Cursor.Position, e.Location, false); };
            MouseMove += (_, _) =>
            {
                if (from is not { } f) return;
                int x = Cursor.Position.X - f.X, y = Cursor.Position.Y - f.Y;
                if (!moved && Math.Max(Math.Abs(x), Math.Abs(y)) < note.U(4)) return;
                moved = true;
                /* The other two follow it, to any edge. */
                NotesDock.Drag(NotesDock.Quo, Cursor.Position, start, Screen.PrimaryScreen!.WorkingArea, note.Scaled);
                NotesDock.Save();
                Place();
            };
            MouseUp += (_, _) => { if (from == null) return; from = null; if (moved) note.Told(); else note.Unfold(true); };
        }
        /* It never takes the keyboard away from what he is doing. */
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x88 | 0x8000000; p.ClassStyle |= 0x20000; return p; } }
        public void Place()
        {
            var at = NotesDock.Slot(NotesDock.Quo, Screen.PrimaryScreen!.WorkingArea, note.Scaled);
            if (at == Bounds) return;
            Bounds = at;
            Invalidate();
        }
        /// <summary>The bell rings hard for 1.8 seconds and goes on swinging until he clicks the note.</summary>
        public void Swing() { rung = DateTime.UtcNow; swing.Start(); Invalidate(); }

        [DllImport("user32", CharSet = CharSet.Unicode)] static extern uint PrivateExtractIcons(string file, int first, int w, int h, nint[] icons, uint[]? ids, uint n, uint flags);
        [DllImport("user32")] static extern bool DestroyIcon(nint icon);
        /* Quo's own logo, from the Quo that is installed here: the program that opens its call links. */
        static Bitmap? Logo()
        {
            try
            {
                using var k = Microsoft.Win32.Registry.ClassesRoot.OpenSubKey(@"openphone\shell\open\command");
                var command = (k?.GetValue("") as string ?? "").Trim();
                var end = command.StartsWith('"') ? command.IndexOf('"', 1) : command.IndexOf(".exe", StringComparison.OrdinalIgnoreCase) + 4;
                var file = end > 4 ? command[..end].Trim('"') : "";
                var icons = new nint[1];
                if (!File.Exists(file) || PrivateExtractIcons(file, 0, 256, 256, icons, null, 1, 0) is 0 or uint.MaxValue || icons[0] == 0) return null;
                try { using var icon = Icon.FromHandle(icons[0]); return icon.ToBitmap(); } finally { DestroyIcon(icons[0]); }
            }
            catch (Exception e) { Log.Write("Quo's logo could not be read, the tab draws its own: " + e.Message); return null; }
        }

        /* The same size, lines and places as the folded Slack and Wi-Fi notes: the logo in the first 36, the words from 38. */
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            int w = ClientSize.Width, h = ClientSize.Height;
            g.Clear(Rgb(over ? 0x171B1E : 0x0B0E10));
            using (var pen = new Pen(Rgb(0x47525A))) 
            {
                /* No line on the side that touches the edge of the screen. */
                if (NotesDock.Edge != 'T') g.DrawLine(pen, 0, 0, w, 0);
                if (NotesDock.Edge != 'L') g.DrawLine(pen, 0, 0, 0, h);
                if (NotesDock.Edge != 'R') g.DrawLine(pen, w - 1, 0, w - 1, h);
                g.DrawLine(pen, 0, h - 1, w, h - 1);
            }
            if (note.count == null) return;
            (g.SmoothingMode, g.InterpolationMode, g.PixelOffsetMode) = (SmoothingMode.AntiAlias, InterpolationMode.HighQualityBicubic, PixelOffsetMode.HighQuality);
            var at = new Rectangle(note.U(7), note.U(13), note.U(22), note.U(22));
            if (note.bell) Bell(g, note.U(18), note.U(14), note.U(10), (DateTime.UtcNow - rung).TotalSeconds);
            else if (logo != null) g.DrawImage(logo, at);
            else
            {
                using var tile = Round(at, note.U(6));
                using var fill = new SolidBrush(Rgb(0xEDFC47));
                g.FillPath(fill, tile);
                using var pen = new Pen(Rgb(0x0A0A0C), note.U(3));
                g.DrawEllipse(pen, at.X + note.U(6), at.Y + note.U(6), note.U(10), note.U(10));
                g.DrawLine(pen, at.X + note.U(12), at.Y + note.U(12), at.X + note.U(17), at.Y + note.U(17));
            }
            TextRenderer.DrawText(g, note.book.Turn.Count.ToString(), note.count, new Rectangle(note.U(38), note.U(5), w - note.U(38), note.U(22)), Rgb(0xF3F4F6), One);
            TextRenderer.DrawText(g, "your turn", note.small, new Rectangle(note.U(38), note.U(25), w - note.U(38), note.U(18)), Rgb(0xCBD3D8), One);
        }
        /* The Slack note's bell. */
        static void Bell(Graphics g, float x, float top, float r, double t)
        {
            var angle = t < 1.8 ? (float)(34 * Math.Exp(-1.5 * t) * Math.Sin(t * 22)) : (float)(18 * Math.Sin((t - 1.8) * 8));
            var was = g.Save();
            g.TranslateTransform(x, top);
            g.RotateTransform(angle);
            using var b = new SolidBrush(Rgb(0xECB22E));
            using var p = new GraphicsPath();
            p.AddBezier(-r * .95f, r * 1.45f, -r * .5f, r * 1.1f, -r * .85f, r * .15f, 0, r * .1f);
            p.AddBezier(0, r * .1f, r * .85f, r * .15f, r * .5f, r * 1.1f, r * .95f, r * 1.45f);
            p.CloseFigure();
            g.FillPath(b, p);
            g.FillEllipse(b, -r * .18f, -r * .1f, r * .36f, r * .4f);
            g.FillEllipse(b, -r * .28f - angle / 90 * r, r * 1.5f, r * .56f, r * .45f);
            g.Restore(was);
        }
    }
}
