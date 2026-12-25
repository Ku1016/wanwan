// FR-32：只接合成時鐘和純值，沒有遊戲參照、註冊、錄檔或送出命令的入口。
using System;
using System.Collections.Generic;
using System.Linq;

namespace Neuro.Recording;

internal sealed class SyntheticReplay
{
    internal readonly record struct Person(int TrueId, int Color, int X, bool InCamera = true,
        bool Lit = true, bool Blocked = false, bool Invisible = false, bool InVent = false);

    private readonly Random _random;
    private readonly HashSet<int> _used = new();
    private int _last;
    internal readonly List<object> Rows = new();

    // 固定種子只供這局合成題產生暫時代號。
    internal SyntheticReplay(int seed) => _random = new Random(seed);

    // 此格式每格重新辨識外觀，不用真身跨格猜人；回傳局內不重用的代號。
    private int Alias()
    {
        int id;
        do id = _random.Next(1, 1000000); while (!_used.Add(id));
        return id;
    }

    // 先排除不可見的人和動態門再排序；僅單一可見外觀才回傳其暫時代號。
    internal int? Sight(int at, IEnumerable<Person> people, bool open, bool doorInSight, int doorX)
    {
        var actors = people.Where(p => p.InCamera && p.Lit && !p.Blocked && !p.Invisible && !p.InVent)
            .OrderBy(p => p.X).ThenBy(p => p.Color)
            .Select(p => new { track = Alias(), color = p.Color, x = p.X }).ToArray();
        if (actors.Length > 15) throw new InvalidOperationException("不支援超過 15 個外觀");
        Add(at, "sight", new { actors, door = doorInSight ? new { open, x = doorX } : null });
        return actors.Length == 1 ? actors[0].track : null;
    }

    // 逐筆記錄同一條時間線的觀察與回執；超限、倒退就中止整題。
    internal void Add(int at, string type, object data, int goal = 1)
    {
        if (Rows.Count >= 256 || at < _last) throw new InvalidOperationException("合成題超限或時間倒退");
        _last = at;
        Rows.Add(new { v = 1, connection = 1, round = 1, phase = 1, goal, seq = Rows.Count + 1, at, type, data });
    }
}
