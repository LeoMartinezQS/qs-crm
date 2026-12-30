// Scrolling for the sticky notes, the same in all of them: a smooth wheel, a bar wide enough to grab, dragging the list itself, and the keyboard.
// Owned by the Slack note thread and compiled unchanged into each note (C# 5, .NET Framework 4 and .NET 10).
//
//   readonly NoteScroll sc;                      sc = new NoteScroll(this, S);   (S = screen scale, after it is known)
//   OnPaint:       int y = top - sc.Pos;  ...draw the list...  sc.Layout(new Rectangle(0, top, w, bottom - top), contentHeight);  sc.Paint(g);
//   OnMouseWheel:  sc.Wheel(e.Delta);
//   OnMouseDown:   sc.Down(e);                   a drag that starts in the list or on the bar belongs to sc
//   OnMouseMove:   if (sc.Move(e)) return;
//   OnMouseUp:     if (sc.Up(e)) return;         true means it was a scroll and not a click
//   OnMouseLeave:  sc.Leave();
//   ProcessCmdKey: if (sc.Key(keyData)) return true;
//   another page:  sc.Reset();                   chats that start at the bottom: sc.StickToEnd = true; sc.ToEnd(false);
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

class NoteScroll : IMessageFilter, IDisposable
{
    readonly Control owner; readonly float S; readonly System.Windows.Forms.Timer t = new System.Windows.Forms.Timer { Interval = 10 }; readonly Stopwatch clock = Stopwatch.StartNew();
    double pos, target, last, lastNotch = -9, speed, lastMove; int content, notches; Rectangle view; bool laid, hover, onBar, inList, moved; int grabY, grabPos, lastY;
    public bool Enabled = true;      // off while the note is folded or shows something that does not scroll
    public bool StickToEnd;          // stays at the bottom when something is added there, unless scrolled up
    public Color Bar = Color.FromArgb(120, 122, 128), BarOver = Color.FromArgb(190, 194, 200);

    public NoteScroll(Control owner, float scale) { this.owner = owner; S = scale; t.Tick += delegate { Step(); }; Application.AddMessageFilter(this); owner.Disposed += delegate { Dispose(); }; }
    public void Dispose() { t.Stop(); t.Dispose(); Application.RemoveMessageFilter(this); }

    int P(float v) { return (int)Math.Round(v * S); }
    public int Pos { get { return (int)Math.Round(pos); } }
    public int Most { get { return Math.Max(0, content - view.Height); } }
    public bool AtEnd { get { return target >= Most - 1; } }
    public bool Moving { get { return t.Enabled; } }
    public void Reset() { t.Stop(); pos = target = 0; onBar = inList = moved = false; }
    public void To(double y, bool smooth) { target = Math.Max(0, laid ? Math.Min(Most, y) : y); if (!smooth) { pos = target; t.Stop(); } else if (!t.Enabled && Math.Abs(target - pos) > .5) { last = clock.Elapsed.TotalSeconds; t.Start(); } owner.Invalidate(); }
    public void By(double d, bool smooth) { To(target + d, smooth); }
    public void ToEnd(bool smooth) { To(Most, smooth); }

    void Step()
    {
        double now = clock.Elapsed.TotalSeconds, dt = Math.Min(.5, now - last); last = now; pos += (target - pos) * (1 - Math.Exp(-dt / .055));
        if (Math.Abs(target - pos) < .6) { pos = target; t.Stop(); } owner.Invalidate();
    }

    // Tells it what was just drawn. Call at the end of drawing the list.
    public void Layout(Rectangle visible, int contentHeight)
    {
        bool end = laid && StickToEnd && AtEnd; view = visible; content = contentHeight; double p = pos, g = target; laid = true;
        if (end) { if (target != Most) { target = Most; if (!t.Enabled) pos = target; } }
        target = Math.Max(0, Math.Min(Most, target)); pos = Math.Max(0, Math.Min(Most, pos)); if ((int)Math.Round(p) != Pos) owner.Invalidate();
    }

    // ---- the wheel. One click moves about a row and a half and glides there, quick turning goes further. A touchpad is followed exactly.
    public bool Wheel(int delta)
    {
        if (!Enabled || delta == 0) return false; if (Most == 0) return true;
        if (delta % 120 != 0) { t.Stop(); pos = target; To(pos - delta * .75 * S, false); return true; }
        double now = clock.Elapsed.TotalSeconds; notches = now - lastNotch < .09 && Math.Sign(delta) == Math.Sign(speed) ? notches + 1 : 0; lastNotch = now; speed = delta;
        int lines = SystemInformation.MouseWheelScrollLines; double one = lines < 0 ? view.Height * .9 : lines * 30 * S; if ((target - pos) * -delta < 0) target = pos; // turned round: at once, without finishing the old way
        By(-delta / 120.0 * one * Math.Min(3, 1 + notches * .25), true); return true;
    }
    // Over the reply box the wheel used to do nothing. Now it scrolls the note there too.
    public bool PreFilterMessage(ref Message m)
    {
        if (m.Msg != 0x20A || !Enabled || !laid || owner.IsDisposed || !owner.Visible) return false;
        var b = Control.FromHandle(m.HWnd) as TextBoxBase; if (b == null || b.Parent != owner || Most == 0 || (Control.ModifierKeys & System.Windows.Forms.Keys.Control) != 0) return false;
        return Wheel((short)((long)m.WParam >> 16 & 0xffff));
    }

    // ---- the bar and dragging
    Rectangle Lane { get { return new Rectangle(view.Right - P(14), view.Top, P(14), view.Height); } }
    int Thumb { get { return Math.Min(view.Height, Math.Max(P(36), (int)((long)view.Height * view.Height / Math.Max(1, content)))); } }
    int ThumbY { get { return view.Top + (Most == 0 ? 0 : (int)(pos * (view.Height - Thumb) / Most)); } }
    public bool Down(MouseEventArgs e)
    {
        onBar = inList = moved = false; if (!Enabled || !laid || e.Button != MouseButtons.Left || Most == 0 || !view.Contains(e.Location)) return false;
        grabY = lastY = e.Y; speed = 0; lastMove = clock.Elapsed.TotalSeconds;
        if (Lane.Contains(e.Location))
        {
            onBar = moved = true; if (e.Y < ThumbY || e.Y >= ThumbY + Thumb) To((e.Y - view.Top - Thumb / 2.0) * Most / Math.Max(1, view.Height - Thumb), false); // beside the handle: go there
            t.Stop(); target = pos; grabPos = Pos; owner.Invalidate(); return true;
        }
        inList = true; t.Stop(); target = pos; grabPos = Pos; return false;
    }
    public bool Move(MouseEventArgs e)
    {
        if (onBar) { To(grabPos + (double)(e.Y - grabY) * Most / Math.Max(1, view.Height - Thumb), false); return true; }
        if (inList)
        {
            if (!moved && Math.Abs(e.Y - grabY) < P(6)) return false; moved = true; double now = clock.Elapsed.TotalSeconds, dt = Math.Max(.004, now - lastMove); speed = speed * .4 + (lastY - e.Y) / dt * .6; lastY = e.Y; lastMove = now;
            To(grabPos - (e.Y - grabY), false); return true;
        }
        bool h = Enabled && laid && Most > 0 && Lane.Contains(e.Location); if (h != hover) { hover = h; owner.Invalidate(Lane); } return false;
    }
    public bool Up(MouseEventArgs e)
    {
        bool was = moved, flick = inList && moved && clock.Elapsed.TotalSeconds - lastMove < .08; double v = speed; onBar = inList = moved = false; speed = 0; owner.Invalidate();
        if (flick && Math.Abs(v) > 200 * S) By(Math.Max(-view.Height * 2, Math.Min(view.Height * 2, v * .25)), true); return was;
    }
    public void Leave() { if (hover && !onBar) { hover = false; owner.Invalidate(); } }

    // ---- the keyboard. While writing, only Page Up and Page Down, so the arrows still move in the text.
    public bool Key(System.Windows.Forms.Keys k)
    {
        if (!Enabled || !laid || Most == 0) return false; bool writing = false; foreach (Control c in owner.Controls) if (c is TextBoxBase && c.Focused) writing = true;
        if (k == System.Windows.Forms.Keys.PageDown) By(view.Height * .85, true); else if (k == System.Windows.Forms.Keys.PageUp) By(-view.Height * .85, true); else if (writing) return false;
        else if (k == System.Windows.Forms.Keys.Down) By(56 * S, true); else if (k == System.Windows.Forms.Keys.Up) By(-56 * S, true); else if (k == System.Windows.Forms.Keys.Home) To(0, true); else if (k == System.Windows.Forms.Keys.End) ToEnd(true); else return false;
        return true;
    }

    public void Paint(Graphics g)
    {
        if (!laid || Most == 0) return; bool big = hover || onBar; int w = P(big ? 8 : 5); var r = new Rectangle(view.Right - P(3) - w, ThumbY + P(2), w, Thumb - P(4)); var s = g.SmoothingMode; g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var b = new SolidBrush(big ? BarOver : Bar)) using (var p = new GraphicsPath()) { p.AddArc(r.X, r.Y, w, w, 180, 180); p.AddArc(r.X, r.Bottom - w, w, w, 0, 180); p.CloseFigure(); g.FillPath(b, p); } g.SmoothingMode = s;
    }

    class Unseen : Form { protected override bool ShowWithoutActivation { get { return true; } } } // never takes the keyboard away from Leo
    // Checks itself on a small window outside the screen.
    public static bool Test(Action<string> say)
    {
        bool ok = true; Action<bool, string> eq = (b, what) => { if (!b) ok = false; say("      " + (b ? "" : "WRONG ") + what + "\r\n"); };
        var f = new Unseen { FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual, Bounds = new Rectangle(-6000, 0, 300, 400), ShowInTaskbar = false }; var box = new TextBox { Multiline = true, Bounds = new Rectangle(10, 300, 100, 60) }; f.Controls.Add(box); f.Show();
        var sc = new NoteScroll(f, 1); var v = new Rectangle(0, 50, 300, 300); sc.Layout(v, 3000); Action<double> wait = z => { var c = Stopwatch.StartNew(); while (c.Elapsed.TotalSeconds < z) { Application.DoEvents(); System.Threading.Thread.Sleep(2); } };
        Action still = delegate { var c = Stopwatch.StartNew(); do { Application.DoEvents(); System.Threading.Thread.Sleep(2); } while (sc.Moving && c.Elapsed.TotalSeconds < 5); };
        Func<int, int, MouseEventArgs> at = (x, y) => new MouseEventArgs(MouseButtons.Left, 1, x, y, 0); double one = SystemInformation.MouseWheelScrollLines < 0 ? 270 : SystemInformation.MouseWheelScrollLines * 30;
        sc.Wheel(-120); int early = sc.Pos; wait(.03); int mid = sc.Pos; still(); eq(early == 0 && mid > 0 && mid < one && Math.Abs(sc.Pos - one) < 2 && !sc.Moving, "one wheel click glides " + one + " and stops (" + mid + ", " + sc.Pos + ")");
        sc.To(0, false); for (int i = 0; i < 6; i++) sc.Wheel(-120); still(); eq(sc.Pos > one * 6 * 1.3, "turning the wheel quickly goes further: " + sc.Pos); sc.Wheel(-120); wait(.03); sc.Wheel(120); int p0 = sc.Pos; still(); eq(sc.Pos < p0, "turning round answers at once");
        sc.To(0, false); sc.Wheel(-40); eq(sc.Pos == 30 && !sc.Moving, "a touchpad is followed exactly"); sc.Wheel(12000); still(); eq(sc.Pos == 0, "stops at the top"); sc.Wheel(-120000); still(); eq(sc.Pos == 2700 && sc.AtEnd, "stops at the bottom");
        sc.To(0, false); sc.Down(at(295, 60)); sc.Move(at(295, 192)); bool u = sc.Up(at(295, 192)); eq(u && Math.Abs(sc.Pos - 1350) < 20, "dragging the bar half way goes half way: " + sc.Pos); sc.Down(at(295, 348)); sc.Up(at(295, 348)); eq(sc.Pos == 2700, "a click low on the bar goes there");
        sc.To(500, false); sc.Down(at(100, 200)); sc.Move(at(100, 203)); eq(!sc.Up(at(100, 203)) && sc.Pos == 500, "a click in the list stays a click"); sc.Down(at(100, 200)); sc.Move(at(100, 120)); wait(.1); eq(sc.Up(at(100, 120)) && sc.Pos == 580, "dragging the list moves it along: " + sc.Pos);
        sc.To(500, false); sc.Key(System.Windows.Forms.Keys.PageDown); still(); eq(sc.Pos == 755, "Page Down"); sc.Key(System.Windows.Forms.Keys.End); still(); eq(sc.Pos == 2700, "End"); sc.Key(System.Windows.Forms.Keys.Home); still(); eq(sc.Pos == 0, "Home"); eq(!sc.Key(System.Windows.Forms.Keys.A), "other keys are left alone");
        var m = new Message { HWnd = box.Handle, Msg = 0x20A, WParam = (IntPtr)unchecked((int)0xFF880000) }; bool took = sc.PreFilterMessage(ref m); still(); eq(took && Math.Abs(sc.Pos - one) < 2, "the wheel works over the reply box too"); m.HWnd = f.Handle; eq(!sc.PreFilterMessage(ref m), "and is not counted twice");
        sc.To(2700, false); sc.Layout(v, 1000); eq(sc.Pos == 700, "a list that got shorter leaves no gap"); sc.StickToEnd = true; sc.Layout(v, 1200); eq(sc.Pos == 900, "a chat follows a new message"); sc.To(300, false); sc.Layout(v, 1400); eq(sc.Pos == 300, "but not while reading further up"); sc.Layout(v, 200); eq(sc.Pos == 0 && !sc.Down(at(295, 60)), "nothing to scroll, no bar"); f.Close(); f.Dispose(); return ok;
    }
}
