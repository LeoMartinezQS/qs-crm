namespace QuickSell.Recorder;

/// <summary>Is the screen light or dark here? Decides the color of what is written on top of it.</summary>
public static class Contrast
{
    /// <param name="was">What it was before. In between it stays that, so the letters do not flicker over a grey picture.</param>
    public static bool Light(int r, int g, int b, bool was)
    {
        static double Lin(int c) => c <= 10 ? c / 3294.6 : Math.Pow((c / 255.0 + 0.055) / 1.055, 2.4);
        var l = 0.2126 * Lin(r) + 0.7152 * Lin(g) + 0.0722 * Lin(b);
        /* At 0.18 black and white letters are equally easy to read. */
        return was ? l > 0.15 : l > 0.22;
    }
}
