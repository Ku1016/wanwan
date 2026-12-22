// 她下的目標（汀晚專案加的，SPEC FR-32）：她說去哪／做哪個任務／跟誰，這裡把它變成神經網路的目標
// （MovementSuggestion.SuggestTarget：神經網路輸入的任務欄全換成這一個），怎麼走是神經網路的事。
// 入口有人連著（GoalServer.HasClient）時：沒目標就站著不動、任務不會自己做（她說了才開）、做不到回具體原因。
// 入口沒人連著時這個檔什麼都不管，照原本的（腳本老師或神經網路自己跑）。
// 只給她的角色看得到的：看不到的人只有
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Communication.AmongUsAI;
using Neuro.Events;
using Neuro.Movement;
using Neuro.Pathfinding;
using Neuro.Recording;
using Neuro.Recording.Common;
using Neuro.Recording.Tasks;
using Reactor.Utilities.Attributes;
using UnityEngine;
using Vector2 = UnityEngine.Vector2;

namespace Neuro.Goals;

[RegisterInIl2Cpp, FullShipStatusComponent]
public sealed partial class GoalHandler : MonoBehaviour
{
    public static GoalHandler Instance { get; private set; }

    public GoalHandler(IntPtr ptr) : base(ptr)
    {
    }

    private string _fixName = ""; // 正在修的破壞（fix 目標）
    private const string Kinds = "go、task、tasks、fix、follow、group、flee、stay、idle、wander、report、meeting、kill、vent、sabotage、fake_task、ability";
    private const float ArriveDistance = 0.8f; // 離目的地這麼近算到了（要比尋路的格子 0.22 大，不然路徑是空的）
    private const float TaskSeconds = 60f; // 同一個任務點這麼久沒做成算做不了
    private const float WalkSeconds = 90f; // go 走這麼久還沒到算走不到
    private const float WaitSeconds = 75f; // tasks 剩下的任務都在等（例如檢驗樣本的一分鐘）時，最多站著等這麼久

    private string _goal = ""; // 現在的目標；空的＝沒有
    private bool _moving; // 這個目標要走路（stay、idle 不用）
    private string _note = ""; // 現在在幹嘛（給她看）
    private Dictionary<string, object> _last; // 上一個結束的目標和結果

    private Component _target; // 交給神經網路的目標
    private Transform _marker; // 目的地是一個位置時，用這個看不見的標記當目標
    private PlainShipRoom _room;
    private Vector2 _point;
    private uint _taskId;
    private bool _pickTask; // task 沒給編號：挑最近的，挑到就鎖定
    private int _consoleId;
    private readonly HashSet<int> _skip = new();
    private byte _playerId;
    private byte _bodyId; // report 要報的那具屍體（死者的編號）
    private readonly HashSet<byte> _seenBodies = new(); // 這一局看過的屍體
    private float _keep;
    public static string GoalId { get; private set; } = "";
    private string _reportNote = ""; // report：按下報告鍵了，等開會；開會時用這句回報
    private float _reportAt;
    private bool _close, _lost, _wiggling;
    private bool _opened; // 這個目標期間開過任務的小遊戲（做了至少一步）
    private Vector2 _wiggleDir;
    private float _goalTime, _progressTime, _insideTime, _idleTime, _noPathTime, _thinkTime, _pauseTime, _unseenTime, _wiggleTime;
    private bool _wasMeeting, _wasActive;
    private float _departDeadline;
    private Vector2 _scene;

    // 這一局看過誰在哪（位置、時間）
    private readonly Dictionary<byte, (Vector2 pos, float time)> _seen = new();

    private static Vector2 Me => PlayerControl.LocalPlayer.GetTruePosition();

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;
        Meeting.Reset(); // 新的一局
        _marker = new GameObject("Wanwan Goal Marker").transform;
        _marker.parent = transform;
    }

    private void FixedUpdate()
    {
        if (!PlayerControl.LocalPlayer || PlayerControl.LocalPlayer.Data == null || !MovementHandler.Instance) return;

        foreach (DeadBody body in FindObjectsOfType<DeadBody>())
        {
            if (body && InSight(body.TruePosition)) _seenBodies.Add(body.ParentId);
        }
        foreach (PlayerControl player in PlayerControl.AllPlayerControls)
        {
            if (player.AmOwner || !Sees(player)) continue;
            _seen[player.PlayerId] = (player.GetTruePosition(), Time.time);
            if (TutorialManager.InstanceExists) _seenBodies.Remove(player.PlayerId);
        }

        if (GoalServer.HasClient && !MeetingHud.Instance) WatchVents();

        if (!GoalServer.HasClient)
        {
            _deaths.Clear();
            // 入口沒人用了：放手，照原本的
            if (_wasActive)
            {
                ResetGoal();
                Apply(true);
            }

            _wasActive = false;
            return;
        }

        _wasActive = true;
        ResolveDeaths();

        // 遊戲跳出的提示框開著人就動不了（自由練習任務全做完會跳
        // 提示框開著的那段不算她做不成（不然會被算成某個任務 60 秒沒做成）
        DialogueBox dialog = HudManager.InstanceExists ? HudManager.Instance.Dialogue : null;
        if (dialog && dialog.gameObject.activeInHierarchy)
        {
            string text = dialog.target ? dialog.target.text : "";
            dialog.Hide();
            _progressTime = _noPathTime = _idleTime = 0;
            Info($"[目標] 按掉遊戲的提示框：{text}");
            GoalServer.Push(new Dictionary<string, object> { ["event"] = "dialog", ["text"] = text });
        }

        // 動作中途有事就提早結束，接下來怎麼辦她決定
        bool meeting = MeetingHud.Instance;
        if (_goal == "meeting" && meeting && !_wasMeeting) Finish("done", "按了緊急按鈕，開會了");
        if (_goal == "report" && meeting && !_wasMeeting && _reportNote != "") Finish("done", _reportNote);
        if (_goal != "" && meeting && !_wasMeeting) Finish("interrupted", "開會了");
        if (meeting) _departure = default;
        _wasMeeting = meeting;
        if (_goal != "" && PlayerControl.LocalPlayer.Data.IsDead) Finish("interrupted", "你死了");
        if (_goal != "" && _moving && !CommunicationHandler.IsPresentAndConnected) Finish("failed", "走路的神經網路斷線了");

        if (meeting) Meeting.FreeplayProceed();

        if (_goal == "depart" && Time.unscaledTime >= _departDeadline) EndDeparture();
        if (meeting || Minigame.Instance)
        {
            if (Minigame.Instance && _goal is "task" or "tasks") _opened = true;
            if (Minigame.Instance && _goal == "ability") StepAbility(); // 科學家的生命徵象是一個開著的畫面：要在它開著的時候讀、讀完關掉
            Apply(false);
            return;
        }

        Vector2 holdDirection = Vector2.zero;
        bool move = _goal != "" && Step(ref holdDirection);
        Apply(move && _goal != "", holdDirection);
    }

    // 把這一幀的決定交給身體：要走就把目標給神經網路；不走就站著（holdDirection 是原地晃的方向）
    [HideFromIl2Cpp]
    private void Apply(bool move, Vector2 holdDirection = default)
    {
        MovementHandler.Instance.Hold = !move;
        MovementHandler.Instance.HoldDirection = holdDirection;
        if (!MovementSuggestion.Instance) return;
        if (move && _target && _goal != "") MovementSuggestion.Instance.SuggestTarget<GoalHandler>(_target, int.MaxValue);
        else MovementSuggestion.Instance.ClearSuggestion<GoalHandler>();
    }

    // 現在的目標：名字、說明，有要走去的東西時多給它的位置和尋路算的路線（查她卡在哪用；
    [HideFromIl2Cpp]
    private Dictionary<string, object> GoalState()
    {
        Dictionary<string, object> d = new() { ["goal"] = _goal, ["note"] = _note };
        if (_goal == "task" && _fixName != "") d["fix"] = true; // 修破壞借用 task，顯示仍保留原本的交代。
        if (_target && PathfindingHandler.Instance)
        {
            Vector2 t = _target.transform.position;
            d["target"] = new[] { Math.Round(t.x, 1), Math.Round(t.y, 1) };
            d["path"] = PathfindingHandler.Instance.GetPath(_target).Take(40).Select(p => new[] { Math.Round(p.x, 1), Math.Round(p.y, 1) }).ToList();
            // 現在叫她往哪一點走（多半是路線的第一點；要過消毒門、要頂著牆按控制台時會是別的點）
            Vector2 next = PathfindingHandler.Instance.GetFirstNodeInPath(_target);
            d["next"] = new[] { Math.Round(next.x, 1), Math.Round(next.y, 1) };
            // 走到了卻按不到時看這個：遊戲自己算的
            // 還有遊戲現在選來按的對象是誰（只會選最近的那個能按的）
            Console console = _target.TryCast<Console>();
            if (console)
            {
                float dist = console.CanUse(PlayerControl.LocalPlayer.Data, out bool canUse, out bool couldUse);
                UseButton button = HudManager.Instance ? HudManager.Instance.UseButton : null;
                MonoBehaviour picked = button && button.currentTarget != null ? button.currentTarget.TryCast<MonoBehaviour>() : null;
                d["use"] = $"canUse={canUse} couldUse={couldUse} 距離={(dist > 1000 ? -1 : Math.Round(dist, 2))} 可用距離={console.UsableDistance} 遊戲選的={(picked ? picked.name : "沒有")}";
            }
        }
        return d;
    }

    // 她下目標。回 { ok, note }；做不到時 note 寫具體原因
    [HideFromIl2Cpp]
    public Dictionary<string, object> Set(JsonElement req)
    {
        string goal = GoalServer.Str(req, "goal");
        if (PlayerControl.LocalPlayer.Data.IsDead) return GoalServer.Fail("你已經死了（鬼魂能做的事身體還不會）");
        if (MeetingHud.Instance) return GoalServer.Fail("正在開會，不能走動");

        bool walks = goal is not ("stay" or "idle" or "sabotage") && !(goal == "vent" && PlayerControl.LocalPlayer.inVent);
        if (walks && !CommunicationHandler.IsPresentAndConnected)
            return GoalServer.Fail("走路的神經網路沒連上（play_wanwan.py 沒開），現在只能 stay、idle");

        PlainShipRoom room = null;
        Vector2 point = default;
        uint taskId = 0;
        bool pickTask = false;
        byte playerId = 0;
        string note = "";
        string fixName = ""; // 修破壞時記是哪一種（修好後破壞任務會從清單消失，回報要用）

        switch (goal)
        {
            case "depart":
            {
                if (!TakeDeparture(GoalServer.Str(req, "after"), GoalServer.Str(req, "round")))
                    return GoalServer.Fail("擊殺接續已過期，或目前已有別的安排");
                if (Vector2.Distance(Me, _scene) >= 4f) return GoalServer.Fail("已走離現場，不需繼續走");
                if (!PathfindingHandler.Instance || !DeparturePoint(out point))
                    return GoalServer.Fail("未找到能走離現場的房間方向");
                note = "短暫走離現場";
                break;
            }
            case "go":
            {
                string roomName = GoalServer.Str(req, "room");
                if (roomName != "")
                {
                    room = Rooms().FirstOrDefault(r => string.Equals(r.RoomId.ToString(), roomName, StringComparison.OrdinalIgnoreCase));
                    if (!room) return GoalServer.Fail($"這張地圖沒有叫 {roomName} 的房間。有：{string.Join("、", RoomNames())}");
                    note = $"往 {room.RoomId} 走";
                }
                else if (req.TryGetProperty("x", out _) && req.TryGetProperty("y", out _))
                {
                    point = new Vector2(GoalServer.Num(req, "x", 0), GoalServer.Num(req, "y", 0));
                    note = $"往 ({point.x:F1},{point.y:F1}) 走";
                }
                else
                {
                    return GoalServer.Fail("go 要給 room（房間名）或 x、y");
                }

                break;
            }

            case "task":
            case "tasks":
            {
                if (PlayerControl.LocalPlayer.Data.Role.IsImpostor)
                    return GoalServer.Fail("你是內鬼，清單上的任務是假的（要假裝用 fake_task）");

                List<PlayerTask> todo = Tasks().Where(t => !t.IsComplete).ToList();
                string id = GoalServer.Str(req, "task"); // 任務編號（不叫 id：id 是這個要求自己的編號）
                if (goal == "task" && id != "")
                {
                    PlayerTask task = uint.TryParse(id, out uint parsed) ? Tasks().FirstOrDefault(t => t.Id == parsed) : null;
                    if (!task) return GoalServer.Fail($"沒有編號 {id} 的任務。還沒做完的：{TaskList(todo)}");
                    if (task.IsComplete) return GoalServer.Fail($"{task.TaskType}（編號 {id}）已經做完了。還沒做完的：{TaskList(todo)}");
                    taskId = task.Id;
                    note = $"去做 {task.TaskType}（{task.StartAt}）";
                }
                else
                {
                    if (todo.All(PlayerTask.TaskIsEmergency)) return GoalServer.Fail("沒有還沒做完的任務");
                    pickTask = goal == "task";
                    note = goal == "task" ? "去做最近的任務" : "一個一個做任務，做到沒有為止";
                }

                break;
            }

            case "fix": // 去修正在進行的破壞：船員和內鬼都能修（內鬼去修就是裝好人；2026-11-25 開發需求）
            {
                PlayerTask crisis = Tasks().FirstOrDefault(t => !t.IsComplete && PlayerTask.TaskIsEmergency(t));
                if (!crisis) return GoalServer.Fail("現在沒有正在進行的破壞要修");
                goal = "task"; // 走做一個任務那條路（指定編號就會去那個破壞的控制台）
                taskId = crisis.Id;
                note = $"去修 {crisis.TaskType}（{crisis.StartAt}）";
                fixName = crisis.TaskType.ToString();
                break;
            }

            case "follow":
            case "flee":
            {
                string who = GoalServer.Str(req, "player");
                PlayerControl player = FindPlayer(who);
                if (!player) return GoalServer.Fail($"沒有叫 {who} 的玩家。有：{string.Join("、", Others().Select(p => p.Data.PlayerName))}");
                if (!Sees(player) && !_seen.ContainsKey(player.PlayerId))
                    return GoalServer.Fail($"這一局還沒看到 {player.Data.PlayerName}，不知道他在哪");
                playerId = player.PlayerId;
                note = goal == "follow" ? $"跟著 {player.Data.PlayerName}" : $"離 {player.Data.PlayerName} 遠一點";
                break;
            }

            case "group":
                if (!Others().Any(Sees) && !_seen.Keys.Any(k => !_seenBodies.Contains(k)))
                    return GoalServer.Fail(_seen.Count == 0 ? "這一局還沒看到任何人，不知道人在哪" : "這一局看過的人都死了（你看過他們的屍體），不知道活著的人在哪");
                note = "往人多的地方去";
                break;

            case "stay":
                note = "站在這裡";
                break;

            case "idle":
                note = "站著，偶爾動一下";
                break;

            case "wander":
                note = "隨便走走";
                break;

            case "report":
            {
                string who = GoalServer.Str(req, "player");
                List<DeadBody> bodies = FindObjectsOfType<DeadBody>().Where(b => b && _seenBodies.Contains(b.ParentId)).ToList();
                if (bodies.Count == 0) return GoalServer.Fail("沒有看過的屍體可以報（要先看到屍體）");
                DeadBody body = who == ""
                    ? bodies.OrderBy(b => Vector2.Distance(b.TruePosition, Me)).First()
                    : bodies.FirstOrDefault(b => string.Equals(BodyName(b), who, StringComparison.OrdinalIgnoreCase));
                if (!body) return GoalServer.Fail($"沒看過 {who} 的屍體。看過的：{string.Join("、", bodies.Select(BodyName))}");
                playerId = body.ParentId;
                note = $"去報 {BodyName(body)} 的屍體";
                break;
            }

            case "kill":
            case "vent":
            case "sabotage":
            case "fake_task":
            {
                Dictionary<string, object> no = SetImpostor(goal, req, ref note, ref playerId);
                if (no != null) return no;
                _sabotageAt = 0;
                break;
            }

            case "ability": // 用這個職業的能力（她說的才用）
            {
                Dictionary<string, object> no = SetAbility(req, ref note, ref playerId);
                if (no != null) return no;
                break;
            }

            case "meeting":
            {
                if (PlayerControl.LocalPlayer.RemainingEmergencies <= 0) return GoalServer.Fail("這一局你的緊急會議次數用完了");
                if (ShipStatus.Instance.EmergencyCooldown > 0)
                    return GoalServer.Fail($"緊急按鈕還在冷卻，再 {Mathf.CeilToInt(ShipStatus.Instance.EmergencyCooldown)} 秒才能按");
                PlayerTask crisis = Tasks().FirstOrDefault(t => !t.IsComplete && PlayerTask.TaskIsEmergency(t));
                if (crisis) return GoalServer.Fail($"有緊急破壞正在發生（{crisis.TaskType}），這時候不能按緊急按鈕");
                if (!EmergencyConsole()) return GoalServer.Fail("這張地圖找不到緊急按鈕");
                note = "去按緊急按鈕";
                break;
            }

            default:
                return GoalServer.Fail($"不認得的目標：{goal}（有 {Kinds}）");
        }

        ResetGoal();
        GoalId = System.Guid.NewGuid().ToString("N");
        _goal = goal;
        if (goal == "depart") _departDeadline = Time.unscaledTime + 6f;
        _moving = walks;
        _note = note;
        _room = room;
        _point = point;
        _taskId = taskId;
        _fixName = fixName;
        _pickTask = pickTask;
        _playerId = playerId;
        _bodyId = playerId;
        _keep = goal == "group" ? 1.2f : Mathf.Clamp(GoalServer.Num(req, "keep", 1.5f), ArriveDistance, 6f);
        Info($"[目標] {goal}：{note}");
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = note };
    }

    // 測試用：自由練習裡讓離她最近的一個假人倒下（另一個假人當兇手），報屍體才有屍體可以測。回 { ok, note }
    [HideFromIl2Cpp]
    public Dictionary<string, object> GiveBody()
    {
        if (!TutorialManager.InstanceExists) return GoalServer.Fail("只有自由練習能讓假人倒下（測試用）");
        List<PlayerControl> alive = Others().Where(p => !p.Data.IsDead).OrderBy(p => Vector2.Distance(p.GetTruePosition(), Me)).ToList();
        if (alive.Count < 2) return GoalServer.Fail("活著的假人不到兩個");
        PlayerControl victim = alive[0], killer = alive[^1];
        killer.MurderPlayer(victim, MurderResultFlags.Succeeded);
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"{victim.Data.PlayerName} 倒下了（在 {RoomName(victim.GetTruePosition())}）", ["victim"] = victim.Data.PlayerName };
    }

    // 測試用：自由練習裡指定發一個任務（照遊戲裡那台筆電加任務的做法），不用靠運氣抽。回 { ok, note }
    [HideFromIl2Cpp]
    public Dictionary<string, object> GiveTask(string type, string system = "")
    {
        if (!TutorialManager.InstanceExists) return GoalServer.Fail("只有自由練習能指定發任務（測試用）");
        List<NormalPlayerTask> all = ShipStatus.Instance.CommonTasks.Concat(ShipStatus.Instance.LongTasks).Concat(ShipStatus.Instance.ShortTasks).Where(t => t).ToList();
        // 轉接電力每個目的地是一個不同的任務範本；測試時給 system（房間的英文名）就挑轉去那裡的那一個，重現某一個控制台按不到用
        List<NormalPlayerTask> same = all.Where(t => string.Equals(t.TaskType.ToString(), type, StringComparison.OrdinalIgnoreCase)).ToList();
        NormalPlayerTask prefab = same.FirstOrDefault(t => system != "" && t.TryCast<DivertPowerTask>() is { } d && string.Equals(d.TargetSystem.ToString(), system, StringComparison.OrdinalIgnoreCase)) ?? same.FirstOrDefault();
        if (!prefab) return GoalServer.Fail($"這張地圖沒有 {type}。有：{string.Join("、", all.Select(t => t.TaskType.ToString()).Distinct())}");

        NormalPlayerTask task = Instantiate(prefab, PlayerControl.LocalPlayer.transform);
        task.Id = GameData.Instance.TutOnlyAddTask(PlayerControl.LocalPlayer.PlayerId);
        task.Owner = PlayerControl.LocalPlayer;
        task.Initialize();
        DivertPowerTask divert = task.TryCast<DivertPowerTask>();
        PlayerControl.LocalPlayer.myTasks.Add(task);
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"發了 {task.TaskType}（{task.StartAt}{(divert ? "，轉去 " + divert.TargetSystem : "")}），編號 {task.Id}", ["task"] = task.Id };
    }

    // 她說停：清掉目標（不通知，她自己叫的）
    public void Clear()
    {
        if (_goal != "") Info($"[目標] 停下來（原本：{_goal}）");
        ResetGoal();
    }

    private void ResetGoal()
    {
        _departure = default;
        _attempts = 0;
        _killNote = "";
        _reportNote = "";
        _goal = "";
        _note = "";
        _moving = false;
        _target = null;
        _room = null;
        _taskId = 0;
        _pickTask = false;
        _consoleId = 0;
        _skip.Clear();
        _close = _lost = _wiggling = _opened = false;
        _goalTime = _progressTime = _insideTime = _idleTime = _noPathTime = _thinkTime = _pauseTime = _unseenTime = _wiggleTime = 0;
    }

    // 目標結束（done 做完、failed 做不到、interrupted 被打斷）：記下來、通知連著的那一端、清掉目標
    [HideFromIl2Cpp]
    private void Finish(string status, string note)
    {
        Info($"[目標] {_goal} {status}：{note}");
        _last = new Dictionary<string, object> { ["event"] = "goal", ["goal"] = _goal, ["status"] = status, ["note"] = note };
        GoalServer.Push(_last);
        ResetGoal();
    }

    // 目標還在、但有一件她該知道的事（例如跟丟了）
    [HideFromIl2Cpp]
    private void Notify(string status, string note)
    {
        Info($"[目標] {_goal} {status}：{note}");
        GoalServer.Push(new Dictionary<string, object> { ["event"] = "goal", ["goal"] = _goal, ["status"] = status, ["note"] = note });
    }

    // 這一幀怎麼做。回 true＝要走（_target 設好了）；false＝站著（holdDirection 可以給原地晃的方向）
    [HideFromIl2Cpp]
    private bool Step(ref Vector2 holdDirection)
    {
        float dt = Time.fixedDeltaTime;
        _goalTime += dt;

        switch (_goal)
        {
            case "depart":
                return StepDeparture();
            case "go":
                if (_room)
                {
                    if (!StepInto(_room)) return true;
                    Finish("done", $"到了 {_room.RoomId}");
                    return false;
                }

                if (Vector2.Distance(Me, _point) < ArriveDistance)
                {
                    Finish("done", $"到了 ({_point.x:F1},{_point.y:F1})");
                    return false;
                }

                MoveMarker(_point);
                return Reachable($"({_point.x:F1},{_point.y:F1})", WalkSeconds);

            case "task":
            case "tasks":
                return StepTasks();

            case "follow":
                return StepFollow(PlayerById(_playerId));

            case "group":
                _thinkTime -= dt;
                if (_thinkTime <= 0)
                {
                    _thinkTime = 1f;
                    PlayerControl crowd = Crowd();
                    if (crowd) _playerId = crowd.PlayerId;
                }

                return StepFollow(PlayerById(_playerId));

            case "flee":
                return StepFlee(PlayerById(_playerId));

            case "idle":
                _wiggleTime -= dt;
                if (_wiggleTime <= 0)
                {
                    _wiggling = !_wiggling;
                    _wiggleTime = _wiggling ? UnityEngine.Random.Range(0.1f, 0.25f) : UnityEngine.Random.Range(2f, 5f);
                    _wiggleDir = new Vector2(UnityEngine.Random.Range(-1, 2), UnityEngine.Random.Range(-1, 2));
                }

                if (_wiggling) holdDirection = _wiggleDir;
                return false;

            case "wander":
                if (_pauseTime > 0)
                {
                    _pauseTime -= dt;
                    return false;
                }

                if (!_room || StepInto(_room, false))
                {
                    if (_room)
                    {
                        _note = $"逛到 {_room.RoomId}，停一下";
                        _pauseTime = UnityEngine.Random.Range(1f, 4f);
                    }

                    PickWanderRoom();
                    return false;
                }

                _note = $"隨便走走，往 {_room.RoomId}";
                return true;

            case "report":
                return StepReport();

            case "kill":
            case "vent":
            case "sabotage":
            case "fake_task":
                return StepImpostor();

            case "ability":
                return StepAbility();

            case "meeting":
                if (Minigame.Instance) return false; // 按鈕的畫面開著，模組在按
                _target = EmergencyConsole();
                return _target && Reachable("緊急按鈕", WalkSeconds);

            default: // stay
                return false;
        }
    }

    // 往一個房間走。回 true＝到了（人在房間裡站穩 0.8 秒）；走不到時：finishOnFail 就結束目標，不然換一間
    [HideFromIl2Cpp]
    private bool StepInto(PlainShipRoom room, bool finishOnFail = true)
    {
        if (room.roomArea.OverlapPoint(Me))
        {
            _insideTime += Time.fixedDeltaTime;
            if (_insideTime > 0.8f) return true;
        }
        else
        {
            _insideTime = 0;
        }

        MoveMarker(PathfindingHandler.Instance.RoomPoint(room));
        if (finishOnFail) Reachable(room.RoomId.ToString(), WalkSeconds);
        else if (!HasPath() || _goalTime > WalkSeconds) PickWanderRoom();
        return false;
    }

    // 只接受本局剛完成的同一擊殺。停止、換目標或重連會撤銷有效期。
    [HideFromIl2Cpp]
    private bool CanDepart(string after, string round)
    {
        return round != "" && round == Meeting.Round && Meeting.Id == "" && _goal == ""
            && after != "" && after == GoalId && after == _departure.Goal && Time.unscaledTime < _departure.Until
            && PlayerControl.LocalPlayer.Data.Role.IsImpostor && !PlayerControl.LocalPlayer.inVent;
    }

    // 每次擊殺只可接續一次，消費後不因導航失敗重送。
    [HideFromIl2Cpp]
    private bool TakeDeparture(string after, string round)
    {
        if (!CanDepart(after, round) || _departure.Position is not Vector2 scene) return false;
        _scene = scene;
        _departure = default;
        return true;
    }

    // 取別的房間裡最近且足夠遠的導航點，只借方向，不要求走完整段。
    [HideFromIl2Cpp]
    private bool DeparturePoint(out Vector2 point)
    {
        point = default;
        // 先排房間，避免第一次離場就對全圖做網格和碰撞檢查。
        foreach (var room in Rooms().OrderBy(r => Vector2.Distance(_scene, r.roomArea.bounds.center)))
        {
            if (room.roomArea.OverlapPoint(_scene)) continue;
            Vector2 dest = PathfindingHandler.Instance.RoomPoint(room);
            if (Vector2.Distance(_scene, dest) >= 5f)
            {
                point = dest;
                return true;
            }
        }
        return false;
    }

    // 走離四單位就停下。無路或身分改變照實回報，不再選下一處。
    [HideFromIl2Cpp]
    private bool StepDeparture()
    {
        if (!PlayerControl.LocalPlayer.Data.Role.IsImpostor || PlayerControl.LocalPlayer.inVent)
        {
            Finish("interrupted", "身分或通風口狀態改變，已停止離場");
            return false;
        }
        if (Vector2.Distance(Me, _scene) >= 4f)
        {
            Finish("done", $"已走離擊殺現場 {Vector2.Distance(Me, _scene):F1} 單位");
            return false;
        }
        MoveMarker(_point);
        return Reachable("離開現場的方向", 6f);
    }

    // 到時按同一份近屍體距離判定是否已走開，回報實際距離。
    private void EndDeparture()
    {
        float distance = Vector2.Distance(Me, _scene);
        Finish(distance >= 3f ? "done" : "failed", $"短暫離場滿六秒，離現場 {distance:F1} 單位，已停下");
    }

    private void PickWanderRoom()
    {
        List<PlainShipRoom> rooms = Rooms().Where(r => r != _room && !r.roomArea.OverlapPoint(Me)).ToList();
        _room = rooms.Count > 0 ? rooms[UnityEngine.Random.Range(0, rooms.Count)] : null;
        _insideTime = _goalTime = _noPathTime = 0;
    }

    // 尋路有沒有路到 _target（剛問的頭幾秒還沒算出來不算沒路；連續 4 秒都沒有才算）
    private bool HasPath()
    {
        float length = PathfindingHandler.Instance.GetPathLength(_target);
        bool none = length <= 0 && Vector2.Distance(Me, _target.transform.position) > 1.5f;
        _noPathTime = none ? _noPathTime + Time.fixedDeltaTime : 0;
        return _noPathTime < 4f;
    }

    // 走得到就回 true 繼續走；走不到或走太久就結束目標（寫原因）回 false
    [HideFromIl2Cpp]
    private bool Reachable(string where, float seconds)
    {
        if (!HasPath())
        {
            Finish("failed", $"走不到 {where}（尋路找不到路；你在 {RoomName(Me)}）");
            return false;
        }

        if (_goalTime > seconds)
        {
            Finish("failed", $"走了 {seconds:F0} 秒還沒到 {where}，現在在 {RoomName(Me)}");
            return false;
        }

        return true;
    }

    // 還沒做完的任務裡，要等最久的那個還要等幾秒（都不用等回 0）
    [HideFromIl2Cpp]
    private static float StillWaiting() => Tasks().Where(t => !t.IsComplete && !PlayerTask.TaskIsEmergency(t)).Select(WaitLeft).DefaultIfEmpty(0f).Max();

    // 做任務：task 做指定的（或最近的）一個，tasks 一個接一個做到沒有
    [HideFromIl2Cpp]
    private bool StepTasks()
    {
        float dt = Time.fixedDeltaTime;
        bool one = _goal == "task";

        if (one && !_pickTask)
        {
            PlayerTask task = Tasks().FirstOrDefault(t => t.Id == _taskId);
            if (!task || task.IsComplete)
            {
                Finish("done", task ? $"做完了 {task.TaskType}（{task.StartAt}）" : _fixName != "" ? $"修好了 {_fixName}" : "那個任務不在清單上了");
                return false;
            }
        }
        else if (!one && Tasks().All(t => t.IsComplete || PlayerTask.TaskIsEmergency(t)))
        {
            Finish("done", "任務都做完了");
            return false;
        }

        // 指定了編號就只看那個任務的點（可以是修破壞）；沒指定的不碰破壞（修不修她決定）
        List<Console> open = ConsoleFinder.GetOpenableConsoles(one && !_pickTask)
            .Where(c => !_skip.Contains(c.GetInstanceID()))
            .Where(c => !one || _pickTask || TaskOf(c)?.Id == _taskId)
            .ToList();

        Console console = open.FirstOrDefault(c => c.GetInstanceID() == _consoleId);
        if (!console)
        {
            console = open
                .Select(c => (console: c, length: PathfindingHandler.Instance.GetPathLength(c)))
                .Where(e => e.length >= 0)
                .OrderBy(e => e.length)
                .Select(e => e.console)
                .FirstOrDefault();
        }

        if (!console)
        {
            // 尋路是另一條執行緒算的，剛問的那一幀還沒有答案；連續 3 秒都沒有才算沒得做
            _idleTime += dt;
            string left = TaskList(Tasks().Where(t => !t.IsComplete && !PlayerTask.TaskIsEmergency(t)).ToList());
            if (one && _idleTime > 3f)
            {
                // 查問題用：這個任務遊戲說可以按的控制台有哪些、模組認不認、尋路算的路長（-1＝沒有路）
                PlayerTask mine = Tasks().FirstOrDefault(t => t.Id == _taskId);
                if (mine)
                    foreach (Console c in mine.FindConsoles()._items.Where(c => c))
                        Info($"[目標] {mine.TaskType} 的控制台 {c.name}（{c.transform.position.x:F1},{c.transform.position.y:F1}）模組要開={Neuro.Minigames.MinigameHandler.ShouldOpenConsole(c, mine.MinigamePrefab, mine)} 跳過={_skip.Contains(c.GetInstanceID())} 路長={PathfindingHandler.Instance.GetPathLength(c):F1}");
                // 做了一步之後沒有點可以接著做：有的任務要等（檢驗樣本開始後要等約一分鐘才能收）
                float wait = WaitLeft(Tasks().FirstOrDefault(t => t.Id == _taskId));
                if (wait > 0) Finish("partial", $"這個任務在等，還要約 {Mathf.CeilToInt(wait)} 秒才能接著做（你在 {RoomName(Me)}）");
                else if (_opened) Finish("partial", $"做了一步，現在這個任務沒有可以接著做的地方（有的任務要等一下才能繼續，像檢驗樣本要等約一分鐘；你在 {RoomName(Me)}）");
                else Finish("failed", $"找不到這個任務現在可以做的地方（走不到，或要先做別的步驟；你在 {RoomName(Me)}）");
            }
            else if (!one && StillWaiting() is var waiting and > 0)
            {
                // 剩下的任務在等（Mira 的執行診斷要等 90 秒，
                _note = $"剩下的任務在等，還要約 {Mathf.CeilToInt(waiting)} 秒才能接著做：{left}";
            }
            else if (!one && _idleTime > (_opened ? WaitSeconds : 3f))
            {
                Finish("failed", $"剩下的任務走不到或現在做不了：{left}");
            }
            else if (!one && _idleTime > 3f)
            {
                _note = $"剩下的任務現在都不能做，站著等（有的任務要等一下才能繼續）：{left}";
            }

            return false;
        }

        _idleTime = 0;
        PlayerTask target = TaskOf(console);
        if (_pickTask && target)
        {
            _pickTask = false;
            _taskId = target.Id;
        }

        if (console.GetInstanceID() != _consoleId)
        {
            _consoleId = console.GetInstanceID();
            _progressTime = 0;
        }

        _progressTime += dt;
        if (_progressTime > TaskSeconds)
        {
            if (one)
            {
                Finish("failed", $"{target?.TaskType} {TaskSeconds:F0} 秒沒做成（走不到，或小遊戲解不掉；你在 {RoomName(Me)}）");
                return false;
            }

            Notify("skipped", $"{target?.TaskType}（{target?.StartAt}）{TaskSeconds:F0} 秒沒做成，先跳過它做別的");
            _skip.Add(_consoleId);
            _consoleId = 0;
            return false;
        }

        _note = $"去做 {target?.TaskType}（{target?.StartAt}）";
        _target = console;
        return true;
    }

    // 跟著一個人：看得到就走到離他 _keep 以內停下；看不到就去最後看到他的地方
    [HideFromIl2Cpp]
    private bool StepFollow(PlayerControl player)
    {
        if (!player)
        {
            Finish("failed", "那個人不在這一局了");
            return false;
        }

        string name = player.Data.PlayerName;
        if (Sees(player))
        {
            _lost = false;
            float distance = Vector2.Distance(player.GetTruePosition(), Me);
            // 停下來之後要拉開 0.6 才再跟，不然會一直抖
            if (distance <= (_close ? _keep + 0.6f : _keep))
            {
                _close = true;
                _note = $"在 {name} 旁邊（距離 {distance:F1}）";
                return false;
            }

            _close = false;
            _note = $"往 {name} 走（距離 {distance:F1}）";
            _target = player;
            return true;
        }

        if (!_seen.TryGetValue(player.PlayerId, out (Vector2 pos, float time) last))
        {
            _note = $"沒看過 {name}，不知道他在哪";
            return false;
        }

        if (Vector2.Distance(last.pos, Me) < ArriveDistance)
        {
            _note = $"到了最後看到 {name} 的地方（{RoomName(last.pos)}），沒看到他";
            if (!_lost) Notify("lost", _note);
            _lost = true;
            return false;
        }

        _note = $"看不到 {name}，往最後看到他的地方走（{RoomName(last.pos)}）";
        MoveMarker(last.pos);
        return true;
    }

    // 往人多的地方：看得到的人裡，身邊 3 格內人最多的那個（一樣多挑近的）；都看不到就挑最近看過的
    [HideFromIl2Cpp]
    private PlayerControl Crowd()
    {
        List<PlayerControl> visible = Others().Where(Sees).ToList();
        if (visible.Count > 0)
        {
            return visible
                .OrderByDescending(p => visible.Count(o => Vector2.Distance(o.GetTruePosition(), p.GetTruePosition()) < 3f))
                .ThenBy(p => Vector2.Distance(p.GetTruePosition(), Me))
                .First();
        }

        // 看不到人時去最近看到活人的地方：她看過屍體的人不算
        List<KeyValuePair<byte, (Vector2 pos, float time)>> alive = _seen.Where(e => !_seenBodies.Contains(e.Key)).ToList();
        return alive.Count == 0 ? null : PlayerById(alive.OrderByDescending(e => e.Value.time).First().Key);
    }

    // 離一個人遠一點：往
    [HideFromIl2Cpp]
    private bool StepFlee(PlayerControl player)
    {
        if (!player)
        {
            Finish("failed", "那個人不在這一局了");
            return false;
        }

        float dt = Time.fixedDeltaTime;
        string name = player.Data.PlayerName;
        bool sees = Sees(player);
        Vector2 threat = sees ? player.GetTruePosition() : _seen.TryGetValue(player.PlayerId, out (Vector2 pos, float time) last) ? last.pos : Me;
        _unseenTime = sees ? 0 : _unseenTime + dt;

        float distance = Vector2.Distance(threat, Me);
        if (_unseenTime > 3f && distance > 6f)
        {
            Finish("done", $"看不到 {name} 了，離最後看到他的地方 {distance:F0}，你在 {RoomName(Me)}");
            return false;
        }

        _thinkTime -= dt;
        if (_thinkTime <= 0 || !_room)
        {
            _thinkTime = 1f;
            _room = Rooms()
                .Where(r => Vector2.Distance(r.roomArea.bounds.center, Me) > 1.5f)
                .OrderByDescending(r => Vector2.Distance(r.roomArea.bounds.center, threat) - 0.5f * Vector2.Distance(r.roomArea.bounds.center, Me))
                .FirstOrDefault();
        }

        if (!_room) return false;
        _note = $"離 {name} 遠一點，往 {_room.RoomId} 走";
        MoveMarker(PathfindingHandler.Instance.RoomPoint(_room));
        return true;
    }

    private void MoveMarker(Vector2 position)
    {
        _marker.position = position;
        _target = _marker;
    }

    // 去報屍體：走到能報的距離就按報告鍵；回 true＝還要走
    [HideFromIl2Cpp]
    private bool StepReport()
    {
        DeadBody body = FindObjectsOfType<DeadBody>().FirstOrDefault(b => b && b.ParentId == _bodyId);
        if (!body)
        {
            Finish("failed", "那具屍體不見了（被清掉了，或已經開過會）");
            return false;
        }

        string name = BodyName(body);
        ReportButton button = HudManager.Instance ? HudManager.Instance.ReportButton : null;
        if (button && button.canInteract && Vector2.Distance(Me, body.TruePosition) <= PlayerControl.LocalPlayer.MaxReportDistance)
        {
            // 按下去之後要真的開會才算報了（開會那一刻在 FixedUpdate 開頭收尾）；3 秒沒開會照實說
            if (_reportNote == "")
            {
                button.DoClick();
                _reportNote = $"報了 {name} 的屍體（在 {RoomName(body.TruePosition)}）";
                _reportAt = Time.time;
            }
            else if (Time.time - _reportAt > 3f)
            {
                _reportNote = "";
                Finish("failed", $"按了報告，但 3 秒內沒有開會（報告鍵沒反應；你在 {RoomName(Me)}）");
            }

            return false;
        }

        _reportNote = "";
        _target = body;
        return Reachable($"{name} 的屍體", WalkSeconds);
    }

    // 緊急按鈕（地圖上叫緊急會議的那台）；沒有回 null
    private static SystemConsole EmergencyConsole()
    {
        return ShipStatus.Instance
            ? ShipStatus.Instance.GetComponentsInChildren<SystemConsole>().FirstOrDefault(c => c && c.MinigamePrefab && c.MinigamePrefab.TryCast<EmergencyMinigame>())
            : null;
    }

    // 屍體是誰的
    private static string BodyName(DeadBody body) => GameData.Instance.GetPlayerById(body.ParentId)?.PlayerName ?? $"#{body.ParentId}";

    // 走到緊急按鈕旁時要不要打開按下去：入口有人連著時，只有她說要開會（meeting）才按；沒人連著時照原本的（不按）
    public static bool WantsEmergency()
    {
        return GoalServer.HasClient && Instance && Instance._goal == "meeting";
    }

    // 這個任務點現在可不可以自己打開：入口沒人連著時照原本的（都開）；有人連著時只開她說要做的
    public static bool Allows(Console console)
    {
        if (!GoalServer.HasClient) return true;
        GoalHandler goal = Instance;
        if (!goal || !console) return false;
        PlayerTask task = console.FindTask(PlayerControl.LocalPlayer);
        if (!task) return false;
        if (goal._goal == "tasks") return !PlayerTask.TaskIsEmergency(task);
        if (goal._goal == "task") return goal._pickTask ? !PlayerTask.TaskIsEmergency(task) : task.Id == goal._taskId;
        return false;
    }

    // 只在遊戲判定的視野內取證，錄影和尋路共用的鏡頭檢查維持原樣。
    internal static bool InSight(Vector2 position)
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        if (!me || me.Data == null || MeetingHud.Instance || !Visibility.IsVisible(position)) return false;
        if (me.Data.IsDead) return true;
        ShipStatus ship = ShipStatus.Instance;
        return ship && Vector2.Distance(Me, position) <= ship.CalculateLightRadius(me.Data);
    }

    // 鑽管動畫也要核對可見性，但此時不能靠 inVent 來排除玩家。
    internal static bool VisiblePlayer(PlayerControl player)
    {
        if (!player || player.Data == null || player.Data.IsDead || !InSight(player.GetTruePosition())) return false;
        var role = player.Data.Role;
        return !role || role.Role != AmongUs.GameOptions.RoleTypes.Phantom || PlayerControl.LocalPlayer.Data.Role.IsImpostor ||
            !role.Cast<PhantomRole>().IsInvisible;
    }

    // 她的角色現在看不看得到這個人
    private static bool Sees(PlayerControl player)
    {
        return player && !player.inVent && VisiblePlayer(player);
    }

    [HideFromIl2Cpp]
    private static IEnumerable<PlayerControl> Others()
    {
        foreach (PlayerControl player in PlayerControl.AllPlayerControls)
        {
            if (player && !player.AmOwner && player.Data != null) yield return player;
        }
    }

    private static PlayerControl PlayerById(byte id) => Others().FirstOrDefault(p => p.PlayerId == id);

    // 用名字或編號找人（名字不分大小寫）
    private static PlayerControl FindPlayer(string who)
    {
        if (who == "") return null;
        return Others().FirstOrDefault(p => string.Equals(p.Data.PlayerName, who, StringComparison.OrdinalIgnoreCase))
               ?? (byte.TryParse(who, out byte id) ? PlayerById(id) : null);
    }

    // 她清單上的任務（遊戲塞的說明文字那種不算）
    [HideFromIl2Cpp]
    private static IEnumerable<PlayerTask> Tasks()
    {
        return PlayerControl.LocalPlayer.myTasks._items.Where(t => t && !t.TryCast<ImportantTextTask>());
    }

    private static PlayerTask TaskOf(Console console) => console.FindTask(PlayerControl.LocalPlayer);

    // 這個任務是不是在倒數（檢驗樣本、重開網路那種做一步要等的）：回還要等幾秒，沒在等回 0
    private static float WaitLeft(PlayerTask task)
    {
        NormalPlayerTask normal = task ? task.TryCast<NormalPlayerTask>() : null;
        return normal && normal.TimerStarted == NormalPlayerTask.TimerState.Started ? Mathf.Max(normal.TaskTimer, 0.1f) : 0;
    }

    [HideFromIl2Cpp]
    private static string TaskList(List<PlayerTask> tasks)
    {
        return tasks.Count == 0 ? "沒有" : string.Join("、", tasks.Select(t => $"{t.Id}={t.TaskType}（{t.StartAt}）"));
    }

    // 這張地圖上有名字的房間（走廊不算）
    [HideFromIl2Cpp]
    private static IEnumerable<PlainShipRoom> Rooms()
    {
        return ShipStatus.Instance.AllRooms.Where(r => r && r.roomArea && r.RoomId != SystemTypes.Hallway);
    }

    [HideFromIl2Cpp]
    private static IEnumerable<string> RoomNames() => Rooms().Select(r => r.RoomId.ToString()).Distinct();

    // 一個位置在哪個房間；在走廊回 Hallway，都不是回空字串
    private static string RoomName(Vector2 position)
    {
        PlainShipRoom room = Rooms().FirstOrDefault(r => r.roomArea.OverlapPoint(position));
        if (room) return room.RoomId.ToString();
        return ShipStatus.Instance.AllRooms.Any(r => r && r.roomArea && r.roomArea.OverlapPoint(position)) ? "Hallway" : "";
    }

    private static double[] Pos(Vector2 v) => new[] { Math.Round(v.x, 1), Math.Round(v.y, 1) };

    // 現況（她的角色看得到的）：自己、任務、其他人、屍體、房間、現在的目標和上一個目標的結果
    [HideFromIl2Cpp]
    public Dictionary<string, object> State()
    {
        ResolveDeaths(); // 快照可能早於下一次 FixedUpdate，先送已確認的死亡，再讓身體看到屍體。
        PlayerControl me = PlayerControl.LocalPlayer;
        Vector2 here = Me;

        List<Dictionary<string, object>> tasks = Tasks().Select(t =>
        {
            Dictionary<string, object> task = new()
            {
                ["id"] = t.Id,
                ["type"] = t.TaskType.ToString(),
                ["room"] = t.StartAt.ToString(),
                ["done"] = t.IsComplete,
                ["emergency"] = PlayerTask.TaskIsEmergency(t),
            };
            if (t.TryCast<NormalPlayerTask>() is { } normal && normal.MaxStep > 1)
            {
                task["step"] = normal.TaskStep;
                task["steps"] = normal.MaxStep;
            }

            if (WaitLeft(t) > 0) task["wait"] = Mathf.CeilToInt(WaitLeft(t)); // 在倒數，還要等幾秒

            return task;
        }).ToList();

        List<Dictionary<string, object>> players = Others().Select(p =>
        {
            bool visible = Sees(p);
            Dictionary<string, object> player = new()
            {
                ["id"] = p.PlayerId,
                ["name"] = p.Data.PlayerName,
                ["color"] = p.Data.ColorName,
                ["colorId"] = p.Data.DefaultOutfit.ColorId, // 顏色的編號（顏色名會跟著遊戲語言變；聊天裡講的顏色靠編號對人）
                ["visible"] = visible,
            };
            if (visible)
            {
                Vector2 pos = p.GetTruePosition();
                player["pos"] = Pos(pos);
                player["room"] = RoomName(pos);
                player["dist"] = Math.Round(Vector2.Distance(pos, here), 1);
            }
            else if (_seen.TryGetValue(p.PlayerId, out (Vector2 pos, float time) last))
            {
                player["pos"] = Pos(last.pos);
                player["room"] = RoomName(last.pos);
                player["ago"] = Math.Round(Time.time - last.time);
            }

            if (_seenBodies.Contains(p.PlayerId)) player["bodySeen"] = true; // 她看過這個人的屍體（死了；她自己殺的也算）
            return player;
        }).ToList();

        List<Dictionary<string, object>> bodies = FindObjectsOfType<DeadBody>()
            .Where(b => b && InSight(b.TruePosition))
            .Select(b => new Dictionary<string, object>
            {
                ["id"] = b.ParentId,
                ["name"] = GameData.Instance.GetPlayerById(b.ParentId)?.PlayerName ?? "",
                ["pos"] = Pos(b.TruePosition),
                ["room"] = RoomName(b.TruePosition),
                ["dist"] = Math.Round(Vector2.Distance(b.TruePosition, here), 1),
            }).ToList();

        return new Dictionary<string, object>
        {
            ["ok"] = true,
            ["scene"] = "game",
            ["map"] = ShipStatus.Instance.GetTypeForMessage().ToString(),
            ["freeplay"] = TutorialManager.InstanceExists,
            ["nn"] = CommunicationHandler.IsPresentAndConnected,
            ["meeting"] = (bool) MeetingHud.Instance,
            ["minigame"] = (bool) Minigame.Instance,
            ["me"] = new Dictionary<string, object>
            {
                ["name"] = me.Data.PlayerName,
                ["color"] = me.Data.ColorName,
                ["colorId"] = me.Data.DefaultOutfit.ColorId, // 別人在聊天裡用顏色講她時認得出來
                ["pos"] = Pos(here),
                ["room"] = RoomName(here),
                ["dead"] = me.Data.IsDead,
                ["impostor"] = me.Data.Role.IsImpostor,
                ["role"] = me.Data.Role.Role.ToString(),
                ["emergencies"] = me.RemainingEmergencies, // 這一局還能按幾次緊急按鈕
                ["emergencyCooldown"] = ShipStatus.Instance ? Mathf.CeilToInt(Mathf.Max(0, ShipStatus.Instance.EmergencyCooldown)) : 0,
            },
            ["tasks"] = tasks,
            ["players"] = players,
            ["bodies"] = bodies,
            ["rooms"] = RoomNames().ToList(),
            ["goal"] = _goal == "" ? null : GoalState(),
            ["last"] = _last,
            ["impostor"] = ImpostorState(), // 當內鬼時才有：殺人冷卻、隊友、通風口、破壞
            ["role"] = RoleState(), // 她的職業：遊戲裡的名字和說明、能力現在的狀態
            ["meetingInfo"] = Meeting.State(), // 正在開會時才有
            ["lastMeeting"] = Meeting.Last, // 上一次開會的結果
            ["hud"] = HudState(), // 右下角的殺人、報告、通風口鍵現在亮不亮
            ["cams"] = CamState(), // 她看得到的監視器有幾個、紅燈有沒有在閃
        };
    }

    // 監視器（汀晚專案 FR-32，
    // 回 { inView：她現在看得到幾個監視器, inUse：看得到的監視器紅燈在閃 }——一個都看不到時 inUse 一律 false（她不會知道）；這張地圖沒有監視器回 null
    [HideFromIl2Cpp]
    private static Dictionary<string, object> CamState()
    {
        if (!ShipStatus.Instance || ShipStatus.Instance.AllCameras == null || ShipStatus.Instance.AllCameras.Length == 0) return null;
        int inView = ShipStatus.Instance.AllCameras.Count(c => c && InSight(c.transform.position));
        bool inUse = ShipStatus.Instance.Systems.ContainsKey(SystemTypes.Security)
                     && ShipStatus.Instance.Systems[SystemTypes.Security].TryCast<SecurityCameraSystemType>() is { } security && security.InUse;
        return new Dictionary<string, object> { ["inView"] = inView, ["inUse"] = inView > 0 && inUse };
    }

    // 右下角三個鍵亮不亮，跟真人實況影片裡讀的是同一件事（她的身體拿去算
    // 殺人鍵有人在範圍內（冷卻沒好也算亮）、報告鍵旁邊有屍體、站在通風口旁邊（已經在通風口裡不算）；不在一局裡回 null
    [HideFromIl2Cpp]
    private static Dictionary<string, object> HudState()
    {
        HudManager hud = HudManager.Instance;
        PlayerControl me = PlayerControl.LocalPlayer;
        if (!hud || !me) return null;
        return new Dictionary<string, object>
        {
            ["kill"] = hud.KillButton && hud.KillButton.isActiveAndEnabled && hud.KillButton.currentTarget,
            ["report"] = hud.ReportButton && hud.ReportButton.isActiveAndEnabled && hud.ReportButton.canInteract,
            ["vent"] = hud.ImpostorVentButton && hud.ImpostorVentButton.isActiveAndEnabled && hud.ImpostorVentButton.currentTarget && !me.inVent,
            ["ability"] = !me.Data.IsDead && AbilityReady(me), // 變形者、魅影的能力鍵（2026-11-26 加）
        };
    }
}
