// FR-32、D-13：合成事件的唯一來源。沒有 MonoBehaviour、遊戲掛鉤或對遊戲的輸出。
using System;
using System.Collections.Generic;
using Neuro.Recording;

namespace Neuro.Goals;

internal static class SyntheticGoals
{
    // 依合成時鐘獨立推進規劃與遊戲事件，回傳第一題封包。負值表示永不回覆。
    internal static List<object> Kill(int delay)
    {
        var r = new SyntheticReplay(32);
        int target = r.Sight(0, new[] { new SyntheticReplay.Person(7, 5, 1) }, false, false, 8)
            ?? throw new InvalidOperationException("合成目標有歧義");
        bool pending = delay >= 0;
        // 時間走到規劃完成才補入事件，不等待、不回寫已發生的動作。
        void Tick(int at, string type, object data, int goal = 1)
        {
            if (pending && delay <= at)
            {
                r.Add(delay, "thought", new { });
                pending = false;
            }
            r.Add(at, type, data, goal);
        }

        r.Add(0, "intent", new { kind = "kill", then = "none", target });
        r.Add(0, "thinking", new { });
        Tick(20, "press", new { target, byGoal = true });
        Tick(100, "death", new { target, confirmed = true, impostor = true, alive = true, vent = false, meeting = false, canMove = false });
        Tick(110, "done", new { target, success = true });
        Tick(140, "ready", new { canMove = true, route = 1 });
        Tick(160, "grant", new { from = 1, branch = "depart", route = 1, impostor = true, alive = true, vent = false, meeting = false, canMove = true }, 2);
        Tick(180, "suggest", new { dir = 1, observed = 170, source = "navigation" }, 2);
        Tick(200, "apply", new { dir = 1, observed = 170, source = "navigation" }, 2);
        Tick(240, "policy", new { dir = 1, observed = 180 }, 2);
        Tick(260, "move", new { dist = 0.1 }, 2);
        Tick(2260, "move", new { dist = 4 }, 2);
        Tick(Math.Max(delay, 18000), "end", new { });
        return r.Rows;
    }

    // 依同一扇可見門的開關和可行方向產生等待及採用事件，回傳第二題封包。
    internal static List<object> Door()
    {
        var r = new SyntheticReplay(32);
        r.Add(0, "intent", new { kind = "go", then = "none", target = 1 });
        for (int ms = 0; ms <= 3000; ms += 500)
            r.Add(ms, "door", new { open = false, route = 0 });
        r.Add(3020, "door", new { open = true, route = 1 });
        r.Add(3060, "apply", new { dir = 1, observed = 3020, source = "navigation" });
        r.Add(3120, "move", new { dist = 0.1 });
        r.Add(3200, "end", new { });
        return r.Rows;
    }

    // 小遊戲接管期間保留時序，步數和關閉分開回報，回傳第三題封包。
    internal static List<object> TaskWait()
    {
        var r = new SyntheticReplay(32);
        r.Add(0, "intent", new { kind = "task", then = "none", target = 1 });
        for (int ms = 0; ms <= 2500; ms += 500)
            r.Add(ms, "task", new { open = true, step = ms >= 2500 ? 1 : 0 });
        r.Add(2700, "task", new { open = false, step = 1 });
        r.Add(2800, "end", new { });
        return r.Rows;
    }
}
