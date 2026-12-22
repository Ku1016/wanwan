using System.Linq;
using Neuro.Pathfinding;
using UnityEngine;

namespace Neuro.Recording.Common;

public partial class PositionData
{
    public static PositionData Create(Vector2 position, string pathfindingIdentifier)
    {
        UnityEngine.Vector2 nextNodePos = PathfindingHandler.Instance.GetFirstNodeInPath(position, pathfindingIdentifier);

        return new PositionData
        {
            TotalDistance = PathfindingHandler.Instance.GetPathLength(position, pathfindingIdentifier),
            NextNodePosition = nextNodePos,
            NextNodeOffset = (nextNodePos - PlayerControl.LocalPlayer.GetTruePosition()).normalized
        };
    }

    public static PositionData Create(Vector2 position, int pathfindingIdentifier) => Create(position, pathfindingIdentifier.ToString());

    // 汀晚：控制台用
    // 原本用控制台本身的位置，會把同一個代號的路線蓋回牆的另一邊）
    // 下一個路點用 GetFirstNodeInPath(Component)：嵌在牆上的控制台走到最近的點後要繼續朝控制台頂過去，神經網路看到的也要是這個方向
    public const int AheadCount = 10;    // 前方幾個點
    public const float AheadStep = 0.5f; // 每隔幾格一個點（10 個＝看到前面 5 格）

    // 汀晚：填 PathAhead——沿著
    // 路線比 5 格短就一直停在終點；路上有梯子、移動平台的搭乘點就停在那一點（搭乘要走到點上、朝對面頂，不能穿過去）。
    // 給走路的規則（walk_rules.py）和用真人軌跡練的神經網路（video_walk.py）看前面的路怎麼彎
    public void AddAhead(UnityEngine.Vector2[] path, UnityEngine.Vector2 target)
    {
        UnityEngine.Vector2 feet = PlayerControl.LocalPlayer.GetTruePosition(), prev = feet;
        float walked = 0, want = AheadStep;
        int ride = System.Array.FindIndex(path, PathfindingHandler.Instance.IsTransport);
        foreach (UnityEngine.Vector2 p in ride >= 0 ? path.Take(ride + 1) : path.Append(target))
        {
            float length = UnityEngine.Vector2.Distance(prev, p);
            while (PathAhead.Count < AheadCount && walked + length >= want)
            {
                PathAhead.Add(UnityEngine.Vector2.Lerp(prev, p, (want - walked) / length) - feet);
                want += AheadStep;
            }

            walked += length;
            prev = p;
        }

        while (PathAhead.Count < AheadCount) PathAhead.Add(prev - feet);
    }

    public static PositionData Create(Component component)
    {
        PositionData data = Create(PathfindingHandler.Instance.TargetPoint(component), component.GetInstanceID());
        UnityEngine.Vector2 next = PathfindingHandler.Instance.GetFirstNodeInPath(component);
        data.NextNodePosition = next;
        data.NextNodeOffset = (next - PlayerControl.LocalPlayer.GetTruePosition()).normalized;
        return data;
    }
}
