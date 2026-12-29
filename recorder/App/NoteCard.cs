using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace QuickSell.Recorder.App;

/// <summary>
/// Somebody wrote back: a card slides in from the right near the top of the screen, in the look and at the place of the Slack note's cards.
/// It never takes the keyboard and leaves by itself after 12 seconds. The bell in the folded tab stays until he looks.
/// </summary>
sealed class NoteCard : Form
{
    static Color Rgb(int c) => Color.FromArgb(255, Color.FromArgb(c));
/* The Slack note's neon on black. The edge has Quo's own yellow-green, so he sees at a glance which note calls him. */
    static readonly Color Back = Rgb(0x060709), Quo = Rgb(0xEDFC47), Green = Rgb(0x26F096), Blue = Rgb(0x36CDFF), Pink = Rgb(0xFF2D6E), Ink = Rgb(0xF3F4F6), Soft = Rgb(0xA3ABB3);
    const TextFormatFlags One = TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix | TextFormatFlags.VerticalCenter,
        Wrap = TextFormatFlags.NoPadding | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.TextBoxControl;
    const double In = .38, Out = .2, Stay = 12;

    readonly System.Windows.Forms.Timer timer = new() { Interval = 15 };
    readonly Stopwatch clock = new();
    readonly Font name, line, text, press, face;
    readonly (string Text, string Name, Action? Go, Color Neon, Rectangle At)[] buttons;
    readonly Image? logo;
    readonly string who, where, say, letters;
    readonly int bodyHigh;
    Rectangle spot;
    double leaving = -1;
    int over = -1;
    public readonly string Lead;

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x88 | 0x8000000; return p; } }
    [DllImport("dwmapi")] static extern int DwmSetWindowAttribute(nint w, int what, ref int value, int size);
    int U(int x) => LogicalToDeviceUnits(x);

    public NoteCard(NoteRow r, Image? logo, Action reply, Action open)
    {
        (Lead, this.logo) = (r.Id, logo);
        who = NoteWords.Who(r);
        where = (r.Say == "" ? "Email" : "Text") + " about " + r.Address;
        say = r.Say == "" ? "Wrote back by email." : r.Say.ReplaceLineEndings(" ");
        letters = r.Name == "" ? "" : string.Concat(r.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => char.IsLetter(w[0])).Select(w => char.ToUpperInvariant(w[0])).Take(2));
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        DoubleBuffered = true;
        BackColor = Back;
        Text = "Follow-ups, alert";
        Opacity = 0;
        Location = new Point(-9000, 0);
        _ = Handle;
        Font F(string family, int px) => new(family, U(px), GraphicsUnit.Pixel);
        (name, line, text, press, face) = (F("Segoe UI Semibold", 16), F("Segoe UI", 12), F("Segoe UI", 14), F("Segoe UI Semibold", 13), F(letters == "" ? "Segoe MDL2 Assets" : "Segoe UI Semibold", letters == "" ? 20 : 17));
        var row = TextRenderer.MeasureText("Ag", text, new Size(999, 999), TextFormatFlags.NoPadding).Height;
        bodyHigh = Math.Min(3 * row, TextRenderer.MeasureText(say, text, new Size(U(252), 9999), Wrap & ~TextFormatFlags.EndEllipsis).Height);
        int y = U(60) + bodyHigh + U(14), wide = (U(344) - 2 * U(16) - 2 * U(8)) / 3;
        Rectangle At(int i) => new(U(16) + i * (wide + U(8)), y, wide, U(34));
        buttons = [("Reply", "card-reply", reply, Green, At(0)), ("Open lead", "card-lead", open, Blue, At(1)), ("Not now", "card-close", null, Pink, At(2))];
        Size = new Size(U(344), y + U(34) + U(16));
        int round = 2, edge = unchecked((int)0xFFFFFFFE);
        /* Windows 11 rounds the corners, its own thin edge is off. Older ones do not know this and leave it square. */
        DwmSetWindowAttribute(Handle, 33, ref round, 4);
        DwmSetWindowAttribute(Handle, 34, ref edge, 4);
        MouseMove += (_, e) => Hover(Array.FindIndex(buttons, b => b.At.Contains(e.Location)));
        MouseLeave += (_, _) => Hover(-1);
        MouseUp += (_, e) =>
        {
            if (e.Button != MouseButtons.Left || leaving >= 0) return;
            if (Array.FindIndex(buttons, b => b.At.Contains(e.Location)) is >= 0 and var i) { Leave(); buttons[i].Go?.Invoke(); }
        };
        timer.Tick += (_, _) => Step();
    }

    /// <summary>For the tests: where its buttons are on the screen.</summary>
    public IEnumerable<(string Name, Rectangle At)> Places => buttons.Select(b => (b.Name, new Rectangle(b.At.X + spot.X, b.At.Y + spot.Y, b.At.Width, b.At.Height)));
    public bool Leaving => leaving >= 0;

    public void Come()
    {
        spot = NotesDock.Card(Size, Screen.PrimaryScreen!.WorkingArea, DeviceDpi / 96f, Handle);
        Location = new Point(spot.Right, spot.Y);
        clock.Start();
        Show();
        timer.Start();
    }
    public new void Leave()
    {
        if (leaving >= 0) return;
        leaving = clock.Elapsed.TotalSeconds;
        timer.Interval = 15;
    }
    void Step()
    {
        var t = clock.Elapsed.TotalSeconds;
        if (leaving < 0 && t > Stay && over < 0) Leave();
        double p;
        if (leaving >= 0)
        {
            var q = (t - leaving) / Out;
            if (q >= 1) { timer.Stop(); Close(); return; }
            p = 1 - q * q;
        }
        else
        {
            p = 1 - Math.Pow(1 - Math.Min(1, t / In), 4);
            if (p >= 1) timer.Interval = 100;
        }
        var see = Math.Min(1, 1.6 * p);
        if (Opacity != see) Opacity = see;
        var to = new Point(spot.X + (int)((1 - p) * spot.Width), spot.Y);
        if (Location != to) Location = to;
    }
    void Hover(int i) { if (over == i) return; over = i; Cursor = i < 0 ? Cursors.Default : Cursors.Hand; Invalidate(); }

    static GraphicsPath Round(Rectangle r, int d)
    {
        var p = new GraphicsPath();
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d - 1, r.Y, d, d, 270, 90); p.AddArc(r.Right - d - 1, r.Bottom - d - 1, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d - 1, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }
    static void Fill(Graphics g, Rectangle r, int d, Color c) { using var p = Round(r, d); using var b = new SolidBrush(c); g.FillPath(b, p); }

    /* A neon line with a soft, still light on both sides of it. */
    void Tube(Graphics g, Rectangle r, int d, Color c, int light)
    {
        using var p = Round(r, d);
        for (var i = light; i > 0; i--) using (var soft = new Pen(Color.FromArgb(26, c), U(1) * 1.6f + 2 * U(i))) g.DrawPath(soft, p);
        using var pen = new Pen(c, U(1) * 1.6f);
        g.DrawPath(pen, p);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Back);
        (g.SmoothingMode, g.InterpolationMode, g.PixelOffsetMode) = (SmoothingMode.AntiAlias, InterpolationMode.HighQualityBicubic, PixelOffsetMode.HighQuality);
        var tile = new Rectangle(U(16), U(16), U(46), U(46));
        Tube(g, Rectangle.Inflate(ClientRectangle, -U(1), -U(1)), U(14), Quo, 3);
        Tube(g, tile, U(20), Blue, 2);
        TextRenderer.DrawText(g, letters == "" ? "\uE77B" : letters, face, tile, Blue, One | TextFormatFlags.HorizontalCenter);
        if (logo != null)
        {
            var small = new Rectangle(tile.Right - U(14), tile.Bottom - U(14), U(20), U(20));
            Fill(g, Rectangle.Inflate(small, U(2), U(2)), U(10), Back);
            g.DrawImage(logo, small);
        }
        int x = U(76), wide = Width - x - U(16);
        TextRenderer.DrawText(g, who, name, new Rectangle(x, U(13), wide, U(22)), Ink, One);
        TextRenderer.DrawText(g, where, line, new Rectangle(x, U(35), wide, U(18)), Soft, One);
        TextRenderer.DrawText(g, say, text, new Rectangle(x, U(60), wide, bodyHigh), Ink, Wrap);
        for (var i = 0; i < buttons.Length; i++)
        {
            var (label, _, _, neon, at) = buttons[i];
            if (over == i) Fill(g, at, U(12), neon); else Tube(g, at, U(12), neon, 1);
            TextRenderer.DrawText(g, label, press, at, over == i ? Back : neon, One | TextFormatFlags.HorizontalCenter);
        }
    }

    protected override void Dispose(bool all)
    {
        if (all) { timer.Dispose(); foreach (var f in new[] { name, line, text, press, face }) f?.Dispose(); }
        base.Dispose(all);
    }
}
