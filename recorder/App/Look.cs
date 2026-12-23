using System.Drawing.Drawing2D;

namespace QuickSell.Recorder.App;

/// <summary>The few colors and controls that Windows Forms does not have by itself.</summary>
static class Look
{
    public static readonly Color Blue = Color.FromArgb(0x3F, 0x5F, 0xBF), Line = Color.FromArgb(0xB8, 0xB8, 0xB8), Text = Color.FromArgb(0x1F, 0x1F, 0x1F), Soft = Color.FromArgb(0x60, 0x60, 0x60), Track = Color.FromArgb(0xDD, 0xDD, 0xDD);
    public static readonly Font Font = new("Segoe UI", 10f), Bold = new("Segoe UI Semibold", 10f), Big = new("Segoe UI", 20f);

    public static Button Button(string text, Action click, bool main = false)
    {
        var b = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Padding = new Padding(8, 3, 8, 3), Margin = new Padding(0, 0, 8, 0), Font = Font, UseMnemonic = false, BackColor = main ? Blue : Color.White, ForeColor = main ? Color.White : Text };
        b.FlatAppearance.BorderColor = main ? Blue : Line;
        b.FlatAppearance.MouseOverBackColor = main ? Color.FromArgb(0x35, 0x52, 0xA8) : Color.FromArgb(0xF3, 0xF3, 0xF3);
        b.Click += (_, _) => click();
        return b;
    }

    public static Label Words(string text, int width, Color? color = null, Font? font = null) =>
        new() { Text = text, AutoSize = true, MaximumSize = new Size(width, 0), ForeColor = color ?? Text, Font = font ?? Font, Margin = new Padding(0, 0, 0, 8), UseMnemonic = false };

    /// <summary>A plain round dot: gray when waiting, red while recording.</summary>
    public static Icon Icon(bool recording)
    {
        using var b = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(b))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using var ring = new Pen(recording ? Color.FromArgb(0xC4, 0x2B, 0x1C) : Blue, 4);
            using var dot = new SolidBrush(ring.Color);
            g.FillEllipse(Brushes.White, 1, 1, 30, 30);
            g.DrawEllipse(ring, 3, 3, 26, 26);
            g.FillEllipse(dot, recording ? 9 : 12, recording ? 9 : 12, recording ? 14 : 8, recording ? 14 : 8);
        }
        return System.Drawing.Icon.FromHandle(b.GetHicon());
    }
}

sealed class LevelBar : Control
{
    float value;
    public LevelBar() { DoubleBuffered = true; Height = 6; }
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public float Value { get => value; set { if (Math.Abs(this.value - value) < 0.005f) return; this.value = value; Invalidate(); } }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(Look.Track);
        using var b = new SolidBrush(Look.Text);
        /* Speech is mostly quiet numbers. The root makes it move like the ear hears it. */
        e.Graphics.FillRectangle(b, 0, 0, (int)(Width * Math.Min(1, Math.Sqrt(value))), Height);
    }
}
