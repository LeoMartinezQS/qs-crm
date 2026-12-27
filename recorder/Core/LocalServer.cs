using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace QuickSell.Recorder;

public sealed record Request(string Method, string Path, Dictionary<string, string> Query, string Body);
public sealed record Reply(int Status, string Type, byte[]? Bytes = null, string? File = null)
{
    public static Reply Ok(string json) => new(200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
    public static Reply Ok(object o) => Ok(Json.To(o));
    public static Reply Bad(int status, string error) => new(status, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(Json.To(new { error })));
}

/// <summary>
/// Lets the CRM page in this computer's browser read the calls. It listens on 127.0.0.1 only, so nothing else on the
/// network can reach it, answers only pages from the CRM's own address, and needs the secret token on every request.
/// </summary>
public sealed class LocalServer(int port, string token, string[] origins, Func<Request, Task<Reply>> handle, Func<string>? crmKey = null)
{
    TcpListener? listener;

    /// <summary>What the CRM page sends to show that it is signed in to the same CRM. The key itself is not sent.</summary>
    public static string Proof(string key) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("qs-recorder:" + key)));
    public int Port { get; private set; } = port;

    public void Start(CancellationToken stop)
    {
        listener = new TcpListener(IPAddress.Loopback, Port);
        listener.Start();
        Port = ((IPEndPoint)listener.LocalEndpoint).Port;
        stop.Register(() => listener.Stop());
        _ = Task.Run(async () =>
        {
            while (!stop.IsCancellationRequested)
            {
                try { var c = await listener.AcceptTcpClientAsync(stop); _ = Task.Run(() => Serve(c, stop), stop); }
                catch (Exception e) when (e is SocketException or OperationCanceledException or ObjectDisposedException) { if (stop.IsCancellationRequested) return; }
            }
        }, stop);
    }

    readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTime> told = new();
    /// <summary>One line in the log, at most every ten minutes for the same thing. Never the token or what comes after the question mark.</summary>
    void Refused(string why, string[] first, string origin)
    {
        static string Plain(string x, int most) => new(x.Where(c => char.IsAsciiLetterOrDigit(c) || "/:.-_".Contains(c)).Take(most).ToArray());
        var line = $"A page was refused: {why} ({Plain(first[0], 8)} {Plain(first[1].Split('?')[0], 40)} from {(origin == "" ? "no page" : Plain(origin, 80))})";
        if (told.Count > 200 || told.TryGetValue(line, out var at) && DateTime.UtcNow - at < TimeSpan.FromMinutes(10)) return;
        told[line] = DateTime.UtcNow;
        Log.Write(line);
    }

    async Task Serve(TcpClient client, CancellationToken stop)
    {
        using var _ = client;
        try
        {
            var s = client.GetStream();
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(stop);
            limit.CancelAfter(TimeSpan.FromSeconds(15));
            var (head, rest) = await ReadHead(s, limit.Token);
            if (head == null) return;
            var rows = head.Split("\r\n");
            var first = rows[0].Split(' ');
            if (first.Length < 3) return;
            var h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in rows.Skip(1)) if (r.IndexOf(':') is > 0 and var i) h[r[..i].Trim()] = r[(i + 1)..].Trim();
            var origin = h.GetValueOrDefault("Origin", "");
            var known = origins.Contains(origin);
            var cors = known ? $"Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n" : "";

            /* A page that renames its own address to 127.0.0.1 still sends its own name as Host. */
            var host = h.GetValueOrDefault("Host", "");
            if (host != $"127.0.0.1:{Port}" && host != $"localhost:{Port}") { Refused("it was sent to another address", first, origin); await Send(s, Reply.Bad(403, "Wrong address"), "", null, false, stop); return; }
            if (origin != "" && !known) { Refused("this page may not use the recorder", first, origin); await Send(s, Reply.Bad(403, "This page may not use the recorder"), "", null, false, stop); return; }
            if (first[0] == "OPTIONS")
            {
                await Send(s, new Reply(204, "text/plain", []), cors + "Access-Control-Allow-Methods: GET, POST\r\nAccess-Control-Allow-Headers: X-Token, Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\nAccess-Control-Allow-Local-Network: true\r\nAccess-Control-Max-Age: 600\r\n", null, false, stop);
                return;
            }

            var u = first[1].Split('?', 2);
            var q = (u.Length > 1 ? u[1] : "").Split('&', StringSplitOptions.RemoveEmptyEntries).Select(p => p.Split('=', 2)).Where(p => p.Length == 2)
                .GroupBy(p => p[0]).ToDictionary(p => p.Key, p => Uri.UnescapeDataString(p.First()[1]));
            var given = h.GetValueOrDefault("X-Token") ?? q.GetValueOrDefault("t", "");
            /* A browser that never opened the CRM from the recorder gets the token here, when it is signed in to the same CRM. */
            if (first[0] == "GET" && u[0] == "/hello" && known && crmKey?.Invoke() is { Length: > 0 } key && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(Proof(key))))
            {
                await Send(s, Reply.Ok(new { token }), cors, null, false, stop);
                return;
            }
            if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(token)))
            {
                Refused(given == "" ? "it came without the recorder's token" : "its token is wrong", first, origin);
                await Send(s, Reply.Bad(401, "The CRM is not connected to the recorder yet"), cors, null, false, stop);
                return;
            }
            if (h.ContainsKey("Transfer-Encoding")) { await Send(s, Reply.Bad(411, "Send the length"), cors, null, false, stop); return; }
            var body = "";
            if (int.TryParse(h.GetValueOrDefault("Content-Length"), out var len) && len > 0)
            {
                if (len > 1_000_000) { await Send(s, Reply.Bad(413, "Too big"), cors, null, false, stop); return; }
                var b = new byte[len];
                var n = Math.Min(rest.Length, len);
                rest.AsSpan(0, n).CopyTo(b);
                await s.ReadExactlyAsync(b.AsMemory(n), limit.Token);
                body = Encoding.UTF8.GetString(b);
            }
            Reply reply;
            try { reply = await handle(new Request(first[0], u[0], q, body)); }
            catch (Exception e) { Log.Error("The CRM page asked the recorder for something that failed", e); reply = Reply.Bad(500, "The recorder had a problem. Look in its log."); }
            await Send(s, reply, cors, h.GetValueOrDefault("Range"), first[0] == "HEAD", stop);
        }
        catch (Exception e) when (e is IOException or SocketException or OperationCanceledException) { }
        catch (Exception e) { Log.Write("Local page error: " + e.Message); }
    }

    static async Task<(string?, byte[])> ReadHead(NetworkStream s, CancellationToken stop)
    {
        var buf = new byte[32768];
        for (var n = 0; n < buf.Length;)
        {
            var r = await s.ReadAsync(buf.AsMemory(n), stop);
            if (r == 0) return (null, []);
            n += r;
            var end = buf.AsSpan(0, n).IndexOf("\r\n\r\n"u8);
            if (end >= 0) return (Encoding.ASCII.GetString(buf, 0, end), buf[(end + 4)..n]);
        }
        return (null, []);
    }

    /// <summary>Sends sound in pieces when the player asks for a part, so jumping to a line works at once.</summary>
    static async Task Send(NetworkStream s, Reply r, string headers, string? range, bool headOnly, CancellationToken stop)
    {
        await using Stream body = r.File != null ? new FileStream(r.File, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete) : new MemoryStream(r.Bytes ?? []);
        long from = 0, to = body.Length - 1;
        var status = r.Status;
        if (r.File != null && range?.StartsWith("bytes=") == true)
        {
            var p = range[6..].Split(',')[0].Split('-');
            if (p.Length == 2)
            {
                var hasFrom = long.TryParse(p[0], out var a);
                var hasTo = long.TryParse(p[1], out var b);
                if (hasFrom) { from = a; if (hasTo) to = Math.Min(b, to); }
                else if (hasTo) from = Math.Max(0, body.Length - b);
                status = from <= to ? 206 : 416;
            }
        }
        if (status == 416) { from = 0; to = -1; }
        var name = status switch { 200 => "OK", 204 => "No Content", 206 => "Partial Content", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 416 => "Range Not Satisfiable", _ => "Error" };
        var head = $"HTTP/1.1 {status} {name}\r\nContent-Type: {r.Type}\r\nContent-Length: {to - from + 1}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n{headers}"
            + (r.File != null ? "Accept-Ranges: bytes\r\n" : "") + (status == 206 ? $"Content-Range: bytes {from}-{to}/{body.Length}\r\n" : "") + "\r\n";
        await s.WriteAsync(Encoding.ASCII.GetBytes(head), stop);
        if (headOnly) return;
        body.Seek(from, SeekOrigin.Begin);
        var buf = new byte[1 << 16];
        for (var left = to - from + 1; left > 0;)
        {
            var n = await body.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, left)), stop);
            if (n == 0) break;
            await s.WriteAsync(buf.AsMemory(0, n), stop);
            left -= n;
        }
    }
}
