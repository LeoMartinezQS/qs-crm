using System.Drawing;

namespace QuickSell.Recorder;

/// <summary>
/// Where a note goes when other notes are on the screen: the one that opens, folds or is dropped gives way, the ones already there stay.
/// The bottom edge is left out: the taskbar and the live captions are there.
/// </summary>
public static class Places
{
    /// <summary>The edge he dropped a tab nearest to: right, left or top.</summary>
    public static string Edge(Point at, Rectangle area)
    {
        int right = area.Right - at.X, left = at.X - area.Left, top = at.Y - area.Top;
        return top < right && top < left && top < area.Height / 2 ? "top" : left < right ? "left" : "right";
    }

    /// <summary>A folded tab at its edge, as near as possible to where he wants it, with the gap to every other note.</summary>
    /// <param name="along">From the top of the screen on the left and right edge, from the left on the top edge.</param>
    public static Rectangle Tab(string edge, int along, Size size, int gap, Rectangle area, IReadOnlyList<Rectangle> others)
    {
        Rectangle At(int v) => edge switch
        {
            "top" => new(Math.Clamp(v, area.Left, area.Right - size.Width), area.Top, size.Width, size.Height),
            "left" => new(area.Left, Math.Clamp(v, area.Top, area.Bottom - size.Height), size.Width, size.Height),
            _ => new(area.Right - size.Width, Math.Clamp(v, area.Top, area.Bottom - size.Height), size.Width, size.Height),
        };
        IEnumerable<int> spots = edge == "top"
            ? others.SelectMany(o => new[] { o.Left - gap - size.Width, o.Right + gap })
            : others.SelectMany(o => new[] { o.Top - gap - size.Height, o.Bottom + gap });
        var want = At(along);
        return spots.Select(At).Prepend(want).Where(r => Free(r, gap, others)).OrderBy(r => Far(r, want)).Append(want).First();
    }

    /// <summary>An open note, as near as possible to where he left it. When the screen has no room for the gap, it covers as little as possible.</summary>
    public static Rectangle Note(Rectangle want, int gap, Rectangle area, IReadOnlyList<Rectangle> others)
    {
        Rectangle At(int x, int y) => new(Math.Clamp(x, area.Left, Math.Max(area.Left, area.Right - want.Width)), Math.Clamp(y, area.Top, Math.Max(area.Top, area.Bottom - want.Height)), want.Width, want.Height);
        var home = At(want.X, want.Y);
        var xs = others.SelectMany(o => new[] { o.Left - gap - want.Width, o.Right + gap }).Prepend(home.X).ToList();
        var ys = others.SelectMany(o => new[] { o.Top - gap - want.Height, o.Bottom + gap }).Prepend(home.Y).ToList();
        return xs.SelectMany(x => ys.Select(y => At(x, y))).OrderBy(r => others.Sum(o => Covered(r, o, gap))).ThenBy(r => Far(r, home)).First();
    }

    static bool Free(Rectangle r, int gap, IReadOnlyList<Rectangle> others) => others.All(o => Covered(r, o, gap) == 0);
    static long Covered(Rectangle r, Rectangle o, int gap) { var c = Rectangle.Intersect(r, Rectangle.Inflate(o, gap, gap)); return (long)c.Width * c.Height; }
    static int Far(Rectangle a, Rectangle b) => Math.Abs(a.X - b.X) + Math.Abs(a.Y - b.Y);
}
