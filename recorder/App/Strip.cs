using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace QuickSell.Recorder.App;

/// <summary>
/// The waves and the last words of the call right above the taskbar, on top of every program. It has no box: letters and bars are dark where
/// the screen behind them is light, and light where it is dark, with an outline in the other color. The mouse goes through it.
/// Other people do not see it when the screen is shared, and that is also how the program can see what is behind it.
/// </summary>
sealed class Strip : Form
{
    /* It never takes more than this part of the screen's height, with the space under it. */
    const double Share = 0.12;
    const int Most = 2, Cols = 48, Rows = 14;
    static readonly (Color Text, Color Edge, Color You, Color Them) OnLight = (Rgb(0x0B0B10), Rgb(0xFFFFFF), Rgb(0x0B4FE0), Rgb(0x00752F)), OnDark = (Rgb(0xFFFFFF), Rgb(0x000000), Rgb(0x6AA5FF), Rgb(0x3EE083));
    static Color Rgb(int c) => Color.FromArgb(255, Color.FromArgb(c));

    readonly Engine engine;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 40 };
    /* One mark for every small piece of the screen behind the strip. */
    readonly bool[] light = new bool[Cols * Rows];
    readonly bool unseen;
    /// <param name="Kind">0 = said, 1 = your name, 2 = the seller's.</param>
    sealed record Word(string Text, float X, int Row, float Wide, int Kind);
    List<Word> words = [];
    float[] you = [], them = [];
    nint dc, dib, old;
    Bitmap? picture;
    Font big = null!, small = null!;
    int version = -1, rows = 1, beat;
    string call = "";
    bool shown, fresh;
    DateTime hideAt;

    public Strip(Engine engine)
    {
        this.engine = engine;
        AutoScaleMode = AutoScaleMode.None;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        Text = "Call captions above the taskbar";
        _ = Handle;
        unseen = SetWindowDisplayAffinity(Handle, 0x11);
        if (!unseen) Log.Write("Windows shows the captions above the taskbar on shared screens too");
        timer.Tick += (_, _) => { try { Draw(engine.Now); } catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { if (beat % 250 == 0) Log.Write("The captions above the taskbar could not be drawn: " + e.Message); } };
        timer.Start();
    }

    /* Layered, mouse goes through, no taskbar button, never takes the keyboard, always on top. */
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000 | 0x8; return p; } }
    protected override bool ShowWithoutActivation => true;

    /// <summary>Smaller on a small screen.</summary>
    double fit = 1;
    int U(int x) => (int)Math.Round(LogicalToDeviceUnits(x * 100) / 100.0 * fit);
    int WaveHigh => U(26);
    int RowHigh => U(29);
    int Edge => U(4);
    int High => WaveHigh + Most * RowHigh + Edge;

    void Draw(Engine.View v)
    {
        beat++;
        var on = v.Phase == Phase.Recording && Config.S.Strip;
        if (on) hideAt = DateTime.UtcNow.AddSeconds(5);
        if (!on && (!shown || !Config.S.Strip || DateTime.UtcNow > hideAt)) { if (shown) { shown = false; Hide(); } return; }
        var a = Screen.PrimaryScreen!.WorkingArea;
        fit = 1;
        fit = Math.Min(1, Screen.PrimaryScreen.Bounds.Height * Share / (High + U(6)));
        var size = new Size(Math.Min(U(960), a.Width * 7 / 10), High);
        var at = new Rectangle(a.X + (a.Width - size.Width) / 2, a.Bottom - size.Height - U(6), size.Width, size.Height);
        if (picture == null || picture.Size != size) { Make(size); fresh = true; }
        if (v.Id != "" && v.Id != call) { call = v.Id; version = -1; rows = 1; words = []; fresh = true; }

        var changed = fresh;
        if (!shown || beat % 6 == 0) changed |= Look(at);
        if (engine.Live is { } live && live.Version != version) { version = live.Version; words = Place(live.Lines()); changed = true; }
        var n = Math.Max(1, (size.Width / 2 - U(76)) / U(6));
        float[] y = on ? engine.YouWave(n) : new float[n], t = on ? engine.ThemWave(n) : new float[n];
        var moved = !y.AsSpan().SequenceEqual(you) || !t.AsSpan().SequenceEqual(them);
        (you, them) = (y, t);
        if (!changed && !moved && shown) { if (beat % 25 == 0) Top(at); return; }

        using (var g = Graphics.FromImage(picture!))
        {
            var top = size.Height - Edge / 2 - rows * RowHigh - WaveHigh;
            if (changed) g.Clear(Color.Transparent);
            else { g.CompositingMode = CompositingMode.SourceCopy; using var none = new SolidBrush(Color.Transparent); g.FillRectangle(none, 0, top, size.Width, WaveHigh); g.CompositingMode = CompositingMode.SourceOver; }
            Wave(g, 0, top, "You", you, false);
            Wave(g, size.Width / 2 + U(10), top, "Seller", them, true);
            if (changed)
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                foreach (var w in words) Letters(g, w.Text, big, w.X, top + WaveHigh + w.Row * RowHigh, RowHigh, w.Wide, w.Kind);
            }
        }
        fresh = false;
        Push(at);
        if (!shown) { shown = true; ShowWindow(Handle, 8); Top(at); }
        else if (beat % 25 == 0) Top(at);
        if (Config.Testing && beat % 25 == 0) Keep(at);
    }

    /// <summary>The newest words, at most two rows: the last two captions, or the end of a long one.</summary>
    List<Word> Place(List<Line> lines)
    {
        var all = new List<List<Word>>();
        var last = lines.TakeLast(2).ToList();
        using var g = Graphics.FromImage(picture!);
        float Wide(string s) => g.MeasureString(s, big, int.MaxValue, StringFormat.GenericTypographic).Width;
        float gap = U(7), room = picture!.Width - 2 * Edge;
        for (var i = 0; i < last.Count; i++)
        {
            var mine = last[i].Who == "you";
            var name = mine ? "You" : "Seller";
            float x = Wide(name) + gap * 1.5f, start = x;
            var r = new List<List<Word>> { new() };
            foreach (var t in last[i].Text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                var w = Wide(t);
                if (x + w > room && x > start) { r.Add(new()); x = start; }
                r[^1].Add(new(t, x, 0, w, 0));
                x += w + gap;
            }
            r = r.TakeLast(i == last.Count - 1 ? Most : 1).ToList();
            r[0].Insert(0, new(name, 0, 0, Wide(name), mine ? 1 : 2));
            all.AddRange(r);
        }
        all = all.TakeLast(Most).ToList();
        /* It grows with the words and does not jump back during the call. */
        rows = Math.Clamp(Math.Max(rows, all.Count), 1, Most);
        return all.SelectMany((r, i) => r.Select(w => w with { X = w.X + Edge, Row = i })).ToList();
    }

    (Color Text, Color Edge, Color You, Color Them) Colors(float x, float y, float w, float h)
    {
        int l = 0, n = 0;
        for (var c = Cell(x, picture!.Width, Cols); c <= Cell(x + w, picture.Width, Cols); c++)
            for (var r = Cell(y, picture.Height, Rows); r <= Cell(y + h - 1, picture.Height, Rows); r++) { n++; if (light[r * Cols + c]) l++; }
        return l * 2 >= n ? OnLight : OnDark;
        static int Cell(float p, int size, int cells) => Math.Clamp((int)(p * cells / size), 0, cells - 1);
    }

    void Letters(Graphics g, string text, Font f, float x, float y, float high, float wide, int kind)
    {
        var c = Colors(x, y, wide, high);
        using var p = new GraphicsPath();
        p.AddString(text, f.FontFamily, (int)f.Style, f.SizeInPoints * g.DpiY / 72, new PointF(x, y + (high - f.GetHeight(g)) / 2), StringFormat.GenericTypographic);
        using var edge = new Pen(c.Edge, U(6)) { LineJoin = LineJoin.Round };
        g.DrawPath(edge, p);
        using var b = new SolidBrush(kind switch { 1 => c.You, 2 => c.Them, _ => c.Text });
        g.FillPath(b, p);
    }

    /// <summary>How loud this side really was in the last seconds. Silence is a row of dots.</summary>
    void Wave(Graphics g, int x, int y, string name, float[] wave, bool seller)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        Letters(g, name, small, x + Edge, y, WaveHigh, U(48), seller ? 2 : 1);
        g.SmoothingMode = SmoothingMode.None;
        int left = x + U(62), step = U(6), bar = U(3), e = Math.Max(1, U(1)), mid = y + WaveHigh / 2;
        for (var i = 0; i < wave.Length; i++)
        {
            var c = Colors(left + i * step, y, bar, WaveHigh);
            var v = wave[i] < 0.008f ? 0 : Math.Min(1, Math.Sqrt(wave[i]) * 1.25);
            var h = Math.Max(bar, (int)(v * (WaveHigh - 2 * e - 2)));
            using var edge = new SolidBrush(c.Edge);
            using var b = new SolidBrush(seller ? c.Them : c.You);
            g.FillRectangle(edge, left + i * step - e, mid - h / 2 - e, bar + 2 * e, h + 2 * e);
            g.FillRectangle(b, left + i * step, mid - h / 2, bar, h);
        }
    }

    /// <summary>Looks at the screen behind the strip, very small. True when a piece went from light to dark or back.</summary>
    bool Look(Rectangle at)
    {
        /* When Windows cannot leave the strip out of the picture, the line right above it is looked at. */
        var from = unseen ? at : new Rectangle(at.X, at.Y - U(8), at.Width, U(6));
        using var b = new Bitmap(Cols, Rows, PixelFormat.Format32bppRgb);
        using (var g = Graphics.FromImage(b))
        {
            var to = g.GetHdc();
            var screen = GetDC(0);
            SetStretchBltMode(to, 4);
            StretchBlt(to, 0, 0, Cols, Rows, screen, from.X, from.Y, from.Width, from.Height, 0x00CC0020);
            ReleaseDC(0, screen);
            g.ReleaseHdc(to);
        }
        var d = b.LockBits(new Rectangle(0, 0, Cols, Rows), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        var px = new int[Cols * Rows];
        Marshal.Copy(d.Scan0, px, 0, px.Length);
        b.UnlockBits(d);
        var changed = false;
        for (var i = 0; i < px.Length; i++)
        {
            var is1 = Contrast.Light(px[i] >> 16 & 255, px[i] >> 8 & 255, px[i] & 255, light[i]);
            if (is1 != light[i]) { light[i] = is1; changed = true; }
        }
        return changed;
    }

    void Make(Size s)
    {
        Free();
        big = new Font("Segoe UI Semibold", U(20), GraphicsUnit.Pixel);
        small = new Font("Segoe UI Semibold", U(13), GraphicsUnit.Pixel);
        version = -1;
        var screen = GetDC(0);
        dc = CreateCompatibleDC(screen);
        ReleaseDC(0, screen);
        var i = new Info { Size = 40, Width = s.Width, Height = -s.Height, Planes = 1, Bits = 32 };
        dib = CreateDIBSection(dc, ref i, 0, out var bits, 0, 0);
        old = SelectObject(dc, dib);
        picture = new Bitmap(s.Width, s.Height, s.Width * 4, PixelFormat.Format32bppPArgb, bits);
    }

    void Free()
    {
        picture?.Dispose();
        picture = null;
        big?.Dispose();
        small?.Dispose();
        if (dc == 0) return;
        SelectObject(dc, old);
        DeleteObject(dib);
        DeleteDC(dc);
        dc = 0;
    }

    void Push(Rectangle at)
    {
        GdiFlush();
        var (p, s, zero) = (at.Location, at.Size, Point.Empty);
        var blend = new Blend { Alpha = 255, Format = 1 };
        if (!UpdateLayeredWindow(Handle, 0, ref p, ref s, dc, ref zero, 0, ref blend, 2)) throw new ExternalException("Windows error " + Marshal.GetLastWin32Error());
    }

    /* Another program that is always on top may have come later. */
    void Top(Rectangle at) => SetWindowPos(Handle, -1, at.X, at.Y, at.Width, at.Height, 0x10);

    /// <summary>Only in tests: what the person sees, the screen with the strip on it.</summary>
    void Keep(Rectangle at)
    {
        using var b = new Bitmap(at.Width, at.Height + U(60));
        using (var g = Graphics.FromImage(b)) { g.CopyFromScreen(at.X, at.Y, 0, 0, b.Size); g.DrawImage(picture!, 0, 0, at.Width, at.Height); }
        b.Save(Path.Combine(Config.Folder, "strip.png"), ImageFormat.Png);
    }

    protected override void OnFormClosed(FormClosedEventArgs e) { timer.Stop(); Free(); base.OnFormClosed(e); }

    struct Info { public int Size, Width, Height; public short Planes, Bits; public int Compression, Image, X, Y, Used, Important; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] struct Blend { public byte Op, Flags, Alpha, Format; }
    [DllImport("user32")] static extern bool SetWindowDisplayAffinity(nint w, uint how);
    [DllImport("user32", SetLastError = true)] static extern bool UpdateLayeredWindow(nint w, nint screen, ref Point at, ref Size size, nint from, ref Point start, int key, ref Blend blend, int flags);
    [DllImport("user32")] static extern bool SetWindowPos(nint w, nint after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32")] static extern bool ShowWindow(nint w, int how);
    [DllImport("user32")] static extern nint GetDC(nint w);
    [DllImport("user32")] static extern int ReleaseDC(nint w, nint dc);
    [DllImport("gdi32")] static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32")] static extern bool DeleteDC(nint dc);
    [DllImport("gdi32")] static extern nint SelectObject(nint dc, nint o);
    [DllImport("gdi32")] static extern bool DeleteObject(nint o);
    [DllImport("gdi32")] static extern nint CreateDIBSection(nint dc, ref Info i, uint use, out nint bits, nint section, uint offset);
    [DllImport("gdi32")] static extern int SetStretchBltMode(nint dc, int mode);
    [DllImport("gdi32")] static extern bool StretchBlt(nint to, int x, int y, int w, int h, nint from, int fx, int fy, int fw, int fh, uint how);
    [DllImport("gdi32")] static extern bool GdiFlush();
}
