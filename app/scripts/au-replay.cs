// FR-32：在隔離的 .NET 程序直接使用 Neuro 的來源，不載入遊戲或舊錄影器。
using System;
using System.Text.Json;
using Neuro.Goals;
using Neuro.Recording;

// 隱藏的真身、飛艇出生點、燈外門況不能改變輸出。只比較來源端實際送出的位元組。
static string Capture(int hidden, bool light, bool swap)
{
    var recorder = new SyntheticReplay(32);
    var first = new SyntheticReplay.Person(swap ? 2 : 1, 5, 1);
    var next = first with { TrueId = swap ? 1 : 2, X = 2 };
    var lost = first with { X = hidden, InCamera = false };
    recorder.Sight(0, new[] { lost, next, first }, light, false, 8);
    recorder.Sight(10, new[] { lost, first with { Invisible = true }, next with { InVent = true } }, light, false, 8);
    recorder.Sight(20, new[] { first, next with { Blocked = true }, lost with { InCamera = true, Lit = false } }, light, false, 8);
    return JsonSerializer.Serialize(recorder.Rows);
}
var a = Capture(10, true, true);
if (a != Capture(99, false, false)) throw new Exception("隱藏資訊外洩");
var frames = JsonDocument.Parse(a).RootElement;
var seen = frames[0].GetProperty("data").GetProperty("actors");
if (seen.GetArrayLength() != 2 || seen[0].GetProperty("track").GetInt32() == seen[1].GetProperty("track").GetInt32() ||
    frames[1].GetProperty("data").GetProperty("actors").GetArrayLength() != 0 ||
    seen[0].GetProperty("track").GetInt32() == frames[2].GetProperty("data").GetProperty("actors")[0].GetProperty("track").GetInt32())
    throw new Exception("同色或離開視野後錯誤接回");
foreach (int delay in new[] { 0, 5000, 15000, -1 })
    Console.WriteLine(JsonSerializer.Serialize(SyntheticGoals.Kill(delay)));
Console.WriteLine(JsonSerializer.Serialize(SyntheticGoals.Door()));
Console.WriteLine(JsonSerializer.Serialize(SyntheticGoals.TaskWait()));
