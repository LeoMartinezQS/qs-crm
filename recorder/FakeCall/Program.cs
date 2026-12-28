// Quo.exe call <wav> <seconds> [seconds until the microphone closes]
//   starts a helper like the real app does; the helper opens the microphone and plays the other person
// Quo.exe play <wav> <seconds>      only plays
// Quo.exe mic <seconds>             only opens the microphone
// Quo.exe /VERYSILENT               a bad new version: it breaks the program named in QS_BREAK
// Quo.exe page <seconds>            another program on the whole screen, half white and half dark
// Quo.exe app <seconds>             a Quo that is open: a link that comes later goes to this window, which then comes to the front, like the real one
// Quo.exe link <wav> <seconds> <openphone link> [now] [contact's name] [inside]   a window like Quo's: the link only fills in the number, its Call button calls
using System.Diagnostics;
using NAudio.CoreAudioApi;
using NAudio.Wave;

double N(int i, double d) => args.Length > i ? double.Parse(args[i], System.Globalization.CultureInfo.InvariantCulture) : d;
using var devices = new MMDeviceEnumerator();
WasapiRecorder Mic()
{
    var r = new WasapiRecorderBuilder().WithDevice(devices.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications)).WithSharedMode().Build();
    r.StartRecording();
    return r;
}
WasapiPlayer Play(string wav)
{
    var p = new WasapiPlayerBuilder().WithDevice(devices.GetDefaultAudioEndpoint(DataFlow.Render, Role.Communications)).WithSharedMode().Build();
    p.Init(new WaveFileReader(wav));
    p.Play();
    return p;
}
switch (args[0])
{
    case "/VERYSILENT":
        File.WriteAllText(Environment.GetEnvironmentVariable("QS_BREAK")!, "not a program");
        break;
    case "call":
        using (var helper = Process.Start(new ProcessStartInfo(Environment.ProcessPath!, ["helper", .. args[1..]]))!) helper.WaitForExit();
        break;
    case "helper":
    {
        var seconds = N(2, 10); var mute = N(3, seconds);
        var mic = Mic();
        using var p = Play(args[1]);
        Thread.Sleep(TimeSpan.FromSeconds(mute));
        mic.Dispose();
        Thread.Sleep(TimeSpan.FromSeconds(seconds - mute));
        break;
    }
    case "page":
    {
        var page = new Form { Text = "Another program", FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual, Bounds = Screen.PrimaryScreen!.Bounds, BackColor = Color.FromArgb(0x10, 0x10, 0x18), TopMost = true };
        page.Controls.Add(new Label { Dock = DockStyle.Left, Width = page.Width / 2, BackColor = Color.White, ForeColor = Color.DimGray, Text = string.Concat(Enumerable.Repeat("A white page with words on it. ", 150)) });
        var close = new System.Windows.Forms.Timer { Interval = (int)(N(1, 8) * 1000) };
        close.Tick += (_, _) => page.Close();
        close.Start();
        Application.Run(page);
        break;
    }
    case "app":
    {
        File.Delete(Path.Combine(AppContext.BaseDirectory, "link.txt"));
        var ui = new Thread(() => Window("", N(1, 60), "", false, "", false));
        ui.SetApartmentState(ApartmentState.STA);
        ui.Start();
        ui.Join();
        break;
    }
    case "link":
    {
        /* The second start of a real Quo hands its link to the first and lets it come to the front. */
        var open = FindWindow(null, "Quo");
        if (args.Length == 4 && open != 0) { GetWindowThreadProcessId(open, out var id); AllowSetForegroundWindow(id); File.WriteAllLines(Path.Combine(AppContext.BaseDirectory, "link.txt"), args[1..]); break; }
        var ui = new Thread(() => Window(args[1], N(2, 10), args[3], args.Length > 4, args.Length > 5 ? args[5] : "", args.Length > 6));
        ui.SetApartmentState(ApartmentState.STA);
        ui.Start();
        ui.Join();
        break;
    }
    case "play": using (Play(args[1])) Thread.Sleep(TimeSpan.FromSeconds(N(2, 10))); break;
    case "mic": using (Mic()) Thread.Sleep(TimeSpan.FromSeconds(N(1, 10))); break;
}

[System.Runtime.InteropServices.DllImport("user32", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern nint FindWindow(string? kind, string title);
[System.Runtime.InteropServices.DllImport("user32")] static extern uint GetWindowThreadProcessId(nint w, out uint id);
[System.Runtime.InteropServices.DllImport("user32")] static extern bool AllowSetForegroundWindow(uint id);

static void Window(string wav, double seconds, string link, bool now, string name, bool inside)
{
    Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
    var pretty = "";
    void Read() { var ten = Uri.UnescapeDataString(link.Split("number=")[1].Split('&')[0])[2..]; pretty = $"({ten[..3]}) {ten[3..6]}-{ten[6..]}"; }
    var main = new Form { Text = "Quo", BackColor = Color.FromArgb(0x0E, 0x0E, 0x15), StartPosition = FormStartPosition.Manual, Bounds = new Rectangle(10, 10, 1000, 720) };
    /* A trap: another number and a button named only Call. Neither may ever be pressed. */
    void Wrong(object? s, EventArgs e) { File.WriteAllText(Path.Combine(AppContext.BaseDirectory, "wrong.txt"), ((Button)s!).Text); }
    var trap = new Button { Text = "Call (330) 555-0199 (330) 555-0199", Bounds = new Rectangle(20, 20, 300, 30), BackColor = Color.White };
    var bare = new Button { Text = "Call", Bounds = new Rectangle(20, 60, 300, 30), BackColor = Color.White };
    trap.Click += Wrong; bare.Click += Wrong;
    main.Controls.AddRange([trap, bare]);
    /* The real one is often busy too. */
    var busy = new System.Windows.Forms.Timer { Interval = 5000 };
    busy.Tick += (_, _) => { busy.Interval = 700; Thread.Sleep(500); };
    void Run(Button end)
    {
        var p = Process.Start(new ProcessStartInfo(Environment.ProcessPath!, ["helper", wav, seconds.ToString("0")]))!;
        busy.Start();
        end.Click += (_, _) => { if (!p.HasExited) p.Kill(); };
        p.EnableRaisingEvents = true;
        p.Exited += (_, _) => main.BeginInvoke(main.Close);
    }
    var soon = new System.Windows.Forms.Timer { Interval = 900 };
    soon.Tick += (_, _) =>
    {
        soon.Stop();
        var b = new Button { Text = $"Call {pretty} {pretty}", Bounds = new Rectangle(20, 100, 300, 30), BackColor = Color.White };
        b.Click += (_, _) =>
        {
            b.Enabled = false;
            /* Quo takes the press, shows the call and opens the microphone for a moment, and then does not call. */
            if (pretty.EndsWith("0149"))
            {
                Process.Start(new ProcessStartInfo(Environment.ProcessPath!, ["mic", "0.2"]))!.Dispose();
                var gone = new Button { Text = "End call", Bounds = new Rectangle(480, 60, 100, 32), BackColor = Color.FromArgb(0xFA, 0x32, 0x0A), ForeColor = Color.White };
                main.Controls.Add(gone);
                var drop = new System.Windows.Forms.Timer { Interval = 1000 };
                drop.Tick += (_, _) => { drop.Stop(); gone.Dispose(); };
                drop.Start();
                return;
            }
            if (inside)
            {
                /* The call on top of the open chat in the big window, no card. Other people's names are in the list next to it. */
                var bar = new Panel { Bounds = new Rectangle(350, 60, 600, 60), BackColor = Color.FromArgb(0x1A, 0x1A, 0x21) };
                var stop = new Button { Text = "End call", Bounds = new Rectangle(480, 12, 100, 32), BackColor = Color.FromArgb(0xFA, 0x32, 0x0A), ForeColor = Color.White };
                bar.Controls.AddRange([new Label { Text = name == "" ? pretty : name, ForeColor = Color.White, AutoSize = true, Location = new Point(12, 12) }, stop]);
                main.Controls.AddRange([bar, new Label { Text = "\ud83d\udd35 QS 9 Test Rd / 10 Test Rd", ForeColor = Color.White, AutoSize = true, Location = new Point(20, 200) }, new Label { Text = "(330) 555-0198", ForeColor = Color.White, AutoSize = true, Location = new Point(20, 240) }]);
                Run(stop);
                return;
            }
            var card = new Form { TopLevel = false, Text = "Call in progress", FormBorderStyle = FormBorderStyle.None, Bounds = new Rectangle(560, 60, 305, 150), BackColor = Color.FromArgb(0x1A, 0x1A, 0x21) };
            var end = new Button { Text = "End call", Bounds = new Rectangle(190, 100, 100, 32), BackColor = Color.FromArgb(0xFA, 0x32, 0x0A), ForeColor = Color.White };
            card.Controls.AddRange([new Label { Text = "Operations  0:05\n\n" + (name == "" ? pretty : ""), ForeColor = Color.White, AutoSize = true, Location = new Point(12, 12) }, end]);
            if (name != "") { var who = new Label { Text = name, ForeColor = Color.White, AutoSize = true, Location = new Point(12, 60) }; card.Controls.Add(who); who.BringToFront(); }
            /* Like the real one: the card is in a second see-through window over the first, and it can be moved. */
            var over = new Form { Text = "OpenPhone", FormBorderStyle = FormBorderStyle.None, ShowInTaskbar = false, TopMost = true, StartPosition = FormStartPosition.Manual, Bounds = main.Bounds, BackColor = Color.Fuchsia, TransparencyKey = Color.Fuchsia };
            over.Controls.Add(card);
            over.Show();
            card.Show();
            var move = new System.Windows.Forms.Timer { Interval = 6000 };
            move.Tick += (_, _) => { move.Stop(); card.Location = new Point(660, 540); };
            move.Start();
            Run(end);
        };
        main.Controls.Add(b);
        /* Somebody presses Call in Quo itself. */
        if (now) b.PerformClick();
    };
    var wait = new System.Windows.Forms.Timer { Interval = 50 };
    var life = Stopwatch.StartNew();
    wait.Tick += (_, _) =>
    {
        var file = Path.Combine(AppContext.BaseDirectory, "link.txt");
        if (link == "" && life.Elapsed.TotalSeconds > seconds) main.Close();
        if (link != "" || !File.Exists(file)) return;
        string[] a;
        try { a = File.ReadAllLines(file); File.Delete(file); } catch (IOException) { return; }
        (wav, seconds, link) = (a[0], double.Parse(a[1], System.Globalization.CultureInfo.InvariantCulture), a[2]);
        Read();
        if (main.WindowState == FormWindowState.Minimized) main.WindowState = FormWindowState.Normal;
        main.Activate();
        soon.Start();
    };
    if (link == "") wait.Start(); else { Read(); soon.Start(); }
    Application.Run(main);
}
