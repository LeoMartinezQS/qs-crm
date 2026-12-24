namespace QuickSell.Recorder.App;

/// <summary>The small window at the bottom right during a call. It never takes the keyboard away from Quo.</summary>
sealed class CallWindow : Form
{
    readonly Engine engine;
    readonly int w;
    readonly TableLayoutPanel body = new() { ColumnCount = 1, BackColor = Color.White };
    readonly Label title, line, warning, time = Look.Words("0:00", 200, font: Look.Big);
    readonly TableLayoutPanel levels = new() { AutoSize = true, ColumnCount = 2, Margin = new Padding(0, 0, 0, 10) };
    readonly LevelBar you = new(), them = new();
    readonly ComboBox address = new() { DropDownStyle = ComboBoxStyle.DropDown, Font = Look.Font, Margin = new Padding(0, 0, 0, 10), FlatStyle = FlatStyle.System };
    readonly CheckBox told = new() { Text = "I told them I'm recording", AutoSize = true, Font = Look.Font, Margin = new Padding(0, 0, 0, 2) };
    readonly Button stop, yes, no, open;
    readonly FlowLayoutPanel ask = new() { AutoSize = true, WrapContents = false, Margin = Padding.Empty };
    Phase shown = Phase.Idle;
    bool filling;
    DateTime hideAt = DateTime.MaxValue;

    public CallWindow(Engine engine, Action openCrm)
    {
        this.engine = engine;
        AutoScaleMode = AutoScaleMode.None;
        w = LogicalToDeviceUnits(284);
        Font = Look.Font;
        BackColor = Color.White;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        ControlBox = false;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        title = Look.Words("", w, font: Look.Bold);
        line = Look.Words("\"" + Consent.Line + "\"", w, Look.Soft);
        warning = Look.Words("", w, Color.FromArgb(0xA1, 0x2A, 0x1A));
        time.Margin = new Padding(-4, 0, 0, 6);
        stop = Look.Button("Stop recording", engine.StopNow);
        yes = Look.Button("They said yes", engine.Agreed, true);
        no = Look.Button("Don't record", engine.Refuse);
        open = Look.Button("Open in CRM", () => { hideAt = DateTime.MinValue; openCrm(); });
        stop.Anchor = open.Anchor = AnchorStyles.Left | AnchorStyles.Right;
        stop.Margin = open.Margin = Padding.Empty;
        address.Width = w;
        foreach (var (name, bar) in new[] { ("You", you), ("Agent", them) })
        {
            levels.Controls.Add(new Label { Text = name, AutoSize = true, Font = Look.Font, Margin = new Padding(0, 0, 8, 2) });
            bar.Width = w - LogicalToDeviceUnits(60);
            bar.Height = LogicalToDeviceUnits(4);
            bar.Anchor = AnchorStyles.Left;
            levels.Controls.Add(bar);
        }
        ask.Controls.AddRange(yes, no);
        body.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, w));
        body.Padding = new Padding(LogicalToDeviceUnits(14));
        body.Controls.AddRange(title, time, levels, line, address, told, warning, ask, stop, open);
        Controls.Add(body);
        address.TextChanged += (_, _) => { if (!filling) engine.SetAddress(address.Text.Trim()); };
        told.Click += (_, _) => engine.Told(told.Checked);
        engine.Saved += (_, s) => { if (IsHandleCreated) BeginInvoke(() => Done(s)); };
        _ = Handle;
        var t = new System.Windows.Forms.Timer { Interval = 100 };
        t.Tick += (_, _) => Draw(engine.Now);
        t.Start();
    }

    protected override bool ShowWithoutActivation => true;

    /* F9 = They said yes. Taken from other programs only while the question is on the screen. */
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool RegisterHotKey(nint window, int id, uint modifiers, uint key);
    [System.Runtime.InteropServices.DllImport("user32")] static extern bool UnregisterHotKey(nint window, int id);
    bool f9;
    void Key(bool on)
    {
        if (on == f9) return;
        if (on) f9 = RegisterHotKey(Handle, 1, 0x4000, (uint)Keys.F9); else { UnregisterHotKey(Handle, 1); f9 = false; }
        yes.Text = f9 ? "They said yes (F9)" : "They said yes";
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x312 && shown == Phase.Asking) engine.Agreed();
        base.WndProc(ref m);
    }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x8 | 0x80; return p; } }

    void Draw(Engine.View v)
    {
        if (hideAt != DateTime.MaxValue)
        {
            if (v.Phase is Phase.Asking or Phase.Recording) hideAt = DateTime.MaxValue;
            else if (DateTime.UtcNow > hideAt) { hideAt = DateTime.MaxValue; Hide(); }
            else return;
        }
        if (v.Phase is not (Phase.Asking or Phase.Recording)) { if (Visible) Hide(); shown = v.Phase; Key(false); return; }
        var asking = v.Phase == Phase.Asking;
        if (v.Phase != shown || !Visible)
        {
            if (shown is not (Phase.Asking or Phase.Recording)) { filling = true; address.Items.Clear(); address.Text = ""; filling = false; }
            shown = v.Phase;
            Key(asking);
            Parts(asking ? [title, line, address, ask] : [title, time, levels, address, told, line, stop]);
            line.ForeColor = asking ? Look.Text : Look.Soft;
        }
        var who = v.Phone != "" ? ", " + Consent.Pretty(v.Phone) : "";
        var app = v.App == "" ? "Call" : v.App + " call";
        Text = asking ? app + who : "Recording " + (v.App == "" ? "" : app) + who;
        Put(title, asking ? "Not recording. " + v.Why : v.App == "" ? "Recording" : "Recording " + app);
        var t = TimeSpan.FromSeconds(v.Seconds);
        Put(time, t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss") : t.ToString(@"m\:ss"));
        title.Visible = asking;
        (you.Value, them.Value) = (v.You, v.Them);
        Put(warning, v.Warning);
        if (warning.Visible != (v.Warning != "")) { warning.Visible = v.Warning != ""; }
        told.Checked = v.Told;
        if (v.Leads.Count > 0 && address.Items.Count == 0)
        {
            filling = true;
            address.Items.AddRange(v.Leads.Select(l => (object)l.Full).ToArray());
            filling = false;
        }
        if (!address.Focused && address.Text != v.Address) { filling = true; address.Text = v.Address; address.SelectionLength = 0; filling = false; }
        if (!Visible) Show();
        Place();
    }

    void Done(double seconds)
    {
        Text = "Call saved";
        var t = TimeSpan.FromSeconds(seconds);
        Put(title, $"Saved, {(int)t.TotalMinutes}:{t.Seconds:00}. The transcript is being written.");
        Parts([title, open]);
        shown = Phase.Idle;
        Key(false);
        hideAt = DateTime.UtcNow.AddSeconds(8);
        if (!Visible) Show();
        Place();
    }

    void Parts(Control[] on) { SuspendLayout(); foreach (Control c in body.Controls) c.Visible = on.Contains(c); ResumeLayout(); }
    static void Put(Label l, string t) { if (l.Text != t) l.Text = t; }

    void Place()
    {
        var size = body.GetPreferredSize(Size.Empty);
        if (ClientSize != size) { ClientSize = size; body.Size = size; }
        var a = Screen.PrimaryScreen!.WorkingArea;
        var gap = LogicalToDeviceUnits(12);
        var p = new Point(a.Right - Width - gap, a.Bottom - Height - gap);
        if (Location != p) Location = p;
    }
}
