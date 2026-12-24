using System.Diagnostics;

namespace QuickSell.Recorder.App;

/// <summary>Puts a new version in place while the recorder is closed. A copy of the old version does it, and comes back when the new one does not start.</summary>
static class Updater
{
    public const string Command = "--install";
    static readonly string previous = Path.Combine(Config.Folder, "previous");
    static readonly string started = Path.Combine(Config.Folder, "started");
    static string Exe => Path.GetFileName(Environment.ProcessPath!);

    /// <summary>Keeps a copy of this version. Takes a few seconds.</summary>
    public static void Keep()
    {
        if (Directory.Exists(previous)) Busy.Wait(() => Directory.Delete(previous, true));
        Copy(AppContext.BaseDirectory, previous);
    }

    /// <summary>The copy waits until this program has closed.</summary>
    public static void HandOver(string installer) =>
        Process.Start(new ProcessStartInfo(Path.Combine(previous, Exe), [Command, installer, Environment.ProcessId.ToString(), AppContext.BaseDirectory]) { UseShellExecute = false, WorkingDirectory = Config.Folder })!.Dispose();

    /// <summary>The recorder runs well. Called a few seconds after it opened.</summary>
    public static void Started()
    {
        try { File.WriteAllText(started, Engine.Mine.ToString()); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log.Write("The start was not noted: " + e.Message); }
    }

    /// <summary>Runs in the copy.</summary>
    public static void Install(string installer, int recorder, string app)
    {
        try { using var old = Process.GetProcessById(recorder); if (!old.WaitForExit(30000)) old.Kill(); } catch (ArgumentException) { }
        var wrong = "";
        try
        {
            using var p = Process.Start(new ProcessStartInfo(installer, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]) { UseShellExecute = false })!;
            if (!p.WaitForExit(TimeSpan.FromMinutes(5))) { p.Kill(true); wrong = "the installer did not finish"; }
            else if (p.ExitCode != 0) wrong = $"the installer stopped with code {p.ExitCode}";
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { wrong = e.Message; }
        if (wrong == "" && Opens(app)) return;
        Log.Write($"The new version did not work{(wrong == "" ? ", it did not open" : ": " + wrong)}. Going back to {Engine.Mine}");
        try { Busy.Wait(() => Copy(AppContext.BaseDirectory, app), 30); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log.Write("ERROR The old version could not be put back: " + e.Message); }
        Opens(app);
    }

    static bool Opens(string app)
    {
        try
        {
            File.Delete(started);
            using var p = Process.Start(new ProcessStartInfo(Path.Combine(app, Exe), ["--started-by-windows", "--again"]) { UseShellExecute = false, WorkingDirectory = app })!;
            for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 90; Thread.Sleep(500))
            {
                if (File.Exists(started)) return true;
                if (p.HasExited) return false;
            }
            p.Kill(true);
            p.WaitForExit(5000);
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException or UnauthorizedAccessException) { Log.Write("It could not be opened: " + e.Message); }
        return false;
    }

    static void Copy(string from, string to)
    {
        foreach (var f in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var t = Path.Combine(to, Path.GetRelativePath(from, f));
            Directory.CreateDirectory(Path.GetDirectoryName(t)!);
            File.Copy(f, t, true);
        }
    }
}
