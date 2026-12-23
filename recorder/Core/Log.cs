namespace QuickSell.Recorder;

/// <summary>A plain text log. One line per event, newest last. Kept under 2 MB.</summary>
public static class Log
{
    static readonly object Gate = new();
    static string? file;
    public static string? File => file;
    public static event Action<string>? Problem;

    public static void Open(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        file = path;
    }

    public static void Write(string text)
    {
        var line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {text.ReplaceLineEndings(" ")}";
        lock (Gate)
        {
            if (file == null) { Console.WriteLine(line); return; }
            try
            {
                if (System.IO.File.Exists(file) && new FileInfo(file).Length > 2_000_000)
                    System.IO.File.Move(file, file + ".old", true);
                System.IO.File.AppendAllText(file, line + Environment.NewLine);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    /// <summary>Writes the technical detail to the log and shows the plain sentence to the person.</summary>
    public static void Error(string plain, Exception? e = null)
    {
        Write("ERROR " + plain + (e == null ? "" : " | " + e.GetType().Name + ": " + e.Message));
        Problem?.Invoke(plain);
    }
}
