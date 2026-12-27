namespace QuickSell.Recorder.App;

/// <summary>
/// What you see during a call: both sound waves, the captions and what the seller told. It sits right under Quo's own call
/// card, in Quo's colors, moves and minimizes with Quo, and never takes the keyboard away from it. Without a Quo window it is at the bottom right.
/// </summary>
sealed class CallWindow : Form
{
    static readonly Color Back = Color.FromArgb(0x0E, 0x0E, 0x15), Edge = Color.FromArgb(0x32, 0x32, 0x38), Raised = Color.FromArgb(0x1A, 0x1A, 0x21), White = Color.FromArgb(0xF2, 0xF2, 0xF5), Soft = Color.FromArgb(0xA9, 0xA9, 0xB2);
    public static readonly Color Blue = Color.FromArgb(0x4D, 0x8D, 0xFF), Green = Color.FromArgb(0x2B, 0xC4, 0x6C);
    static readonly Font Text9 = new("Segoe UI", 9f), Bold9 = new("Segoe UI Semibold", 9f);

    readonly Engine engine;
    readonly QuoWindow quo = new();
    readonly Label status = Words(Bold9, White), why = Words(Text9, Soft), warning = Words(Text9, Color.FromArgb(0xFF, 0x9A, 0x8A));
    readonly WaveLine you = new("Agent", Blue), them = new("Seller", Green);
    readonly Captions captions = new();
    readonly SellerBox seller = new();
    readonly ComboBox address = new() { DropDownStyle = ComboBoxStyle.DropDown, Font = Text9, FlatStyle = FlatStyle.Flat, BackColor = Raised, ForeColor = White };
    readonly Button stop, yes, no, open, small;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 40 };
    bool filling, saved, folded = !Config.S.Details;
    nint attached;
    int beat, version = -1, sentences = -1;
    string call = "";
    DateTime hideAt = DateTime.MaxValue;

    static Label Words(Font f, Color c) => new() { AutoSize = false, Font = f, ForeColor = c, BackColor = Back, UseMnemonic = false, TextAlign = ContentAlignment.MiddleLeft };
    static Button Press(string text, Action click)
    {
        var b = new Button { Text = text, Font = Text9, FlatStyle = FlatStyle.Flat, BackColor = Raised, ForeColor = White, UseMnemonic = false, TabStop = false };
        b.FlatAppearance.BorderColor = Edge;
        b.FlatAppearance.MouseOverBackColor = Edge;
        b.Click += (_, _) => click();
        return b;
    }

    public CallWindow(Engine engine, Action openCrm)
    {
        this.engine = engine;
        AutoScaleMode = AutoScaleMode.None;
        BackColor = Back;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        DoubleBuffered = true;
        Text = "Call captions";
        stop = Press("Stop recording", engine.StopNow);
        yes = Press("They said yes", engine.Agreed);
        no = Press("They said no", engine.Refused);
        open = Press("Open in CRM", () => { hideAt = DateTime.MinValue; openCrm(); });
        small = Press(folded ? "Seller facts" : "Make small", () => { folded = !folded; small!.Text = folded ? "Seller facts" : "Make small"; Config.S.Details = !folded; Config.Save(); });
        Controls.AddRange([status, small, you, them, warning, why, yes, address, captions, seller, no, stop, open]);
        address.TextChanged += (_, _) => { if (!filling) engine.SetAddress(address.Text.Trim()); };
        engine.Saved += (_, s) => { if (IsHandleCreated) BeginInvoke(() => Done(s)); };
        _ = Handle;
        timer.Tick += (_, _) => Draw(engine.Now);
        timer.Start();
    }

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x80; return p; } }
    protected override void OnPaint(PaintEventArgs e) { using var p = new Pen(Edge); e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1); }
    protected override void OnFormClosed(FormClosedEventArgs e) { timer.Stop(); quo.Dispose(); base.OnFormClosed(e); }

    void Draw(Engine.View v)
    {
        var on = v.Phase == Phase.Recording;
        quo.On = on || saved;
        if (on) { hideAt = DateTime.MaxValue; saved = false; }
        else if (!saved) { if (Visible) Hide(); return; }
        else if (DateTime.UtcNow > hideAt) { saved = false; hideAt = DateTime.MaxValue; Hide(); return; }

        if (on)
        {
            /* The waves move 25 times a second. The rest is looked at 5 times a second. */
            var n = you.Steps;
            you.Show(engine.YouWave(n, out _));
            them.Show(engine.ThemWave(n, out _));
            if (Visible && ++beat % 5 != 0) return;
            if (v.Id != "" && v.Id != call) { call = v.Id; version = sentences = -1; captions.Clear(); seller.Show([]); filling = true; address.Items.Clear(); address.Text = ""; filling = false; }
            Put(status, v.Seconds == 0 && v.Id == "" ? "Not recording yet" : v.OnlyYou ? "Recording your side" : "Recording both sides");
            Put(why, v.OnlyYou ? v.Why : "");
            Put(warning, v.Warning);
            if (engine.Live is { } live)
            {
                if (live.Version != version) { version = live.Version; var lines = live.Lines(); captions.Show(lines); }
                /* Only whole sentences count, so this is read again when one ends, not on every word. */
                if (live.Sentences != sentences) { sentences = live.Sentences; seller.Show(Seller.Read(live.Lines())); }
                captions.Note = v.OnlyYou ? "The seller's words show after they said yes." : "Listening";
            }
            else captions.Note = engine.LiveText;
            if (v.Leads.Count > 0 && address.Items.Count == 0) { filling = true; address.Items.AddRange(v.Leads.Select(l => (object)l.Full).ToArray()); filling = false; }
            if (!address.Focused && address.Text != v.Address) { filling = true; address.Text = v.Address; address.SelectionLength = 0; filling = false; }
        }
        Place(v, on);
    }

    void Done(double seconds)
    {
        var t = TimeSpan.FromSeconds(seconds);
        Put(status, $"Saved, {(int)t.TotalMinutes}:{t.Seconds:00}. The summary is being written.");
        saved = true;
        hideAt = DateTime.UtcNow.AddSeconds(8);
    }

    static void Put(Label l, string t) { if (l.Text != t) l.Text = t; }

    void Place(Engine.View v, bool on)
    {
        int U(int x) => LogicalToDeviceUnits(x);
        Rectangle box; var ask = false;
        if (quo.Now is { } q && v.App is "Quo" or "" && quo.Now != null)
        {
            q = quo.Now;
            /* Before the card was seen: the place where Quo puts it. */
            var card = q.Card.IsEmpty ? new Rectangle(q.Frame.Right - U(160) - U(305), q.Frame.Top + U(117), U(305), U(202)) : q.Card;
            var room = q.Frame.Bottom - card.Bottom - U(16);
            box = new Rectangle(card.Left, card.Bottom + U(4), card.Width, room);
            if (room < U(180)) box = new Rectangle(Math.Max(q.Frame.Left, card.Left - card.Width - U(4)), card.Top, card.Width, q.Frame.Bottom - card.Top - U(16));
            if (attached != q.Window) { QuoWindow.Attach(Handle, attached = q.Window); TopMost = false; }
        }
        else
        {
            /* Quo is minimized, so this is too, or its window was not looked at yet. Only the yes button has to stay within reach: without it their side is never recorded. */
            ask = on && v.OnlyYou;
            if (v.App == "Quo" && !ask && QuoWindow.Find() != 0) { if (Visible) Hide(); return; }
            if (attached != 0) { QuoWindow.Attach(Handle, attached = 0); }
            if (!TopMost) TopMost = true;
            var a = Screen.PrimaryScreen!.WorkingArea;
            box = new Rectangle(a.Right - U(305) - U(12), a.Bottom - U(560) - U(12), U(305), U(560));
        }
        var full = on && !folded && !(ask && v.App == "Quo");
        int pad = U(12), w = box.Width - 2 * pad, y = U(8), line = U(22);
        void Set(Control c, bool show, int h, int gap = 0) { if (c.Visible != show) c.Visible = show; if (!show) return; var r = new Rectangle(pad, y, w, h); if (c.Bounds != r) c.Bounds = r; y += h + gap; }
        int High(Label l) => l.Text == "" ? 0 : TextRenderer.MeasureText(l.Text, l.Font, new Size(w, 0), TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix).Height + U(2);

        var bw = U(104);
        status.Visible = true;
        status.Bounds = new Rectangle(pad, y, on ? w - bw - U(6) : w, line);
        small.Visible = on;
        small.Bounds = new Rectangle(box.Width - pad - bw, y - U(1), bw, U(24));
        y += line + U(6);
        /* The waves are above the taskbar. Here only when that is switched off. */
        Set(you, on && !Config.S.Strip, U(34), U(2));
        Set(them, on && !Config.S.Strip, U(34), U(6));
        Set(warning, on && warning.Text != "", High(warning), U(4));
        Set(why, on && why.Text != "", High(why), U(4));
        Set(yes, on && v.OnlyYou, U(28), U(6));
        Set(address, on && full && v.Leads.Count != 1, address.PreferredHeight, U(6));
        var foot = (on && v.Agreed ? U(34) : 0) + (v.ByButton && on ? U(34) : 0) + U(8);
        var left = Math.Min(box.Height, U(640)) - y - foot;
        var facts = full && seller.Count > 0 ? Math.Min(seller.Need(w), Math.Max(U(90), left * 45 / 100)) : 0;
        Set(captions, full && left - facts > U(50), Math.Max(U(50), left - facts - (facts > 0 ? U(6) : 0)), facts > 0 ? U(6) : 0);
        Set(seller, facts > 0, facts, U(6));
        Set(no, on && v.Agreed, U(28), U(6));
        Set(stop, on && v.ByButton, U(28), U(6));
        Set(open, !on, U(28), U(6));
        var at = attached == 0 ? new Rectangle(box.X, box.Bottom - y - U(4), box.Width, y + U(4)) : new Rectangle(box.X, box.Y, box.Width, y + U(4));
        if (Bounds != at) { Bounds = at; Invalidate(); }
        if (!Visible) Show();
    }

    /// <summary>One side's sound, drawn from how loud it really was in the last seconds. Silence is a flat line.</summary>
    sealed class WaveLine : Control
    {
        readonly Color color;
        float[] wave = [];
        public WaveLine(string name, Color c) { Text = name; color = c; DoubleBuffered = true; BackColor = Back; Font = Bold9; SetStyle(ControlStyles.Selectable, false); }
        int Left0 => LogicalToDeviceUnits(52);
        int Step => LogicalToDeviceUnits(4);
        public int Steps => Math.Clamp((Width - Left0) / Step, 1, 200);
        public void Show(float[] w) { if (w.AsSpan().SequenceEqual(wave)) return; wave = w; Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Back);
            TextRenderer.DrawText(g, Text, Font, new Rectangle(0, 0, Left0, Height), color, TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.NoPadding);
            using var b = new SolidBrush(color);
            using var flat = new SolidBrush(Color.FromArgb(90, color));
            int bar = Math.Max(2, LogicalToDeviceUnits(2)), mid = Height / 2;
            for (var i = 0; i < wave.Length; i++)
            {
                /* Below this is room noise. The root makes it move like the ear hears it. */
                var v = wave[i] < 0.008f ? 0 : Math.Min(1, Math.Sqrt(wave[i]) * 1.25);
                var h = Math.Max(bar, (int)(v * (Height - 4)));
                g.FillRectangle(v == 0 ? flat : b, Left0 + i * Step, mid - h / 2, bar, h);
            }
        }
    }

    /// <summary>The conversation. Follows the newest words unless you scrolled up to read something.</summary>
    sealed class Captions : Control
    {
        List<Line> lines = [];
        int scroll, height;
        bool follow = true;
        string note = "";
        [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
        public string Note { get => note; set { if (note == value) return; note = value; Invalidate(); } }
        public Captions() { DoubleBuffered = true; BackColor = Back; Font = Text9; SetStyle(ControlStyles.Selectable, false); }
        /* How high each text is at this width. Measuring a long call again on every word would be slow. */
        readonly Dictionary<string, int> highs = new();
        int highsWide;
        public void Clear() { lines = []; highs.Clear(); scroll = 0; follow = true; Invalidate(); }
        public void Show(List<Line> l) { lines = l; Invalidate(); }
        protected override void OnMouseWheel(MouseEventArgs e)
        {
            var max = Math.Max(0, height - Height);
            scroll = Math.Clamp(scroll - e.Delta / 2, 0, max);
            follow = scroll >= max - 4;
            Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Back);
            const TextFormatFlags F = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;
            if (lines.Count == 0) { TextRenderer.DrawText(g, note, Font, new Rectangle(0, 4, Width, Height), Soft, F); return; }
            int gap = LogicalToDeviceUnits(7), row = TextRenderer.MeasureText("A", Bold9).Height, wide = Width - LogicalToDeviceUnits(8);
            if (highsWide != wide) { highs.Clear(); highsWide = wide; }
            int High(Line l)
            {
                if (highs.TryGetValue(l.Text, out var h)) return h;
                h = row + TextRenderer.MeasureText(g, l.Text, Font, new Size(wide, 0), F).Height + gap;
                if (!l.Open) highs[l.Text] = h;
                return h;
            }
            var high = lines.Select(High).ToList();
            height = high.Sum();
            var max = Math.Max(0, height - Height);
            scroll = follow ? max : Math.Min(scroll, max);
            var y = (height < Height ? 0 : -scroll);
            for (var i = 0; i < lines.Count; y += high[i], i++)
            {
                if (y + high[i] < 0 || y > Height) continue;
                var (l, mine) = (lines[i], lines[i].Who == "you");
                var t = TimeSpan.FromSeconds(l.T);
                TextRenderer.DrawText(g, mine ? "Agent" : "Seller", Bold9, new Point(0, y), mine ? Blue : Green, F);
                TextRenderer.DrawText(g, $"{(int)t.TotalMinutes}:{t.Seconds:00}", Font, new Rectangle(0, y, wide, row), Soft, TextFormatFlags.Right | TextFormatFlags.NoPadding);
                /* Words still being spoken can change, so they are softer until the sentence is done. */
                TextRenderer.DrawText(g, l.Text, Font, new Rectangle(0, y + row, wide, high[i]), l.Open ? Soft : White, F);
            }
            if (max > 0)
            {
                using var b = new SolidBrush(Edge);
                var h = Math.Max(20, Height * Height / height);
                g.FillRectangle(b, Width - LogicalToDeviceUnits(3), (Height - h) * scroll / max, LogicalToDeviceUnits(3), h);
            }
        }
    }

    /// <summary>What the seller told so far. Guesses of the program are marked as guesses.</summary>
    sealed class SellerBox : Control
    {
        List<SellerFact> facts = [];
        int scroll;
        public int Count => facts.Count;
        public SellerBox() { DoubleBuffered = true; BackColor = Raised; Font = Text9; SetStyle(ControlStyles.Selectable, false); }
        public void Show(List<SellerFact> f) { if (f.SequenceEqual(facts)) return; facts = f; Invalidate(); }
        const TextFormatFlags F = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;
        int Pad => LogicalToDeviceUnits(8);
        int NameWide => LogicalToDeviceUnits(92);
        int Row(SellerFact f, int w) => Math.Max(TextRenderer.MeasureText(f.Name, Text9, new Size(NameWide - Pad, 0), F).Height, TextRenderer.MeasureText(Value(f), Text9, new Size(w - NameWide - 2 * Pad, 0), F).Height) + LogicalToDeviceUnits(3);
        static string Value(SellerFact f) => f.Said ? f.Value : f.Value + " (guess)";
        public int Need(int w) => 2 * Pad + LogicalToDeviceUnits(18) + facts.Sum(f => Row(f, w));
        protected override void OnMouseWheel(MouseEventArgs e) { scroll = Math.Clamp(scroll - e.Delta / 2, 0, Math.Max(0, Need(Width) - Height)); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Raised);
            scroll = Math.Min(scroll, Math.Max(0, Need(Width) - Height));
            var y = Pad - scroll;
            TextRenderer.DrawText(g, "Seller intelligence", Bold9, new Point(Pad, y), White, F);
            y += LogicalToDeviceUnits(18);
            foreach (var f in facts)
            {
                var h = Row(f, Width);
                TextRenderer.DrawText(g, f.Name, Text9, new Rectangle(Pad, y, NameWide - Pad, h), Soft, F);
                TextRenderer.DrawText(g, Value(f), Text9, new Rectangle(Pad + NameWide, y, Width - NameWide - 2 * Pad, h), f.Said ? White : Soft, F);
                y += h;
            }
        }
    }
}
