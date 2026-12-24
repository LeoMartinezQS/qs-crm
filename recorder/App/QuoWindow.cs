using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;

namespace QuickSell.Recorder.App;

/// <summary>
/// Quo's own window. Quo has no way to put something inside it, so this reads where its call card is, through the
/// Windows accessibility interface, and the captions are laid against it. Quo itself is never changed.
/// </summary>
sealed class QuoWindow : IDisposable
{
    public sealed record Spot(nint Window, Rectangle Frame, Rectangle Card);

    readonly CancellationTokenSource quit = new();
    readonly ManualResetEventSlim on = new(false);
    readonly Thread thread;
    /// <summary>Where the call card is, or null when Quo is closed or minimized. Card is empty until it was seen.</summary>
    public volatile Spot? Now;

    public QuoWindow() { thread = new Thread(Loop) { IsBackground = true, Name = "quo window" }; thread.Start(); }

    /// <summary>Only looks while a call is going on.</summary>
    public bool On { get => on.IsSet; set { if (value == on.IsSet) return; if (value) on.Set(); else { on.Reset(); Now = null; } } }

    void Loop()
    {
        AutomationElement? card = null;
        var seen = Rectangle.Empty; var frameThen = Rectangle.Empty;
        DateTime lookAt = default;
        nint w = 0;
        while (!quit.IsCancellationRequested)
        {
            try { on.Wait(quit.Token); } catch (OperationCanceledException) { return; }
            try
            {
                /* Going through all programs is slow, so the window that was found is kept. */
                if (w == 0 || !IsWindowVisible(w)) w = Find();
                if (w == 0 || IsIconic(w)) { Now = null; card = null; }
                else
                {
                    var frame = Frame(w);
                    if (frame != frameThen) { if (frame.Size != frameThen.Size) seen = Rectangle.Empty; else if (!seen.IsEmpty) seen.Offset(frame.X - frameThen.X, frame.Y - frameThen.Y); frameThen = frame; }
                    /* The first look into Quo can take a second. The window is known already. */
                    Now = new Spot(w, frame, seen);
                    if (card == null && DateTime.UtcNow > lookAt) { card = Card(w); lookAt = DateTime.UtcNow.AddSeconds(1.5); }
                    if (card != null)
                        try
                        {
                            var r = card.Current.BoundingRectangle;
                            /* Quo hides the card now and then. Its place stays. */
                            if (!r.IsEmpty && r.Width > 100) seen = Rectangle.Round(new RectangleF((float)r.X, (float)r.Y, (float)r.Width, (float)r.Height)); else card = null;
                        }
                        catch (ElementNotAvailableException) { card = null; }
                    Now = new Spot(w, frame, seen);
                }
            }
            catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { card = null; }
            quit.Token.WaitHandle.WaitOne(150);
        }
    }

    static string[] Names => Config.S.Apps.FirstOrDefault(a => a.Name == "Quo")?.Exe.ToArray() ?? ["Quo"];

    /// <summary>The big window of the Quo program.</summary>
    public static nint Find()
    {
        foreach (var n in Names)
            foreach (var p in Process.GetProcessesByName(n))
                using (p) if (p.MainWindowHandle != 0 && IsWindowVisible(p.MainWindowHandle)) return p.MainWindowHandle;
        return 0;
    }

    static readonly Condition End = new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), new OrCondition(new PropertyCondition(AutomationElement.NameProperty, "End call"), new PropertyCondition(AutomationElement.NameProperty, "Hang up")));

    /// <summary>The box in Quo that has the End call button. Null when no call is on screen.</summary>
    static AutomationElement? Card(nint w)
    {
        var top = AutomationElement.FromHandle(w);
        var e = top.FindFirst(TreeScope.Descendants, End);
        for (; e != null; e = TreeWalker.ControlViewWalker.GetParent(e))
        {
            if (Automation.Compare(e, top)) return null;
            if (e.Current.ControlType == ControlType.Window) return e;
        }
        return null;
    }

    public static bool InCall() { var w = Find(); return w != 0 && AutomationElement.FromHandle(w).FindFirst(TreeScope.Descendants, End) != null; }

    /// <summary>
    /// Calls a number with one click. Quo's own link fills in the number, and Quo then waits for its Call button
    /// (its "call right away" option works on phones only), so that button is pressed too, only when it shows exactly this number.
    /// </summary>
    /// <returns>Empty when Quo is calling, else what went wrong in plain words.</returns>
    public static string Dial(string phone)
    {
        var ten = Consent.Digits(phone);
        if (ten.Length != 10) return "That is not a full US phone number.";
        if (InCall()) return "Quo is already on a call.";
        try { Process.Start(new ProcessStartInfo($"openphone://dial?number=%2B1{ten}&action=call") { UseShellExecute = true })?.Dispose(); }
        catch (System.ComponentModel.Win32Exception) { return "Quo is not installed on this computer."; }
        var pressed = false;
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 15; Thread.Sleep(120))
        {
            var w = Find();
            if (w == 0) continue;
            try
            {
                var top = AutomationElement.FromHandle(w);
                if (top.FindFirst(TreeScope.Descendants, End) != null) return "";
                if (pressed) continue;
                foreach (AutomationElement b in top.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)))
                {
                    if (!IsCallButton(b.Current.Name, ten) || !b.Current.IsEnabled || !b.TryGetCurrentPattern(InvokePattern.Pattern, out var press)) continue;
                    pressed = true;
                    ((InvokePattern)press).Invoke();
                    break;
                }
            }
            catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { }
        }
        return pressed ? "Quo did not start the call. Look at Quo for the reason." : "Quo has the number, but its Call button was not found. Press Call in Quo.";
    }

    /// <summary>"Call (303) 499-7111 (303) 499-7111" for this number and no other.</summary>
    static bool IsCallButton(string name, string ten)
    {
        if (!name.StartsWith("Call ", StringComparison.OrdinalIgnoreCase)) return false;
        var d = new string(name.Where(char.IsAsciiDigit).ToArray());
        return d != "" && d.Replace("1" + ten, "").Replace(ten, "") == "" && d.Contains(ten);
    }

    static Rectangle Frame(nint w)
    {
        if (DwmGetWindowAttribute(w, 9, out var r, Marshal.SizeOf<Rect>()) != 0) GetWindowRect(w, out r);
        return Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
    }

    public void Dispose() { quit.Cancel(); on.Set(); }

    struct Rect { public int L, T, R, B; }
    [DllImport("user32")] static extern bool IsIconic(nint w);
    [DllImport("user32")] static extern bool IsWindowVisible(nint w);
    [DllImport("user32")] static extern bool GetWindowRect(nint w, out Rect r);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(nint w, int what, out Rect r, int size);
    [DllImport("user32", EntryPoint = "SetWindowLongPtrW")] static extern nint SetWindowLongPtr(nint w, int what, nint value);
    /// <summary>Keeps a window on top of Quo and of nothing else, and lets it minimize together with Quo.</summary>
    public static void Attach(nint window, nint to) => SetWindowLongPtr(window, -8, to);
}
