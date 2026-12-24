using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace QuickSell.Recorder;

/// <summary>A newer version on the recorder's own Releases page.</summary>
public sealed record NewVersion(Version Version, string Url, string Hash);

/// <summary>Finds and downloads new versions. Only from the recorder's own releases, and only a file with the fingerprint GitHub lists for it.</summary>
public static partial class Updates
{
    public const string Page = "https://api.github.com/repos/LeoMartinezQS/qs-crm/releases/latest";
    public const string Files = "https://github.com/LeoMartinezQS/qs-crm/releases/download/";
    const string File = "QuickSellCallRecorderSetup.exe";

    [GeneratedRegex(@"^recorder-(\d+\.\d+\.\d+)$")] private static partial Regex Tag();
    [GeneratedRegex("^sha256:([0-9a-f]{64})$")] private static partial Regex Digest();

    /// <summary>Null = nothing newer. Throws when the answer does not look right.</summary>
    public static NewVersion? Read(string json, Version mine, string files = Files)
    {
        var j = JsonNode.Parse(json);
        var tag = Tag().Match(j?["tag_name"]?.ToString() ?? "");
        if (!tag.Success || !Version.TryParse(tag.Groups[1].Value, out var v) || v <= mine) return null;
        var a = j!["assets"]?.AsArray().FirstOrDefault(x => x?["name"]?.ToString() == File) ?? throw new InvalidOperationException("The new version has no installer");
        var hash = Digest().Match(a["digest"]?.ToString() ?? "");
        var url = a["browser_download_url"]?.ToString() ?? "";
        if (!hash.Success || url != files + tag.Value + "/" + File) throw new InvalidOperationException("The new version is not from the recorder's own releases");
        return new NewVersion(v, url, hash.Groups[1].Value);
    }

    public static async Task<NewVersion?> Look(Version mine, string page = Page, string files = Files, CancellationToken stop = default)
    {
        using var http = Client();
        return Read(await http.GetStringAsync(page, stop), mine, files);
    }

    /// <summary>Downloads the installer and checks its fingerprint. Returns where it is.</summary>
    public static async Task<string> Get(NewVersion v, string folder, Action<int> progress, CancellationToken stop = default)
    {
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, $"QuickSellCallRecorderSetup-{v.Version}.exe");
        foreach (var old in Directory.GetFiles(folder).Where(f => f != path)) System.IO.File.Delete(old);
        using var http = Client();
        http.Timeout = Timeout.InfiniteTimeSpan;
        await Setup.Get(http, v.Url, path, v.Hash, progress, stop);
        return path;
    }

    static HttpClient Client()
    {
        var h = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        h.DefaultRequestHeaders.UserAgent.ParseAdd("QuickSellCallRecorder");
        return h;
    }
}
