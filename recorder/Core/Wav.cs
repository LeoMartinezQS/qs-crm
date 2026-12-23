using System.Buffers.Binary;

namespace QuickSell.Recorder;

/// <summary>
/// Writes one side of a call as 16 kHz, 16-bit mono while the call runs. Windows sends nothing while an app is silent,
/// so gaps are filled with silence to keep both sides on the same clock. The size in the header is refreshed every
/// second, and Repair fixes it after a crash, so a call that was cut off still plays.
/// </summary>
public sealed class SideWriter : IDisposable
{
    public const int Rate = 16000;
    /// <summary>Sound that arrives this much later than the clock says is a gap, not jitter.</summary>
    const double GapSeconds = 0.12;
    readonly object gate = new();
    FileStream? file;
    long samples;
    double nextHeader = 1;
    public string FilePath { get; }

    public SideWriter(string path)
    {
        FilePath = path;
        file = new FileStream(path, FileMode.Create, FileAccess.ReadWrite, FileShare.Read);
        Wav.WriteHeader(file, 1, Rate, 0);
    }

    public double Seconds { get { lock (gate) return (double)samples / Rate; } }

    /// <param name="end">Seconds since the recording started, at the end of this piece of sound.</param>
    public void Write(ReadOnlySpan<short> pcm, double end)
    {
        lock (gate)
        {
            if (file == null || pcm.Length == 0) return;
            var gap = (long)(end * Rate) - pcm.Length - samples;
            if (gap > GapSeconds * Rate) Silence(gap);
            var bytes = new byte[pcm.Length * 2];
            for (var i = 0; i < pcm.Length; i++) BinaryPrimitives.WriteInt16LittleEndian(bytes.AsSpan(i * 2), pcm[i]);
            file.Write(bytes);
            samples += pcm.Length;
            Header();
        }
    }

    /// <summary>Fills with silence up to this moment.</summary>
    public void PadTo(double seconds)
    {
        lock (gate)
        {
            if (file == null) return;
            var gap = (long)(seconds * Rate) - samples;
            if (gap > 0) { Silence(gap); Header(); }
        }
    }

    void Silence(long count)
    {
        var zero = new byte[8192];
        samples += count;
        for (var left = count * 2; left > 0; left -= zero.Length) file!.Write(zero, 0, (int)Math.Min(left, zero.Length));
    }

    void Header()
    {
        if ((double)samples / Rate < nextHeader) return;
        nextHeader = (double)samples / Rate + 1;
        Wav.WriteHeader(file!, 1, Rate, samples * 2);
        file!.Seek(0, SeekOrigin.End);
        file.Flush(true);
    }

    public void Dispose()
    {
        lock (gate)
        {
            if (file == null) return;
            Wav.WriteHeader(file, 1, Rate, samples * 2);
            file.Dispose();
            file = null;
        }
    }
}

public static class Wav
{
    public const int HeaderSize = 44;

    public static void WriteHeader(Stream s, int channels, int rate, long dataBytes)
    {
        Span<byte> h = stackalloc byte[HeaderSize];
        "RIFF"u8.CopyTo(h);
        BinaryPrimitives.WriteUInt32LittleEndian(h[4..], (uint)(dataBytes + 36));
        "WAVEfmt "u8.CopyTo(h[8..]);
        BinaryPrimitives.WriteInt32LittleEndian(h[16..], 16);
        BinaryPrimitives.WriteInt16LittleEndian(h[20..], 1);
        BinaryPrimitives.WriteInt16LittleEndian(h[22..], (short)channels);
        BinaryPrimitives.WriteInt32LittleEndian(h[24..], rate);
        BinaryPrimitives.WriteInt32LittleEndian(h[28..], rate * channels * 2);
        BinaryPrimitives.WriteInt16LittleEndian(h[32..], (short)(channels * 2));
        BinaryPrimitives.WriteInt16LittleEndian(h[34..], 16);
        "data"u8.CopyTo(h[36..]);
        BinaryPrimitives.WriteUInt32LittleEndian(h[40..], (uint)dataBytes);
        s.Seek(0, SeekOrigin.Begin);
        s.Write(h);
    }

    /// <summary>Makes the header match what is really in the file. Returns the length in seconds.</summary>
    public static double Repair(string path)
    {
        using var f = new FileStream(path, FileMode.Open, FileAccess.ReadWrite);
        if (f.Length < HeaderSize) { f.SetLength(HeaderSize); WriteHeader(f, 1, SideWriter.Rate, 0); return 0; }
        var data = (f.Length - HeaderSize) / 2 * 2;
        f.SetLength(HeaderSize + data);
        WriteHeader(f, 1, SideWriter.Rate, data);
        return data / 2.0 / SideWriter.Rate;
    }

    /// <summary>Joins both sides into one stereo file: left = you, right = them.</summary>
    public static double Join(string you, string them, string path)
    {
        using var a = new BufferedStream(File.OpenRead(you), 1 << 16);
        using var b = new BufferedStream(File.OpenRead(them), 1 << 16);
        a.Seek(HeaderSize, SeekOrigin.Begin);
        b.Seek(HeaderSize, SeekOrigin.Begin);
        long frames = Math.Max(a.Length, b.Length) / 2 - HeaderSize / 2;
        if (frames < 0) frames = 0;
        var part = path + ".part";
        using (var o = new BufferedStream(new FileStream(part, FileMode.Create, FileAccess.Write), 1 << 16))
        {
            WriteHeader(o, 2, SideWriter.Rate, frames * 4);
            for (long i = 0; i < frames; i++)
            {
                Two(a, o);
                Two(b, o);
            }
        }
        File.Move(part, path, true);
        return (double)frames / SideWriter.Rate;

        static void Two(Stream s, Stream o)
        {
            int x = s.ReadByte(), y = s.ReadByte();
            o.WriteByte((byte)(y < 0 ? 0 : x));
            o.WriteByte((byte)(y < 0 ? 0 : y));
        }
    }

    /// <summary>Reads one channel of a 16-bit file as numbers between -1 and 1.</summary>
    public static float[] Read(string path, int channel = 0)
    {
        var bytes = File.ReadAllBytes(path);
        if (bytes.Length < HeaderSize) return [];
        int channels = Math.Max((short)1, BinaryPrimitives.ReadInt16LittleEndian(bytes.AsSpan(22)));
        var n = (bytes.Length - HeaderSize) / 2 / channels;
        var r = new float[n];
        for (var i = 0; i < n; i++)
            r[i] = BinaryPrimitives.ReadInt16LittleEndian(bytes.AsSpan(HeaderSize + (i * channels + Math.Min(channel, channels - 1)) * 2)) / 32768f;
        return r;
    }

    public static void Write(string path, float[] mono)
    {
        using var f = new BufferedStream(new FileStream(path, FileMode.Create, FileAccess.Write), 1 << 16);
        WriteHeader(f, 1, SideWriter.Rate, mono.Length * 2L);
        Span<byte> two = stackalloc byte[2];
        foreach (var x in mono)
        {
            BinaryPrimitives.WriteInt16LittleEndian(two, (short)Math.Clamp(x * 32767f, -32768f, 32767f));
            f.Write(two);
        }
    }

    /// <summary>The loudest point in each of n equal pieces, 0 to 100, for the sound lines in the CRM.</summary>
    public static int[] Peaks(string path, int channel, int n)
    {
        var s = Read(path, channel);
        var r = new int[n];
        for (var i = 0; i < n; i++)
        {
            int from = (int)((long)s.Length * i / n), to = (int)((long)s.Length * (i + 1) / n);
            float max = 0;
            for (var j = from; j < to; j++) max = Math.Max(max, Math.Abs(s[j]));
            r[i] = (int)Math.Round(100 * Math.Min(1, Math.Sqrt(max)));
        }
        return r;
    }
}

/// <summary>48 kHz to 16 kHz with a low-pass filter, so high sounds do not fold back as noise.</summary>
public sealed class Downsampler
{
    const int Taps = 63;
    static readonly float[] Filter = Make();
    readonly float[] history = new float[Taps];
    int at, phase;

    static float[] Make()
    {
        var h = new float[Taps];
        double sum = 0, cut = 7200.0 / 48000;
        for (var i = 0; i < Taps; i++)
        {
            double x = i - (Taps - 1) / 2.0, w = 0.54 - 0.46 * Math.Cos(2 * Math.PI * i / (Taps - 1));
            h[i] = (float)(w * (x == 0 ? 2 * cut : Math.Sin(2 * Math.PI * cut * x) / (Math.PI * x)));
            sum += h[i];
        }
        for (var i = 0; i < Taps; i++) h[i] /= (float)sum;
        return h;
    }

    public short[] Process(ReadOnlySpan<float> mono48)
    {
        var o = new List<short>(mono48.Length / 3 + 1);
        foreach (var x in mono48)
        {
            history[at] = x;
            at = (at + 1) % Taps;
            if (++phase < 3) continue;
            phase = 0;
            float y = 0;
            for (int i = 0, j = at; i < Taps; i++, j = j + 1 == Taps ? 0 : j + 1) y += Filter[i] * history[j];
            o.Add((short)Math.Clamp(y * 32767f, -32768f, 32767f));
        }
        return o.ToArray();
    }
}
