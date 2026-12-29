// One shared layout for Leo's three notes: Wi-Fi, Slack and Quo. All three programs compile this same file, unchanged.
// Folded, the tabs stand in a row on one edge of the screen: always the same order, always the same gap. Drag one and all three move, to any edge.
// Open, a note takes the free spot closest to where it wants to be, never over a tab and never over another open note.
// All numbers are real screen pixels. "s" is the screen scale (1.25 on Leo's laptop). C# 5, no other files needed.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class NotesDock
{
    public const int WiFi = 0, Slack = 1, Quo = 2;  // the order: top to bottom, or left to right
    public const int TabW = 98, TabH = 48, Space = 12; // before scaling
    public static char Edge = 'R';                  // R, L, T or B
    public static int Start = -1;                   // where the first tab begins, counted from the top or left end of the edge; -1 is the usual place

    static string Dir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Notes Layout"); } }
    static string PlaceFile { get { return Path.Combine(Dir, "place.txt"); } }
    // Call about ten times a second. True when another note moved the row.
    public static bool Load()
    {
        try
        {
            var p = File.ReadAllText(PlaceFile).Trim().Split(','); int v; if (p.Length != 2 || p[0].Length != 1 || "RLTB".IndexOf(p[0][0]) < 0 || !int.TryParse(p[1], out v)) return false;
            if (p[0][0] == Edge && v == Start) return false; Edge = p[0][0]; Start = v; return true;
        }
        catch (Exception) { return false; } // missing, or being written this very moment
    }
    public static void Save() { try { Directory.CreateDirectory(Dir); File.WriteAllText(PlaceFile, Edge + "," + Start); } catch (Exception) { } }

    static int R(float v) { return (int)Math.Round(v); }
    static bool Upright { get { return Edge == 'R' || Edge == 'L'; } }
    static int Step(float s) { return R((Upright ? TabH : TabW) * s) + R(Space * s); }
    static int From(Rectangle w, float s)
    {
        int len = Upright ? w.Height : w.Width, row = 3 * Step(s) - R(Space * s);
        return Math.Max(0, Math.Min(Start < 0 ? len * 42 / 100 : Start, len - row));
    }
    // Where the folded tab of note i stands. w is the working area of the main screen.
    public static Rectangle Slot(int i, Rectangle w, float s)
    {
        int a = From(w, s) + i * Step(s), tw = R(TabW * s), th = R(TabH * s);
        return Edge == 'R' ? new Rectangle(w.Right - tw, w.Top + a, tw, th) : Edge == 'L' ? new Rectangle(w.Left, w.Top + a, tw, th)
             : Edge == 'T' ? new Rectangle(w.Left + a, w.Top, tw, th) : new Rectangle(w.Left + a, w.Bottom - th, tw, th);
    }
    // While tab i is dragged: the row goes to the edge nearest the mouse. grab is where in the tab the mouse was pressed. Call Save() after it.
    public static void Drag(int i, Point mouse, Point grab, Rectangle w, float s)
    {
        int r = w.Right - mouse.X, l = mouse.X - w.Left, t = mouse.Y - w.Top, b = w.Bottom - mouse.Y, m = Math.Min(Math.Min(r, l), Math.Min(t, b));
        int now = Edge == 'R' ? r : Edge == 'L' ? l : Edge == 'T' ? t : b;
        if (now > m + R(24 * s)) Edge = m == r ? 'R' : m == l ? 'L' : m == t ? 'T' : 'B'; // a little slack, so it does not flicker in a corner
        Start = Math.Max(0, (Upright ? mouse.Y - grab.Y - w.Top : mouse.X - grab.X - w.Left) - i * Step(s)); Start = From(w, s);
    }
    // For a menu: go to that edge, in its usual place. Call Save() after it.
    public static void Go(char edge) { Edge = edge; Start = -1; }

    // The usual place of an open note: right next to its own tab.
    public static Point Beside(int i, Size z, Rectangle w, float s)
    {
        var t = Slot(i, w, s); int g = R(Space * s);
        int x = Edge == 'R' ? t.Left - g - z.Width : Edge == 'L' ? t.Right + g : t.Left, y = Edge == 'T' ? t.Bottom + g : Edge == 'B' ? t.Top - g - z.Height : t.Top;
        return new Point(Math.Max(w.Left, Math.Min(x, w.Right - z.Width)), Math.Max(w.Top, Math.Min(y, w.Bottom - z.Height)));
    }
    // The free spot closest to where the note wants to be. own is the note's own window, also is anything else to stay clear of.
    public static Rectangle Free(Point want, Size z, Rectangle w, float s, IntPtr own, IEnumerable<Rectangle> also = null)
    {
        int g = R(Space * s); var no = new List<Rectangle>(); for (int i = 0; i < 3; i++) no.Add(Slot(i, w, s));
        foreach (var o in Others(own)) no.Add(o.Value); if (also != null) no.AddRange(also);
        for (int i = 0; i < no.Count; i++) no[i] = Rectangle.Inflate(no[i], g, g);
        int maxX = Math.Max(w.Left, w.Right - z.Width), maxY = Math.Max(w.Top, w.Bottom - z.Height);
        var xs = new List<int> { want.X, w.Left, maxX }; var ys = new List<int> { want.Y, w.Top, maxY };
        foreach (var o in no) { xs.Add(o.Left - z.Width); xs.Add(o.Right); ys.Add(o.Top - z.Height); ys.Add(o.Bottom); }
        var best = new Rectangle(want, z); double low = double.MaxValue;
        foreach (int x0 in xs) foreach (int y0 in ys)
        {
            int x = Math.Max(w.Left, Math.Min(x0, maxX)), y = Math.Max(w.Top, Math.Min(y0, maxY)); var q = new Rectangle(x, y, z.Width, z.Height); double cost = 0;
            for (int i = 0; i < no.Count; i++) { var c = Rectangle.Intersect(q, no[i]); if (c.Width > 0 && c.Height > 0) cost += 1e9 + (double)c.Width * c.Height * (i < 3 ? 1e6 : 1e3); } // only when the screen is truly full
            cost += Math.Abs(x - want.X) + Math.Abs(y - want.Y); if (cost < low) { low = cost; best = q; }
        }
        return best;
    }
    // Call about twice a second while open. True when this note is the one that must move: it touches a tab, or an open note earlier in the order.
    public static bool MustMove(int i, Rectangle me, Rectangle w, float s, IntPtr own)
    {
        if ((GetAsyncKeyState(1) & 0x8000) != 0) return false; // somebody is dragging
        int g = R(Space * s) - 1; var near = Rectangle.Inflate(me, g, g);
        for (int k = 0; k < 3; k++) if (near.IntersectsWith(Slot(k, w, s))) return true;
        foreach (var o in Others(own)) if (o.Key < i && near.IntersectsWith(o.Value)) return true;
        return false;
    }

    // The other notes that are open right now, found by window title. Folded tabs are left out: their places are known.
    static List<KeyValuePair<int, Rectangle>> Others(IntPtr own)
    {
        var l = new List<KeyValuePair<int, Rectangle>>();
        EnumWindows(delegate(IntPtr h, IntPtr p)
        {
            if (h == own || !IsWindowVisible(h)) return true; var t = new StringBuilder(80); GetWindowText(h, t, 80); string n = t.ToString();
            int i = n == "Wi-Fi Panel" ? WiFi : n == "Slack Note" ? Slack : n.StartsWith("Follow-ups", StringComparison.Ordinal) && n != "Follow-ups, folded" ? Quo : -1; if (i < 0) return true;
            var c = new StringBuilder(80); GetClassName(h, c, 80); if (!c.ToString().StartsWith("WindowsForms10", StringComparison.Ordinal)) return true;
            RECT r; if (!GetWindowRect(h, out r)) return true; var q = Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
            if (q.Height > 90 && q.Width > 0) l.Add(new KeyValuePair<int, Rectangle>(i, q)); return true; // a tab is about 60 high, an open note far more
        }, IntPtr.Zero);
        return l;
    }
    struct RECT { public int L, T, R, B; }
    delegate bool Each(IntPtr h, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
}
