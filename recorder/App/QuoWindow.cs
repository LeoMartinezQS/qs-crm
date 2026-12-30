using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;

namespace QuickSell.Recorder.App;

/// <summary>
/// Quo's own window. Quo has no way to put something inside it, so this reads where its call card is, through the
/// Windows accessibility interface, and the captions are laid against it. Quo itself is never changed, it is only kept out of sight while its Call button is pressed (Behind).
/// </summary>
sealed class QuoWindow : IDisposable
{
    public sealed record Spot(nint Window, Rectangle Frame, Rectangle Card);

    readonly CancellationTokenSource quit = new();
    readonly ManualResetEventSlim on = new(false);
    readonly Thread thread;
    /// <summary>Where the call card is, or null when Quo is closed or minimized. Card is empty until it was seen.</summary>
    public volatile Spot? Now;

    public QuoWindow() { Behind.Repair(); thread = new Thread(Loop) { IsBackground = true, Name = "quo window" }; thread.Start(); }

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
                    if (card == null && DateTime.UtcNow > lookAt) { card = Card(); lookAt = DateTime.UtcNow.AddSeconds(1.5); }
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

    public static string[] Names => Config.S.Apps.FirstOrDefault(a => a.Name == "Quo")?.Exe.ToArray() ?? ["Quo"];

    /// <summary>
    /// All windows of the Quo program that are on, its big one first. Quo keeps the call card in a second window, see-through
    /// and without a frame, that lies over everything. Which of the two Windows calls the main one changes from moment to moment.
    /// </summary>
    public static List<nint> All()
    {
        var ids = new HashSet<uint>();
        foreach (var n in Names) foreach (var p in Process.GetProcessesByName(n)) using (p) ids.Add((uint)p.Id);
        var found = new List<(nint W, bool Framed, long Size)>();
        if (ids.Count > 0)
            EnumWindows((w, _) =>
            {
                GetWindowThreadProcessId(w, out var id);
                if (!ids.Contains(id) || !IsWindowVisible(w) || !GetWindowRect(w, out var r)) return true;
                /* A minimized window is tiny, and still the one that is looked for. */
                var size = (long)(r.R - r.L) * (r.B - r.T);
                if (size > 10000 || IsIconic(w)) found.Add((w, (GetWindowLong(w, -16) & 0x40000) != 0, size));
                return true;
            }, 0);
        return found.OrderByDescending(f => f.Framed).ThenByDescending(f => f.Size).Select(f => f.W).ToList();
    }

    /// <summary>The big window of the Quo program.</summary>
    public static nint Find() => All().FirstOrDefault();

    static readonly Condition End = new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), new OrCondition(new PropertyCondition(AutomationElement.NameProperty, "End call"), new PropertyCondition(AutomationElement.NameProperty, "Hang up")));

    /// <summary>The box in Quo that has the End call button. Null when no call is on screen.</summary>
    static AutomationElement? Card()
    {
        foreach (var w in All())
            try
            {
                var top = AutomationElement.FromHandle(w);
                for (var e = top.FindFirst(TreeScope.Descendants, End); e != null && !Automation.Compare(e, top); e = TreeWalker.ControlViewWalker.GetParent(e))
                    if (e.Current.ControlType == ControlType.Window) return e;
            }
            catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { }
        return null;
    }

    /// <summary>What was found on Quo's call card. Phone is ten digits or empty, Named says it came from a contact's name, Card says whether an End call button was there at all, Why is for the log.</summary>
    public sealed record Seen(string Phone, bool Named, bool Card, string Why);

    /// <summary>
    /// The number of the call that is on, or the one that goes with the contact's name. Mostly it is on the call card. When the
    /// End call button is not on a card, the nearest name or number around it counts.
    /// </summary>
    public static Seen Number(ICollection<string> mine, Dictionary<string, string> names)
    {
        var why = new List<string>();
        var all = All();
        /* The card has its own small tree in the second window. The big window with its list of chats is slower, so it comes last. */
        for (var n = all.Count - 1; n >= 0; n--)
        {
            var t = Stopwatch.StartNew();
            var w = (n == 0 ? "main window" : "second window") + (IsIconic(all[n]) ? ", minimized" : "");
            try
            {
                var top = AutomationElement.FromHandle(all[n]);
                var end = top.FindFirst(TreeScope.Descendants, End);
                if (end == null) { why.Add($"{w}: no End call button, {t.ElapsedMilliseconds} ms"); continue; }
                var around = new List<AutomationElement>();
                AutomationElement? card = null;
                for (var e = TreeWalker.ControlViewWalker.GetParent(end); e != null && !Automation.Compare(e, top) && around.Count < 12; e = TreeWalker.ControlViewWalker.GetParent(e))
                {
                    around.Add(e);
                    if (e.Current.ControlType == ControlType.Window) { card = e; break; }
                }
                foreach (var e in card != null ? [card] : around)
                {
                    var parts = e.FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>().ToList();
                    /* So much around it is the whole window, with other people's names in it. */
                    if (card == null && parts.Count > 80) break;
                    var on = new HashSet<string>();
                    foreach (var x in parts) if (x.Current.ControlType == ControlType.Text) on.UnionWith(Consent.Numbers(x.Current.Name ?? ""));
                    on.ExceptWith(mine);
                    if (on.Count > 0) return new(on.Count == 1 ? on.First() : "", false, true, $"{w}: {on.Count} numbers");
                    var named = CardName.Find(names, parts.Select(x => x.Current.Name ?? ""));
                    if (named != "" && !mine.Contains(named)) return new(named, true, true, w);
                }
                return new("", true, true, $"{w}: {(card != null ? "a card" : "no card, only the button")} without a known name or number, {t.ElapsedMilliseconds} ms");
            }
            catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { why.Add($"{w}: {e.GetType().Name}, {t.ElapsedMilliseconds} ms"); }
        }
        return new("", false, false, all.Count == 0 ? "no window of Quo" : string.Join("; ", why));
    }

    static bool InCall() => All().Any(w => AutomationElement.FromHandle(w).FindFirst(TreeScope.Descendants, End) != null);

    /// <summary>
    /// Calls a number with one click. Quo's own link fills in the number, and Quo then waits for its Call button
    /// (its "call right away" option works on phones only), so that button is pressed too, only when it shows exactly this number.
    /// </summary>
    /// <returns>Empty when Quo is calling, else what went wrong in plain words.</returns>
    public static string Dial(string phone)
    {
        var before = Find() is var w && w != 0 && !IsIconic(w);
        var wrong = Press(phone, out var pressed);
        if (pressed) _ = Task.Run(() => { try { KeepCard(before); } catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { Log.Write("Quo's call card was not looked for: " + e.Message); } });
        return wrong;
    }

    /// <summary>A minimized Quo shows its small call card. When it does not, Quo itself is shown: he must be able to hang up.</summary>
    static void KeepCard(bool open)
    {
        var t = Stopwatch.StartNew();
        for (; t.Elapsed.TotalSeconds < 4; Thread.Sleep(200))
            foreach (var w in All())
            {
                if (IsIconic(w) || (GetWindowLong(w, -16) & 0x40000) != 0) continue;
                if (AutomationElement.FromHandle(w).FindFirst(TreeScope.Descendants, End) is not { } end) continue;
                var r = end.Current.BoundingRectangle;
                Log.Write(r.IsEmpty ? $"Quo's call card is there after {t.ElapsedMilliseconds} ms" : $"Quo's call card is there after {t.ElapsedMilliseconds} ms, its End call button at {r.X:0},{r.Y:0}");
                return;
            }
        var big = Find();
        if (big == 0 || !IsIconic(big)) return;
        Log.Write("Quo's windows: " + string.Join(", ", All().Select(w => (IsIconic(w) ? "minimized" : "open") + ((GetWindowLong(w, -16) & 0x40000) != 0 ? " big" : " small"))));
        Log.Write($"Quo showed no call card, so its window is {(open ? "back" : "opened")}");
        ShowWindowAsync(big, 4);
    }

    static string Press(string phone, out bool pressed)
    {
        pressed = false;
        var ten = Consent.Digits(phone);
        if (ten.Length != 10) return "That is not a full US phone number.";
        try { if (InCall()) return "Quo is already on a call."; }
        catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { }
        /* A closed Quo needs a while to open. */
        double limit = Find() != 0 ? 15 : 40;
        using var behind = new Behind();
        void Give() => Process.Start(new ProcessStartInfo($"openphone://dial?number=%2B1{ten}&action=call") { UseShellExecute = true })?.Dispose();
        try { Give(); }
        catch (System.ComponentModel.Win32Exception) { return "Quo is not installed on this computer."; }
        var open = Stopwatch.StartNew(); var seen = false;
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < limit; Thread.Sleep(120))
        {
            if (!seen && Find() != 0) { seen = true; open.Restart(); }
            /* No Call button yet: the number is given once more, and this time Quo keeps the keyboard. This only fills it in, it does not call. */
            if (seen && !pressed && !behind.Hold && open.Elapsed.TotalSeconds > 5) { Log.Write("Quo is given the number again"); behind.Hold = true; Give(); }
            try
            {
                var w = Find();
                if (w == 0) continue;
                if (InCall()) return "";
                if (pressed) continue;
                foreach (AutomationElement b in AutomationElement.FromHandle(w).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)))
                {
                    if (!Consent.IsCallButton(b.Current.Name, ten) || !b.Current.IsEnabled || !b.TryGetCurrentPattern(InvokePattern.Pattern, out var press)) continue;
                    pressed = true;
                    /* A busy computer: Quo was seen to need up to 20 seconds from its button to the call (Dec 30). */
                    limit = Math.Max(limit, t.Elapsed.TotalSeconds + 22);
                    Log.Write($"Quo's Call button came after {t.ElapsedMilliseconds} ms");
                    ((InvokePattern)press).Invoke();
                    break;
                }
            }
            catch (Exception e) when (e is COMException or ElementNotAvailableException or InvalidOperationException or TimeoutException) { }
        }
        return pressed ? "Quo did not start the call. Look at Quo for the reason." : "Quo has the number, but its Call button was not found. Press Call in Quo.";
    }

    static Rectangle Frame(nint w)
    {
        if (DwmGetWindowAttribute(w, 9, out var r, Marshal.SizeOf<Rect>()) != 0) GetWindowRect(w, out r);
        return Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
    }

    public void Dispose() { quit.Cancel(); on.Set(); }

    struct Rect { public int L, T, R, B; }
    delegate bool Each(nint w, nint x);
    [DllImport("user32")] static extern bool EnumWindows(Each each, nint x);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w, out uint id);
    [DllImport("user32")] static extern int GetWindowLong(nint w, int what);
    [DllImport("user32")] static extern bool IsIconic(nint w);
    [DllImport("user32")] static extern bool ShowWindowAsync(nint w, int how);
    [DllImport("user32")] static extern bool IsWindowVisible(nint w);
    [DllImport("user32")] static extern bool GetWindowRect(nint w, out Rect r);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(nint w, int what, out Rect r, int size);
    [DllImport("user32", EntryPoint = "SetWindowLongPtrW")] static extern nint SetWindowLongPtr(nint w, int what, nint value);
    /// <summary>Keeps a window on top of Quo and of nothing else, and lets it minimize together with Quo.</summary>
    public static void Attach(nint window, nint to) => SetWindowLongPtr(window, -8, to);
}
