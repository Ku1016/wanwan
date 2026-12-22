// FR-32：以 .NET 8 的向量和合成房間重播真正的離場判斷，完全不載入遊戲。
using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;

class Time { public static float unscaledTime = 10; }
class Meeting { public static string Round = "r", Id = ""; }
class Role { public bool IsImpostor = true; }
class Info { public Role Role = new(); }
class PlayerControl
{
    public static PlayerControl LocalPlayer = new();
    public Info Data = new();
    public bool inVent;
}
record Room(Vector2 center, bool Inside)
{
    public Room roomArea => this;
    public Room bounds => this;
    // 測試資料已標好哪間是原房間。
    public bool OverlapPoint(Vector2 point) => Inside;
}
class PathfindingHandler
{
    public static PathfindingHandler Instance = new();
    // 測試用的房間以中心為目標。
    public Vector2 RoomPoint(Room room) => room.center;
}
class GoalHandler
{
    string GoalId = "g", _goal = "", status = "";
    (string Goal, float Until, object Position) _departure = ("g", 12, Vector2.Zero);
    bool route = true;
    Vector2 Me, _scene = Vector2.Zero, _point, marker;
    List<Room> rooms = new();
    // 回傳當下可以選擇的導航點。
    List<Room> Rooms() => rooms;
    // 記住移動和停止結果。
    void MoveMarker(Vector2 point) => marker = point;
    // 留下到達或中斷狀態。
    void Finish(string result, string note) => status = result;
    // 核對仍有原本的尋路上限。
    bool Reachable(string where, float seconds) => route && seconds == 6f;
    /* 離場方法 */

    // 驗收每筆預期，錯誤時指出情境。
    static void Check(bool pass, string name)
    {
        if (!pass) throw new Exception(name);
        Console.WriteLine("通過 " + name);
    }

    // 依序重播過期、狀態改變、行走及到達。
    static void Main()
    {
        var g = new GoalHandler();
        bool Ok() => g.CanDepart("g", "r");
        Check(Ok(), "剛完成同一個擊殺");
        Check(!g.CanDepart("舊","r") && !g.CanDepart("g","另一局"), "不套用舊目標與其他局");
        g._goal = "go"; Check(!Ok(), "不能蓋掉新目標"); g._goal = "";
        Meeting.Id = "m"; Check(!Ok(), "會議不接續"); Meeting.Id = "";
        Time.unscaledTime = 12; Check(!Ok(), "遲到不執行"); Time.unscaledTime = 10;
        var me = PlayerControl.LocalPlayer;
        me.inVent = true; Check(!Ok(), "管內不自動移動"); me.inVent = false;
        g.rooms.Add(new Room(new(7,0),true)); g.rooms.Add(new Room(new(1,0),false));
        Check(!g.DeparturePoint(out _), "原房間和太近的房間都排除");
        g.rooms.Add(new Room(new(12,0),false)); g.rooms.Add(new Room(new(6,0),false));
        Check(g.DeparturePoint(out g._point) && g._point.X == 6f, "選擇附近方向");
        Check(g.TakeDeparture("g","r") && !g.TakeDeparture("g","r"), "離場許可只能使用一次");
        g._departure = default;
        Check(!g.TakeDeparture("g","r"), "已停止就拒絕舊目標");
        g.route = false;
        Check(!g.StepDeparture(), "無路不繼續");
        g.route = true;
        g.Me = new(3.9f,0);
        Check(g.StepDeparture() && g.marker == g._point && g.status == "", "向外走");
        g.Me = new(4f,0);
        Check(!g.StepDeparture() && g.status == "done", "走離四單位立即停");
        g.Me = new(3,0); g.EndDeparture(); Check(g.status == "done", "六秒已到三單位");
        g.Me = new(2.99f,0); g.EndDeparture(); Check(g.status == "failed", "六秒未離場");
        g._departure = ("g", 12, Vector2.Zero);
        me.Data.Role.IsImpostor = false;
        Check(!Ok() && !g.StepDeparture() && g.status == "interrupted", "切換陣營中斷");
    }
}
