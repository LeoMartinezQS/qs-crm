// Shows a file next to a sticky note: photos, PDFs, Word, Excel, PowerPoint, tables, text, zip lists and videos, and plays sound. Shared by the Slack and the Quo note, unchanged.
// It only gets a local file, its type and a title. It downloads nothing, writes no log and knows nothing about Slack or Quo. Needs NotesDock.cs.
// C# 5 and .NET Framework: see "Slack Note\build.ps1" for the references. .NET 10: a -windows10.0.19041.0 target with UseWindowsForms and UseWPF.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using System.Xml;
using System.Xml.Linq;

enum NoteFileKind { Picture, Sound, Video, Pdf, Office, Table, Text, Zip, Other }

static class NoteFiles
{
    public static string Ext(string name) { int i = (name ?? "").LastIndexOf('.'); return i < 0 || i < name.Length - 12 ? "" : name.Substring(i + 1).Trim().ToLowerInvariant(); }
    static bool In(string x, string list) { return x != "" && (" " + list + " ").Contains(" " + x + " "); }
    public static NoteFileKind KindOf(string name, string mime)
    {
        string x = Ext(name), m = (mime ?? "").ToLowerInvariant();
        if (In(x, "svg")) return NoteFileKind.Text;
        if (m.StartsWith("image/") || In(x, "png jpg jpeg jfif gif bmp tif tiff webp heic heif avif ico")) return NoteFileKind.Picture;
        if (m.StartsWith("audio/") || In(x, "mp3 wav m4a aac ogg oga opus flac wma amr")) return NoteFileKind.Sound;
        if (m.StartsWith("video/") || In(x, "mp4 mov m4v webm mkv avi wmv 3gp mpg mpeg")) return NoteFileKind.Video;
        if (m == "application/pdf" || x == "pdf") return NoteFileKind.Pdf;
        if (In(x, "doc docx dotx rtf odt xls xlsx xlsb ods ppt pptx ppsx odp docm xlsm pptm")) return NoteFileKind.Office;
        if (In(x, "csv tsv") || m == "text/csv") return NoteFileKind.Table;
        if (In(x, "zip")) return NoteFileKind.Zip;
        if (m.StartsWith("text/") || In(x, "txt md log json xml yml yaml ini cfg conf sql html htm css js ts tsx jsx py cs java c h cpp go rs rb php sh ps1 bat cmd vbs reg srt vtt ics vcf eml tex toml")) return NoteFileKind.Text;
        return NoteFileKind.Other;
    }
    // Only plain documents and media may be handed to another program. Programs, scripts, shortcuts, web pages and anything unknown never.
    public static bool CanOpen(string name) { return In(Ext(name), "pdf doc docx rtf odt xls xlsx ods ppt pptx odp csv tsv txt md log png jpg jpeg jfif gif bmp tif tiff webp heic heif avif mp3 wav m4a aac ogg oga opus flac wma mp4 mov m4v webm mkv avi wmv 3gp mpg mpeg zip 7z rar ics vcf"); }
    public static string SafeName(string name)
    {
        var sb = new StringBuilder(); foreach (char c in name ?? "") sb.Append(char.IsControl(c) || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format || "<>:\"/\\|?*".IndexOf(c) >= 0 ? '_' : c);
        string n = sb.ToString().Trim(' ', '.'); if (n == "") n = "file"; if (Regex.IsMatch(n, @"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", RegexOptions.IgnoreCase)) n = "_" + n;
        if (n.Length > 100) { string x = Path.GetExtension(n); if (x.Length > 12) x = ""; n = n.Substring(0, 100 - x.Length).TrimEnd(' ', '.') + x; } return n;
    }
    public static string Size(long b) { var c = System.Globalization.CultureInfo.InvariantCulture; return b <= 0 ? "" : b < 1000 ? b + " bytes" : b < 1000000 ? (b / 1000) + " KB" : b < 1000000000 ? (b / 1e6).ToString("0.0", c) + " MB" : (b / 1e9).ToString("0.0", c) + " GB"; }
    public static string Clock(double s) { if (double.IsNaN(s) || s < 0) s = 0; int t = (int)s; return t >= 3600 ? t / 3600 + ":" + (t / 60 % 60).ToString("00") + ":" + (t % 60).ToString("00") : t / 60 + ":" + (t % 60).ToString("00"); }

    // Marks a file as coming from the internet, so Windows and Office treat it with care.
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFile(string n, uint access, uint share, IntPtr sec, uint how, uint flags, IntPtr t);
    public static bool Mark(string path)
    {
        try { using (var h = CreateFile(path + ":Zone.Identifier", 0x40000000, 0, IntPtr.Zero, 2, 0x80, IntPtr.Zero)) { if (h.IsInvalid) return false; using (var f = new FileStream(h, FileAccess.Write)) { var b = Encoding.ASCII.GetBytes("[ZoneTransfer]\r\nZoneId=3\r\n"); f.Write(b, 0, b.Length); } return true; } } catch (Exception) { return false; }
    }
    [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
    public static string Downloads()
    {
        IntPtr p; if (SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero, out p) == 0) { var s = Marshal.PtrToStringUni(p); Marshal.FreeCoTaskMem(p); return s; }
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
    }
    // Copies the file to a folder, never over another one. Gives back where it went.
    public static string SaveTo(string folder, string path, string name)
    {
        name = SafeName(name); string b = Path.GetFileNameWithoutExtension(name), x = Path.GetExtension(name), to = Path.Combine(folder, name);
        for (int i = 2; ; i++) try { using (var o = new FileStream(to, FileMode.CreateNew)) using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) f.CopyTo(o); Mark(to); return to; } catch (IOException) { if (!File.Exists(to) || i > 500) throw; to = Path.Combine(folder, b + " (" + i + ")" + x); }
    }
    // Any picture Windows can read, also webp and iPhone photos, turned the right way up.
    public static Image Picture(byte[] bytes)
    {
        Image i; try { i = Image.FromStream(new MemoryStream(bytes)); }
        catch (ArgumentException)
        {
            var d = System.Windows.Media.Imaging.BitmapDecoder.Create(new MemoryStream(bytes), System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
            var e = new System.Windows.Media.Imaging.PngBitmapEncoder(); e.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(d.Frames[0])); var o = new MemoryStream(); e.Save(o); o.Position = 0; i = Image.FromStream(o);
        }
        try { if (i.PropertyIdList.Contains(274)) { int k = i.GetPropertyItem(274).Value[0]; var t = new[] { 0, 0, 4, 2, 6, 5, 1, 7, 3 }; if (k > 1 && k < 9) i.RotateFlip((RotateFlipType)t[k]); } } catch (Exception) { }
        return i;
    }
    // The pages of a PDF, drawn by Windows itself. Call it on a background thread; page() gets every page as it is ready and says whether to go on.
    public static void Pdf(string path, int width, Action<int, SizeF[]> start, Func<int, Image, bool> page)
    {
        var f = Wait(Windows.Storage.StorageFile.GetFileFromPathAsync(path)); var d = Wait(Windows.Data.Pdf.PdfDocument.LoadFromFileAsync(f)); int n = (int)Math.Min(d.PageCount, 300);
        var z = new SizeF[n]; for (int i = 0; i < n; i++) using (var p = d.GetPage((uint)i)) z[i] = new SizeF((float)p.Size.Width, (float)p.Size.Height); start((int)d.PageCount, z);
        for (int i = 0; i < n; i++) using (var p = d.GetPage((uint)i)) using (var s = new Windows.Storage.Streams.InMemoryRandomAccessStream())
        {
            var o = new Windows.Data.Pdf.PdfPageRenderOptions(); o.DestinationWidth = (uint)width; Wait(p.RenderToStreamAsync(s, o)); var b = new byte[(int)s.Size];
            using (var r = new Windows.Storage.Streams.DataReader(s.GetInputStreamAt(0))) { var l = r.LoadAsync((uint)b.Length); Done(l); l.GetResults(); r.ReadBytes(b); }
            if (!page(i, Image.FromStream(new MemoryStream(b)))) return;
        }
    }
    static void Done(Windows.Foundation.IAsyncInfo o) { var c = Stopwatch.StartNew(); while (o.Status == Windows.Foundation.AsyncStatus.Started) { if (c.Elapsed.TotalSeconds > 30) { o.Cancel(); throw new TimeoutException(); } Thread.Sleep(3); } }
    internal static T Wait<T>(Windows.Foundation.IAsyncOperation<T> o) { Done(o); return o.GetResults(); }
    static void Wait(Windows.Foundation.IAsyncAction o) { Done(o); o.GetResults(); }
}

// Plays a sound file without a window: wav, mp3, m4a, ogg and whatever else Windows can play.
class NotePlayer : IDisposable
{
    readonly Windows.Media.Playback.MediaPlayer p = new Windows.Media.Playback.MediaPlayer(); volatile bool ended, dead; volatile string problem; bool want;
    public NotePlayer() { p.CommandManager.IsEnabled = false; p.MediaEnded += delegate { ended = true; want = false; }; p.MediaFailed += delegate { problem = "Windows cannot play this file"; want = false; }; }
    public string Problem { get { return problem; } } // null while all is well
    public void Play(string path)
    {
        want = true; ended = false; problem = null;
        ThreadPool.QueueUserWorkItem(delegate { try { var f = NoteFiles.Wait(Windows.Storage.StorageFile.GetFileFromPathAsync(path)); if (dead) return; p.Source = Windows.Media.Core.MediaSource.CreateFromStorageFile(f); if (want) p.Play(); } catch (Exception) { if (!dead) { problem = "This file cannot be played"; want = false; } } });
    }
    public bool Playing { get { return want; } }
    public void Toggle() { if (want) { want = false; p.Pause(); } else { if (ended) { ended = false; p.PlaybackSession.Position = TimeSpan.Zero; } want = true; p.Play(); } }
    public void Pause() { if (want) Toggle(); }
    public double Length { get { return p.PlaybackSession.NaturalDuration.TotalSeconds; } }
    public double At { get { return ended ? Length : p.PlaybackSession.Position.TotalSeconds; } set { ended = false; p.PlaybackSession.Position = TimeSpan.FromSeconds(Math.Max(0, Math.Min(value, Math.Max(0, Length - .05)))); } }
    public void Dispose() { if (dead) return; dead = true; want = false; p.Dispose(); }
}

// The window beside the note. Make it, Show(), then Open(path) once the file is there, or Fail(why).
class NoteViewer : Form
{
    static readonly Color Back = Color.FromArgb(6, 7, 9), Line = Color.FromArgb(40, 47, 54), Grey = Color.FromArgb(188, 197, 203), Soft = Color.FromArgb(18, 22, 26);
    readonly Color accent; readonly string title, mime; readonly float S; readonly Font fBold, fText, fIcon; readonly List<KeyValuePair<Rectangle, Action>> hits = new List<KeyValuePair<Rectangle, Action>>();
    public string ExtraText; public Action Extra; public Action<string> Told; // one more button, such as "Open in Slack"; Told hears what happened, for the note's own line
    public string File1; string say = "Loading", foot = ""; double part = -1; Control body; Point grab; bool drag; VideoBox video; Image picture; bool closed; readonly System.Windows.Forms.Timer beat = new System.Windows.Forms.Timer { Interval = 200 };
    int P(float v) { return (int)Math.Round(v * S); }

    // note: the window title of the note it belongs to ("Slack Note" or "Follow-ups"), so the shared layout counts this window as part of it.
    public NoteViewer(string note, string title, string mime, Color accent)
    {
        this.title = title; this.mime = mime; this.accent = accent; using (var g = CreateGraphics()) S = g.DpiX / 96f;
        fBold = new Font("Segoe UI Semibold", 13 * S, GraphicsUnit.Pixel); fText = new Font("Segoe UI", 13 * S, GraphicsUnit.Pixel); fIcon = new Font("Segoe MDL2 Assets", 12 * S, GraphicsUnit.Pixel);
        Text = note; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual; AutoScaleMode = AutoScaleMode.None; BackColor = Back; DoubleBuffered = true; ResizeRedraw = true; KeyPreview = true;
        bool wide = Kind == NoteFileKind.Office || Kind == NoteFileKind.Pdf || Kind == NoteFileKind.Table; Size = new Size(P(wide ? 660 : 580), P(wide ? 620 : 500)); MinimumSize = new Size(P(360), P(260));
        beat.Tick += delegate { Beat(); }; beat.Start();
    }
    public NoteFileKind Kind { get { return NoteFiles.KindOf(title, mime); } }
    public bool Gone { get { return closed || IsDisposed; } }
    public Control Body { get { return body; } }
    public string Saying { get { return body == null ? say : null; } }
    // Right beside the note, clear of the tabs and the other notes.
    public void Beside(Rectangle note, Rectangle area)
    {
        int g = P(NotesDock.Space), room = Math.Max(note.Left - g - area.Left, area.Right - P(NotesDock.TabW) - 2 * g - note.Right); Size = new Size(Math.Min(Width, Math.Max(MinimumSize.Width, room)), Math.Min(Height, area.Height)); // narrower when there is less room beside the note
        var want = new Point(note.Left - g - Width >= area.Left ? note.Left - g - Width : note.Right + g, Math.Max(area.Top, note.Bottom - Height)); Bounds = NotesDock.Free(want, Size, area, S, IsHandleCreated ? Handle : IntPtr.Zero, new[] { note }, 4);
    }
    protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ExStyle |= 0x80 | 0x8; c.ClassStyle |= 0x20000; return c; } }
    public void Progress(double p) { part = p; Invalidate(); }
    public void Fail(string why) { say = why; part = -1; Clear(); Invalidate(); }
    void Clear() { if (body != null) { Controls.Remove(body); body.Dispose(); body = null; } }

    // look: the same document as a PDF, if there is one. It is shown instead, Save and Open still use the file itself.
    public void Open(string path, string look = null)
    {
        File1 = path; part = -1; Invalidate(); var k = Kind; if (look != null) { k = NoteFileKind.Pdf; path = look; }
        try
        {
            if (k == NoteFileKind.Picture) Later(delegate { return Fit(NoteFiles.Picture(File.ReadAllBytes(path))); }, i => { picture = (Image)i; Put(new PictureView(picture)); foot = picture.Width + " x " + picture.Height; });
            else if (k == NoteFileKind.Pdf) Pages(path);
            else if (k == NoteFileKind.Office) { if (!NoteOffice.Can(title)) Fail("This older type cannot be shown here. Press Open."); else Later(delegate { return NoteOffice.Read(path, title); }, r => { var o = (NoteOffice)r; if (o.Sheets.Count > 0) Put(new Book(this, o.Sheets)); else { Put(Page(o.Text, true)); foot = "Text only, press Open for the full look"; } }); }
            else if (k == NoteFileKind.Table) Later(delegate { return Rows(path); }, r => Put(Grid((List<string[]>)r)));
            else if (k == NoteFileKind.Text) Later(delegate { return Words(path); }, t => Put(Page((string)t)));
            else if (k == NoteFileKind.Zip) Later(delegate { using (var z = ZipFile.OpenRead(path)) { var l = new List<string[]> { new[] { "Name", "Size", "Changed" } }; foreach (var e in z.Entries.Take(5000)) if (e.Name != "") l.Add(new[] { e.FullName, NoteFiles.Size(e.Length), e.LastWriteTime.ToString("MMM d, yyyy", System.Globalization.CultureInfo.InvariantCulture) }); return l; } }, r => Put(Grid((List<string[]>)r)));
            else if (k == NoteFileKind.Sound || k == NoteFileKind.Video) { video = new VideoBox(path, delegate { video = null; Fail("Windows cannot play this file here. Try Open."); }); Put(video); }
            else Fail("This type of file cannot be shown here. Press Save to keep it.");
        }
        catch (Exception) { Fail("This file cannot be shown here. It may be damaged."); }
    }
    static Image Fit(Image i) { double k = Math.Sqrt(36e6 / ((double)i.Width * i.Height)); if (k >= 1) return i; var b = new Bitmap(i, (int)(i.Width * k), (int)(i.Height * k)); i.Dispose(); return b; }
    void Later(Func<object> work, Action<object> then)
    {
        var h = Handle; ThreadPool.QueueUserWorkItem(delegate
        {
            object r = null; string bad = null; try { r = work(); } catch (Exception) { bad = "This file cannot be shown here. It may be damaged or locked."; }
            try { BeginInvoke((Action)delegate { if (Gone) return; if (bad != null) Fail(bad); else then(r); }); } catch (InvalidOperationException) { }
        });
    }
    void Pages(string path)
    {
        var v = new PageView(S); int w = Math.Min(1800, P(900)); var h = Handle; var t = new Thread(delegate ()
        {
            try
            {
                NoteFiles.Pdf(path, w, (n, z) => BeginInvoke((Action)delegate { if (Gone) return; v.Sizes = z; Put(v); v.Lay(); foot = n + (n == 1 ? " page" : " pages") + (n > z.Length ? ", the first " + z.Length + " shown" : ""); Invalidate(); }),
                    (i, img) => { while (!Gone && i > v.Showing + 12) Thread.Sleep(100); if (Gone) { img.Dispose(); return false; } BeginInvoke((Action)delegate { v.Set(i, img); }); return true; });
            }
            catch (InvalidOperationException) { }
            catch (Exception) { try { BeginInvoke((Action)delegate { if (!Gone) Fail("This PDF cannot be shown here. It may be locked with a password."); }); } catch (InvalidOperationException) { } }
        }) { IsBackground = true }; t.SetApartmentState(ApartmentState.MTA); t.Start();
    }
    static string Words(string path)
    {
        byte[] b; using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) { b = new byte[Math.Min(f.Length, 1500000)]; int n = 0, r; while (n < b.Length && (r = f.Read(b, n, b.Length - n)) > 0) n += r; }
        string t; if (b.Length > 1 && (b[0] == 0xFF && b[1] == 0xFE || b[0] == 0xFE && b[1] == 0xFF)) t = (b[0] == 0xFF ? Encoding.Unicode : Encoding.BigEndianUnicode).GetString(b, 2, b.Length - 2);
        else try { t = new UTF8Encoding(false, b.Length < 1500000).GetString(b); } catch (ArgumentException) { t = Encoding.GetEncoding(28591).GetString(b); }
        return Regex.Replace(t.TrimStart('\uFEFF').Replace("\0", ""), "\r\n|\r|\n", "\r\n") + (b.Length == 1500000 ? "\r\n\r\n(The rest is left out here. Press Save for the whole file.)" : "");
    }
    // Reads a table, also with quotes and line breaks inside a cell.
    public static List<string[]> Rows(string path)
    {
        string t = Words(path), first = t.Split('\r')[0]; char sep = first.Contains("\t") ? '\t' : first.Count(c => c == ';') > first.Count(c => c == ',') ? ';' : ','; var all = new List<string[]>(); var row = new List<string>(); var cell = new StringBuilder(); bool q = false;
        for (int i = 0; i < t.Length && all.Count < 3000; i++)
        {
            char c = t[i]; if (q) { if (c == '"') { if (i + 1 < t.Length && t[i + 1] == '"') { cell.Append('"'); i++; } else q = false; } else cell.Append(c); continue; }
            if (c == '"' && cell.Length == 0) q = true; else if (c == sep) { row.Add(cell.ToString()); cell.Clear(); } else if (c == '\n') { row.Add(cell.ToString()); cell.Clear(); all.Add(row.ToArray()); row.Clear(); } else if (c != '\r') cell.Append(c);
        }
        if (cell.Length > 0 || row.Count > 0) { row.Add(cell.ToString()); all.Add(row.ToArray()); } return all;
    }
    Control Page(string t, bool words = false) { return new TextBox { Multiline = true, ReadOnly = true, WordWrap = true, ScrollBars = ScrollBars.Vertical, BorderStyle = BorderStyle.None, BackColor = Back, ForeColor = Color.FromArgb(236, 238, 241), Font = new Font(words ? "Segoe UI" : "Consolas", (words ? 15 : 13) * S, GraphicsUnit.Pixel), MaxLength = 0, Text = t, TabStop = false }; }
    Control Grid(List<string[]> rows)
    {
        var g = new DataGridView { ReadOnly = true, AllowUserToAddRows = false, AllowUserToDeleteRows = false, AllowUserToResizeRows = false, RowHeadersVisible = false, BorderStyle = BorderStyle.None, BackgroundColor = Back, GridColor = Line, EnableHeadersVisualStyles = false, Font = fText, ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.AutoSize, ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.Single, ClipboardCopyMode = DataGridViewClipboardCopyMode.EnableWithoutHeaderText };
        g.DefaultCellStyle.BackColor = Back; g.DefaultCellStyle.ForeColor = Color.FromArgb(236, 238, 241); g.DefaultCellStyle.SelectionBackColor = Color.FromArgb(14, 50, 62); g.DefaultCellStyle.SelectionForeColor = Color.White; g.ColumnHeadersDefaultCellStyle.BackColor = Soft; g.ColumnHeadersDefaultCellStyle.ForeColor = accent; g.ColumnHeadersDefaultCellStyle.SelectionBackColor = Soft;
        int cols = rows.Count == 0 ? 0 : Math.Min(200, rows.Max(r => r.Length)); for (int i = 0; i < cols; i++) { int k = g.Columns.Add("c" + i, i < rows[0].Length ? rows[0][i] : ""); g.Columns[k].SortMode = DataGridViewColumnSortMode.NotSortable; g.Columns[k].Width = Math.Min(P(260), P(24) + rows.Take(60).Max(r => i < r.Length ? TextRenderer.MeasureText(r[i].Length > 60 ? r[i].Substring(0, 60) : r[i], fText).Width : 0)); }
        foreach (var r in rows.Skip(1)) g.Rows.Add(r.Take(cols).Cast<object>().ToArray()); foot = Math.Max(0, rows.Count - 1) + " rows" + (rows.Count >= 3000 ? ", the rest is left out here" : ""); return g;
    }
    [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] static extern int SetWindowTheme(IntPtr h, string app, string ids);
    static void Dark(Control c) { if (!(c is VideoBox)) SetWindowTheme(c.Handle, "DarkMode_Explorer", null); foreach (Control x in c.Controls) Dark(x); } // dark scroll bars
    void Put(Control c) { Clear(); body = c; Lay(); Controls.Add(c); Dark(c); c.Focus(); var t = c as TextBox; if (t != null) t.Select(0, 0); Invalidate(); }
    void Lay() { if (body != null) body.Bounds = new Rectangle(P(8), P(46), Math.Max(10, ClientSize.Width - P(16)), Math.Max(10, ClientSize.Height - P(46) - P(video != null ? 44 : 34))); }
    protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }

    void Save() { if (File1 == null) return; try { var to = NoteFiles.SaveTo(NoteFiles.Downloads(), File1, title); foot = "Saved in Downloads"; if (Told != null) Told(foot); } catch (Exception) { foot = "Could not save it"; } Invalidate(); }
    void Outside() { if (File1 == null || !NoteFiles.CanOpen(title)) return; try { Process.Start(new ProcessStartInfo(File1) { UseShellExecute = true }); } catch (Exception) { foot = "No program on this laptop opens it"; Invalidate(); } }
    void Beat() { if (video != null) Invalidate(new Rectangle(0, ClientSize.Height - P(44), ClientSize.Width, P(44))); }

    static GraphicsPath Round(Rectangle r, int d) { var p = new GraphicsPath(); p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p; }
    const TextFormatFlags One = TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix | TextFormatFlags.VerticalCenter;
    int Button(Graphics g, int right, string s, bool lit, Action a)
    {
        int w = TextRenderer.MeasureText(g, s, fText, new Size(999, 99), TextFormatFlags.NoPadding).Width + P(20); var r = new Rectangle(right - w, P(8), w, P(28));
        using (var p = Round(r, P(8))) { using (var b = new SolidBrush(Soft)) g.FillPath(b, p); using (var q = new Pen(lit ? accent : Line, 1.2f * S)) g.DrawPath(q, p); } TextRenderer.DrawText(g, s, fText, r, lit ? accent : Color.White, One | TextFormatFlags.HorizontalCenter); hits.Add(new KeyValuePair<Rectangle, Action>(r, a)); return r.X - P(6);
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; hits.Clear(); int w = ClientSize.Width, h = ClientSize.Height, m = P(12);
        var x = new Rectangle(w - P(38), 0, P(38), P(42)); TextRenderer.DrawText(g, "\uE711", fIcon, x, Color.White, One | TextFormatFlags.HorizontalCenter); hits.Add(new KeyValuePair<Rectangle, Action>(x, Close)); int r = x.X - P(2);
        if (File1 != null) { r = Button(g, r, "Save", true, Save); if (NoteFiles.CanOpen(title)) r = Button(g, r, "Open", false, Outside); }
        if (Extra != null) r = Button(g, r, ExtraText, false, Extra);
        TextRenderer.DrawText(g, title, fBold, new Rectangle(m, 0, Math.Max(10, r - m - P(6)), P(44)), Color.White, One); using (var b = new SolidBrush(Line)) g.FillRectangle(b, 0, P(43), w, P(1));
        if (body == null)
        {
            TextRenderer.DrawText(g, say + (part >= 0 ? " " + (int)(part * 100) + "%" : ""), fBold, new Rectangle(m, P(44), w - 2 * m, h - P(80)), Grey, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
            if (part >= 0) { var q = new Rectangle(w / 4, h / 2 + P(16), w / 2, P(3)); using (var b = new SolidBrush(Line)) g.FillRectangle(b, q); using (var b = new SolidBrush(accent)) g.FillRectangle(b, q.X, q.Y, (int)(q.Width * Math.Min(1, part)), q.Height); }
        }
        if (video != null)
        {
            double len = video.Length, at = video.At; int y = h - P(40); var pb = new Rectangle(m, y, P(30), P(34)); TextRenderer.DrawText(g, video.Playing ? "\uE769" : "\uE768", fIcon, pb, accent, One | TextFormatFlags.HorizontalCenter); hits.Add(new KeyValuePair<Rectangle, Action>(pb, delegate { video.Toggle(); Invalidate(); }));
            string t = NoteFiles.Clock(at) + " / " + NoteFiles.Clock(len); int tw = P(110); var bar = new Rectangle(pb.Right + P(8), y, w - pb.Right - P(16) - tw - m, P(34)); using (var b = new SolidBrush(Line)) g.FillRectangle(b, bar.X, bar.Y + bar.Height / 2 - 1, bar.Width, P(3)); if (len > 0) using (var b = new SolidBrush(accent)) g.FillRectangle(b, bar.X, bar.Y + bar.Height / 2 - 1, (int)(bar.Width * Math.Min(1, at / len)), P(3));
            TextRenderer.DrawText(g, t, fText, new Rectangle(w - m - tw, y, tw, P(34)), Grey, One | TextFormatFlags.Right); hits.Add(new KeyValuePair<Rectangle, Action>(bar, delegate { video.At = len * (PointToClient(Cursor.Position).X - bar.X) / Math.Max(1, bar.Width); Invalidate(); }));
        }
        else { string s = File1 == null ? "" : NoteFiles.Size(new FileInfo(File1).Exists ? new FileInfo(File1).Length : 0); TextRenderer.DrawText(g, foot + (foot != "" && s != "" ? ", " : "") + s, fText, new Rectangle(m, h - P(32), w - 2 * m, P(30)), Grey, One); }
        g.SmoothingMode = SmoothingMode.None; int k = P(1); using (var b = new SolidBrush(Color.FromArgb(accent.R * 5 / 8, accent.G * 5 / 8, accent.B * 5 / 8))) { g.FillRectangle(b, 0, 0, w, k); g.FillRectangle(b, 0, h - k, w, k); g.FillRectangle(b, 0, 0, k, h); g.FillRectangle(b, w - k, 0, k, h); }
    }
    protected override void OnMouseDown(MouseEventArgs e) { if (e.Button == MouseButtons.Left && e.Y < P(44) && !hits.Any(x => x.Key.Contains(e.Location))) { drag = true; grab = e.Location; } }
    protected override void OnMouseMove(MouseEventArgs e) { if (drag) Location = new Point(Left + e.X - grab.X, Top + e.Y - grab.Y); else Cursor = hits.Any(x => x.Key.Contains(e.Location)) ? Cursors.Hand : Cursors.Default; }
    protected override void OnMouseUp(MouseEventArgs e) { if (drag) { drag = false; Bounds = NotesDock.Free(Location, Size, Screen.FromControl(this).WorkingArea, S, Handle); return; } if (e.Button == MouseButtons.Left) foreach (var x in hits.ToArray()) if (x.Key.Contains(e.Location)) { x.Value(); return; } }
    protected override bool ProcessCmdKey(ref Message m, System.Windows.Forms.Keys k) { if (k == System.Windows.Forms.Keys.Escape) { Close(); return true; } if (k == System.Windows.Forms.Keys.Space && video != null) { video.Toggle(); return true; } return base.ProcessCmdKey(ref m, k); }
    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m); if (m.Msg != 0x84 || (int)m.Result != 1) return; int l = unchecked((int)(long)m.LParam); var p = PointToClient(new Point((short)(l & 0xFFFF), (short)(l >> 16))); int b = P(7); // drag the lower edges to resize
        bool r = p.X >= ClientSize.Width - b, d = p.Y >= ClientSize.Height - b, f = p.X < b; if (d) m.Result = (IntPtr)(r ? 17 : f ? 16 : 15); else if (r) m.Result = (IntPtr)11; else if (f) m.Result = (IntPtr)10;
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { closed = true; beat.Dispose(); if (video != null) video.Stop(); Clear(); if (picture != null) picture.Dispose(); fBold.Dispose(); fText.Dispose(); fIcon.Dispose(); base.OnFormClosed(e); }

    // A photo: fits the window, the wheel makes it bigger, drag to move it, double-click to fit again. Moving pictures move.
    class PictureView : Control
    {
        readonly Image i; double zoom = 1; PointF off; Point at; bool down; readonly bool moves;
        public PictureView(Image i) { this.i = i; DoubleBuffered = true; ResizeRedraw = true; SetStyle(ControlStyles.Selectable, true); BackColor = Back; try { moves = ImageAnimator.CanAnimate(i); } catch (Exception) { } if (moves) ImageAnimator.Animate(i, Next); }
        void Next(object o, EventArgs e) { try { if (IsHandleCreated) BeginInvoke((Action)Invalidate); } catch (InvalidOperationException) { } }
        double Base { get { return Math.Min(1.0 * Width / i.Width, 1.0 * Height / i.Height) > 1 ? Math.Min(2, Math.Min(1.0 * Width / i.Width, 1.0 * Height / i.Height)) : Math.Min(1.0 * Width / i.Width, 1.0 * Height / i.Height); } }
        protected override void OnPaint(PaintEventArgs e) { if (moves) ImageAnimator.UpdateFrames(i); double k = Base * zoom; float w = (float)(i.Width * k), h = (float)(i.Height * k); e.Graphics.InterpolationMode = k > 2 ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic; e.Graphics.PixelOffsetMode = PixelOffsetMode.HighQuality; e.Graphics.DrawImage(i, (Width - w) / 2 + off.X, (Height - h) / 2 + off.Y, w, h); }
        protected override void OnMouseWheel(MouseEventArgs e) { double was = zoom; zoom = Math.Max(1, Math.Min(12, zoom * (e.Delta > 0 ? 1.25 : .8))); double f = zoom / was; off = zoom == 1 ? PointF.Empty : new PointF((float)((off.X - (e.X - Width / 2)) * f + (e.X - Width / 2)), (float)((off.Y - (e.Y - Height / 2)) * f + (e.Y - Height / 2))); Invalidate(); }
        protected override void OnMouseDown(MouseEventArgs e) { Focus(); down = true; at = e.Location; }
        protected override void OnMouseMove(MouseEventArgs e) { if (!down || zoom == 1) return; off = new PointF(off.X + e.X - at.X, off.Y + e.Y - at.Y); at = e.Location; Invalidate(); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; }
        protected override void OnDoubleClick(EventArgs e) { zoom = zoom > 1 ? 1 : 2.5; off = PointF.Empty; Invalidate(); }
        protected override void Dispose(bool d) { if (d && moves) ImageAnimator.StopAnimate(i, Next); base.Dispose(d); }
    }
    // An Excel file: the sheet, and a list to pick another one.
    class Book : Panel
    {
        public Book(NoteViewer v, List<KeyValuePair<string, List<string[]>>> sheets)
        {
            BackColor = Back; Control grid = v.Grid(sheets[0].Value); grid.Dock = DockStyle.Fill; Controls.Add(grid); if (sheets.Count < 2) return;
            var pick = new ComboBox { Dock = DockStyle.Bottom, DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat, BackColor = Soft, ForeColor = Color.White, Font = v.fText }; foreach (var x in sheets) pick.Items.Add(x.Key); pick.SelectedIndex = 0; Controls.Add(pick);
            pick.SelectedIndexChanged += delegate { var old = grid; grid = v.Grid(sheets[pick.SelectedIndex].Value); grid.Dock = DockStyle.Fill; Controls.Add(grid); grid.BringToFront(); Controls.Remove(old); old.Dispose(); v.Invalidate(); };
        }
    }
    // PDF pages below each other. Only the pages around the one on screen are kept.
    class PageView : ScrollableControl
    {
        public SizeF[] Sizes = new SizeF[0]; Image[] img = new Image[0]; int[] top = new int[0]; readonly float S; volatile int showing; public int Showing { get { return showing; } }
        public PageView(float s) { S = s; DoubleBuffered = true; AutoScroll = true; BackColor = Back; SetStyle(ControlStyles.Selectable, true); }
        public int Ready { get { return img.Count(x => x != null); } }
        public void Lay() { if (Sizes.Length == 0) return; if (img.Length != Sizes.Length) img = new Image[Sizes.Length]; int w = ClientSize.Width - (int)(4 * S), y = 0; top = new int[Sizes.Length]; for (int i = 0; i < top.Length; i++) { top[i] = y; y += (int)(w * Sizes[i].Height / Math.Max(1, Sizes[i].Width)) + (int)(10 * S); } AutoScrollMinSize = new Size(0, y); Invalidate(); }
        public void Set(int i, Image x) { if (IsDisposed || i >= img.Length) { x.Dispose(); return; } img[i] = x; Invalidate(); }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        protected override void OnMouseDown(MouseEventArgs e) { Focus(); base.OnMouseDown(e); }
        protected override void OnScroll(ScrollEventArgs e) { base.OnScroll(e); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            int w = ClientSize.Width - (int)(4 * S), y = -AutoScrollPosition.Y; bool one = false; e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            for (int i = 0; i < top.Length; i++) { int h = (int)(w * Sizes[i].Height / Math.Max(1, Sizes[i].Width)); if (top[i] + h < y || top[i] > y + ClientSize.Height) continue; if (!one) { showing = i; one = true; } var r = new Rectangle((int)(2 * S), top[i] - y, w, h); if (img[i] != null) e.Graphics.DrawImage(img[i], r); else using (var b = new SolidBrush(Soft)) e.Graphics.FillRectangle(b, r); }
        }
        protected override void Dispose(bool d) { if (d) foreach (var x in img) if (x != null) x.Dispose(); base.Dispose(d); }
    }
    class VideoBox : System.Windows.Forms.Integration.ElementHost
    {
        readonly System.Windows.Controls.MediaElement m = new System.Windows.Controls.MediaElement(); bool on = true, end;
        public VideoBox(string path, Action failed)
        {
            BackColor = Back; m.LoadedBehavior = System.Windows.Controls.MediaState.Manual; m.UnloadedBehavior = System.Windows.Controls.MediaState.Manual; m.ScrubbingEnabled = true; m.Volume = 1; m.MediaFailed += delegate { BeginInvoke(failed); }; m.MediaEnded += delegate { end = true; on = false; m.Pause(); }; m.MouseLeftButtonUp += delegate { Toggle(); };
            var g = new System.Windows.Controls.Grid { Background = System.Windows.Media.Brushes.Black }; g.Children.Add(m); Child = g; m.Source = new Uri(path); m.Play();
        }
        public bool Playing { get { return on; } }
        public double Length { get { return m.NaturalDuration.HasTimeSpan ? m.NaturalDuration.TimeSpan.TotalSeconds : 0; } }
        public double At { get { return end ? Length : m.Position.TotalSeconds; } set { end = false; m.Position = TimeSpan.FromSeconds(Math.Max(0, value)); } }
        public void Toggle() { if (on) { on = false; m.Pause(); } else { if (end) { end = false; m.Position = TimeSpan.Zero; } on = true; m.Play(); } }
        public void Stop() { try { m.Stop(); m.Close(); m.Source = null; } catch (Exception) { } }
    }
}

// Reads the words and cells out of Word, Excel, PowerPoint and OpenDocument files. Nothing in the file runs: it is only unpacked and read.
class NoteOffice
{
    public string Text = ""; public readonly List<KeyValuePair<string, List<string[]>>> Sheets = new List<KeyValuePair<string, List<string[]>>>();
    public static bool Can(string name) { return " docx dotx docm xlsx xlsm pptx ppsx pptm odt odp ods ".Contains(" " + NoteFiles.Ext(name) + " "); }
    static XDocument Load(ZipArchive z, string name)
    {
        var e = z.GetEntry(name.TrimStart('/')); if (e == null) return null; if (e.Length > 80000000) throw new InvalidDataException();
        using (var s = e.Open()) using (var r = XmlReader.Create(s, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 80000000 })) return XDocument.Load(r);
    }
    static string At(XElement e, string name) { var a = e.Attributes().FirstOrDefault(x => x.Name.LocalName == name); return a == null ? "" : a.Value; }
    static IEnumerable<XElement> All(XContainer x, string name) { return x == null ? Enumerable.Empty<XElement>() : x.Descendants().Where(e => e.Name.LocalName == name); }
    static string Line(XElement p) { var b = new StringBuilder(); foreach (var e in p.Descendants()) { string n = e.Name.LocalName; if (n == "t") b.Append(e.Value); else if (n == "tab") b.Append('\t'); else if (n == "br" || n == "cr") b.Append("\r\n"); } return b.ToString(); }
    static int Number(string s) { var m = Regex.Match(s, @"(\d+)\.xml$"); return m.Success ? int.Parse(m.Groups[1].Value) : 0; }

    public static NoteOffice Read(string path, string title)
    {
        var o = new NoteOffice(); string x = NoteFiles.Ext(title); using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) using (var z = new ZipArchive(f, ZipArchiveMode.Read))
        {
            if (x.StartsWith("od")) { var b = new StringBuilder(); foreach (var e in Load(z, "content.xml").Descendants()) if (e.Name.LocalName == "p" || e.Name.LocalName == "h") b.Append(e.Value).Append("\r\n"); o.Text = b.ToString(); }
            else if (x.StartsWith("do")) { var b = new StringBuilder(); var body = All(Load(z, "word/document.xml"), "body").First(); foreach (var e in body.Elements()) if (e.Name.LocalName == "tbl") { foreach (var r in e.Elements().Where(q => q.Name.LocalName == "tr")) b.Append(string.Join("   |   ", r.Elements().Where(q => q.Name.LocalName == "tc").Select(c => string.Join(" ", All(c, "p").Select(Line))))).Append("\r\n"); b.Append("\r\n"); } else foreach (var p in e.Name.LocalName == "p" ? new[] { e } : All(e, "p")) b.Append(Line(p)).Append("\r\n"); o.Text = b.ToString(); }
            else if (x.StartsWith("p")) { var b = new StringBuilder(); int n = 0; foreach (var e in z.Entries.Where(q => Regex.IsMatch(q.FullName, @"^ppt/slides/slide\d+\.xml$")).OrderBy(q => Number(q.FullName)).ToList()) { b.Append("Slide " + ++n + "\r\n"); foreach (var p in All(Load(z, e.FullName), "p")) { string l = Line(p); if (l.Trim() != "") b.Append(l).Append("\r\n"); } b.Append("\r\n"); } o.Text = b.ToString(); }
            else o.Excel(z);
        }
        if (o.Text.Trim() == "" && o.Sheets.Count == 0) o.Text = "There are no words in this file. Press Open to see it."; return o;
    }
    void Excel(ZipArchive z)
    {
        var words = All(Load(z, "xl/sharedStrings.xml"), "si").Select(s => string.Concat(All(s, "t").Where(t => t.Parent.Name.LocalName != "rPh").Select(t => t.Value))).ToArray();
        var styles = Load(z, "xl/styles.xml"); var own = new Dictionary<string, string>(); foreach (var n in All(styles, "numFmt")) own[At(n, "numFmtId")] = At(n, "formatCode"); var xfs = All(styles, "cellXfs").FirstOrDefault(); var formats = xfs == null ? new string[0] : xfs.Elements().Select(e => At(e, "numFmtId")).ToArray();
        var book = Load(z, "xl/workbook.xml"); var where = new Dictionary<string, string>(); foreach (var r in All(Load(z, "xl/_rels/workbook.xml.rels"), "Relationship")) where[At(r, "Id")] = At(r, "Target"); bool d1904 = All(book, "workbookPr").Any(e => At(e, "date1904") == "1" || At(e, "date1904") == "true");
        foreach (var s in All(book, "sheet").Take(40))
        {
            if (At(s, "state").EndsWith("idden", StringComparison.OrdinalIgnoreCase)) continue; string to = s.Attributes().Where(a => a.Name.LocalName == "id").Select(a => a.Value).FirstOrDefault(); if (to == null || !where.TryGetValue(to, out to)) continue;
            var doc = Load(z, to.StartsWith("/") ? to : "xl/" + to); if (doc == null) continue; var rows = new List<string[]>(); int wide = 0;
            foreach (var r in All(doc, "row"))
            {
                int num; if (int.TryParse(At(r, "r"), out num)) while (rows.Count < num - 1 && rows.Count < 3000) rows.Add(new string[0]); if (rows.Count >= 3000) break;
                var line = new List<string>(); foreach (var c in r.Elements().Where(e => e.Name.LocalName == "c")) { int col = 0; foreach (char ch in At(c, "r")) if (ch >= 'A' && ch <= 'Z') col = col * 26 + ch - 64; if (col == 0) col = line.Count + 1; if (col > 200) break; while (line.Count < col) line.Add(""); line[col - 1] = Cell(c, words, formats, own, d1904); }
                wide = Math.Max(wide, line.Count); rows.Add(line.ToArray());
            }
            var head = Enumerable.Range(1, wide).Select(i => (i > 26 ? ((char)(64 + (i - 1) / 26)).ToString() : "") + (char)(65 + (i - 1) % 26)).ToArray(); rows.Insert(0, head); Sheets.Add(new KeyValuePair<string, List<string[]>>(At(s, "name"), rows));
        }
    }
    static string Cell(XElement c, string[] words, string[] formats, Dictionary<string, string> own, bool d1904)
    {
        var inv = System.Globalization.CultureInfo.InvariantCulture; string t = At(c, "t"); if (t == "inlineStr") return string.Concat(All(c, "t").Select(e => e.Value)); var ve = c.Elements().FirstOrDefault(e => e.Name.LocalName == "v"); if (ve == null) return ""; string v = ve.Value; int i;
        if (t == "s") return int.TryParse(v, out i) && i >= 0 && i < words.Length ? words[i] : ""; if (t == "b") return v == "1" ? "TRUE" : "FALSE"; if (t != "" && t != "n") return v;
        double n; if (!double.TryParse(v, System.Globalization.NumberStyles.Float, inv, out n)) return v; string id = int.TryParse(At(c, "s"), out i) && i < formats.Length ? formats[i] : "0", code; if (!own.TryGetValue(id, out code)) code = ""; int k; int.TryParse(id, out k);
        string bare = Regex.Replace(code, "\"[^\"]*\"|\\[[^\\]]*\\]|\\\\.", "").ToLowerInvariant(); bool date = k >= 14 && k <= 17 || k == 22 || bare.Contains("y") || bare.Contains("d") && bare.Contains("m"), time = k >= 18 && k <= 22 || k >= 45 && k <= 47 || bare.Contains("h") || bare.Contains("ss");
        if ((date || time) && n >= 0 && n < 2900000) { var d = DateTime.FromOADate(n + (d1904 ? 1462 : 0)); return date && time ? d.ToString("MMM d, yyyy h:mm tt", inv) : date ? d.ToString("MMM d, yyyy", inv) : d.ToString("h:mm tt", inv); }
        if (k == 9 || k == 10 || bare.Contains("%")) return (n * 100).ToString("0.##", inv) + "%"; if (code.Contains("$") || k >= 5 && k <= 8 || k == 44 || k == 42) return (n < 0 ? "-$" : "$") + Math.Abs(n).ToString("#,##0.00", inv); if (k >= 3 && k <= 4 || bare.Contains("#,##")) return n.ToString("#,##0.##", inv); return Math.Abs(n) < 1e15 ? Math.Round(n, 10).ToString("0.##########", inv) : v;
    }
}
