using System.Runtime.InteropServices;
using System.Text;
using NAudio.CoreAudioApi;
using NAudio.CoreAudioApi.Interfaces;

namespace QuickSell.Recorder.App;

/// <summary>A program that has a microphone open right now.</summary>
public sealed record MicUse(uint Pid, string Exe, CallApp? App, uint Root, string DeviceId, string Device, bool Browser);

/// <summary>Asks Windows which programs have a microphone open, on every microphone, a few times a second.</summary>
public sealed class MicWatch : IDisposable
{
    static readonly string[] Browsers = ["chrome", "msedge", "firefox", "brave", "opera", "vivaldi"];
    readonly MMDeviceEnumerator all = new();
    readonly List<(MMDevice Mic, string Name)> mics = new();
    readonly Dictionary<uint, (string Exe, string App, uint Root, bool Browser)> known = new();
    readonly HashSet<string> logged = new();
    DateTime listedAt;

    public List<MicUse> Poll()
    {
        if (DateTime.UtcNow - listedAt > TimeSpan.FromSeconds(3)) List();
        var now = new List<MicUse>();
        foreach (var (mic, name) in mics)
        {
            try
            {
                var m = mic.AudioSessionManager;
                m.RefreshSessions();
                using var sessions = m.Sessions;
                for (var i = 0; i < sessions.Count; i++)
                {
                    using var s = sessions[i];
                    if (s.State != AudioSessionState.AudioSessionStateActive) continue;
                    var pid = s.GetProcessID;
                    if (pid == 0 || pid == Environment.ProcessId || now.Any(x => x.Pid == pid && x.DeviceId == mic.ID)) continue;
                    var (exe, app, root, browser) = Who(pid);
                    now.Add(new MicUse(pid, exe, Config.S.Apps.FirstOrDefault(a => a.Name == app), root, mic.ID, name, browser));
                }
            }
            catch (COMException) { listedAt = default; /* A microphone was unplugged. Look again. */ }
        }
        foreach (var gone in known.Keys.Where(p => now.All(u => u.Pid != p)).ToList()) known.Remove(gone);
        foreach (var u in now) if (logged.Add(u.Exe + u.Device)) Log.Write($"Microphone \"{u.Device}\" opened by {u.Exe}{(u.App != null ? $", a calling app ({u.App.Name})" : ", not a calling app")}");
        logged.RemoveWhere(l => now.All(u => u.Exe + u.Device != l));
        return now;
    }

    void List()
    {
        listedAt = DateTime.UtcNow;
        foreach (var (m, _) in mics) m.Dispose();
        mics.Clear();
        using var found = all.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active);
        foreach (var m in found) mics.Add((m, m.FriendlyName));
    }

    (string, string, uint, bool) Who(uint pid)
    {
        /* A browser is looked at again each time, because the tab can change. */
        if (known.TryGetValue(pid, out var k) && !k.Browser) return k;
        var tree = Processes.Snapshot();
        var exe = tree.TryGetValue(pid, out var p) ? p.Exe : "unknown";
        var chain = Processes.Chain(tree, pid);
        foreach (var a in Config.S.Apps)
        {
            var hits = chain.Where(c => a.Exe.Any(x => string.Equals(x, c.Exe, StringComparison.OrdinalIgnoreCase))).ToList();
            if (hits.Count > 0) return known[pid] = (exe, a.Name, hits[^1].Pid, false);
        }
        var browser = Browsers.Contains(exe, StringComparer.OrdinalIgnoreCase);
        /* Apps made with Edge inside (msedgewebview2) belong to the program that started them. */
        if (exe.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase) && chain.FirstOrDefault(c => !c.Exe.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase)) is { Exe: not null } owner) exe = owner.Exe;
        var name = "";
        if (browser)
        {
            var titles = Processes.Titles(exe, tree);
            name = Config.S.Apps.FirstOrDefault(a => titles.Any(t => a.Tab.Any(w => t.Contains(w, StringComparison.OrdinalIgnoreCase))))?.Name ?? "";
        }
        var top = chain.TakeWhile(c => c.Exe.Equals(chain[0].Exe, StringComparison.OrdinalIgnoreCase)).LastOrDefault();
        return known[pid] = (exe, name, top.Pid == 0 ? pid : top.Pid, browser);
    }

    public void Dispose()
    {
        foreach (var (m, _) in mics) m.Dispose();
        all.Dispose();
    }
}

static class Processes
{
    public static Dictionary<uint, (string Exe, uint Parent)> Snapshot()
    {
        var d = new Dictionary<uint, (string, uint)>();
        var h = CreateToolhelp32Snapshot(2, 0);
        if (h == -1) return d;
        try
        {
            var e = new Entry { Size = (uint)Marshal.SizeOf<Entry>() };
            for (var ok = Process32FirstW(h, ref e); ok; ok = Process32NextW(h, ref e)) d[e.Pid] = (Path.GetFileNameWithoutExtension(e.Exe), e.Parent);
        }
        finally { CloseHandle(h); }
        return d;
    }

    /// <summary>The program, its parent, the parent of that one, and so on.</summary>
    public static List<(uint Pid, string Exe)> Chain(Dictionary<uint, (string Exe, uint Parent)> tree, uint pid)
    {
        var chain = new List<(uint, string)>();
        while (tree.TryGetValue(pid, out var p) && chain.Count < 12 && chain.All(c => c.Item1 != pid)) { chain.Add((pid, p.Exe)); pid = p.Parent; }
        return chain;
    }

    public static List<string> Titles(string exe, Dictionary<uint, (string Exe, uint Parent)> tree)
    {
        var titles = new List<string>();
        EnumWindows((w, _) =>
        {
            if (!IsWindowVisible(w)) return true;
            GetWindowThreadProcessId(w, out var pid);
            if (!tree.TryGetValue(pid, out var p) || !p.Exe.Equals(exe, StringComparison.OrdinalIgnoreCase)) return true;
            var s = new StringBuilder(512);
            if (GetWindowTextW(w, s, s.Capacity) > 0) titles.Add(s.ToString());
            return true;
        }, 0);
        return titles;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public uint Size, Usage, Pid; public nint Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
    }
    delegate bool EnumProc(nint w, nint l);
    [DllImport("kernel32", SetLastError = true)] static extern nint CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(nint h, ref Entry e);
    [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32NextW(nint h, ref Entry e);
    [DllImport("kernel32")] static extern bool CloseHandle(nint h);
    [DllImport("user32")] static extern bool EnumWindows(EnumProc f, nint l);
    [DllImport("user32")] static extern bool IsWindowVisible(nint w);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w, out uint pid);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(nint w, StringBuilder s, int max);
}
