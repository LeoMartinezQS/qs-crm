namespace QuickSell.Recorder.Tests;

static class Summaries
{
    static List<Line> L((string Who, string Text)[] c) => c.Select((x, i) => new Line { T = i * 5, End = i * 5 + 4, Who = x.Who, Text = x.Text }).ToList();

    public static async Task<int> Run(string model)
    {
        var s = new Summarizer(model);
        if (await s.Ready() != true) { var last = -1; await s.Pull(p => { if (p / 25 != last) Console.WriteLine($"downloading {p}%"); last = p / 25; }); }
        async Task<CallRecord> Do(string what, (string, string)[] call, string who = "", string name = "")
        {
            var c = new CallRecord { Lines = L(call), Who = who, Name = name };
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var raw = await s.Ask(c.Lines, Summarizer.Known(c));
            Summarizer.Apply(c, raw);
            Console.WriteLine($"\n--- {what} ({clock.Elapsed.TotalSeconds:0} s)\nraw: {Json.To(raw)}\nkept: name={c.Name} who={c.Who} address={c.Address} city={c.City} label={c.Label}\nmain: {c.Main}\nsummary: {c.Summary}\nnext: {c.Next}\nfacts: {string.Join("; ", c.Facts.Select(f => $"{f.Text} @{f.T}"))}");
            if (c.Lines.Any(l => l.Who == "them"))
            {
                clock.Restart();
                c.Report = Summarizer.Build(c, await s.AskReport(c.Lines, Summarizer.Known(c)), new DateOnly(2026, 12, 24));
                Console.WriteLine($"report ({clock.Elapsed.TotalSeconds:0} s)\n" + string.Join("\n", c.Report.Parts().Select(p => $"  {p.Name}: {p.Text}")));
            }
            return c;
        }
        var a = await Do("agent, wants an offer", Speech.Call, "agent", "Pat Example");
        T.Is(a.Summary.Length > 40 && a.Next.Contains("offer", StringComparison.OrdinalIgnoreCase), "summary and next step");
        T.Is(a.Facts.Count >= 2 && a.Facts.All(f => f.Text.Contains("furnace", StringComparison.OrdinalIgnoreCase) ? f.T == 35 : !f.Text.Contains("roof", StringComparison.OrdinalIgnoreCase) || f.T == 25), "facts point to the right line");
        T.Is(a.Label != "", "worth following up");
        T.Is(!a.Main.Contains("cash", StringComparison.OrdinalIgnoreCase), "your offer is not theirs");
        var b = await Do("already sold", [("you", "Hi, is the house on Oak Street still available?"), ("them", "No, sorry, it closed last week. You can take it off your list."), ("you", "Okay, thank you."), ("them", "Bye now.")]);
        T.Eq((b.Name, b.Facts.Any(f => f.Text.Contains('$'))), ("", false), "nothing invented on a short call"); T.Eq(b.Label, "", "not a lead");
        var o = await Do("owner, price in words", [("you", "Hi, are you the owner of 45 Maple Drive in Akron?"), ("them", "Yes, I own it. My name is Dana."), ("you", "Would you think about selling it?"), ("them", "Maybe. I would want at least a hundred and twenty five thousand for it. I still owe about forty thousand to the bank."), ("you", "Does it need any work?"), ("them", "The kitchen is old, and the basement gets wet when it rains."), ("you", "When would you like to sell?"), ("them", "Not before summer. Call me back in May."), ("you", "I will. Thanks, Dana.")]);
        T.Eq((o.Name, o.Who), ("Dana", "seller"), "owner"); T.Is(o.Address.Contains("45 Maple"), "address said on the call"); T.Is(o.Next.Contains("May"), "next step"); T.Eq(o.Label, "followup", "follow up");
        T.Is((o.Main + ". " + o.Summary + ". " + string.Join(". ", o.Facts.Select(f => f.Text))).Split('.').Where(x => x.Contains("before summer", StringComparison.OrdinalIgnoreCase)).All(x => x.Contains("not", StringComparison.OrdinalIgnoreCase) || x.Contains("n't")), "\"not before summer\" keeps its meaning");
        T.Eq((a.Report!.Outcome is "Follow-Up Required" or "Interested", b.Report!.Outcome, o.Report!.Outcome), (true, "Not Interested", "Qualified Lead"), "outcomes");
        T.Is(o.Report.Price.Contains("125,000") && o.Report.Condition.Contains("kitchen", StringComparison.OrdinalIgnoreCase) && o.Report.FollowUp.StartsWith("2027-05") && o.Report.Motivation == "", "report: price, condition and follow-up in May, and no made-up reason");
        T.Is(b.Report.Price == "" && b.Report.Condition == "", "report: nothing invented on a short call");
        var u = await Do("just curious", [("you", "Hi, I buy houses in the area. Would you think about selling 12 Elm Street?"), ("them", "Not really. I'm just curious what it's worth."), ("you", "Is there a price that would make you sell?"), ("them", "I don't know. We just put on a new roof and we like it here."), ("you", "Okay, thank you for your time."), ("them", "Sure, bye.")]);
        T.Is(u.Report!.Outcome is "Not Qualified" or "Not Interested" && u.Report.Level == "Low" && u.Report.Price == "", "curious about the value is not a qualified lead");
        var y = await Do("only your side", Speech.Call.Where(l => l.Item1 == "you").ToArray(), "agent", "Pat Example");
        T.Is(y.Summary != "" && !new[] { "furnace", "2021", "January", "89" }.Any(w => (y.Summary + y.Main + y.Next + string.Join(" ", y.Facts.Select(f => f.Text))).Contains(w)), "only your side: a summary with nothing about their answers");
        foreach (var (what, none, call) in new (string, bool, (string, string)[])[]
        {
            ("listing line", true, [("them", "Thank you for calling the property information line. Please enter the house number followed by the pound sign."), ("you", "Hello?"), ("them", "Sorry, I did not get that. Please enter the house number."), ("them", "The property you selected is not an active listing. To speak to an agent, press zero. Goodbye.")]),
            ("voicemail", true, [("them", "Hi, you've reached Pat Example with Sample Realty. I can't come to the phone right now. Please leave a message after the tone and I'll call you back."), ("you", "Hi Pat, I'm calling about 45 Maple Drive. Please call me back.")]),
            ("voicemail without a tone", true, [("them", "Hey, this is Dana. I can't get to the phone, so leave me a message with your name and number and I'll get back to you. Thanks."), ("you", "Hi Dana, I'm calling about 45 Maple Drive. Is it still for sale? Please call me back.")]),
            ("menu, then an agent", false, [("them", "Thank you for calling Sample Realty. Press one for sales."), ("them", "Sample Realty, this is Pat, how can I help?"), ("you", "Hi, is 45 Maple Drive still available?"), ("them", "It is. They want 125,000 for it and the roof is from 2021.")]),
            ("a person who takes a message", false, [("you", "Hi, is Pat there?"), ("them", "She's not available right now. Do you want to leave a message, or should I have her call you?"), ("you", "Yes, it's about 45 Maple Drive."), ("them", "Okay, I'll tell her. What's your number?")]),
            ("a person, active listing", false, [("you", "Hi, is the house on Oak Street still for sale?"), ("them", "No, it is not an active listing anymore. The owner took it off, but he might sell in spring."), ("you", "Okay, can I call you then?"), ("them", "Sure, call me in March.")]),
        })
            T.Eq(await s.NoPerson(L(call)), none, $"{what}: {(none ? "nobody was reached, so no summary" : "a person talked, so it gets a summary")}");
        T.Eq(await s.NoPerson(L(Speech.Call)), false, "a normal call gets a summary");
        return T.Failed;
    }
}
