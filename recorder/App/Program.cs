using System.Diagnostics;
using QuickSell.Recorder;
using QuickSell.Recorder.App;

static class Program
{
    [System.Runtime.InteropServices.DllImport("kernel32", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern int RegisterApplicationRestart(string arguments, int flags);

    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        if (args.FirstOrDefault() == Updater.Command)
        {
            Log.Open(Config.LogFile);
            Updater.Install(args[1], int.Parse(args[2]), args[3]);
            return;
        }
        /* The shared scrolling checks itself, off the screen (only in the build). */
        if (args.FirstOrDefault() == "--scroll-test") { var said = ""; var ok = NoteScroll.Test(s => said += s); File.WriteAllText(args[1], said); Environment.Exit(ok ? 0 : 1); }
        using var only = new Mutex(true, @"Local\QuickSellCallRecorder" + (Config.Testing ? "Test" : ""), out var first);
        using var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\QuickSellCallRecorderShow" + (Config.Testing ? "Test" : ""));
        if (!first && args.Contains("--again")) try { first = only.WaitOne(15000); } catch (AbandonedMutexException) { first = true; }
        /* The Call button in the CRM starts a closed recorder with a link. Windows passes only this word on, never the link itself. */
        var link = args.Contains("--started-by-call");
        if (!first) { if (!link) wake.Set(); return; }
        Log.Open(Config.LogFile);
        Config.Load();
        Log.Write(link ? "Started by the Call button" : "Started");
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => Log.Error("Something went wrong in a window. Recording is not affected", e.Exception);
        /* If the program ever stops by a mistake it opens again by itself, but not over and over. */
        var since = Stopwatch.StartNew();
        if (!Config.Testing) RegisterApplicationRestart("--started-by-windows --again", 0);
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
        {
            Log.Write("STOPPED " + e.ExceptionObject);
            if (since.Elapsed.TotalSeconds > 30) Process.Start(new ProcessStartInfo(Environment.ProcessPath!, "--started-by-windows --again") { UseShellExecute = false });
        };
        TaskScheduler.UnobservedTaskException += (_, e) => { Log.Write("ERROR " + e.Exception); e.SetObserved(); };
        using var tray = new Tray(wake, link || args.Contains("--started-by-windows"));
        Application.Run(tray);
        Log.Write("Closed");
    }
}

sealed class Tray : ApplicationContext
{
    readonly Engine engine = new();
    readonly NotifyIcon icon = new();
    readonly CallWindow window;
    readonly ToolStripMenuItem record;
    readonly Icon idle = Look.Icon(false), busy = Look.Icon(true);
    SettingsWindow? settings;

    public Tray(EventWaitHandle wake, bool quiet)
    {
        window = new CallWindow(engine, OpenCrm);
        Strip.Open(engine);
        NoteWindow.Open(engine);
        engine.Hold = () => NoteWindow.Working;
        record = new ToolStripMenuItem("Record now", null, (_, _) => { if (engine.IsRecording) engine.StopNow(); else engine.RecordNow(); });
        var update = new ToolStripMenuItem("Update", null, (_, _) => engine.Update()) { Visible = false };
        var over = new ToolStripMenuItem("Captions above the taskbar", null, (_, _) => { Config.S.Strip = !Config.S.Strip; Config.Save(); });
        var note = new ToolStripMenuItem("Follow-up note", null, (_, _) => NoteWindow.Switch());
        var dark = new ToolStripMenuItem("Dark follow-up note", null, (_, _) => NoteWindow.Recolor());
        var menu = new ContextMenuStrip();
        menu.Items.AddRange([record, over, note, dark, new ToolStripMenuItem("Open CRM", null, (_, _) => OpenCrm()), new ToolStripMenuItem("Settings", null, (_, _) => Settings()), update,
            new ToolStripMenuItem("Open log", null, (_, _) => Process.Start(new ProcessStartInfo(Config.LogFile) { UseShellExecute = true })), new ToolStripSeparator(), new ToolStripMenuItem("Quit", null, (_, _) => Quit())]);
        menu.Opening += (_, _) => { (over.Checked, note.Checked, dark.Checked, dark.Enabled) = (Config.S.Strip, Config.S.Note, Config.S.NoteDark, Config.S.Note); update.Visible = engine.Newer != null; update.Enabled = engine.UpdateText == ""; update.Text = engine.UpdateText != "" ? engine.UpdateText : $"Update to {engine.Newer?.Version}"; };
        icon.ContextMenuStrip = menu;
        icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Settings(); };
        icon.Icon = idle;
        icon.Text = "QuickSell Call Recorder";
        icon.Visible = true;
        Log.Problem += Say;
        engine.Tell += Say;
        engine.CloseNow += () => window.BeginInvoke(Leave);
        var t = new System.Windows.Forms.Timer { Interval = 300 };
        var ticks = 0;
        t.Tick += (_, _) =>
        {
            if (++ticks == 15) Updater.Started();
            if (wake.WaitOne(0)) Settings();
            var on = engine.IsRecording;
            record.Enabled = !on || engine.MayStop;
            record.Text = on && !engine.MayStop ? "Recording, until the call ends" : on ? "Stop recording" : "Record now";
            if (icon.Icon != (on ? busy : idle)) icon.Icon = on ? busy : idle;
            icon.Text = on ? "Recording a call" : engine.Pipeline.SetupText is { Length: > 0 and < 60 } s ? s : "QuickSell Call Recorder, waiting for a call";
        };
        t.Start();
        Microsoft.Win32.SystemEvents.SessionEnding += (_, _) => engine.Dispose();
        engine.Start();
        var version = Engine.Mine.ToString();
        if (Config.S.Version != version)
        {
            if (Config.S.Version != "") { Log.Write($"Updated from {Config.S.Version} to {version}"); Say($"The call recorder is updated to version {version}."); }
            Config.S.Version = version;
            Config.Save();
        }
        if (!engine.Pipeline.ModelReady && !Config.Testing) _ = Task.Run(async () =>
        {
            try { await engine.Pipeline.DownloadModel(default); }
            catch (Exception e) { Log.Error("The transcript model could not be downloaded. Check the internet and press the button in Settings", e); }
        });
        if (!Config.S.Welcomed)
        {
            Config.S.Welcomed = true;
            Config.Save();
            if (!Config.Testing) Config.StartsWithWindows = true;
            Settings();
        }
        else if (!quiet) Settings();
    }

    /* The same trouble is told once in ten minutes, not on every try. */
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTime> told = new();
    void Say(string text)
    {
        if (told.TryGetValue(text, out var at) && DateTime.UtcNow - at < TimeSpan.FromMinutes(10)) return;
        told[text] = DateTime.UtcNow;
        try { window.BeginInvoke(() => icon.ShowBalloonTip(8000, "QuickSell Call Recorder", text, ToolTipIcon.None)); } catch (InvalidOperationException) { }
    }

    void OpenCrm() => Process.Start(new ProcessStartInfo($"{Config.CrmPage}#rec={Config.S.Port}-{Config.S.Token}") { UseShellExecute = true });

    void Settings()
    {
        if (settings is not { IsDisposed: false }) { settings = new SettingsWindow(engine, OpenCrm); settings.Show(); }
        if (settings.WindowState == FormWindowState.Minimized) settings.WindowState = FormWindowState.Normal;
        settings.Activate();
    }

    void Quit()
    {
        if (engine.IsRecording && MessageBox.Show("A call is being recorded. Stop it, save it and quit?", "QuickSell Call Recorder", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        Leave();
    }

    void Leave()
    {
        icon.Visible = false;
        NoteWindow.Finish();
        engine.Dispose();
        ExitThread();
    }
}
