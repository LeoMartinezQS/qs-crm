using System.Numerics;
using SoundFlow.Extensions.WebRtc.Apm;

namespace QuickSell.Recorder;

/// <summary>
/// Takes the other person's voice out of your side when you use speakers. Runs after the call on the saved files,
/// with WebRTC's echo canceller, and works the delay out by itself. With a headset there is nothing to remove.
/// </summary>
public static class Echo
{
    const int Frame = SideWriter.Rate / 100;

    /// <summary>How much of your side is really the other person, from 0 (headset) to 1.</summary>
    public static double Leak(float[] you, float[] them)
    {
        /* Loudness every 10 ms on both sides; an echo makes your side follow theirs a moment later. */
        static float[] Loud(float[] x) => Enumerable.Range(0, x.Length / Frame).Select(i =>
        {
            float s = 0;
            for (var j = i * Frame; j < (i + 1) * Frame; j++) s += x[j] * x[j];
            return MathF.Log10(s / Frame + 1e-7f);
        }).ToArray();
        float[] a = Loud(you), b = Loud(them);
        double best = 0;
        for (var lag = 0; lag <= 50; lag++)
        {
            var n = Math.Min(a.Length - lag, b.Length);
            if (n < 200) break;
            double sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
            for (var i = 0; i < n; i++)
            {
                double x = a[i + lag], y = b[i];
                sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
            }
            var d = Math.Sqrt((saa - sa * sa / n) * (sbb - sb * sb / n));
            if (d > 1e-9) best = Math.Max(best, (sab - sa * sb / n) / d);
        }
        return best;
    }

    public static float[] Remove(float[] you, float[] them)
    {
        them = InStep(you, them);
        using var apm = new AudioProcessingModule();
        using var cfg = new ApmConfig();
        cfg.SetEchoCanceller(true, false);
        cfg.SetHighPassFilter(true);
        cfg.SetNoiseSuppression(false, NoiseSuppressionLevel.Low);
        cfg.SetGainController1(false, GainControlMode.AdaptiveDigital, 0, 0, false);
        cfg.SetGainController2(false);
        Check(apm.ApplyConfig(cfg));
        Check(apm.Initialize());
        using var sc = new StreamConfig(SideWriter.Rate, 1);
        var o = new float[you.Length];
        float[][] near = [new float[Frame]], far = [new float[Frame]], outNear = [new float[Frame]], outFar = [new float[Frame]];
        for (var at = 0; at + Frame <= you.Length; at += Frame)
        {
            Array.Copy(you, at, near[0], 0, Frame);
            Array.Clear(far[0]);
            { var h = at; if (h < them.Length) Array.Copy(them, h, far[0], 0, Math.Min(Frame, them.Length - h)); }
            Check(apm.ProcessReverseStream(far, sc, sc, outFar));
            apm.SetStreamDelayMs(0);
            Check(apm.ProcessStream(near, sc, sc, outNear));
            Array.Copy(outNear[0], 0, o, at, Frame);
        }
        return o;
    }

    /// <summary>Their side, moved so that its echo on your side always comes the same moment later. When the computer hiccups in the middle of a call
    /// the echo jumps, and the canceller would let some sentences through until it found the new delay.</summary>
    public static float[] InStep(float[] you, float[] them)
    {
        const int size = 1 << 15, hop = SideWriter.Rate, most = SideWriter.Rate / 2, early = SideWriter.Rate / 5, keep = SideWriter.Rate / 25, near = SideWriter.Rate / 250;
        var found = new List<(int At, int Lag)>();
        Complex[] a = new Complex[2 * size], b = new Complex[2 * size];
        for (var at = 0; at + size <= Math.Min(you.Length, them.Length); at += hop)
        {
            var loud = 0f;
            for (var i = 0; i < 2 * size; i++)
            {
                var on = i < size;
                a[i] = on ? you[at + i] : 0;
                b[i] = on ? them[at + i] : 0;
                if (on) loud += them[at + i] * them[at + i];
            }
            if (loud / size < 1e-5) continue;
            Fourier(a, false);
            Fourier(b, false);
            /* Every pitch counts the same, so the echo stands out as one sharp point. */
            for (var i = 0; i < 2 * size; i++) { var x = a[i] * Complex.Conjugate(b[i]); a[i] = x / (x.Magnitude + 1e-9); }
            Fourier(a, true);
            double top = 0, all = 0;
            var lag = 0;
            for (var l = -early; l <= most; l++)
            {
                var v = a[(l + 2 * size) % (2 * size)].Real;
                all += v * v;
                if (v > top) (top, lag) = (v, l);
            }
            if (top > 8 * Math.Sqrt(all / (early + most))) found.Add((at + size / 2, lag));
        }
        /* One odd second is not a jump. */
        var steps = found.Where((f, i) => i > 0 && Math.Abs(found[i - 1].Lag - f.Lag) < near || i + 1 < found.Count && Math.Abs(found[i + 1].Lag - f.Lag) < near).ToList();
        if (steps.Count == 0) return them;
        var o = new float[them.Length];
        var k = 0;
        var now = steps[0].Lag;
        for (var i = 0; i < o.Length; i++)
        {
            while (k + 1 < steps.Count && i >= (steps[k].At + steps[k + 1].At) / 2) k++;
            /* Small differences are left alone, every move costs the canceller a moment. */
            if (Math.Abs(steps[k].Lag - now) >= near) now = steps[k].Lag;
            var from = i - now + keep;
            if (from >= 0 && from < them.Length) o[i] = them[from];
        }
        return o;
    }

    static void Fourier(Complex[] x, bool back)
    {
        var n = x.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            var bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) (x[i], x[j]) = (x[j], x[i]);
        }
        var turn = new Complex[n / 2];
        for (var i = 0; i < n / 2; i++) turn[i] = Complex.FromPolarCoordinates(1, (back ? 2 : -2) * Math.PI * i / n);
        for (var len = 2; len <= n; len <<= 1)
            for (var i = 0; i < n; i += len)
                for (int j = 0, s = n / len; j < len / 2; j++)
                {
                    Complex u = x[i + j], v = x[i + j + len / 2] * turn[j * s];
                    (x[i + j], x[i + j + len / 2]) = (u + v, u - v);
                }
    }

    static void Check(ApmError e)
    {
        if (e != ApmError.NoError) throw new InvalidOperationException("Echo remover: " + e);
    }
}
