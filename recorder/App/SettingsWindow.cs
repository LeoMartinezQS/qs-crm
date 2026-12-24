using System.Diagnostics;

namespace QuickSell.Recorder.App;

sealed class SettingsWindow : Form
{
    readonly Engine engine;
    readonly int w;
    readonly FlowLayoutPanel body = new() { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, BackColor = Color.White };
    readonly Label crm, transcripts, summaries;
    readonly Label version;
    readonly Button setUp, get, update, look;
    string looked = "";
    readonly ListBox apps = new() { Font = Look.Font, IntegralHeight = false, Margin = new Padding(0, 0, 0, 8) };

    public SettingsWindow(Engine engine, Action openCrm)
    {
        this.engine = engine;
        AutoScaleMode = AutoScaleMode.None;
        w = LogicalToDeviceUnits(430);
        Text = "Call recorder settings";
        Icon = Look.Icon(false);
        Font = Look.Font;
        ClientSize = new Size(w + LogicalToDeviceUnits(56), Math.Min(LogicalToDeviceUnits(690), Screen.PrimaryScreen!.WorkingArea.Height - 80));
        MinimumSize = new Size(Width, LogicalToDeviceUnits(320));
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        body.Padding = new Padding(LogicalToDeviceUnits(20));
        Controls.Add(body);

        Head("Version");
        version = Add(Look.Words("", w));
        update = Look.Button("Update", engine.Update, true);
        look = Look.Button("Look for a new version", async () =>
        {
            look!.Enabled = false;
            looked = await engine.LookForUpdate() ? " This is the newest version." : " GitHub could not be reached. Check the internet.";
            look.Enabled = true;
        });
        Row(update, look);

        Head("CRM");
        crm = Add(Look.Words("", w));
        Row(Look.Button("Open CRM", openCrm));

        Head("Transcripts and summaries");
        transcripts = Add(Look.Words("", w));
        summaries = Add(Look.Words("", w));
        get = Look.Button("Download the transcript model", () => _ = Task.Run(async () =>
        {
            try { await engine.Pipeline.DownloadModel(default); }
            catch (Exception e) { Log.Error("The transcript model could not be downloaded. Check the internet and try again", e); }
        }));
        setUp = Look.Button("Set up summaries", engine.SetUpSummaries);
        Row(get, setUp);

        Head("Calling apps");
        Add(Look.Words("Calls in these programs are noticed by themselves.", w, Look.Soft));
        apps.Size = new Size(w, LogicalToDeviceUnits(80));
        Add(apps);
        List();
        Row(Look.Button("Add an open program", AddApp), Look.Button("Remove", () =>
        {
            if (apps.SelectedIndex < 0) return;
            Config.S.Apps.RemoveAt(apps.SelectedIndex);
            Config.Save();
            List();
        }));

        Head("Your own numbers");
        Add(Look.Words("Never taken for the seller's number. Put a comma between them.", w, Look.Soft));
        var mine = Add(new TextBox { Width = w, Font = Look.Font, Text = string.Join(", ", Config.S.MyNumbers.Select(Consent.Pretty)), Margin = new Padding(0, 0, 0, 12) });
        mine.Leave += (_, _) => { Config.S.MyNumbers = mine.Text.Split(',').Select(Consent.Digits).Where(d => d.Length == 10).ToList(); Config.Save(); };
        FormClosing += (_, _) => ActiveControl = null;

        Head("This program");
        var start = Add(new CheckBox { Text = "Start with Windows", AutoSize = true, Checked = Config.StartsWithWindows, Margin = new Padding(0, 0, 0, 12) });
        start.CheckedChanged += (_, _) => Config.StartsWithWindows = start.Checked;
        Row(Look.Button("Open recordings folder", () => Process.Start("explorer.exe", $"\"{Config.Calls}\"")), Look.Button("Open log", () => Process.Start(new ProcessStartInfo(Config.LogFile) { UseShellExecute = true })));
        Add(Look.Words("Recordings and transcripts stay on this computer. Only the short summary goes to the CRM.", w, Look.Soft));

        var t = new System.Windows.Forms.Timer { Interval = 500 };
        t.Tick += (_, _) => Draw();
        t.Start();
        FormClosed += (_, _) => t.Dispose();
        Draw();
    }

    T Add<T>(T c) where T : Control { body.Controls.Add(c); return c; }
    void Head(string text) => Add(new Label { Text = text, AutoSize = true, Font = Look.Bold, Margin = new Padding(0, 6, 0, 6) });
    void Row(params Control[] c) { var r = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 0, 0, 14), MaximumSize = new Size(w, 0) }; r.Controls.AddRange(c); Add(r); }
    void List() { apps.Items.Clear(); foreach (var a in Config.S.Apps) apps.Items.Add($"{a.Name}  ({string.Join(", ", a.Exe)})"); }

    void Draw()
    {
        var busy = engine.SetupText;
        var n = engine.Newer;
        Put(version, engine.UpdateText != "" ? engine.UpdateText + "." : n != null ? $"You have {Engine.Mine}. Version {n.Version} is ready. {(Config.S.Tried == n.Version.ToString() ? "It did not work last time, press Update to try again." : "It installs by itself when you have not been on a call for a few minutes.")}" : $"You have {Engine.Mine}.{looked}");
        update.Visible = n != null;
        update.Enabled = engine.UpdateText == "";
        if (n != null && update.Text != $"Update to {n.Version}") update.Text = $"Update to {n.Version}";
        look.Visible = n == null;
        Put(crm, engine.Linked ? "Connected." : "Not connected yet. Press Open CRM once on this computer.");
        Put(transcripts, engine.Pipeline.ModelReady ? "Transcripts are ready." : busy != "" ? busy + "." : "The transcript model is not here yet. It is one download of about 480 MB.");
        Put(summaries, engine.Summaries switch
        {
            "ready" => "Summaries are ready.",
            "setup" => engine.SetupText + ".",
            _ => "Summaries need Ollama, a free program, and one free model of about 3.4 GB. One button installs both.",
        });
        get.Visible = !engine.Pipeline.ModelReady && busy == "";
        setUp.Visible = engine.Summaries is "missing" or "model";
    }
    static void Put(Label l, string t) { if (l.Text != t) l.Text = t; }

    void AddApp()
    {
        using var f = new Form { Text = "Which program do you call with?", ClientSize = LogicalToDeviceUnits(new Size(360, 320)), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, Font = Look.Font, BackColor = Color.White };
        var list = new ListBox { Dock = DockStyle.Fill, IntegralHeight = false };
        var open = Process.GetProcesses().Where(p => p.MainWindowHandle != 0 && p.Id != Environment.ProcessId).Select(p => p.ProcessName).Distinct().Order().ToArray();
        list.Items.AddRange(open);
        var ok = Look.Button("Add", () => { f.DialogResult = DialogResult.OK; }, true);
        ok.Dock = DockStyle.Bottom;
        f.Controls.Add(list);
        f.Controls.Add(ok);
        if (f.ShowDialog(this) != DialogResult.OK || list.SelectedItem is not string exe || Config.S.Apps.Any(a => a.Exe.Contains(exe, StringComparer.OrdinalIgnoreCase))) return;
        Config.S.Apps.Add(new CallApp { Name = exe, Exe = [exe] });
        Config.Save();
        List();
    }
}
