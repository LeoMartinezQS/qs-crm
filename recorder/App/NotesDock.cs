// One shared layout for Leo's four notes: Wi-Fi, Slack, Quo and Discord. All four programs compile this same file, unchanged.
// Folded, the tabs stand in a row on one edge of the screen: always the same order, always the same gap. Drag one and all of them move, to any edge.
// Open, they all use the same place next to the tabs. The first one gets it, the next one stands right beside it, and when one closes the others move up.
// A note Leo drags stays where it was dropped until it folds. Nothing ever covers a tab or another open note.
// All numbers are real screen pixels. "s" is the screen scale (1.25 on Leo's laptop). C# 5, no other files needed.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class NotesDock
{
    public const int WiFi = 0, Slack = 1, Quo = 2, Discord = 3, Count = 4;  // the order: top to bottom, or left to right
    public const int TabW = 98, TabH = 48, Space = 12; // before scaling
    public static char Edge = 'R';                  // R, L or T. Never the bottom: the taskbar and the live captions are there
    public static int Start = -1;                   // where the first tab begins, counted from the top or left end of the edge; -1 is the usual place

    static string Dir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Notes Layout"); } }
    static string PlaceFile { get { return Path.Combine(Dir, "place.txt"); } }
    // Call about ten times a second. True when another note moved the row.
    public static bool Load()
    {
        try
        {
            var p = File.ReadAllText(PlaceFile).Trim().Split(','); int v; if (p.Length != 2 || p[0].Length != 1 || "RLT".IndexOf(p[0][0]) < 0 || !int.TryParse(p[1], out v)) return false;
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
        int len = Upright ? w.Height : w.Width, row = Count * Step(s) - R(Space * s);
        return Math.Max(0, Math.Min(Start < 0 ? len * 42 / 100 : Start, len - row));
    }
    // Where the folded tab of note i stands. w is the working area of the main screen.
    public static Rectangle Slot(int i, Rectangle w, float s)
    {
        int a = From(w, s) + i * Step(s), tw = R(TabW * s), th = R(TabH * s);
        return Edge == 'R' ? new Rectangle(w.Right - tw, w.Top + a, tw, th) : Edge == 'L' ? new Rectangle(w.Left, w.Top + a, tw, th)
             : new Rectangle(w.Left + a, w.Top, tw, th);
    }
    // While tab i is dragged: the row goes to the edge nearest the mouse. grab is where in the tab the mouse was pressed. Call Save() after it.
    public static void Drag(int i, Point mouse, Point grab, Rectangle w, float s)
    {
        int r = w.Right - mouse.X, l = mouse.X - w.Left, t = mouse.Y - w.Top, m = Math.Min(Math.Min(r, l), t);
        int now = Edge == 'R' ? r : Edge == 'L' ? l : t;
        if (now > m + R(24 * s)) Edge = m == r ? 'R' : m == l ? 'L' : 'T'; // a little slack, so it does not flicker in a corner
        Start = Math.Max(0, (Upright ? mouse.Y - grab.Y - w.Top : mouse.X - grab.X - w.Left) - i * Step(s)); Start = From(w, s);
    }
    // For a menu: go to that edge, in its usual place. Call Save() after it.
    public static void Go(char edge) { Edge = edge; Start = -1; }

    // The one place where every note opens: next to the row of tabs.
    public static Point Home(Size z, Rectangle w, float s)
    {
        var t = Slot(Slack, w, s); int g = R(Space * s);
        int x = Edge == 'R' ? t.Left - g - z.Width : Edge == 'L' ? t.Right + g : t.Left, y = Edge == 'T' ? t.Bottom + g : t.Top;
        return new Point(Math.Max(w.Left, Math.Min(x, w.Right - z.Width)), Math.Max(w.Top, Math.Min(y, w.Bottom - z.Height)));
    }
    // Where a note opens: Home, or right beside the notes that are already there. Also call it when an undragged note changes its size.
    public static Rectangle Open(Size z, Rectangle w, float s, IntPtr own, IEnumerable<Rectangle> also = null) { return Free(Home(z, w, s), z, w, s, own, also, 4); }
    static int Far(Rectangle r, Rectangle w, float s) { var h = Home(r.Size, w, s); return Math.Abs(r.X - h.X) + 4 * Math.Abs(r.Y - h.Y); }

    // Call twice a second while open, with a counter of your own that starts at 0. dragged: Leo dropped this note somewhere since it opened.
    // Gives back where the note should stand now: usually the same place. Rectangle.Empty means there is no room left and this older note must fold.
    public static Rectangle Keep(Rectangle me, bool dragged, Rectangle w, float s, IntPtr own, ref int wait)
    {
        if ((GetAsyncKeyState(1) & 0x8000) != 0) { wait = 0; return me; } // a mouse button is down, somebody may be dragging
        if (MustMove(me, w, s, own))
        {
            if (wait < 0) wait = 0; if (++wait < 2) return me; wait = 0;
            var q = dragged ? Free(me.Location, me.Size, w, s, own) : Open(me.Size, w, s, own); return Clear(q, w, s, own) ? q : Rectangle.Empty;
        }
        if (wait > 0) wait = 0; if (dragged) return me;
        var up = Open(me.Size, w, s, own); int far = Far(me, w, s); if (Far(up, w, s) >= far - 2 || !Clear(up, w, s, own)) { wait = 0; return me; }
        int before = 0; foreach (var o in Others(own)) if (Far(o.Key, w, s) < far) before++; // the note nearest to the place moves up first
        if (--wait > -1 - 2 * before) return me; wait = 0; return up;
    }
    // The free spot closest to where the note wants to be. own is the note's own window, also is anything else to stay clear of.
    public static Rectangle Free(Point want, Size z, Rectangle w, float s, IntPtr own, IEnumerable<Rectangle> also = null, int upright = 1) // upright: how much worse up and down is than sideways
    {
        int g = R(Space * s); var no = new List<Rectangle>(); for (int i = 0; i < Count; i++) no.Add(Slot(i, w, s));
        foreach (var o in Others(own)) no.Add(o.Key); if (also != null) no.AddRange(also);
        for (int i = 0; i < no.Count; i++) no[i] = Rectangle.Inflate(no[i], g, g);
        int maxX = Math.Max(w.Left, w.Right - z.Width), maxY = Math.Max(w.Top, w.Bottom - z.Height);
        var xs = new List<int> { want.X, w.Left, maxX }; var ys = new List<int> { want.Y, w.Top, maxY };
        foreach (var o in no) { xs.Add(o.Left - z.Width); xs.Add(o.Right); ys.Add(o.Top - z.Height); ys.Add(o.Bottom); }
        var best = new Rectangle(want, z); double low = double.MaxValue;
        foreach (int x0 in xs) foreach (int y0 in ys)
        {
            int x = Math.Max(w.Left, Math.Min(x0, maxX)), y = Math.Max(w.Top, Math.Min(y0, maxY)); var q = new Rectangle(x, y, z.Width, z.Height); double cost = 0;
            for (int i = 0; i < no.Count; i++) { var c = Rectangle.Intersect(q, no[i]); if (c.Width > 0 && c.Height > 0) cost += 1e9 + (double)c.Width * c.Height * (i < Count ? 1e6 : 1e3); } // only when the screen is truly full
            cost += Math.Abs(x - want.X) + upright * Math.Abs(y - want.Y); if (cost < low) { low = cost; best = q; }
        }
        return best;
    }
    // True when this note is the one that must give way: it touches a tab, or an open note that was brought up later. Only one of two ever gives way, so they never chase each other.
    static bool MustMove(Rectangle me, Rectangle w, float s, IntPtr own)
    {
        var near = Near(me, s); for (int k = 0; k < Count; k++) if (near.IntersectsWith(Slot(k, w, s))) return true;
        foreach (var o in Others(own)) if (o.Value && near.IntersectsWith(o.Key)) return true;
        return false;
    }
    // True when nothing is closer than the set gap.
    static bool Clear(Rectangle me, Rectangle w, float s, IntPtr own)
    {
        var near = Near(me, s); for (int k = 0; k < Count; k++) if (near.IntersectsWith(Slot(k, w, s))) return false;
        foreach (var o in Others(own)) if (near.IntersectsWith(o.Key)) return false;
        return true;
    }
    static Rectangle Near(Rectangle me, float s) { int g = R(Space * s); return Rectangle.Inflate(me, g, g); }

    // The other notes that are open right now, found by window title, and whether each is in front of this one. Folded tabs are left out: their places are known.
    static List<KeyValuePair<Rectangle, bool>> Others(IntPtr own)
    {
        var l = new List<KeyValuePair<Rectangle, bool>>();
        bool above = true; EnumWindows(delegate(IntPtr h, IntPtr p) // front to back
        {
            if (h == own) { above = false; return true; } if (!IsWindowVisible(h)) return true; var t = new StringBuilder(80); GetWindowText(h, t, 80); string n = t.ToString();
            if (n != "Wi-Fi Panel" && n != "Slack Note" && n != "Follow-ups" && n != "Discord Note") return true;
            var c = new StringBuilder(80); GetClassName(h, c, 80); if (!c.ToString().StartsWith("WindowsForms10", StringComparison.Ordinal)) return true;
            RECT r; if (!GetWindowRect(h, out r)) return true; var q = Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
            if (q.Height > 90 && q.Width > 0) l.Add(new KeyValuePair<Rectangle, bool>(q, above)); return true; // a tab is about 60 high, an open note far more
        }, IntPtr.Zero);
        return l;
    }
    // For a note that folds by itself when Leo clicks elsewhere. It must stay for a click on another note, and also when another note closes.
    // On losing the focus: fold at once unless InUse(). After that, while open without the focus: call ClickedAway() ten times a second and fold when it is true.
    public static bool InUse() { return IsNote(GetForegroundWindow()); }
    static IntPtr seen; static List<Rectangle> before = new List<Rectangle>();
    public static bool ClickedAway()
    {
        var f = GetForegroundWindow(); POINT c; GetCursorPos(out c); var at = new Point(c.X, c.Y); var now = new List<Rectangle>();
        EnumWindows(delegate(IntPtr h, IntPtr p) { RECT r; if (IsWindowVisible(h) && IsNote(h) && GetWindowRect(h, out r)) now.Add(Rectangle.FromLTRB(r.L, r.T, r.R, r.B)); return true; }, IntPtr.Zero);
        bool over = now.Exists(q => q.Contains(at)) || before.Exists(q => q.Contains(at)); before = now; // the mouse is, or a moment ago was, on a note: its own Fold was pressed
        if (IsNote(f)) { seen = IntPtr.Zero; return false; }
        if ((GetAsyncKeyState(1) & 0x8000) != 0 && !over) return true;
        if (over) seen = f; return seen != f;
    }
    static bool IsNote(IntPtr h)
    {
        var t = new StringBuilder(80); GetWindowText(h, t, 80); string n = t.ToString(); foreach (var a in new[] { "Wi-Fi Panel", "Slack Note", "Follow-ups", "Discord Note" }) if (n == a || n == a + ", folded" || n == a + ", alert") return true;
        return false;
    }

    // Alert cards of every note come in from the right, near the top right corner just under the window buttons, one below the other.
    // Title them "Slack Note, alert" and "Follow-ups, alert". Ask once, when the card appears, and keep that spot. Slide in from Width to the right of it.
    public static Rectangle Card(Size z, Rectangle w, float s, IntPtr own, IEnumerable<Rectangle> also = null)
    {
        int g = R(Space * s), x = w.Right - g - z.Width; var no = new List<Rectangle>(); if (also != null) no.AddRange(also);
        EnumWindows(delegate(IntPtr h, IntPtr p)
        {
            var t = new StringBuilder(80); GetWindowText(h, t, 80); RECT r; if (h == own || !IsWindowVisible(h) || !t.ToString().EndsWith(", alert", StringComparison.Ordinal) || !IsNote(h) || !GetWindowRect(h, out r)) return true;
            if (r.L > -3000 && r.R > r.L) no.Add(new Rectangle(Math.Min(r.L, w.Right - g - (r.R - r.L)), r.T, r.R - r.L, r.B - r.T)); return true; // it may still be sliding in
        }, IntPtr.Zero);
        var q = Free(new Point(x, w.Top + R(44 * s)), z, w, s, own, no); return new Rectangle(q.X, q.Y, q.X >= x ? w.Right - q.X : R(40 * s), z.Height);
    }
    struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    struct RECT { public int L, T, R, B; }
    delegate bool Each(IntPtr h, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
}
