// 測試用：替 YouTube 真人實況的走路軌跡算
// 在一局裡（自由練習就可以）送 {"do":"walk_inputs","points":[[x,y,目標x,目標y],…]}——座標是身體的位置（transform，影片畫面中心對到的那個）。
// 每一點把自己瞬間移過去，用她玩的時候同一套程式（PositionData.Create、LocalPlayerRecorder.ObstacleDistance）算往目標的路和八個方向離牆多遠，
// 全部算完移回原位（同一幀裡做完，遊戲的物理和錄影都看不到移過去的樣子）。路線用 Immediate 馬上算，不等背景執行緒。
// 回傳 { ok, offset:[腳底比身體偏多少], camera:[鏡頭現在比身體偏多少], rows:[[路長, 方向x, 方向y, 下一個路點x, y, 牆0…牆7, 前方路線 10 個點的 x,y…], …] }（走不到的路長 -1）。
using System.Collections.Generic;
using System.Text.Json;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Pathfinding;
using Neuro.Recording.Common;
using Neuro.Recording.LocalPlayer;
using UnityEngine;
using Vector2 = UnityEngine.Vector2;

namespace Neuro.Goals;

public static class WalkInputs
{
    private const string Id = "wanwan-walk-inputs"; // 尋路的代號（結果暫存用）

    // 算一批點；回傳要送回去的 dict
    [HideFromIl2Cpp]
    public static Dictionary<string, object> Compute(JsonElement req)
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        if (!ShipStatus.Instance || !me || !PathfindingHandler.Instance) return GoalServer.Fail("不在一局裡");
        if (!TutorialManager.InstanceExists) return GoalServer.Fail("只有自由練習能算走路輸入（會把角色瞬間移過去，真人局不做）");
        if (!req.TryGetProperty("points", out JsonElement points) || points.ValueKind != JsonValueKind.Array) return GoalServer.Fail("要給 points：[[x,y,目標x,目標y],…]");

        Vector3 home = me.transform.position;
        Vector2 offset = me.Collider.offset;
        Vector3 cam = Camera.main ? Camera.main.transform.position : home;
        List<float[]> rows = new();
        PathfindingHandler.Instance.Immediate = true;
        try
        {
            foreach (JsonElement p in points.EnumerateArray())
            {
                me.transform.position = new Vector3(p[0].GetSingle(), p[1].GetSingle(), home.z);
                Vector2 feet = me.GetTruePosition(), goal = new Vector2(p[2].GetSingle(), p[3].GetSingle()) + offset;
                PositionData d = PositionData.Create(goal, Id);
                d.AddAhead(PathfindingHandler.Instance.GetPath(goal, Id), goal); // 跟 TaskData.CreateFake 一樣的前方路線
                float[] row = new float[13 + 2 * PositionData.AheadCount];
                row[0] = d.TotalDistance;
                row[1] = d.NextNodeOffset.X;
                row[2] = d.NextNodeOffset.Y;
                row[3] = d.NextNodePosition.X;
                row[4] = d.NextNodePosition.Y;
                for (int i = 0; i < 8; i++) row[5 + i] = LocalPlayerRecorder.ObstacleDistance(feet, i);
                for (int i = 0; i < PositionData.AheadCount; i++)
                {
                    row[13 + 2 * i] = d.PathAhead[i].X;
                    row[14 + 2 * i] = d.PathAhead[i].Y;
                }

                rows.Add(row);
            }
        }
        finally
        {
            PathfindingHandler.Instance.Immediate = false;
            me.transform.position = home;
        }

        return new Dictionary<string, object>
        {
            ["ok"] = true,
            ["offset"] = new[] { offset.x, offset.y },
            ["camera"] = new[] { cam.x - home.x, cam.y - home.y },
            ["rows"] = rows,
        };
    }
}
