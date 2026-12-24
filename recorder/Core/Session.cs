namespace QuickSell.Recorder;

public enum Phase
{
    /// <summary>No call.</summary>
    Idle,
    /// <summary>A call started. Finding out who is on the phone.</summary>
    Looking,
    /// <summary>Not recording until the person says they agreed.</summary>
    Asking,
    Recording,
    /// <summary>Stopped or refused by hand. Nothing starts again until this call is over.</summary>
    Finished,
}

/// <summary>What the CRM knows about the call from Quo. Searching = the number is there and its homes are still being looked up.</summary>
public sealed record CrmCall(string QuoId, bool Live, bool Ended, DateTimeOffset At, string Phone, List<Lead> Leads, bool Searching = false);

/// <summary>
/// Decides when a recording starts and stops. No Windows code in here, so every rule can be tested.
/// Tick is called a few times a second.
/// </summary>
public sealed class Session
{
    public static readonly TimeSpan Settle = TimeSpan.FromSeconds(0.6);
    public static readonly TimeSpan LookFor = TimeSpan.FromSeconds(8);
    public static readonly TimeSpan Quiet = TimeSpan.FromSeconds(5);
    /// <summary>A muted or held call that the CRM says is still open.</summary>
    public static readonly TimeSpan QuietOnOpenCall = TimeSpan.FromMinutes(5);

    public Phase Phase { get; private set; } = Phase.Idle;
    public DateTimeOffset StartedAt { get; private set; }
    public string Why { get; private set; } = "";
    public string Phone { get; private set; } = "";
    public List<Lead> Leads { get; private set; } = new();
    public string ConsentGiven { get; private set; } = "";
    public bool ByHand { get; private set; }
    public CrmCall? Crm { get; private set; }

    public event Action? Changed;
    public event Action? StartRecording;
    /// <summary>The reason, for the log.</summary>
    public event Action<string>? StopRecording;
    /// <summary>The call ended and nothing was recorded.</summary>
    public event Action<string>? NotRecorded;

    /* endedSeen is this computer's own clock, so a small difference with the CRM's clock does not matter. */
    DateTimeOffset? micSince, lastBusy, endedSeen, tickedAt;

    /// <summary>The lead whose Call agent button was pressed in the CRM just before this call.</summary>
    public void Know(string phone, List<Lead> leads)
    {
        if (Phase is Phase.Idle) return;
        if (Phone == "") Phone = phone;
        if (Leads.Count != 1) Leads = leads;
        Changed?.Invoke();
    }

    public void Know(CrmCall call)
    {
        if (Phase is Phase.Idle) return;
        /* A call that ended before this one started is an old one. */
        if (call.At < StartedAt - TimeSpan.FromMinutes(1.5)) return;
        if (Crm != null && Crm.QuoId != call.QuoId && Crm.At > call.At) return;
        if (call.Ended && Crm?.QuoId != call.QuoId && call.At < StartedAt) return;
        if (Crm != null && Crm.QuoId != call.QuoId)
        {
            /* Another call. While this one is still going it is only somebody waiting in line. */
            if (Phase == Phase.Recording && tickedAt - lastBusy >= TimeSpan.FromSeconds(2)) { StopRecording?.Invoke("The next call started"); Reset(); }
            return;
        }
        Crm = call;
        if (Phone == "") Phone = call.Phone;
        if (Leads.Count == 0 && Consent.Digits(Phone) == Consent.Digits(call.Phone)) Leads = call.Leads;
        Changed?.Invoke();
    }

    public void Tick(DateTimeOffset now, bool mic, bool themTalking)
    {
        tickedAt = now;
        if (mic || themTalking) lastBusy = now;
        switch (Phase)
        {
            case Phase.Idle:
                if (!mic) { micSince = null; return; }
                micSince ??= now;
                if (now - micSince < Settle) return;
                Begin(now);
                Set(Phase.Looking);
                return;

            case Phase.Looking:
                if (!mic) { Drop("The microphone closed before the call was matched"); return; }
                var known = (Phone != "" || Leads.Count > 0) && Crm is not { Searching: true };
                if (!known && now - StartedAt < LookFor) return;
                Why = Consent.Why(Leads.Select(l => l.State), Phone) ?? (Crm is { Searching: true } ? "Still looking up the home. Ask first." : "");
                if (Why == "") Record(""); else Set(Phase.Asking);
                return;

            case Phase.Asking:
                /* The number can arrive late. When it shows that nobody has to be asked, the recording starts by itself. */
                if (Crm is not ({ Ended: true } or { Searching: true }) && (Phone != "" || Leads.Count > 0))
                {
                    Why = Consent.Why(Leads.Select(l => l.State), Phone) ?? "";
                    if (Why == "") { Record(""); return; }
                }
                if (CallOver(now, mic)) Drop("The call ended before they agreed");
                return;

            case Phase.Recording:
                if (ByHand && !mic && Crm is not { Ended: true }) return;
                if (mic) ByHand = false;
                if (CallOver(now, mic)) { StopRecording?.Invoke("The call ended"); Reset(); }
                return;

            case Phase.Finished:
                if (!mic && now - (lastBusy ?? now) >= TimeSpan.FromSeconds(1)) Reset();
                return;
        }
    }

    bool CallOver(DateTimeOffset now, bool mic)
    {
        var quiet = now - (lastBusy ?? now);
        if (Crm is { Ended: true }) return !mic || now - (endedSeen ??= now) >= Quiet;
        if (mic) return false;
        return quiet >= (Phase == Phase.Recording && Crm is { Live: true } ? QuietOnOpenCall : Quiet);
    }

    /// <summary>They said yes.</summary>
    public void Agreed() { if (Phase is Phase.Asking or Phase.Looking) Record("agreed"); }

    public void Told(bool yes)
    {
        if (ConsentGiven == "agreed") return;
        ConsentGiven = yes ? "told" : "";
    }

    /// <summary>Don't record this call.</summary>
    public void Refuse() { if (Phase is Phase.Asking or Phase.Looking) { NotRecorded?.Invoke("You chose not to record this call"); Set(Phase.Finished); } }

    public void StopByHand()
    {
        if (Phase != Phase.Recording) return;
        StopRecording?.Invoke("You pressed Stop");
        Set(Phase.Finished);
    }

    /// <summary>The Record now button. Works even when no call was noticed.</summary>
    public void RecordNow(DateTimeOffset now, bool mic)
    {
        if (Phase == Phase.Recording) return;
        if (Phase == Phase.Idle) Begin(now);
        ByHand = !mic;
        Record(ConsentGiven);
    }

    /// <summary>The recording could not go on (for example the microphone was unplugged).</summary>
    public void Failed() { if (Phase == Phase.Recording) Set(Phase.Finished); }

    void Begin(DateTimeOffset now)
    {
        StartedAt = now;
        lastBusy = now;
        Why = Phone = ConsentGiven = "";
        Leads = new();
        Crm = null;
        endedSeen = null;
        ByHand = false;
    }

    void Record(string consent) { ConsentGiven = consent; Set(Phase.Recording); StartRecording?.Invoke(); }
    void Drop(string why) { NotRecorded?.Invoke(why); Reset(); }
    void Reset() { micSince = null; Set(Phase.Idle); }
    void Set(Phase p) { Phase = p; Changed?.Invoke(); }
}
