// 腳本老師（汀晚專案加的，SPEC FR-32）：沒接神經網路時，用模組的 A* 尋路自己在自由練習模式跑任務，
// 讓 Recorder 把每一幀錄下來，當神經網路的訓練資料（
// 開關是環境變數 WANWAN_AU_TEACHER（值是地圖名：Skeld／MiraHQ／Polus／Airship，逗號隔開就輪流）；沒設就完全不動。
using System;
using System.Linq;
using Neuro.Communication.AmongUsAI;
using Neuro.Events;
using Neuro.Movement;
using Neuro.Pathfinding;
using Neuro.Recording.Tasks;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Teacher;

// 在地圖裡：每個物理幀把
[RegisterInIl2Cpp, FullShipStatusComponent]
public sealed class ScriptTeacher : MonoBehaviour
{
    public static readonly string[] Maps = (Environment.GetEnvironmentVariable("WANWAN_AU_TEACHER") ?? "")
        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    public static bool Enabled => Maps.Length > 0;

    private const float StuckSeconds = 60f; // 同一個目標這麼久還沒做完，算這一局卡住
    private const float StartSeconds = 5f; // 剛進地圖先等尋路格子建好
    private const float RoundSeconds = 600f; // 一局最多錄這麼久

    public ScriptTeacher(IntPtr ptr) : base(ptr)
    {
    }

    private int _targetId;
    private readonly System.Collections.Generic.HashSet<int> _skip = new();
    private float _targetTime;
    private float _idleTime;
    private float _logTime;
    private float _aliveTime;
    private bool _left;

    private void FixedUpdate()
    {
        if (!Enabled || _left) return;
        if (!PlayerControl.LocalPlayer || !MovementHandler.Instance || !PathfindingHandler.Instance) return;
        if (MeetingHud.Instance || Minigame.Instance) return;

        // 自由練習裡任務全做完時，遊戲會跳一個提示框（說這是練習模式、再發一批任務），沒按掉人不能動：自己按掉
        if (HudManager.Instance && HudManager.Instance.Dialogue && HudManager.Instance.Dialogue.gameObject.activeInHierarchy)
        {
            Info("[老師] 按掉遊戲的提示框");
            HudManager.Instance.Dialogue.Hide();
        }

        // 她在下目標（入口有人連著）：老師不挑目標、不換局，只留上面按提示框那一段
        if (Neuro.Goals.GoalServer.HasClient)
        {
            if (MovementSuggestion.Instance) MovementSuggestion.Instance.ClearSuggestion<ScriptTeacher>();
            return;
        }

        _aliveTime += Time.fixedDeltaTime;
        if (_aliveTime < StartSeconds) return;

        // 一局最多錄這麼久就換下一局（錄影檔不會太大、地圖能輪流）
        if (_aliveTime > RoundSeconds)
        {
            Leave($"錄滿 {RoundSeconds} 秒");
            return;
        }

        // 選定一個任務就做到它不用再做為止（每一幀都重挑最近的，會在兩個差不多遠的任務之間來回走）
        var open = ConsoleFinder.GetOpenableConsoles(true).Where(c => !_skip.Contains(c.GetInstanceID())).ToList();
        Component target = open.FirstOrDefault(c => c.GetInstanceID() == _targetId);
        if (!target)
        {
            target = open
                .Select(c => (console: c, length: PathfindingHandler.Instance.GetPathLength(c)))
                .Where(e => e.length >= 0)
                .OrderBy(e => e.length)
                .Select(e => e.console)
                .FirstOrDefault();
        }

        if (!target)
        {
            // 尋路是另一條執行緒算的，剛問的那一幀還沒有答案；連續 3 秒都沒有目標才算做完
            _targetId = 0;
            if (MovementSuggestion.Instance) MovementSuggestion.Instance.ClearSuggestion<ScriptTeacher>();
            _idleTime += Time.fixedDeltaTime;
            MovementHandler.Instance.ForcedMoveDirection = Vector2.zero;
            if (_idleTime > 3f) Leave("沒有走得到的任務了");
            return;
        }

        _idleTime = 0;

        if (target.GetInstanceID() != _targetId)
        {
            _targetId = target.GetInstanceID();
            _targetTime = 0;
            Info($"[老師] 目標：{target.name}");
        }

        // 把目標交給神經網路：它輸入裡的任務欄全換成這一個（汀晚下目標走的也是這個口），錄影錄到的也是這個樣子
        if (MovementSuggestion.Instance) MovementSuggestion.Instance.SuggestTarget<ScriptTeacher>(target);

        _targetTime += Time.fixedDeltaTime;
        if (_targetTime > StuckSeconds)
        {
            // 這個任務一直做不成（走不到、或小遊戲解不掉）：這一局跳過它，換別的
            Warning($"[老師] {target.name} 超過 {StuckSeconds} 秒沒做成，這一局跳過它");
            _skip.Add(_targetId);
            _targetId = 0;
            return;
        }

        // 下一個路徑點跟神經網路輸入裡看到的提示是同一個（PositionData.NextNodeOffset 也是這樣算）
        Vector2 me = PlayerControl.LocalPlayer.GetTruePosition();
        Vector2 next = PathfindingHandler.Instance.GetFirstNodeInPath(target);

        // 每 5 秒記一行走到哪，卡住時看得出是沒動、路徑沒算出來，還是到了打不開
        _logTime += Time.fixedDeltaTime;
        if (_logTime > 5f)
        {
            _logTime = 0;
            Info($"[老師] 我在 ({me.x:F1},{me.y:F1}) 目標 {target.name} 在 ({target.transform.position.x:F1},{target.transform.position.y:F1}) 下一點 ({next.x:F1},{next.y:F1}) 路長 {PathfindingHandler.Instance.GetPathLength(target):F1} 方向 {MovementHandler.Instance.ForcedMoveDirection}");
        }

        // 神經網路連上了就由它走，老師只管挑目標、按提示框、換局
        if (CommunicationHandler.IsPresentAndConnected) return;

        if (next == Vector2.zero)
        {
            MovementHandler.Instance.ForcedMoveDirection = Vector2.zero;
            return;
        }

        // 量化成 8 個方向（神經網路的輸出也是這 8 個方向）；卡在牆邊時往旁邊挪是 MovementHandler 做的
        Vector2 dir = (next - me).normalized;
        MovementHandler.Instance.ForcedMoveDirection = new Vector2(
            dir.x > 0.5f ? 1f : dir.x < -0.5f ? -1f : 0f,
            dir.y > 0.5f ? 1f : dir.y < -0.5f ? -1f : 0f);
    }

    // 離開這一局回主選單（Recorder 這時把錄影存檔）；主選單的 TeacherAutoStart 會再開下一局
    private void Leave(string why)
    {
        _left = true;
        MovementHandler.Instance.ForcedMoveDirection = Vector2.zero;
        Warning($"[老師] 這一局結束：{why}（{_aliveTime:F0} 秒）");
        AmongUsClient.Instance.ExitGame(DisconnectReasons.ExitGame);
    }
}

// 在主選單：設了 WANWAN_AU_TEACHER 就自己進自由練習模式，地圖照清單輪流
[RegisterInIl2Cpp]
public sealed class TeacherAutoStart : MonoBehaviour
{
    public TeacherAutoStart(IntPtr ptr) : base(ptr)
    {
    }

    private float _menuTime;
    private float _logTime;
    private int _round;

    private void Update()
    {
        if (!ScriptTeacher.Enabled) return;

        // 每 5 秒記一行現在在哪，出問題時看得出卡在哪一步
        _logTime += Time.unscaledDeltaTime;
        if (_logTime > 5f)
        {
            _logTime = 0;
            Info($"[老師] 場景={UnityEngine.SceneManagement.SceneManager.GetActiveScene().name} 地圖={(bool) ShipStatus.Instance} 自由練習={TutorialManager.InstanceExists} 玩家={(bool) PlayerControl.LocalPlayer} 老師在地圖上={(ShipStatus.Instance ? (bool) ShipStatus.Instance.GetComponent<ScriptTeacher>() : false)}");
        }

        // 在地圖裡或還在載入時不算時間
        if (ShipStatus.Instance || !AmongUsClient.Instance) { _menuTime = 0; return; }
        // 遊戲的帳號登入（Steam → Epic 帳號服務）還沒好就按自由練習，會黑畫面卡在連線：等登入好再算時間
        if (!EOSManager.Instance || !EOSManager.Instance.loginFlowFinished || EOSManager.Instance.userId == null) { _menuTime = 0; return; }

        FreeplayPopover popover = FindObjectOfType<FreeplayPopover>(true);
        if (!popover) { _menuTime = 0; return; }

        // 主選單出來後等 8 秒（開場動畫、登入）再進去
        _menuTime += Time.unscaledDeltaTime;
        if (_menuTime < 8f) return;
        _menuTime = float.NegativeInfinity; // 這次主選單只按一次；回到主選單時 popover 是新的，上面會重新歸零

        string name = ScriptTeacher.Maps[_round++ % ScriptTeacher.Maps.Length];
        if (!Enum.TryParse(name, true, out MapNames map))
        {
            Error($"[老師] WANWAN_AU_TEACHER 裡的「{name}」不是地圖名（Skeld／MiraHQ／Polus／Airship）");
            return;
        }

        Warning($"[老師] 第 {_round} 局：自由練習 {map}");
        // 選單沒打開時它和上層的面板是關著的，關著的物件啟動不了開局的協程：一路往上打開
        for (Transform t = popover.transform; t; t = t.parent)
        {
            if (t.gameObject.activeSelf) continue;
            Info($"[老師] 打開 {t.name}");
            t.gameObject.SetActive(true);
        }

        popover.PlayMap(map);
    }
}
