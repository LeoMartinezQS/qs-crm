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
            if (at < them.Length) Array.Copy(them, at, far[0], 0, Math.Min(Frame, them.Length - at));
            Check(apm.ProcessReverseStream(far, sc, sc, outFar));
            apm.SetStreamDelayMs(0);
            Check(apm.ProcessStream(near, sc, sc, outNear));
            Array.Copy(outNear[0], 0, o, at, Frame);
        }
        return o;
    }

    static void Check(ApmError e)
    {
        if (e != ApmError.NoError) throw new InvalidOperationException("Echo remover: " + e);
    }
}
