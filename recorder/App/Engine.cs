using System.Diagnostics;

namespace QuickSell.Recorder.App;

/// <summary>Watches for calls, records them and hands them on. Everything here runs on one thread of its own.</summary>
sealed class Engine : Api.IHost, IDisposable
{
    public readonly Store Store = new(Config.Calls);
    public readonly Pipeline Pipeline;
    readonly Crm crm = new(() => (Config.S.Api, Config.Key));
    readonly Session session = new() { };
    readonly CancellationTokenSource quit = new();
    readonly Queue<Action> asks = new();
    readonly Thread thread;
    LocalServer? server;
    Recording? rec;
    MicUse? call;
    string address = "", browserAsked = "";
    /* The call being recorded. It keeps its place in the log also when the sound cannot be opened. */
    string open = "";
    DateTime retryAt;
    readonly DateTimeOffset running = DateTimeOffset.Now;
    volatile bool logSoon = true;
    (string Phone, Lead Lead, DateTime At)? expected;
    bool? summaries;
    volatile string summarySetup = "";

    /// <summary>What the small window shows.</summary>
    public sealed record View(Phase Phase, string App, string Phone, string Why, string Address, List<Lead> Leads, bool Told, bool OnlyYou, bool ByButton, bool Agreed, double Seconds, float You, float Them, string Warning, string Id);
    public volatile View Now = new(Phase.Idle, "", "", "", "", new(), false, false, false, false, 0, 0, 0, "", "");
    public Live? Live => rec?.Live;
    public float[] YouWave(int n, out float part) { part = 0; return rec?.YouWave(n, out part) ?? new float[n]; }
    public float[] ThemWave(int n, out float part) { part = 0; return rec?.ThemWave(n, out part) ?? new float[n]; }
    volatile string liveText = "Captions start with the next call. The small speech model is still being downloaded.";
    /// <summary>Why there are no captions.</summary>
    public string LiveText => liveText;
    /// <summary>The id and length of a call that was just saved.</summary>
    public event Action<string, double>? Saved;
    /// <summary>Something the person should read, not an error.</summary>
    public event Action<string>? Tell;

    public Engine()
    {
        session.AgreedBefore = SaidYes;
        Pipeline = new Pipeline(Store, crm, () => new Summarizer(Config.S.Model), Config.Models) { Rest = Config.Testing ? TimeSpan.Zero : TimeSpan.FromMinutes(3) };
        session.StartRecording += Begin;
        session.StopRecording += End;
        session.AddThem += () => { rec?.AddThem(); Store.Update(open, x => { x.Consent = session.ConsentGiven; if (x.ThemFrom < 0) x.ThemFrom = rec?.Seconds ?? 0; }); Log.Write("Their side is recorded too"); };
        session.DropThem += () => { rec?.DropThem(); Store.Update(open, x => x.Consent = Session.YourSide); if (session.No) Forget(session.Phone); Log.Write("Only your side is recorded from here. " + session.Why); };
        thread = new Thread(Loop) { IsBackground = true, Name = "calls", Priority = ThreadPriority.AboveNormal };
        thread.SetApartmentState(ApartmentState.MTA);
    }

    public void Start()
    {
        Pipeline.Resume();
        _ = Task.Run(() => Pipeline.Run(quit.Token));
        server = new LocalServer(Config.S.Port, Config.S.Token, Config.Origins, new Api(Store, Pipeline, this).Handle, () => Config.Key);
        try { server.Start(quit.Token); }
        catch (System.Net.Sockets.SocketException e) { Log.Error("The CRM cannot read the recordings because another program is in the way. Restart the computer", e); }
        _ = Task.Run(AskCrm);
        _ = Task.Run(KeepBook);
        _ = Task.Run(KeepNames);
        _ = Task.Run(ReadNumber);
        _ = Task.Run(WatchSummaries);
        _ = Task.Run(KeepLog);
        _ = Task.Run(WatchUpdates);
        _ = Task.Run(GetLive);
        thread.Start();
    }

    /// <summary>Runs something on the call thread, so a button and a stopping call never meet.</summary>
    void Do(Action a) { lock (asks) asks.Enqueue(a); }

    void Loop()
    {
        MicWatch? watch = null;
        while (!quit.IsCancellationRequested)
        {
            var clock = Stopwatch.StartNew();
            try
            {
                watch ??= new MicWatch();
                var uses = watch.Poll();
                if (clock.Elapsed.TotalSeconds > 2) Log.Write($"Windows took {clock.Elapsed.TotalSeconds:0.0} seconds to say who uses the microphone");
                if (session.Phase == Phase.Idle) call = uses.FirstOrDefault(u => u.App != null);
                /* While a call runs, only the same app keeps it going. */
                var mic = call == null ? session.Phase == Phase.Idle ? null : uses.FirstOrDefault(u => u.App != null) : uses.FirstOrDefault(u => u.App?.Name == call.App?.Name);
                if (session.Phase != Phase.Idle && call == null && mic != null) call = mic;
                AskAboutBrowser(uses);
                while (true)
                {
                    Action? a;
                    lock (asks) if (!asks.TryDequeue(out a)) break;
                    a();
                }
                var before = session.Phase;
                session.Tick(DateTimeOffset.Now, mic != null, rec?.ThemTalking == true);
                if (before == Phase.Idle && session.Phase == Phase.Recording) Noticed();
                Pipeline.Call(session.Phase != Phase.Idle);
                if (session.Phase == Phase.Recording && rec == null && DateTime.UtcNow > retryAt) Begin();
                rec?.Look(mic?.DeviceId).GetAwaiter().GetResult();
                Show();
            }
            catch (Exception e)
            {
                Log.Error("Listening for calls had a problem and is starting again", e);
                watch?.Dispose();
                watch = null;
                quit.Token.WaitHandle.WaitOne(3000);
            }
            quit.Token.WaitHandle.WaitOne(Math.Max(20, 200 - (int)clock.ElapsedMilliseconds));
        }
        watch?.Dispose();
    }

    void Noticed()
    {
        address = "";
        Log.Write($"{call?.App?.Name} call noticed");
        if (expected is { } x && DateTime.UtcNow - x.At < TimeSpan.FromSeconds(90)) session.Know(x.Phone, [x.Lead]);
        expected = null;
    }

    void AskAboutBrowser(List<MicUse> uses)
    {
        var b = uses.FirstOrDefault(u => u.Browser && u.App == null)?.Exe ?? "";
        if (b != "" && b != browserAsked && session.Phase == Phase.Idle) Tell?.Invoke("Your browser opened the microphone. If this is a call you want to record, press Record now.");
        browserAsked = b;
    }

    void Show()
    {
        if (address == "" && session.Leads.Count == 1) address = session.Leads[0].Full;
        Now = new View(session.Phase, call?.App?.Name ?? "", session.Phone, session.Why, address, session.Leads, session.ConsentGiven is "agreed" or "told", session.OnlyYou, session.ByButton, session.ConsentGiven == "agreed", rec?.Seconds ?? 0, rec?.YouLevel ?? 0, rec?.ThemLevel ?? 0, rec?.Warning ?? "", rec?.Id ?? "");
    }

    void Begin()
    {
        var first = open == "";
        try
        {
            var c = first ? Store.New(call?.App?.Name ?? "") : Store.Get(open)!;
            open = c.Id;
            rec = Recording.Start(Store, c.Id, call?.Root ?? 0, call?.DeviceId ?? "").GetAwaiter().GetResult();
            if (!session.OnlyYou) { rec.AddThem(); Store.Update(c.Id, x => x.ThemFrom = 0); }
            var late = (DateTimeOffset.Now - session.StartedAt).TotalSeconds;
            Store.Update(c.Id, x =>
            {
                (x.Status, x.Error, x.WholePc, x.Consent) = ("recording", "", rec.WholePc, session.ConsentGiven);
                if (!first) x.Note = $"The first {late:0} seconds are missing, because the microphone could not be opened.";
            });
            Log.Write(first ? $"Recording started ({c.Id})" : $"Recording started after {late:0} seconds ({c.Id})");
        }
        catch (Exception e)
        {
            /* Tried again every 3 seconds for as long as the call goes on. The call stays in the log with the reason. */
            rec = null;
            retryAt = DateTime.UtcNow.AddSeconds(3);
            Store.Update(open, x => (x.Status, x.Error) = ("failed", "The microphone or the sound could not be opened. Windows said: " + e.Message));
            if (first) Log.Error("This call is not being recorded yet, trying again every 3 seconds. Check that a microphone is connected and allowed in Windows Settings, Privacy, Microphone", e);
        }
    }

    void End(string why)
    {
        var r = rec;
        var id = open;
        rec = null;
        open = "";
        logSoon = true;
        if (id == "") return;
        var seconds = r?.Seconds ?? (DateTimeOffset.Now - session.StartedAt).TotalSeconds;
        r?.Dispose();
        if (r?.Live is { } live) try { File.WriteAllText(Store.PathOf(id, "live.json"), Json.To(live.Lines())); } catch (IOException e) { Log.Write("The live captions were not kept: " + e.Message); }
        var mine = Config.S.MyNumbers.Select(Consent.Digits).ToHashSet();
        var phone = mine.Contains(Consent.Digits(session.Phone)) ? "" : session.Phone;
        var before = address == "" ? Store.CalledAbout(phone, session.StartedAt, session.Leads) : null;
        var c = Store.Update(id, x =>
        {
            x.Seconds = seconds;
            x.QuoId = session.Crm?.QuoId ?? "";
            x.EndTold = session.Crm is { Ended: true };
            x.Phone = phone;
            x.Consent = session.ConsentGiven;
            x.Leads = session.Leads;
            /* The address box decides. Text that is not one of the leads stays as typed. */
            var lead = session.Leads.FirstOrDefault(l => l.Full == address) ?? (address == "" && session.Leads.Count == 1 ? session.Leads[0] : null) ?? before;
            if (lead != null) 
            {
                (x.LeadId, x.Address, x.City, x.State, x.Name) = (lead.Id, lead.Address, lead.City, lead.State, lead.Name);
                /* The number on a lead is the listing agent's. */
                if (lead.Name != "") x.Who = "agent";
            }
            else x.Address = address;
            if (r != null) x.Status = "transcript";
        })!;
        if (session.ConsentGiven == "agreed" && phone != "" && !SaidYes(phone)) { Config.S.Agreed[Consent.Digits(phone)] = DateTimeOffset.Now; Config.Save(); }
        if (r == null) { Log.Write($"Call {id} was not recorded. {c.Error}"); return; }
        Log.Write($"Recording saved ({c.Id}), {c.Seconds:0} seconds. {why}{(c.EndTold ? ", Quo said so" : "")}");
        Pipeline.Add(c.Id);
        Saved?.Invoke(c.Id, c.Seconds);
    }

    /// <summary>The small model for live captions, about 57 MB, once.</summary>
    async Task GetLive()
    {
        while (!quit.IsCancellationRequested && !Setup.HasLive(Config.Models))
            try { await Setup.GetLive(Config.Models, _ => { }, quit.Token); }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                Log.Write("The model for live captions could not be downloaded, trying again in 5 minutes: " + e.Message);
                try { await Task.Delay(TimeSpan.FromMinutes(5), quit.Token); } catch (OperationCanceledException) { return; }
            }
        try { QuickSell.Recorder.Live.Warm(Setup.Live(Config.Models)); } catch (Exception e) { Log.Error("The live captions could not be prepared", e); }
        while (!quit.IsCancellationRequested && !Setup.HasFix(Config.Models))
            try { await Setup.GetFix(Config.Models, quit.Token); }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                Log.Write("The model that corrects the live captions could not be downloaded, trying again in 5 minutes: " + e.Message);
                try { await Task.Delay(TimeSpan.FromMinutes(5), quit.Token); } catch (OperationCanceledException) { return; }
            }
        try { QuickSell.Recorder.Live.WarmFix(Setup.Fix(Config.Models)); } catch (Exception e) { Log.Error("The live captions cannot be corrected", e); }
    }

    public object Captions()
    {
        var lines = Live?.Lines() ?? [];
        return new { lines, seller = Seller.Read(lines) };
    }

    int dialing;
    /// <summary>What the call button did: "" (nothing yet), "dialing", "calling" or what went wrong.</summary>
    volatile string dial = "";

    /// <summary>Call agent was pressed in the CRM. One press is one call.</summary>
    public string Dial(string phone, Lead lead)
    {
        if (Now.Phase == Phase.Recording) return "You are already on a call.";
        if (Interlocked.Exchange(ref dialing, 1) == 1) return "Quo is already calling.";
        dial = "dialing";
        var press = DateTimeOffset.Now;
        Expect(phone, lead);
        _ = Task.Run(async () =>
        {
            try
            {
                var wrong = QuoWindow.Dial(phone);
                dial = wrong == "" ? "calling" : wrong;
                Log.Write(wrong == "" ? "Called from the CRM" : "Call from the CRM: " + wrong);
                if (wrong == "") _ = Task.Run(() => Started(press));
            }
            catch (Exception e) { dial = "Quo could not be opened. Call from Quo itself."; Log.Error("Quo could not be told to call", e); }
            finally { await Task.Delay(3000); dialing = 0; }
        });
        return "";
    }

    public const string NotStarted = "Quo did not start the call. Look at Quo, or call from there.";
    /// <summary>Quo can take the press and still not call: it lets go of the microphone at once and says nothing outside its own window.</summary>
    async Task Started(DateTimeOffset press)
    {
        for (var t = Stopwatch.StartNew(); t.Elapsed.TotalSeconds < 8; await Task.Delay(200, quit.Token))
            if (session.Phase != Phase.Idle || session.StartedAt > press) return;
        /* He pressed Call again. */
        if (dial != "calling") return;
        dial = NotStarted;
        Log.Write("Quo did not start the call that was pressed in the CRM");
        Tell?.Invoke(NotStarted);
    }

    /// <summary>While a call is open, asks the CRM who it is with.</summary>
    async Task AskCrm()
    {
        var said = false;
        while (!quit.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(session.Phase == Phase.Idle ? 250 : 1500, quit.Token);
                if (session.Phase == Phase.Idle) { said = false; continue; }
                if (!crm.Linked) continue;
                if (await crm.Now() is { } c) Do(() =>
                {
                    var unknown = session.Phone == "";
                    session.Know(c);
                    if (unknown && session.Phone != "" && session.Phase == Phase.Recording) Log.Write("The number came from the CRM");
                });
            }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                if (!said) Log.Write("The CRM did not say who this call is with: " + e.Message);
                said = true;
            }
        }
    }

    /* Which numbers are on which homes. In memory only. */
    volatile Dictionary<string, List<Lead>>? book;
    volatile Dictionary<string, string> names = new();
    readonly SemaphoreSlim namesSoon = new(0);

    async Task KeepBook()
    {
        /* Without internet the lists from last time still say who may be recorded. */
        if (Config.TestBook == null && Config.Kept<Dictionary<string, List<Lead>>>("numbers") is { Count: > 0 } last) { book = last; Log.Write($"{last.Count} phone numbers from last time, until the CRM answers"); }
        while (!quit.IsCancellationRequested)
        {
            /* A lead that is newer than this list is still caught: the CRM's own answer comes a few seconds into the call. */
            var wait = TimeSpan.FromHours(3);
            try
            {
                if (Config.TestBook is { } t) { book = Json.From<Dictionary<string, List<Lead>>>(t); Config.Keep("numbers", book!); }
                else if (crm.Linked) { if (book == null) Log.Write("Reading the CRM's phone numbers"); var now = await crm.Book(); book = now; Log.Write($"{now.Count} phone numbers from the CRM"); if (now.Count > 0) Config.Keep("numbers", now); }
                else wait = TimeSpan.FromSeconds(10);
            }
            catch (Exception e) when (!quit.IsCancellationRequested) { wait = TimeSpan.FromMinutes(20); if (book == null) Log.Write("The CRM's phone numbers could not be read, trying again in 20 minutes: " + e.Message); }
            try { await Task.Delay(wait, quit.Token); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>The contacts in Quo, only in memory. Read again every 20 minutes, and after a call whose name was not in it.</summary>
    async Task KeepNames()
    {
        var told = false;
        if (Config.TestNames == null && Config.Kept<Dictionary<string, string>>("names") is { } last) names = last;
        while (!quit.IsCancellationRequested)
        {
            var wait = TimeSpan.FromMinutes(20);
            try
            {
                if (Config.TestNames is { } t) { names = CardName.Index(Json.From<Dictionary<string, List<string>>>(t)!); Config.Keep("names", names); }
                else if (crm.Linked)
                {
                    var all = CardName.Index(await crm.Names());
                    if (all.Count != names.Count) Log.Write($"{all.Count} contact names from Quo, {all.Values.Count(p => p != "")} with one US number");
                    names = all;
                    if (all.Count > 0) Config.Keep("names", all);
                    told = false;
                }
                else wait = TimeSpan.FromSeconds(10);
            }
            catch (Exception e) when (!quit.IsCancellationRequested) { if (!told) Log.Write("Quo's contact names could not be read, trying again every 20 minutes: " + e.Message); told = true; }
            try { await namesSoon.WaitAsync(wait, quit.Token); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>
    /// The CRM needs 7 to 9 seconds to hear from Quo who a call is with. Quo's call card shows the number or the contact's name right away, and the homes on that
    /// number are already here, so it is known in about a second whether the other side may be recorded too. Without the homes the CRM decides.
    /// </summary>
    async Task ReadNumber()
    {
        var missed = "";
        while (!quit.IsCancellationRequested)
            try
            {
                await Task.Delay(300, quit.Token);
                if (session.Phase != Phase.Recording || session.Phone != "" || call?.App?.Name != "Quo" || book is not { } b || DateTimeOffset.Now - session.StartedAt > TimeSpan.FromSeconds(30)) continue;
                var id = Now.Id;
                var look = Stopwatch.StartNew();
                var on = QuoWindow.Number(Config.S.MyNumbers.Select(Consent.Digits).ToHashSet(), names);
                if (look.Elapsed.TotalSeconds > 2) Log.Write($"Quo took {look.Elapsed.TotalSeconds:0.0} seconds to show its call card");
                if (on.Phone == "")
                {
                    if (missed == id || DateTimeOffset.Now - session.StartedAt < TimeSpan.FromSeconds(3)) continue;
                    missed = id;
                    Log.Write($"Quo's call card does not say who this is yet, waiting for the CRM too ({on.Why})");
                    if (on.Card && on.Named && namesSoon.CurrentCount == 0) namesSoon.Release();
                    continue;
                }
                Do(() =>
                {
                    if (session.Phase != Phase.Recording || session.Phone != "" || Now.Id != id) return;
                    Log.Write(on.Named ? "The number was found by the name on Quo's call card" : "The number was read from Quo's call card");
                    session.Know("+1" + on.Phone, b.GetValueOrDefault(on.Phone) ?? new(), card: true);
                });
            }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { return; }
            /* One bad look at Quo must not end this for all later calls. */
            catch (Exception e) { if (missed != "!") Log.Error("Quo's call card could not be read. The CRM says who it is", e); missed = "!"; }
    }

    /// <summary>Compares with Quo's own call list after every call and every 10 minutes.</summary>
    async Task KeepLog()
    {
        if (Config.S.LogSince == default) { Config.S.LogSince = running; Config.Save(); }
        var told = false;
        for (var next = DateTime.UtcNow; !quit.IsCancellationRequested;)
        {
            try
            {
                await Task.Delay(5000, quit.Token);
                if (logSoon) { logSoon = false; next = DateTime.UtcNow.AddSeconds(75); }
                if (DateTime.UtcNow < next || session.Phase != Phase.Idle || !crm.Linked) continue;
                next = DateTime.UtcNow.AddMinutes(10);
                var week = DateTimeOffset.Now.AddDays(-7);
                var quo = await crm.Log(Config.S.LogSince > week ? Config.S.LogSince : week);
                var lost = CallLog.Match(Store, quo, running, DateTimeOffset.Now);
                var never = CallLog.NeverPlaced(Store, quo, DateTimeOffset.Now);
                if (never > 0) { Log.Write($"Quo's own list of {quo.Count} calls does not have {never} of the recorded ones"); Tell?.Invoke(CallLog.Never); }
                if (lost.Count > 0) Tell?.Invoke(lost.Count == 1 ? "One Quo call has no recording. See Calls in the CRM." : $"{lost.Count} Quo calls have no recording. See Calls in the CRM.");
                told = false;
            }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                if (!told) Log.Write("Quo's call list could not be read, trying again later: " + e.Message);
                told = true;
            }
        }
    }

    public static readonly Version Mine = Version.Parse(typeof(Engine).Assembly.GetName().Version!.ToString(3));
    /// <summary>The new version, or null.</summary>
    public NewVersion? Newer { get; private set; }
    /// <summary>What the update is doing now. Empty when nothing.</summary>
    public string UpdateText { get; private set; } = "";
    /// <summary>The installer waits for this program to close.</summary>
    public event Action? CloseNow;
    /// <summary>True while something has to be finished before an update may close the program.</summary>
    public Func<bool> Hold = () => false;

    async Task WatchUpdates()
    {
        while (!quit.IsCancellationRequested)
        {
            await LookForUpdate();
            if (Newer is { } n && Config.S.Tried != n.Version.ToString()) Update(true);
            try { await Task.Delay(TimeSpan.FromHours(1), quit.Token); } catch (OperationCanceledException) { return; }
        }
    }

    /// <returns>False when GitHub could not be asked.</returns>
    public async Task<bool> LookForUpdate()
    {
        try
        {
            var n = await Updates.Look(Mine, Config.UpdatePage, Config.UpdateFiles, quit.Token);
            if (n != null && n.Version != Newer?.Version) { Log.Write($"Version {n.Version} is out"); if (Config.S.Tried == n.Version.ToString()) Tell?.Invoke($"A new version of the call recorder is ready ({n.Version}). Press Update in its settings."); }
            Newer = n;
            return true;
        }
        catch (OperationCanceledException) when (quit.IsCancellationRequested) { return true; }
        catch (Exception e) { Log.Write("Could not look for a new version: " + e.Message); return false; }
    }

    int updating;
    /// <summary>The Update button was pressed: do not wait for a quiet moment, only for the end of a call.</summary>
    volatile bool hurry;
    public void Update() => Update(false);

    /// <summary>By itself it says nothing until it starts, so the button keeps working.</summary>
    void Update(bool byItself)
    {
        if (Newer is not { } n) return;
        if (!byItself) { hurry = true; if (UpdateText == "") UpdateText = "Getting the new version ready"; }
        if (Interlocked.Exchange(ref updating, 1) == 1) return;
        _ = Task.Run(async () =>
        {
            try
            {
                var file = await Updates.Get(n, Path.Combine(Config.Folder, "update"), p => { if (hurry) UpdateText = $"Downloading the new version, {p}%"; }, quit.Token);
                Updater.Keep();
                var quiet = System.Diagnostics.Stopwatch.StartNew();
                for (var gone = false; !gone; )
                {
                    if (hurry) UpdateText = "The new version is installed right after this call";
                    var asked = new TaskCompletionSource<bool>();
                    /* On the call thread, so no call can start in between. */
                    Do(() =>
                    {
                        try
                        {
                            var free = session.Phase == Phase.Idle && call == null && dialing == 0 && !Hold();
                            if (!free || Pipeline.Working) quiet.Restart();
                            free = free && (hurry || quiet.Elapsed > Config.UpdateQuiet);
                            if (free)
                            {
                                Config.S.Tried = n.Version.ToString();
                                Config.Save();
                                Log.Write($"Updating from {Mine} to {n.Version}{(hurry ? "" : ", by itself")}");
                                Updater.HandOver(file);
                            }
                            asked.SetResult(free);
                        }
                        catch (Exception e) { asked.SetException(e); }
                    });
                    gone = await asked.Task;
                    if (!gone) await Task.Delay(2000, quit.Token);
                }
                UpdateText = "Installing the new version. The recorder opens again by itself";
                CloseNow?.Invoke();
            }
            catch (OperationCanceledException) when (quit.IsCancellationRequested) { }
            catch (Exception e)
            {
                var asked = hurry;
                (hurry, UpdateText, updating) = (false, "", 0);
                if (asked) Log.Error("The update did not work. The version you have goes on working. Try again later", e);
                else Log.Write("The update did not work, the next try is in an hour: " + e.Message);
            }
        });
    }

    bool SaidYes(string phone) => Config.S.Agreed.TryGetValue(Consent.Digits(phone), out var at) && Store.YesCounts(phone, at);
    static void Forget(string phone) { if (Config.S.Agreed.Remove(Consent.Digits(phone))) Config.Save(); }

    async Task WatchSummaries()
    {
        while (!quit.IsCancellationRequested)
        {
            Ollama.Behind();
            if (summarySetup == "")
            {
                var was = summaries;
                summaries = await new Summarizer(Config.S.Model).Ready();
                if (summaries == null && Ollama.Exe is { } exe) { Ollama.Start(exe); }
                if (summaries == true && was != true) foreach (var c in Store.All().Where(c => c.Status == "summary")) Pipeline.Add(c.Id, true);
            }
            try { await Task.Delay(TimeSpan.FromSeconds(summaries == true ? 60 : 15), quit.Token); } catch (OperationCanceledException) { return; }
        }
    }

    /* Buttons */
    public void Agreed() => Do(() => { if (session.OnlyYou) Log.Write("They said yes was pressed"); session.Agreed(); });
    public void Told(bool yes) => Do(() => session.Told(yes));
    public void SetAddress(string a) => Do(() => address = a);
    public void Refused() => Do(session.Refused);
    public bool MayStop => Now.ByButton;
    public void StopNow() => Do(() => { if (session.ByButton) session.StopByHand(); });
    public void RecordNow() => Do(() => { if (session.Phase != Phase.Recording) address = ""; session.RecordNow(DateTimeOffset.Now, call != null); });
    public bool IsRecording => rec != null;
    public bool Busy(string id) => rec?.Id == id;
    public void Pair(string api, string key) => Config.Link(api, key);
    public void Expect(string phone, Lead lead) => Do(() =>
    {
        expected = (phone, lead, DateTime.UtcNow);
        if (session.Phase != Phase.Idle && session.Phone == "") session.Know(phone, [lead]);
    });
    public void ShowFile(string path) => Process.Start(new ProcessStartInfo("explorer.exe", File.Exists(path) ? $"/select,\"{path}\"" : $"\"{path}\"") { UseShellExecute = true });

    public string Summaries => summarySetup != "" ? "setup" : summaries == true ? "ready" : summaries == false ? "model" : "missing";
    public string SetupText => summarySetup != "" && Pipeline.SetupText == "" ? summarySetup : Pipeline.SetupText;
    public bool Linked => crm.Linked;

    public void SetUpSummaries()
    {
        if (summarySetup != "") return;
        summarySetup = "Setting up the summaries";
        _ = Task.Run(async () =>
        {
            try
            {
                await Ollama.Install(t => summarySetup = t, new Summarizer(Config.S.Model), quit.Token);
                await Pipeline.SetUpSummaries(quit.Token);
                summaries = true;
                Log.Write("Summaries are ready");
            }
            catch (OperationCanceledException) { }
            catch (Exception e) { Log.Error("The summaries could not be set up. Check the internet and press the button again. Recordings and transcripts still work", e); }
            finally { summarySetup = ""; }
        });
    }

    public object Status() => new
    {
        app = "QuickSell Call Recorder", version = typeof(Engine).Assembly.GetName().Version!.ToString(3), linked = Linked, transcripts = Pipeline.ModelReady, summaries = Summaries, setup = SetupText,
        phase = Now.Phase.ToString().ToLowerInvariant(), call = Now.App, callId = Now.Id, seconds = (int)Now.Seconds, warning = Now.Warning, why = Now.Why, onlyYou = Now.OnlyYou, phone = Now.Phone, mayStop = MayStop, update = Newer?.Version.ToString() ?? "", updating = UpdateText, dial, canDial = true, starts = Config.StartsByLink, captions = Setup.HasLive(Config.Models),
    };

    public void Dispose()
    {
        /* Saves a running recording first. */
        using var done = new ManualResetEventSlim();
        Do(() => { session.StopByHand(); done.Set(); });
        if (thread.IsAlive) done.Wait(4000);
        quit.Cancel();
    }
}
