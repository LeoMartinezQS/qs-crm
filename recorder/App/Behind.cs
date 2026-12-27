using System.Diagnostics;
using System.Runtime.InteropServices;

namespace QuickSell.Recorder.App;

/// <summary>
/// Keeps Quo out of sight while its Call button is pressed, and the user in the window he was in. Quo comes to the front by
/// itself when it is given a number. Its window is made fully see-through, the mouse goes through it, and the keyboard goes
/// straight back. At the end Quo is minimized and looks like always again, so only its own small call card shows.
/// </summary>
sealed class Behind : IDisposable
{
    const int Style = -16, More = -20, Framed = 0x40000, Layered = 0x80000, Through = 0x20, Topmost = 0x8;
    readonly Dictionary<nint, int> hidden = new();
    readonly Dictionary<uint, bool> whose = new();
    readonly Thread? thread;
    volatile bool done;
    nint back;
    /// <summary>Quo keeps the keyboard, still out of sight. Its number box may close when another window is used.</summary>
    public volatile bool Hold;

    public Behind()
    {
        back = GetForegroundWindow();
        /* He is in Quo itself, so there is nothing to hide. */
        if (IsQuo(back)) return;
        foreach (var w in QuoWindow.All()) Hide(w);
        thread = new Thread(Watch) { IsBackground = true, Name = "quo behind" };
        thread.Start();
    }

    void Watch()
    {
        for (var n = 0; !done; n++)
        {
            var front = GetForegroundWindow();
            if (front != 0 && front != back)
            {
                /* He went to another window himself. Quo's and the recorder's own windows are not his choice. */
                if (!Ours(front)) back = front;
                else { Hide(front); if (!Hold) Front(back); }
            }
            /* A Quo that was closed opens its window now. */
            if (n % 8 == 0) foreach (var w in QuoWindow.All()) Hide(w);
            Thread.Sleep(8);
        }
    }

    /// <summary>False for a window that is not Quo's big one, like its call card.</summary>
    bool Hide(nint w)
    {
        if ((GetWindowLong(w, Style) & Framed) == 0) return false;
        var now = GetWindowLong(w, More);
        if (hidden.TryAdd(w, now) || (now & Layered) == 0)
        {
            SetWindowLong(w, More, now | Layered | Through);
            SetLayeredWindowAttributes(w, 0, 0, 2);
            /* On top, though nobody sees it: a covered window stops drawing, and then its Call button would come late. */
            SetWindowPos(w, -1, 0, 0, 0, 0, 0x4013);
        }
        return true;
    }

    static void Show(nint w, int was)
    {
        SetLayeredWindowAttributes(w, 0, 255, 2);
        SetWindowLong(w, More, GetWindowLong(w, More) & ~(Layered | Through) | was & (Layered | Through));
        /* After the style, not before: Quo does this one in its own time, and the style above is read and written back whole. */
        if ((was & Topmost) == 0) SetWindowPos(w, -2, 0, 0, 0, 0, 0x4013);
    }

    /// <summary>Quo's window is as it was before the call.</summary>
    static bool Same(nint w, int was) => !IsWindow(w) || ((GetWindowLong(w, More) ^ was) & (Layered | Through | Topmost)) == 0;

    bool Ours(nint w) { GetWindowThreadProcessId(w, out var id); return id == Environment.ProcessId || IsQuo(w); }

    bool IsQuo(nint w)
    {
        if (w == 0) return false;
        GetWindowThreadProcessId(w, out var id);
        if (whose.TryGetValue(id, out var yes)) return yes;
        try { using var p = Process.GetProcessById((int)id); yes = QuoWindow.Names.Contains(p.ProcessName, StringComparer.OrdinalIgnoreCase); } catch (Exception e) when (e is ArgumentException or InvalidOperationException) { }
        return whose[id] = yes;
    }

    /// <summary>
    /// Windows lets only a program in front, or one that got the last input, choose the next one. So this sends a mouse
    /// movement of nothing, and joins the program in front for a moment.
    /// </summary>
    static void Front(nint w)
    {
        if (w == 0) return;
        /* Windows gives a thread its message queue at the first look. Without one it can't join another. */
        PeekMessage(out _, 0, 0, 0, 0);
        SendInput(1, [new Input()], Marshal.SizeOf<Input>());
        uint there = GetWindowThreadProcessId(GetForegroundWindow(), out _), here = GetCurrentThreadId();
        var joined = there != here && AttachThreadInput(here, there, true);
        SetForegroundWindow(w);
        if (joined) AttachThreadInput(here, there, false);
    }

    public void Dispose()
    {
        done = true;
        thread?.Join();
        foreach (var (w, _) in hidden) ShowWindowAsync(w, 7);
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 2 && hidden.Keys.Any(w => IsWindow(w) && !IsIconic(w)); Thread.Sleep(15)) { }
        foreach (var (w, was) in hidden) if (IsWindow(w)) Show(w, was);
        if (thread == null) return;
        /* The call card comes to the front once more when it opens. */
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 0.8; Thread.Sleep(20)) if (GetForegroundWindow() is var front && (front == 0 || Ours(front))) Front(back);
        /* Left on top of everything it would be in his way the next time he opens it, so this one is checked. */
        for (var n = 0; n < 10 && hidden.Any(h => !Same(h.Key, h.Value)); n++)
        {
            foreach (var (w, was) in hidden) if (!Same(w, was)) Show(w, was);
            Thread.Sleep(200);
        }
        if (hidden.Any(h => !Same(h.Key, h.Value))) Log.Write("Quo's window is not as it was before the call");
        if (GetForegroundWindow() is var last && (last == 0 || Ours(last))) Log.Write("The page he was on did not get the keyboard back");
    }

    /// <summary>If the recorder was stopped in the middle, Quo's window would stay invisible. Called when the recorder starts.</summary>
    public static void Repair()
    {
        foreach (var w in QuoWindow.All())
            if ((GetWindowLong(w, Style) & Framed) != 0 && (GetWindowLong(w, More) & Layered) != 0 && GetLayeredWindowAttributes(w, out _, out var alpha, out var how) && (how & 2) != 0 && alpha == 0) { Show(w, 0); Log.Write("Quo's window can be seen again"); }
    }

    [StructLayout(LayoutKind.Sequential)] struct Message { public nint Window; public uint What; public nint A, B; public uint Time; public int X, Y; public uint More; }
    /// <summary>Empty, it is a mouse that does not move. The size is what Windows expects.</summary>
    [StructLayout(LayoutKind.Sequential, Size = 40)] struct Input { public uint Kind; }
    [DllImport("user32")] static extern uint SendInput(uint n, Input[] what, int size);
    [DllImport("user32", EntryPoint = "PeekMessageW")] static extern bool PeekMessage(out Message m, nint w, uint from, uint to, uint how);
    [DllImport("user32")] static extern nint GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(nint w);
    [DllImport("user32")] static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32")] static extern uint GetCurrentThreadId();
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w, out uint id);
    [DllImport("user32", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(nint w, int what);
    [DllImport("user32", EntryPoint = "SetWindowLongW")] static extern int SetWindowLong(nint w, int what, int value);
    [DllImport("user32")] static extern bool SetLayeredWindowAttributes(nint w, uint key, byte alpha, uint how);
    [DllImport("user32")] static extern bool GetLayeredWindowAttributes(nint w, out uint key, out byte alpha, out uint how);
    [DllImport("user32")] static extern bool SetWindowPos(nint w, nint after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32")] static extern bool ShowWindowAsync(nint w, int how);
    [DllImport("user32")] static extern bool IsIconic(nint w);
    [DllImport("user32")] static extern bool IsWindow(nint w);
}
