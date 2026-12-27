using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace QuickSell.Recorder.App;

/// <summary>
/// The waves and the last words of the call right above the taskbar, on top of every program. A soft shade that you can see through keeps
/// the words of the page behind it apart from the captions: dark with light letters over a dark page, and the other way round over a light one. The mouse goes through it.
/// Other people do not see it when the screen is shared, and that is also how the program can see what is behind it.
/// </summary>
sealed class Strip : Form
{
    /* It never takes more than this part of the screen's height, with the space under it. */
    const double Share = 0.12;
    /* Windows rounds these to about 64 and 32 pictures a second. */
    const int Quick = 15, Calm = 31;
    const int Most = 2, Cols = 48, Rows = 14;
    static readonly (Color Text, Color Edge, Color You, Color Them) OnLight = (Rgb(0x0B0B10), Rgb(0xFFFFFF), Rgb(0x0B4FE0), Rgb(0x00752F)), OnDark = (Rgb(0xFFFFFF), Rgb(0x000000), Rgb(0x6AA5FF), Rgb(0x3EE083));
    static Color Rgb(int c) => Color.FromArgb(255, Color.FromArgb(c));

    readonly Engine engine;
    readonly System.Windows.Forms.Timer timer = new() { Interval = Quick };
    /* One mark for every small piece of the screen behind the strip. */
    bool[] light = new bool[Cols * Rows];
    /* Reading the screen can take long on some computers, so it happens beside the drawing. */
    Task<(bool[] Light, double Took)>? looking;
    double slowLook;
    readonly bool unseen;
    bool onLight;
    static readonly Color DarkShade = Color.FromArgb(160, 0x0E, 0x0E, 0x15), LightShade = Color.FromArgb(190, 0xFF, 0xFF, 0xFF);
    readonly Flow flow = new();
    static double Clock => Stopwatch.GetTimestamp() / (double)Stopwatch.Frequency;
    /* How much of the strip is there, 0 to 1. It comes and goes softly. */
    double there, before, cost, since, longest, painting, pushing;
    int drawn;
    double waited;
    bool looked;
    bool heavy;
    float[] you = [], them = [];
    nint dc, dib, old;
    Bitmap? picture;
    Font big = null!, small = null!;
    int version = -1, beat;
    string call = "";
    bool shown, fresh, moving;
    /* Below this is room noise. */
    const float Silence = 0.008f;
    DateTime hideAt;

    /// <summary>Opens it on a thread of its own. The other window belongs to Quo's window, so Windows lets it wait whenever Quo is busy, and that must not stop the strip.</summary>
    public static void Open(Engine engine)
    {
        var t = new Thread(() =>
        {
            Application.ThreadException += (_, e) => Log.Error("Something went wrong in the captions strip. Recording is not affected", e.Exception);
            Application.Run(new Strip(engine));
        }) { IsBackground = true, Name = "Strip", Priority = ThreadPriority.AboveNormal };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
    }

    Strip(Engine engine)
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
        timer.Tick += (_, _) => { try { Draw(engine.Now); } catch (Exception e) when (e is ExternalException or ArgumentException or InvalidOperationException) { if (beat % 500 == 0) Log.Write("The captions above the taskbar could not be drawn: " + e.Message); } };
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
    int Side => U(12);
    int High => WaveHigh + Most * RowHigh + Edge;

    void Draw(Engine.View v)
    {
        beat++;
        var clock = Clock;
        var passed = Math.Min(1, clock - before);
        before = clock;
        var on = v.Phase == Phase.Recording && Config.S.Strip;
        if (on) hideAt = DateTime.UtcNow.AddSeconds(5);
        var leave = !on && (!shown || !Config.S.Strip || DateTime.UtcNow > hideAt);
        if (leave && (!shown || there <= 0)) {
            if (shown) { shown = false; Hide(); Log.Write($"The captions strip was drawn {drawn} times in {clock - since:0} seconds, {1000 * (painting + pushing) / Math.Max(1, drawn):0.0} ms each ({1000 * painting / Math.Max(1, drawn):0.0} painting, {1000 * pushing / Math.Max(1, drawn):0.0} handing over), longest wait {longest * 1000:0} ms, slowest look at the screen {slowLook * 1000:0} ms"); }
            there = 0; looked = false; timer.Interval = Calm; return;
        }
        var fading = there;
        there = Math.Clamp(there + Math.Min(0.05, passed) * (leave ? -1 : 1) / 0.18, 0, 1);
        var a = Screen.PrimaryScreen!.WorkingArea;
        fit = 1;
        fit = Math.Min(1, Screen.PrimaryScreen.Bounds.Height * Share / (High + U(6)));
        var size = new Size(Math.Min(U(960), a.Width * 47 / 100), High);
        var at = new Rectangle(a.X + (a.Width - size.Width) / 2, a.Bottom - size.Height - U(6), size.Width, size.Height);
        if (picture == null || picture.Size != size) { Make(size); fresh = true; }
        if (v.Id != "" && v.Id != call) { call = v.Id; version = -1; flow.Clear(); fresh = true; heavy = false; cost = 0; (drawn, since, longest, painting, pushing, slowLook) = (0, clock, 0, 0, 0, 0); }
        else if (on) longest = Math.Max(longest, passed);

        var changed = fresh || flow.Moving(clock);
        if (looking is { IsCompleted: true })
        {
            if (looking.IsCompletedSuccessfully) { slowLook = Math.Max(slowLook, looking.Result.Took); changed |= Seen(looking.Result.Light); }
            (looking, looked) = (null, true);
        }
        if (looking == null && (!looked || beat % 16 == 0)) { var marks = light; looking = Task.Run(() => { var began = Clock; return (Behind(at, marks), Clock - began); }); }
        /* It shows itself with the right colors, or after a moment without them. */
        if (!shown && !looked && (waited += passed) < 0.15) return;
        waited = 0;
        if (engine.Live is { } live && live.Version != version) { version = live.Version; flow.Set(Place(live.Lines()), clock); changed = true; }
        /* One more picture after the last move, so everything ends up in its place. */
        (changed, moving) = (changed || moving, flow.Moving(clock));
        var n = Math.Max(1, (size.Width / 2 - U(80)) / U(6)) + 1;
        var part = 0f;
        float[] y = on ? engine.YouWave(n, out part) : new float[n], t = on ? engine.ThemWave(n, out _) : new float[n];
        /* Rows of dots stand still. */
        var sound = y.Any(x => x >= Silence) || t.Any(x => x >= Silence);
        if (!sound) part = 0;
        var moved = sound || !y.AsSpan().SequenceEqual(you) || !t.AsSpan().SequenceEqual(them) || there != fading;
        (you, them) = (y, t);
        if (!changed && !moved && shown) { if (beat % 50 == 0) Top(at); timer.Interval = Calm; return; }

        using (var g = Graphics.FromImage(picture!))
        {
            var top = (int)Math.Round(size.Height - Edge / 2 - flow.Rows(clock) * RowHigh) - WaveHigh;
            /* When only the waves moved, only their row is drawn again. */
            if (!changed) g.SetClip(new Rectangle(0, 0, size.Width, top + WaveHigh));
            g.Clear(Color.Transparent);
            Shade(g, new Rectangle(0, top - Edge / 2, size.Width - 1, size.Height - top + Edge / 2 - 1));
            Wave(g, Side - Edge, top, "You", you, part, false);
            Wave(g, size.Width / 2 + U(4), top, "Seller", them, part, true);
            if (changed)
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                /* A row on its way out goes away under the waves. */
                g.SetClip(new Rectangle(0, top + WaveHigh, size.Width, size.Height));
                foreach (var (w, seen, up) in flow.Look(clock)) Letters(g, w.Text, big, w.X, top + WaveHigh + up * RowHigh, RowHigh, w.Kind, seen);
            }
        }
        fresh = false;
        var painted = Clock;
        Push(at);
        painting += painted - clock;
        pushing += Clock - painted;
        if (!shown) { shown = true; ShowWindow(Handle, 8); Top(at); }
        else if (beat % 50 == 0) Top(at);
        if (Config.Testing && beat % 50 == 0) Keep(at);
        /* A picture that takes long to draw is drawn half as often, so the call always comes first. */
        cost = cost * 0.95 + (Clock - clock) * 0.05;
        drawn++;
        heavy |= cost > 0.007;
        timer.Interval = heavy ? Calm : Quick;
    }

    void Shade(Graphics g, Rectangle r)
    {
        var d = 2 * U(10);
        using var p = new GraphicsPath();
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var b = new SolidBrush(onLight ? LightShade : DarkShade);
        g.FillPath(b, p);
    }

    /// <summary>The newest words, at most two rows: the last two captions, or the end of a long one.</summary>
    List<Flow.Word> Place(List<Line> lines)
    {
        var all = new List<List<Flow.Word>>();
        var last = lines.TakeLast(2).ToList();
        using var g = Graphics.FromImage(picture!);
        float Wide(string s) => g.MeasureString(s, big, int.MaxValue, StringFormat.GenericTypographic).Width;
        float gap = U(7), room = picture!.Width - 2 * Side;
        for (var i = 0; i < last.Count; i++)
        {
            var mine = last[i].Who == "you";
            var name = mine ? "You" : "Seller";
            float x = Wide(name) + gap * 1.5f, start = x;
            var r = new List<List<Flow.Word>> { new() };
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
        return all.SelectMany((r, i) => r.Select(w => w with { X = w.X + Side, Row = i })).ToList();
    }

    (Color Text, Color Edge, Color You, Color Them) Colors => onLight ? OnLight : OnDark;

    void Letters(Graphics g, string text, Font f, float x, float y, float high, int kind, float seen = 1)
    {
        if (seen <= 0.02f) return;
        var c = Colors;
        Color See(Color x) => Color.FromArgb((int)(255 * Math.Min(1, seen)), x);
        using var p = new GraphicsPath();
        p.AddString(text, f.FontFamily, (int)f.Style, f.SizeInPoints * g.DpiY / 72, new PointF(x, y + (high - f.GetHeight(g)) / 2), StringFormat.GenericTypographic);
        using var edge = new Pen(See(c.Edge), U(3)) { LineJoin = LineJoin.Round };
        g.DrawPath(edge, p);
        using var b = new SolidBrush(See(kind switch { 1 => c.You, 2 => c.Them, _ => c.Text }));
        g.FillPath(b, p);
    }

    /// <summary>How loud this side really was in the last seconds. Silence is a row of dots.</summary>
    void Wave(Graphics g, int x, int y, string name, float[] wave, float part, bool seller)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        Letters(g, name, small, x + Edge, y, WaveHigh, seller ? 2 : 1);
        int left = x + U(62), step = U(6), bar = U(3), e = Math.Max(1, U(1)), mid = y + WaveHigh / 2;
        var c = Colors;
        using var edge = new SolidBrush(c.Edge);
        using var b = new SolidBrush(seller ? c.Them : c.You);
        /* It glides to the left. What comes in at the right and goes out at the left does so bit by bit. */
        var all = g.Clip;
        g.SetClip(new Rectangle(left - e, y, (wave.Length - 1) * step - (step - bar) + 2 * e, WaveHigh), CombineMode.Intersect);
        for (var i = 0; i < wave.Length; i++)
        {
            var v = wave[i] < Silence ? 0 : Math.Min(1, Math.Sqrt(wave[i]) * 1.25);
            var h = (float)Math.Max(bar, v * (WaveHigh - 2 * e - 2));
            var at = left + (i - part) * step;
            g.FillRectangle(edge, at - e, mid - h / 2 - e, bar + 2 * e, h + 2 * e);
            g.FillRectangle(b, at, mid - h / 2, bar, h);
        }
        g.Clip = all;
        all.Dispose();
    }

    /// <summary>Looks at the screen behind the strip, very small: which pieces are light.</summary>
    bool[] Behind(Rectangle at, bool[] before)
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
        return px.Select((x, i) => Contrast.Light(x >> 16 & 255, x >> 8 & 255, x & 255, before[i])).ToArray();
    }

    /// <summary>True when the page went from light to dark or back.</summary>
    bool Seen(bool[] marks)
    {
        light = marks;
        /* Most of the page decides. Close to half and half it stays as it is, so it does not flicker. */
        var part = light.Count(l => l) / (double)light.Length;
        var now = onLight ? part > 0.4 : part > 0.6;
        if (now == onLight) return false;
        onLight = now;
        return true;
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
        var blend = new Blend { Alpha = (byte)(255 * there), Format = 1 };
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
