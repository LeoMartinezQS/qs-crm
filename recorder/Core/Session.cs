namespace QuickSell.Recorder;

public enum Phase
{
    /// <summary>No call.</summary>
    Idle,
    Recording,
    /// <summary>Stopped by hand, or the call is over and the app still holds the microphone. Nothing starts again until it lets go.</summary>
    Finished,
}

/// <summary>What the CRM knows about the call from Quo. Searching = the number is there and its homes are still being looked up.</summary>
public sealed record CrmCall(string QuoId, bool Live, bool Ended, DateTimeOffset At, string Phone, List<Lead> Leads, bool Searching = false, List<string>? Others = null);

/// <summary>
/// Decides when a recording starts and stops. Every call starts by itself with your side only. Their side is added
/// as soon as it is known that nobody has to be asked, or when they said yes. No Windows code in here, so every rule can be tested.
/// Tick is called a few times a second.
/// </summary>
public sealed class Session
{
    public static readonly TimeSpan Settle = TimeSpan.FromSeconds(0.6);
    public static readonly TimeSpan LookFor = TimeSpan.FromSeconds(8);
    public static readonly TimeSpan Quiet = TimeSpan.FromSeconds(5);
    /// <summary>A muted or held call that the CRM says is still open.</summary>
    public static readonly TimeSpan QuietOnOpenCall = TimeSpan.FromMinutes(30);

    public Phase Phase { get; private set; } = Phase.Idle;
    public DateTimeOffset StartedAt { get; private set; }
    public string Why { get; private set; } = "";
    public string Phone { get; private set; } = "";
    public List<Lead> Leads { get; private set; } = new();
    /// <summary>"yourside" while only your side is recorded, then "agreed", "told" or "".</summary>
    public string ConsentGiven { get; private set; } = "";
    public bool OnlyYou => ConsentGiven == YourSide;
    public const string YourSide = "yourside";
    public bool ByHand { get; private set; }
    public CrmCall? Crm { get; private set; }

    public event Action? Changed;
    public event Action? StartRecording;
    /// <summary>The reason, for the log.</summary>
    public event Action<string>? StopRecording;
    /// <summary>From now on their side is recorded too.</summary>
    public event Action? AddThem;
    /// <summary>They changed their mind: from now on only your side again.</summary>
    public event Action? DropThem;
    /// <summary>True when they said yes on an earlier call.</summary>
    public Func<string, bool> AgreedBefore { get; init; } = _ => false;

    /* endedSeen is this computer's own clock, so a small difference with the CRM's clock does not matter. */
    DateTimeOffset? micSince, lastBusy, endedSeen, tickedAt;

    /* The number and its homes are known on this computer, so the CRM's slower answer is not waited for. */
    bool known;
    /* It was read from Quo's call card. When Quo itself says it is somebody else, Quo is right. */
    bool fromCard;

    /// <summary>The lead whose Call agent button was pressed in the CRM just before this call, or the number on Quo's call card.</summary>
    public void Know(string phone, List<Lead> leads, bool card = false)
    {
        if (Phase is Phase.Idle) return;
        known = true;
        if (Phone == "") (Phone, fromCard) = (phone, card);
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
            if (Phase == Phase.Finished && !call.Ended) { Reset(); return; }
            /* Another call. While this one is still going it is only somebody waiting in line. */
            if (Phase == Phase.Recording && tickedAt - lastBusy >= TimeSpan.FromSeconds(2)) { StopRecording?.Invoke("The next call started"); Reset(); }
            return;
        }
        Crm = call;
        if (fromCard && call.Phone != "" && Consent.Digits(call.Phone) != Consent.Digits(Phone) && call.Others?.Any(p => Consent.Digits(p) == Consent.Digits(Phone)) != true)
            (Phone, Leads, known, fromCard) = (call.Phone, call.Leads, false, false);
        if (Leads.Count == 0 && Phone != "" && Consent.Digits(Phone) == Consent.Digits(call.Phone)) Leads = call.Leads;
        if (Phase == Phase.Recording && !OnlyYou && ConsentGiven == "" && Phone != "" && Ask() is { } joined)
        {
            /* Somebody joined who has to be asked, or the CRM knows a home in such a state. */
            (ConsentGiven, Why) = (YourSide, joined);
            DropThem?.Invoke();
        }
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
                Start();
                return;

            case Phase.Recording:
                if (ByHand && !mic && Crm is not { Ended: true }) return;
                if (mic) ByHand = false;
                if (CallOver(now, mic))
                {
                    StopRecording?.Invoke("The call ended");
                    if (mic) Set(Phase.Finished); else Reset();
                }
                else if (OnlyYou) MayAdd(now);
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

    const string Looking = "Looking up the number.";
    /// <summary>Started with Record now. Only then is there a Stop button: a call that was noticed records until it ends.</summary>
    public bool ByButton { get; private set; }
    bool refused;
    /// <summary>They said no on this call.</summary>
    public bool No => refused;

    /// <summary>Their side starts by itself when the number or the home shows that nobody has to be asked. The number can arrive late.</summary>
    void MayAdd(DateTimeOffset now)
    {
        if (refused || Crm is { Ended: true }) return;
        if (Phone != "" && AgreedBefore(Phone)) { Add("agreed"); return; }
        if (Crm is { Searching: true } && !known || Phone == "" && Leads.Count == 0) { Why = now - StartedAt < LookFor ? Looking : "The number is not known."; return; }
        Why = Ask() ?? "";
        if (Why == "") Add("");
    }

    /// <summary>On a conference call everybody counts, not only the first number.</summary>
    string? Ask() => Consent.Why(Leads.Select(l => l.State), Phone)
        ?? Crm?.Others?.Where(p => Consent.Digits(p) != Consent.Digits(Phone) && !AgreedBefore(p)).Select(p => Consent.Why([], p)).FirstOrDefault(w => w != null);

    /// <summary>They said yes.</summary>
    public void Agreed() { if (Phase == Phase.Recording && OnlyYou) { refused = false; Add("agreed"); } }

    /// <summary>They said no after all.</summary>
    public void Refused()
    {
        if (Phase != Phase.Recording || OnlyYou) return;
        refused = true;
        ConsentGiven = YourSide;
        Why = "They do not want to be recorded.";
        DropThem?.Invoke();
        Changed?.Invoke();
    }

    public void Told(bool yes)
    {
        if (ConsentGiven is "agreed" or YourSide) return;
        ConsentGiven = yes ? "told" : "";
    }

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
        Begin(now);
        ByButton = true;
        ByHand = !mic;
        Start();
    }

    void Begin(DateTimeOffset now)
    {
        StartedAt = now;
        lastBusy = now;
        ByButton = refused = known = fromCard = false;
        Why = Looking;
        Phone = "";
        ConsentGiven = YourSide;
        Leads = new();
        Crm = null;
        endedSeen = null;
        ByHand = false;
    }

    void Start() { Set(Phase.Recording); StartRecording?.Invoke(); }
    void Add(string consent) { ConsentGiven = consent; Why = ""; AddThem?.Invoke(); Changed?.Invoke(); }
    void Reset() { micSince = null; Set(Phase.Idle); }
    void Set(Phase p) { Phase = p; Changed?.Invoke(); }
}
