using System.Text.Json;
using System.Text.Json.Nodes;

namespace QuickSell.Recorder;

/// <summary>What the CRM page can ask the recorder to do.</summary>
public sealed class Api(Store store, Pipeline pipeline, Api.IHost host)
{
    /// <summary>The Windows side.</summary>
    public interface IHost
    {
        object Status();
        void Pair(string api, string key);
        /// <summary>Call agent was pressed on a lead.</summary>
        void Expect(string phone, Lead lead);
        /// <summary>Makes Quo call this number now. Empty when it is on its way, else what is wrong.</summary>
        string Dial(string phone, Lead lead);
        /// <summary>The captions and seller facts of the call going on now.</summary>
        object Captions();
        void RecordNow();
        void StopNow();
        /// <summary>False during a call that was noticed: it records until it ends.</summary>
        bool MayStop { get; }
        void ShowFile(string path);
        void SetUpSummaries();
        /// <summary>Installs the new version as soon as no call is going on.</summary>
        void Update();
        /// <summary>True while this call is being recorded.</summary>
        bool Busy(string id);
    }

    public async Task<Reply> Handle(Request r)
    {
        var p = r.Path.Trim('/').Split('/');
        JsonNode? body = null;
        if (r.Body != "")
        {
            try { body = JsonNode.Parse(r.Body); }
            catch (JsonException) { return Reply.Bad(400, "Not readable"); }
        }
        string S(string k) => body?[k]?.ToString().Trim() ?? "";
        switch (r.Method, p[0], p.Length)
        {
            case ("GET", "status", 1): return Reply.Ok(host.Status());
            case ("GET", "calls", 1): return Reply.Ok(store.ListJson());
            case ("GET", "live", 1): return Reply.Ok(host.Captions());
            case ("POST", "pair", 1):
                if (!Crm.GoodApi(S("api")) || S("key") == "") return Reply.Bad(400, "That is not the CRM's address");
                host.Pair(S("api"), S("key"));
                return Reply.Ok(host.Status());
            case ("POST", "expect", 1):
                host.Expect(S("phone"), new Lead { Id = S("leadId"), Address = S("address"), City = S("city"), State = S("state"), Name = S("name") });
                return Reply.Ok(new { ok = true });
            case ("POST", "dial", 1):
                if (Consent.Digits(S("phone")).Length != 10) return Reply.Bad(400, "That is not a full US phone number.");
                return host.Dial(S("phone"), new Lead { Id = S("leadId"), Address = S("address"), City = S("city"), State = S("state"), Name = S("name") }) is { Length: > 0 } wrong ? Reply.Bad(409, wrong) : Reply.Ok(host.Status());
            case ("POST", "record", 1): host.RecordNow(); return Reply.Ok(host.Status());
            case ("POST", "stop", 1):
                if (!host.MayStop) return Reply.Bad(409, "A call records until it ends");
                host.StopNow(); return Reply.Ok(host.Status());
            case ("POST", "update", 1): host.Update(); return Reply.Ok(host.Status());
            case ("POST", "summaries", 1): host.SetUpSummaries(); return Reply.Ok(host.Status());
        }
        if (p[0] != "calls" || p.Length is < 2 or > 3 || store.Get(p[1]) is not { } c) return Reply.Bad(404, "That call is not on this computer");
        var id = c.Id;
        switch (r.Method, p.Length > 2 ? p[2] : "")
        {
            case ("GET", ""): return Reply.Ok(store.JsonOf(id)!);
            case ("GET", "audio"):
                return File.Exists(store.Both(id)) ? new Reply(200, "audio/wav", File: store.Both(id)) : Reply.Bad(404, "The recording is not ready yet");
            case ("GET", "peaks"):
                if (!File.Exists(store.Both(id))) return Reply.Bad(404, "The recording is not ready yet");
                return Reply.Ok(await Task.Run(() => new { you = Wav.Peaks(store.Both(id), 0, 240), them = Wav.Peaks(store.Both(id), 1, 240) }));
            case ("POST", ""):
                if (S("crm") is "added" or "deleted" or "waiting")
                    store.Update(id, x => { x.Crm = S("crm"); x.CrmPending = false; });
                else
                    store.Update(id, x =>
                    {
                        var o = body as JsonObject ?? new();
                        void Set(string k, Action<string> to, int max) { if (o.ContainsKey(k)) to(S(k) is { } v && v.Length > max ? v[..max] : S(k)); }
                        Set("address", v => x.Address = v, 200); Set("city", v => x.City = v, 80); Set("state", v => x.State = v, 20); Set("leadId", v => x.LeadId = v, 60);
                        Set("name", v => x.Name = v, 100); Set("phone", v => x.Phone = v, 40);
                        Set("who", v => x.Who = v is "agent" or "seller" ? v : "", 10);
                        Set("label", v => x.Label = v is "hot" or "followup" ? v : "", 10);
                        Set("summary", v => { x.Summary = v; x.Edited = true; }, 3000); Set("next", v => { x.Next = v; x.Edited = true; }, 500);
                        if (x.Status == "done" && x.Crm is "" or "waiting") x.CrmPending = x.Summary != "";
                    });
                return Reply.Ok(store.JsonOf(id)!);
            case ("POST", "retry"):
                if (!File.Exists(store.You(id))) return Reply.Bad(409, "There is no recording of this call");
                if (host.Busy(id) || c.Status is "transcript") return Reply.Bad(409, "This call is still being worked on");
                store.Update(id, x => { x.Error = ""; x.Status = x.Lines.Count > 0 ? "summary" : "transcript"; });
                pipeline.Add(id, c.Lines.Count > 0);
                return Reply.Ok(store.JsonOf(id)!);
            case ("POST", "show"): host.ShowFile(File.Exists(store.Both(id)) ? store.Both(id) : store.PathOf(id)); return Reply.Ok(new { ok = true });
            case ("POST", "delete"):
                if (host.Busy(id)) return Reply.Bad(409, "This call is still being recorded");
                store.Delete(id);
                Log.Write($"Call {id}: deleted by you");
                return Reply.Ok(new { ok = true });
        }
        return Reply.Bad(404, "Not found");
    }
}
