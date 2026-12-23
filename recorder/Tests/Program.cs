// Run: dotnet run --project recorder/Tests            rules, files, web part (no internet, no models)
//      dotnet run --project recorder/Tests -- speech <model folder> <folder with you.wav and them.wav>   transcript and echo on spoken test calls
//      dotnet run --project recorder/Tests -- summary <ollama model>                 summary checks (needs Ollama)
using QuickSell.Recorder.Tests;
var failed = args.FirstOrDefault() switch
{
    "speech" => Speech.Run(args[1], args[2]),
    "summary" => await Summaries.Run(args[1]),
    _ => await Rules.Run(),
};
Console.WriteLine(failed == 0 ? "All passed" : $"{failed} FAILED");
return failed == 0 ? 0 : 1;
