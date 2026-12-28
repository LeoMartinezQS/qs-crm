// Run: dotnet run --project recorder/Tests            rules, files, web part (no internet, no models)
//      dotnet run --project recorder/Tests -- speech <model folder> <folder with you.wav and them.wav>   transcript and echo on spoken test calls
//      dotnet run --project recorder/Tests -- summary <ollama model>                 summary checks (needs Ollama)
//      dotnet run --project recorder/Tests -- windows <QuickSellRecorder.exe> <Quo.exe> <folder with voices> <folder for pictures> <installer>   (in the build)
//      dotnet run --project recorder/Tests -- note <QuickSellRecorder.exe> <folder for pictures>   the follow-up note with a pretend CRM (in the build)
using QuickSell.Recorder.Tests;
var failed = args.FirstOrDefault() switch
{
    "model" => await Model(args[1]),
    "speech" => await Speech.Run(args[1], args[2]),
    "summary" => await Summaries.Run(args[1]),
    "windows" => await OnWindows.Run(args[1], args[2], args[3], args[4], args[5]),
    "note" => await OnNote.Run(args[1], args[2]),
    _ => await Rules.Run(),
};
Console.WriteLine(failed == 0 ? "All passed" : $"{failed} FAILED");
return failed == 0 ? 0 : 1;

/* The program's own download, so that is tested as well. */
static async Task<int> Model(string folder)
{
    var last = -1;
    await QuickSell.Recorder.Setup.GetModel(folder, p => { if (p / 20 != last) Console.WriteLine($"model {p}%"); last = p / 20; });
    await QuickSell.Recorder.Setup.GetLive(folder, _ => { });
    await QuickSell.Recorder.Setup.GetFix(folder);
    return QuickSell.Recorder.Setup.HasFix(folder) && QuickSell.Recorder.Setup.HasLive(folder) && QuickSell.Recorder.Setup.HasModel(folder) ? 0 : 1;
}
