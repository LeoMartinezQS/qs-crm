// Quo.exe call <wav> <seconds> [seconds until the microphone closes]
//   starts a helper like the real app does; the helper opens the microphone and plays the other person
// Quo.exe play <wav> <seconds>      only plays
// Quo.exe mic <seconds>             only opens the microphone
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
    case "play": using (Play(args[1])) Thread.Sleep(TimeSpan.FromSeconds(N(2, 10))); break;
    case "mic": using (Mic()) Thread.Sleep(TimeSpan.FromSeconds(N(1, 10))); break;
}
