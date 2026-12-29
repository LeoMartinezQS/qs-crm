using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;

namespace QuickSell.Recorder.App;

/// <summary>A program whose calls are recorded.</summary>
public sealed class CallApp
{
    public string Name { get; set; } = "";
    /// <summary>Program names without .exe. Helpers started by them count too.</summary>
    public List<string> Exe { get; set; } = new();
    /// <summary>Words in the title of a browser tab that show it is this app.</summary>
    public List<string> Tab { get; set; } = new();
}

public sealed class Settings
{
    public List<CallApp> Apps { get; set; } = [new() { Name = "Quo", Exe = ["Quo", "OpenPhone"], Tab = ["my.quo.com", "Quo |", "| Quo", "OpenPhone"] }];
    public List<string> MyNumbers { get; set; } = new();
    public string Api { get; set; } = "";
    /// <summary>The CRM key, readable only by this Windows user.</summary>
    public string LockedKey { get; set; } = "";
    public string Token { get; set; } = "";
    public string Model { get; set; } = Config.DefaultModel;
    public int Port { get; set; } = 47823;
    /// <summary>Numbers of people who said yes to being recorded, and when.</summary>
    public Dictionary<string, DateTimeOffset> Agreed { get; set; } = new();
    /// <summary>The call log is complete from here on.</summary>
    public DateTimeOffset LogSince { get; set; }
    /// <summary>The version that ran last time.</summary>
    public string Version { get; set; } = "";
    /// <summary>The last new version that was tried. It is not tried again by itself, only with the Update button.</summary>
    public string Tried { get; set; } = "";
    /// <summary>Waves and captions above the taskbar, on top of every program.</summary>
    public bool Strip { get; set; } = true;
    /// <summary>The panel at Quo's call card is open, with the conversation and the seller facts. Else it is one small line.</summary>
    public bool Details { get; set; }
    public bool Welcomed { get; set; }
    /// <summary>The follow-up note: on or off, its colors, pinned open, and where it was put (from the upper left of the screens).</summary>
    public bool Note { get; set; } = true;
    public bool NoteDark { get; set; } = true;
    public bool NotePin { get; set; }
    public int NoteX { get; set; } = int.MinValue;
    public int NoteY { get; set; }
    public int NoteHigh { get; set; } = 540;
    /// <summary>The folded tab: at which edge of the screen (right, left or top), and how far along it.</summary>
    public string NoteEdge { get; set; } = "right";
    public int NoteTab { get; set; } = int.MinValue;
    /// <summary>The newest reply the note has shown.</summary>
    public long NoteSeen { get; set; }
    /// <summary>What was finished in the note on this day.</summary>
    public string NoteDay { get; set; } = "";
    public int NoteDone { get; set; }
}

public static class Config
{
    public const string DefaultModel = "qwen3.5:4b";
    public const string CrmPage = "https://leomartinezqs.github.io/qs-crm/";
    public static readonly string[] Origins = ["https://leomartinezqs.github.io"];

    /* Tests use their own folder, so they never touch the user's calls. */
    static readonly string? test = Environment.GetEnvironmentVariable("QS_RECORDER_HOME");
    public static bool Testing => test != null;
    /* Only a test may look for new versions somewhere else. */
    static readonly string? testUpdates = Testing ? Environment.GetEnvironmentVariable("QS_RECORDER_UPDATES") : null;
    public static readonly string UpdatePage = testUpdates != null ? testUpdates + "latest" : Updates.Page;
    public static readonly string UpdateFiles = testUpdates ?? Updates.Files;
    public static string? TestBook => Testing ? Environment.GetEnvironmentVariable("QS_RECORDER_BOOK") : null;
    public static string? TestNames => Testing ? Environment.GetEnvironmentVariable("QS_RECORDER_NAMES") : null;
    /// <summary>How long no call may have been going on before the recorder updates by itself. Calls often follow each other.</summary>
    public static readonly TimeSpan UpdateQuiet = Testing ? TimeSpan.FromSeconds(10) : TimeSpan.FromMinutes(5);
    public static readonly string Folder = test ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "QuickSell Call Recorder");
    /// <summary>Not Documents: Windows often copies Documents to OneDrive, and the recordings must stay on this computer.</summary>
    public static readonly string Calls = test != null ? Path.Combine(test, "calls") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "QuickSell Calls");
    public static readonly string Models = Path.Combine(Folder, "model");
    public static readonly string LogFile = Path.Combine(Folder, "log.txt");
    static readonly string file = Path.Combine(Folder, "settings.json");
    static readonly object gate = new();

    public static Settings S { get; private set; } = new();
    static string key = "";
    public static string Key { get { lock (gate) return key; } }

    /// <summary>The CRM for the follow-up note. A test has a pretend one, and without it no note.</summary>
    public static (string Api, string Key) NoteLink => Testing ? Environment.GetEnvironmentVariable("QS_RECORDER_CRM") is { Length: > 0 } t ? (t, "test") : ("", "") : (S.Api, Key);

    public static void Load()
    {
        Directory.CreateDirectory(Folder);
        try { if (File.Exists(file)) S = Json.From<Settings>(Busy.Wait(() => File.ReadAllText(file))) ?? new(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Text.Json.JsonException) { Log.Error("The settings could not be read, so the normal ones are used", e); }
        if (S.LockedKey != "")
        {
            try { key = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(S.LockedKey), null, DataProtectionScope.CurrentUser)); }
            catch (Exception e) when (e is CryptographicException or FormatException) { Log.Error("The CRM has to be connected again. Press Open CRM", e); }
        }
        if (S.Token == "") { S.Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant(); Save(); }
    }

    /// <summary>Keeps a list from the CRM for the next start, readable only by this Windows user.</summary>
    public static void Keep(string name, object list)
    {
        try
        {
            var to = Path.Combine(Folder, name + ".list");
            File.WriteAllBytes(to + ".new", ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(list, Json.Options), null, DataProtectionScope.CurrentUser));
            Busy.Wait(() => File.Move(to + ".new", to, true));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException) { Log.Error($"The list \"{name}\" could not be kept", e); }
    }

    /// <summary>The list from last time. Null when there is none, or when it is older than 3 days: homes and people on a number change.</summary>
    public static T? Kept<T>(string name) where T : class
    {
        var from = new FileInfo(Path.Combine(Folder, name + ".list"));
        if (!from.Exists || DateTime.UtcNow - from.LastWriteTimeUtc > TimeSpan.FromDays(3)) return null;
        try { return JsonSerializer.Deserialize<T>(ProtectedData.Unprotect(File.ReadAllBytes(from.FullName), null, DataProtectionScope.CurrentUser), Json.Options); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or CryptographicException or JsonException) { Log.Error($"The list \"{name}\" from last time could not be read", e); return null; }
    }

    public static void Save()
    {
        lock (gate)
        {
            File.WriteAllText(file + ".new", Json.To(S));
            Busy.Wait(() => File.Move(file + ".new", file, true));
        }
    }

    public static void Link(string api, string k)
    {
        lock (gate)
        {
            if (S.Api == api && key == k) return;
            S.Api = api;
            key = k;
            S.LockedKey = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(k), null, DataProtectionScope.CurrentUser));
        }
        Save();
        Log.Write("Connected to the CRM");
    }

    /// <summary>The installer tells Windows about this link. It starts the recorder and does nothing else, so no website can call or read anything with it.</summary>
    public const string LinkName = "quicksell-recorder";
    public static bool StartsByLink { get { using var k = Registry.CurrentUser.OpenSubKey($@"Software\Classes\{LinkName}\shell\open\command"); return k != null; } }

    const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "QuickSell Call Recorder";
    public static bool StartsWithWindows
    {
        get { using var k = Registry.CurrentUser.OpenSubKey(Run); return k?.GetValue(RunName) != null; }
        set
        {
            using var k = Registry.CurrentUser.CreateSubKey(Run);
            if (value) k.SetValue(RunName, $"\"{Environment.ProcessPath}\" --started-by-windows"); else k.DeleteValue(RunName, false);
        }
    }
}
