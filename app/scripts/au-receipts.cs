// FR-32：本機模擬用的遊戲物件，搭配 check-au-receipts.js 載入實際擊殺程式。
using System;
using System.Linq;
using System.Collections.Generic;

class UnityObject
{
    // 模擬 Unity 物件的有效性檢查。
    public static implicit operator bool(UnityObject obj) => obj != null;
}
class Info : UnityObject { public bool IsDead; public string PlayerName = "Blue"; public Role Role = new(); }
class Role : UnityObject { public bool IsImpostor { get; set; } }
class PlayerControl : UnityObject
{
    public static PlayerControl LocalPlayer = new() { AmOwner = true, PlayerId = 0 };
    public Info Data = new();
    public bool AmOwner;
    public byte PlayerId = 1;
    public float killTimer { get; set; }
    // 所有人都在測試房間。
    public int GetTruePosition() => 0;
}
class Time { public static float unscaledTime; }
class MeetingHud { public static bool Instance { get; set; } }
class KillButton : UnityObject
{
    public PlayerControl currentTarget = new();
    public int Clicks;
    // 只記按鍵次數，死亡與回執由情境分別提供。
    public void DoClick() => Clicks++;
}
class HudManager : UnityObject { public KillButton KillButton = new(); public static HudManager Instance = new(); }
enum MurderResultFlags { NULL = 0, Succeeded = 1, FailedError = 2, FailedProtected = 4, DecisionByHost = 8 }
class Mathf
{
    // 對應遊戲的整秒進位。
    public static int CeilToInt(float f) => (int)Math.Ceiling(f);
    // 回傳較大的數。
    public static float Max(float f, float g) => Math.Max(f, g);
}
class GoalServer
{
    public static bool HasClient = true;
    public static List<string> Events = new();
    // 記下實際通知的先後順序。
    public static void Push(Dictionary<string, object> d) => Events.Add(d["event"].ToString());
}
class GoalHandler : UnityObject
{
    public static GoalHandler Instance;
    string GoalId = "first", _goal = "kill", _killWhen = "now", _note = "", _fixName = "", result = "";
    byte _playerId = 1;
    float _keep = 0;

    // 記下每次成功或失敗的原因。
    void Finish(string status, string note) { _goal = ""; result = note; GoalServer.Events.Add(status); }
    // 固定位置和視野，避免依賴實際場景。
    string RoomName(int x) => "測試房間";
    // 測試可見兇手。
    bool VisiblePlayer(PlayerControl p) => true;
    // 測試可見死者。
    bool InSight(int p) => true;
    // 目標在附近。
    bool Sees(PlayerControl p) => true;
    // 不放其他目擊者。
    IEnumerable<PlayerControl> Others() => Array.Empty<PlayerControl>();
    // 只放一個目標。
    PlayerControl PlayerById(byte id) => HudManager.Instance.KillButton.currentTarget;
    // 免去實際移動。
    bool StepFollow(PlayerControl p) => true;

    /* 模組方法 */

    // 執行單一情境，事件或原因不符時丟出錯誤。
    static void Replay(string test)
    {
        Time.unscaledTime = 0;
        HudManager.Instance = new();
        var button = HudManager.Instance.KillButton;
        var me = PlayerControl.LocalPlayer;
        var victim = button.currentTarget;
        var h = Instance = new GoalHandler();
        GoalServer.Events.Clear();
        // 多發、少發或順序不對都要報錯。
        void Check(string expected)
        {
            var actual = string.Join(",", GoalServer.Events);
            if (actual != expected) throw new Exception($"預期 {expected}，收到 {actual}");
        }

        if (test == "修破壞")
        {
            h._goal = "task";
            if (h.GoalState().ContainsKey("fix")) throw new Exception("一般任務被標成修破壞");
            h._fixName = "FixLights";
            if (h.GoalState().GetValueOrDefault("fix") is not true) throw new Exception("快照沒有標記修破壞");
            return;
        }
        if (test is not ("手動" or "目擊")) h.StepKill();
        Check("");
        if (test == "無回應")
        {
            for (int j = 1; j <= 60; j++) { Time.unscaledTime = j / 10f; h.StepKill(); }
            if (button.Clicks != 3) throw new Exception("按鍵次數 " + button.Clicks);
            Check("failed");
            return;
        }
        if (test == "只有死亡沒有回執")
        {
            victim.Data.IsDead = true;
            Time.unscaledTime = 1.5f;
            h.StepKill();
            Check("");
            Time.unscaledTime = 2.2f;
            h.StepKill();
            Check("failed");
            return;
        }
        if (test == "取消") h._goal = "go";
        if (test == "同人重下") { h.GoalId = "second"; h._attempts = 0; }
        var flags = test == "保護" ? MurderResultFlags.FailedProtected : MurderResultFlags.Succeeded;
        MurderPatch(test is "目擊" or "別人動手" ? new PlayerControl() : me, victim, flags);
        if (test == "延遲") { Time.unscaledTime = .2f; h.ResolveDeaths(); Check(""); }
        victim.Data.IsDead = test is not ("未死亡" or "保護");
        if (test == "快照先到") h.State();
        Time.unscaledTime = .6f;
        h.ResolveDeaths();
        h.ResolveDeaths();
        if (test == "同人重下")
        {
            h.StepKill();
            if (h.result != "Blue 已經死了") throw new Exception(h.result);
        }
        Check(test switch {
            "未死亡" or "保護" => "failed",
            "取消" => "killed",
            "目擊" or "別人動手" => "saw",
            "快照先到" => "killed,done,state",
            "同人重下" => "killed,failed",
            _ => "killed,done"
        });
    }

    // 跑完全部情境，任一項出錯即以失敗結束。
    static int Main()
    {
        var tests = new[] { "正常", "保護", "無回應", "未死亡", "延遲", "手動", "取消", "目擊", "只有死亡沒有回執", "別人動手", "快照先到", "同人重下", "修破壞" };
        int failed = 0;
        foreach (string test in tests)
        {
            try { Replay(test); }
            catch (Exception e) { failed++; Console.Error.WriteLine($"FR-32 {test} 失敗　{e.Message}"); }
        }
        Console.WriteLine($"FR-32 模組離線測試　{tests.Length - failed}／{tests.Length} 通過");
        return failed == 0 ? 0 : 1;
    }
}
