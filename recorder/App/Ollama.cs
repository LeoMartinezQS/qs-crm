using System.Diagnostics;

namespace QuickSell.Recorder.App;

/// <summary>Ollama is the free program that writes the summaries on this computer.</summary>
static class Ollama
{
    public static string? Exe
    {
        get
        {
            var f = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Ollama", "ollama.exe");
            return File.Exists(f) ? f : null;
        }
    }

    static DateTime started;
    public static void Start(string exe)
    {
        if (DateTime.UtcNow - started < TimeSpan.FromMinutes(5)) return;
        started = DateTime.UtcNow;
        try
        {
            Process.Start(new ProcessStartInfo(exe, "serve") { UseShellExecute = false, CreateNoWindow = true })?.Dispose();
            Log.Write("Ollama was not running. Started it");
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or IOException) { Log.Write("Ollama could not be started: " + e.Message); }
    }

    /// <summary>Installs it with Windows' own installer (winget), which checks the maker's signature.</summary>
    public static async Task Install(Action<string> say, Summarizer s, CancellationToken stop)
    {
        if (await s.Ready() != null) return;
        if (Exe == null)
        {
            say("Installing Ollama, the free summary program. This is a big download");
            using var p = Process.Start(new ProcessStartInfo("winget", "install --id Ollama.Ollama --exact --silent --source winget --accept-package-agreements --accept-source-agreements") { UseShellExecute = false, CreateNoWindow = true })!;
            await p.WaitForExitAsync(stop);
            if (Exe == null) throw new InvalidOperationException($"winget ended with code {p.ExitCode}");
        }
        started = default;
        Start(Exe);
        for (var i = 0; i < 30 && await s.Ready() == null; i++) await Task.Delay(1000, stop);
        if (await s.Ready() == null) throw new InvalidOperationException("Ollama is installed but does not answer");
    }
}
