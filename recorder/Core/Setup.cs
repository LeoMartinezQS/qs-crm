using System.Diagnostics;
using System.Security.Cryptography;

namespace QuickSell.Recorder;

/// <summary>Downloads the transcript model once.</summary>
public static class Setup
{
    public const string VadFile = "silero_vad.onnx";
    const string Base = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/";
    const string Pack = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8";
    const string PackHash = "6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714", VadHash = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6";
    static readonly string[] Files = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", VadFile];

    public static bool HasModel(string folder) => Files.All(f => File.Exists(Path.Combine(folder, f)));

    public static async Task GetModel(string folder, Action<int> progress, CancellationToken stop = default)
    {
        if (HasModel(folder)) return;
        Directory.CreateDirectory(folder);
        var tmp = Path.Combine(folder, "download");
        Directory.CreateDirectory(tmp);
        using var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        await Get(http, Base + VadFile, Path.Combine(tmp, VadFile), VadHash, _ => { }, stop);
        var pack = Path.Combine(tmp, "model.tar.bz2");
        await Get(http, Base + Pack + ".tar.bz2", pack, PackHash, p => progress(Math.Min(95, p * 95 / 100)), stop);
        Log.Write("Unpacking the transcript model");
        /* Windows 10 and 11 come with tar. */
        var tar = OperatingSystem.IsWindows() ? Path.Combine(Environment.SystemDirectory, "tar.exe") : "tar";
        using (var p = Process.Start(new ProcessStartInfo(tar, ["-xjf", pack, "-C", tmp]) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true })!)
        {
            var err = await p.StandardError.ReadToEndAsync(stop);
            await p.WaitForExitAsync(stop);
            if (p.ExitCode != 0) throw new InvalidOperationException("Unpacking failed: " + err);
        }
        foreach (var f in Files) File.Move(Path.Combine(tmp, f == VadFile ? "" : Pack, f), Path.Combine(folder, f), true);
        Directory.Delete(tmp, true);
        progress(100);
        Log.Write("Transcript model is ready");
    }

    /// <summary>Goes on where it stopped when the internet drops.</summary>
    internal static async Task Get(HttpClient http, string url, string path, string hash, Action<int> progress, CancellationToken stop)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var have = File.Exists(path) ? new FileInfo(path).Length : 0;
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                if (have > 0) req.Headers.Range = new(have, null);
                using var res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, stop);
                if (res.StatusCode != System.Net.HttpStatusCode.RequestedRangeNotSatisfiable)
                {
                    res.EnsureSuccessStatusCode();
                    if (res.StatusCode != System.Net.HttpStatusCode.PartialContent) have = 0;
                    var total = have + (res.Content.Headers.ContentLength ?? 0);
                    await using var from = await res.Content.ReadAsStreamAsync(stop);
                    await using var to = new FileStream(path, have > 0 ? FileMode.Append : FileMode.Create);
                    var buf = new byte[1 << 17];
                    for (int n; (n = await from.ReadAsync(buf, stop)) > 0;)
                    {
                        await to.WriteAsync(buf.AsMemory(0, n), stop);
                        have += n;
                        if (total > 0) progress((int)(have * 100 / total));
                    }
                }
                await using (var f = File.OpenRead(path))
                    if (Convert.ToHexStringLower(await SHA256.HashDataAsync(f, stop)) == hash) return;
                File.Delete(path);
                throw new IOException("The downloaded file is damaged");
            }
            catch (Exception e) when (attempt < 6 && e is HttpRequestException or IOException && !stop.IsCancellationRequested)
            {
                Log.Write($"Download stopped ({e.Message}), trying again");
                await Task.Delay(TimeSpan.FromSeconds(5 * attempt), stop);
            }
        }
    }
}
