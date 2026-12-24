namespace QuickSell.Recorder;

/// <summary>Windows can hold a file for a moment, for example while the virus scanner reads it. Try again before giving up.</summary>
public static class Busy
{
    public static T Wait<T>(Func<T> work, double seconds = 3)
    {
        for (var end = DateTime.UtcNow.AddSeconds(seconds); ; Thread.Sleep(50))
            try { return work(); }
            catch (Exception e) when (DateTime.UtcNow < end && e is (IOException and not (FileNotFoundException or DirectoryNotFoundException)) or UnauthorizedAccessException) { }
    }

    public static void Wait(Action work, double seconds = 3) => Wait(() => { work(); return true; }, seconds);
}
