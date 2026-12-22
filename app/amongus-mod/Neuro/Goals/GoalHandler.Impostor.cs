// 她當內鬼時的目標（汀晚專案加的，SPEC FR-32）：殺人（kill）、鑽通風口和在裡面移動（vent）、破壞（sabotage）、假裝做任務（fake_task），
// 和自由練習裡換職業來練（practice）。殺誰、什麼時候、要不要等沒人看到，都是她說；這裡只檢查遊戲允不允許、照實回原因。
// 另外記下她的角色看到的事（有人鑽通風口、有人殺人、自己被殺），送給身體算數值、告訴她。
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using AmongUs.GameOptions;
using HarmonyLib;
using Il2CppInterop.Runtime.Attributes;
using Neuro.Recording;
using Neuro.Recording.Common;
using Neuro.Extensions;
using UnityEngine;
using Vector2 = UnityEngine.Vector2;

namespace Neuro.Goals;

public sealed partial class GoalHandler
{
    // 按鍵和遊戲確認分開。換目標會取消等待，但短暫保留原目標編號供遲到的事實辨識。
    private readonly Dictionary<byte, (float At, string Goal)> _pressed = new();
    private readonly Dictionary<byte, (PlayerControl Victim, float At, string Goal, string Room, Dictionary<string, object> Notice, object Position)> _deaths = new();
    // 只在本局記住剛核准的離場。位置留在本機，和送給身體的事件分開。
    private (string Goal, float Until, object Position) _departure;
    private int _attempts;
    private float _pressedAt;
    private string _killNote = "";
    private string _killWhen = "now"; // kill：now＝冷卻好、在範圍內就下手；alone＝還要等旁邊沒有別人看得到
    private string _ventTo = ""; // vent：要移到哪個房間的通風口；out＝出來；空＝進去就好
    private Vent _ventTarget; // vent：要走去鑽的那個通風口
    private SystemTypes _sabotage; // sabotage：破壞哪個系統（或哪個房間的門）
    private bool _sabotageDoors;
    private string _sabotageName = ""; // 給她看的名字（電燈、通訊…）
    private uint _fakeTaskId; // fake_task：假裝做哪個任務
    private int _fakeStep = -1;
    private float _fakeUntil = -1f;
    private float _fakeNearAt = -1f; // fake_task：走到控制台旁的那一刻（還沒到是 -1）；到了幾秒任務都沒動就照實說假裝不起來
    private const float FakeNearSeconds = 5f;
    private float _sabotageAt;
    private readonly Dictionary<byte, float> _ventSeenAt = new(); // 誰剛被看到鑽通風口（同一個人 3 秒內不重複說）

    // 內鬼的目標下的時候先檢查；回 null＝可以下，回 Fail＝不行（原因）。note 是給她看的這個目標在幹嘛
    [HideFromIl2Cpp]
    private Dictionary<string, object> SetImpostor(string goal, JsonElement req, ref string note, ref byte playerId)
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        bool impostor = me.Data.Role.IsImpostor;
        switch (goal)
        {
            case "kill":
            {
                if (!impostor) return GoalServer.Fail("你不是內鬼，不能殺人");
                string who = GoalServer.Str(req, "player");
                PlayerControl target = FindPlayer(who);
                if (!target) return GoalServer.Fail($"沒有叫 {who} 的玩家。有：{string.Join("、", Others().Select(p => p.Data.PlayerName))}");
                if (target.Data.IsDead) return GoalServer.Fail($"{target.Data.PlayerName} 已經死了");
                if (target.Data.Role.IsImpostor) return GoalServer.Fail($"{target.Data.PlayerName} 是你的內鬼隊友，不能殺");
                if (!Sees(target) && !_seen.ContainsKey(target.PlayerId)) return GoalServer.Fail($"這一局還沒看到 {target.Data.PlayerName}，不知道他在哪");
                _killWhen = GoalServer.Str(req, "when") == "alone" ? "alone" : "now";
                playerId = target.PlayerId;
                note = $"去殺 {target.Data.PlayerName}{(_killWhen == "alone" ? "（等旁邊沒別人看得到才下手）" : "")}";
                return null;
            }

            case "vent":
            {
                EngineerRole engineer = me.Data.Role.TryCast<EngineerRole>();
                if (!impostor && !engineer) return GoalServer.Fail("你不是內鬼也不是工程師，不能鑽通風口");
                if (engineer && !me.inVent && engineer.IsCoolingDown) return GoalServer.Fail($"鑽通風口還在冷卻，還要 {Secs(engineer.cooldownSecondsRemaining)} 秒");
                _ventTo = GoalServer.Str(req, "to");
                if (me.inVent)
                {
                    Vent here = Vent.currentVent;
                    if (_ventTo == "" ) return GoalServer.Fail($"你已經在通風口裡了（{VentRoom(here)}）。to 給房間名移過去，或 out 出來；連到：{VentLinks(here)}");
                    if (_ventTo != "out" && !LinkedVent(here, _ventTo)) return GoalServer.Fail($"{VentRoom(here)} 的通風口連不到 {_ventTo}。連到：{VentLinks(here)}");
                    note = _ventTo == "out" ? "從通風口出來" : $"從通風口移到 {_ventTo}";
                    return null;
                }

                if (_ventTo == "out") return GoalServer.Fail("你不在通風口裡");
                _ventTarget = FindObjectsOfType<Vent>().Where(v => v && v.isActiveAndEnabled)
                    .Select(v => (vent: v, length: PathfindingLength(v)))
                    .Where(e => e.length >= 0 || Vector2.Distance(e.vent.transform.position, Me) < 1.5f)
                    .OrderBy(e => e.length < 0 ? 0 : e.length).Select(e => e.vent).FirstOrDefault();
                if (!_ventTarget) return GoalServer.Fail("附近找不到走得到的通風口");
                if (_ventTo != "" && !LinkedVent(_ventTarget, _ventTo) && !string.Equals(VentRoom(_ventTarget), _ventTo, StringComparison.OrdinalIgnoreCase))
                    return GoalServer.Fail($"最近的通風口在 {VentRoom(_ventTarget)}，連不到 {_ventTo}。連到：{VentLinks(_ventTarget)}");
                note = $"去 {VentRoom(_ventTarget)} 鑽通風口{(_ventTo != "" ? $"，再移到 {_ventTo}" : "")}";
                return null;
            }

            case "sabotage":
            {
                if (!impostor) return GoalServer.Fail("你不是內鬼，不能破壞");
                string what = GoalServer.Str(req, "what").ToLowerInvariant();
                SabotageSystemType sab = ShipStatus.Instance.Systems.ContainsKey(SystemTypes.Sabotage) ? ShipStatus.Instance.Systems[SystemTypes.Sabotage].TryCast<SabotageSystemType>() : null;
                if (what == "doors")
                {
                    string roomName = GoalServer.Str(req, "room");
                    PlainShipRoom room = Rooms().FirstOrDefault(r => string.Equals(r.RoomId.ToString(), roomName, StringComparison.OrdinalIgnoreCase));
                    if (!room) return GoalServer.Fail($"關門要給 room（房間名）。這張地圖有：{string.Join("、", RoomNames())}");
                    _sabotage = room.RoomId;
                    _sabotageDoors = true;
                    _sabotageName = room.RoomId.ToString();
                    note = $"關 {room.RoomId} 的門";
                    return null;
                }

                if (sab != null && sab.AnyActive) return GoalServer.Fail("已經有破壞在進行，等它結束才能再破壞");
                if (sab != null && sab.Timer > 0) return GoalServer.Fail($"破壞還在冷卻，再 {Mathf.CeilToInt(sab.Timer)} 秒");
                SystemTypes? system = SabotageSystem(what);
                if (system == null) return GoalServer.Fail($"不認得「{what}」。這張地圖能破壞的：{string.Join("、", SabotageNames())}，或 doors（關門，要給 room）");
                _sabotage = system.Value;
                _sabotageDoors = false;
                _sabotageName = SabotageLabel(system.Value);
                note = $"破壞{_sabotageName}";
                return null;
            }

            case "fake_task":
            {
                if (!impostor) return GoalServer.Fail("你不是內鬼，任務要真的做（用 task）");
                List<PlayerTask> fakes = Tasks().Where(t => !t.IsComplete && !PlayerTask.TaskIsEmergency(t)).ToList();
                if (fakes.Count == 0) return GoalServer.Fail("清單上沒有還沒「做完」的假任務了");
                string id = GoalServer.Str(req, "task");
                PlayerTask task = id != "" && uint.TryParse(id, out uint n) ? fakes.FirstOrDefault(t => t.Id == n)
                    : fakes.OrderBy(t => t.FindConsoles()._items.Where(c => c).Select(c => Vector2.Distance(c.transform.position, Me)).DefaultIfEmpty(999f).Min()).First();
                if (!task) return GoalServer.Fail($"沒有編號 {id} 的假任務。有：{TaskList(fakes)}");
                _fakeTaskId = task.Id;
                _fakeStep = task.TryCast<NormalPlayerTask>()?.TaskStep ?? 0;
                _fakeUntil = -1f;
                _fakeNearAt = -1f;
                note = $"去 {task.StartAt} 假裝做 {task.TaskType}";
                return null;
            }
        }

        return GoalServer.Fail($"不認得的目標：{goal}");
    }

    // 內鬼的目標這一幀怎麼做；回 true＝要走
    [HideFromIl2Cpp]
    private bool StepImpostor()
    {
        switch (_goal)
        {
            case "kill": return StepKill();
            case "vent": return StepVent();
            case "sabotage": return StepSabotage();
            case "fake_task": return StepFake();
        }

        return false;
    }

    // 先記下當時可見的資訊，明確失敗只結束對應的目標。其餘等到遊戲確認死亡。
    [HideFromIl2Cpp]
    internal void ObserveMurder(PlayerControl killer, PlayerControl victim, MurderResultFlags flags)
    {
        if (!GoalServer.HasClient || MeetingHud.Instance || !victim.Data || !killer.Data) return;
        byte id = victim.PlayerId;
        bool mine = killer.AmOwner && !victim.AmOwner;
        bool current = mine && _goal == "kill" && _playerId == id;
        bool pressed = _pressed.TryGetValue(id, out var press) && Time.unscaledTime - press.At <= 5f;
        string goal = !mine ? "" : pressed ? press.Goal : current ? GoalId : "";
        if ((flags & (MurderResultFlags.FailedError | MurderResultFlags.FailedProtected)) != 0 || flags == MurderResultFlags.NULL)
        {
            if (current && goal == GoalId)
                Finish("failed", (flags & MurderResultFlags.FailedProtected) != 0 ? "對方受到保護，沒有擊殺" : "遊戲拒絕擊殺，沒有確認成功");
            return;
        }

        Dictionary<string, object> notice;
        if (mine)
        {
            notice = new() { ["event"] = "killed", ["victim"] = victim.Data.PlayerName };
            if (pressed) { notice["byGoal"] = true; notice["sourceGoal"] = goal; }
        }
        else if (victim.AmOwner)
            notice = new() { ["event"] = "died", ["killer"] = killer.Data.PlayerName };
        else
        {
            bool seen = VisiblePlayer(killer);
            if (!seen && !InSight(victim.GetTruePosition())) return;
            notice = new() { ["event"] = "saw", ["what"] = "kill", ["who"] = seen ? killer.Data.PlayerName : null, ["victim"] = victim.Data.PlayerName };
        }
        var position = victim.GetTruePosition();
        _deaths[id] = (victim, Time.unscaledTime, goal, RoomName(position), notice, position);
    }

    // 本局確認死亡才回報。事實先於目標完成，避免接續動作跑在確認之前。
    [HideFromIl2Cpp]
    private void ResolveDeaths()
    {
        if (_deaths.Count == 0) return;
        foreach (var (id, pending) in _deaths.ToArray())
        {
            var victim = pending.Victim;
            bool dead = victim && victim.Data && victim.Data.IsDead;
            if (!dead && Time.unscaledTime - pending.At < 0.5f && !MeetingHud.Instance) continue;
            _deaths.Remove(id);
            bool match = _goal == "kill" && _playerId == id && GoalId == pending.Goal;
            if (dead)
            {
                GoalServer.Push(pending.Notice);
                if (match)
                {
                    Finish("done", _killNote != "" ? _killNote : $"殺了 {victim.Data.PlayerName}（在 {pending.Room}）");
                    if (pending.Notice.ContainsKey("byGoal") && !MeetingHud.Instance)
                        _departure = (pending.Goal, Time.unscaledTime + 2f, pending.Position);
                }
            }
            else if (match) Finish("failed", "遊戲沒有確認目標死亡，未執行接續動作");
        }
    }

    // 殺人：跟著他；他在殺人範圍裡、冷卻好了（她要等沒人看到的話也沒人看到）就按殺人鍵
    [HideFromIl2Cpp]
    private bool StepKill()
    {
        PlayerControl target = PlayerById(_playerId);
        if (!target)
        {
            Finish("failed", "那個人不在這一局了");
            return false;
        }

        string name = target.Data.PlayerName;
        if (_deaths.ContainsKey(target.PlayerId)) return false;
        bool awaiting = _attempts > 0 && Time.unscaledTime - _pressedAt < 2f;
        if (awaiting && target.Data.IsDead) return false;
        if (_attempts >= 3 && !awaiting)
        {
            Finish("failed", $"按鍵後仍未收到 {name} 的擊殺確認，已停止等待");
            return false;
        }
        if (target.Data.IsDead)
        {
            Finish("failed", $"{name} 已經死了");
            return false;
        }

        float cooldown = Mathf.Max(0, PlayerControl.LocalPlayer.killTimer);
        if (Sees(target))
        {
            List<string> witnesses = Others().Where(p => p != target && !p.Data.IsDead && !p.Data.Role.IsImpostor && Sees(p)).Select(p => p.Data.PlayerName).ToList();
            KillButton button = HudManager.Instance ? HudManager.Instance.KillButton : null;
            bool inRange = button && button.currentTarget == target;
            if (!awaiting && inRange && cooldown <= 0 && (_killWhen == "now" || witnesses.Count == 0))
            {
                string where = RoomName(target.GetTruePosition());
                _killNote = $"殺了 {name}（在 {where}）；{(witnesses.Count == 0 ? "旁邊沒有別人看得到" : $"{string.Join("、", witnesses)} 看得到")}";
                _attempts++;
                _pressedAt = Time.unscaledTime;
                _pressed[target.PlayerId] = (_pressedAt, GoalId);
                _note = $"已按下擊殺鍵，等待 {name} 的結果";
                button.DoClick();
                return false;
            }

            if (awaiting && inRange) return false;
            _note = cooldown > 0 ? $"跟著 {name}，殺人冷卻還要 {Mathf.CeilToInt(cooldown)} 秒"
                : _killWhen == "alone" && witnesses.Count > 0 ? $"跟著 {name}，{string.Join("、", witnesses)} 看得到，還在等"
                : $"往 {name} 靠近";
        }

        float keep = _keep;
        _keep = 0.5f; // 要貼近才在殺人範圍裡
        bool move = StepFollow(target);
        _keep = keep;
        return move || (Sees(target) && !(HudManager.Instance && HudManager.Instance.KillButton && HudManager.Instance.KillButton.currentTarget == target));
    }

    // 通風口：走到通風口按進去；在裡面就照她說的移過去或出來
    [HideFromIl2Cpp]
    private bool StepVent()
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        VentButton button = HudManager.Instance ? HudManager.Instance.ImpostorVentButton : null;
        EngineerRole engineer = me.Data.Role.TryCast<EngineerRole>(); // 工程師進出通風口是按職業的能力鍵，不是內鬼那顆通風口鍵
        if (me.inVent)
        {
            Vent here = Vent.currentVent;
            if (!here || me.walkingToVent) return false;
            if (_ventTo == "")
            {
                Finish("done", $"進到 {VentRoom(here)} 的通風口了；連到：{VentLinks(here)}（to 給房間名移過去，out 出來）");
                return false;
            }

            if (_ventTo == "out")
            {
                if (engineer) engineer.UseAbility();
                else if (button) button.DoClick();
                Finish("done", $"從 {VentRoom(here)} 的通風口出來了");
                return false;
            }

            int i = LinkIndex(here, _ventTo);
            if (i < 0)
            {
                Finish("failed", $"{VentRoom(here)} 的通風口連不到 {_ventTo}。連到：{VentLinks(here)}");
                return false;
            }

            here.Buttons[i].OnClick.Invoke();
            Finish("done", $"從通風口移到 {VentRoom(here.NearbyVents[i])}（還在裡面；out 出來）");
            return false;
        }

        if (!_ventTarget)
        {
            Finish("failed", "那個通風口不見了");
            return false;
        }

        if (engineer ? engineer.currentTarget == _ventTarget && !engineer.IsCoolingDown : button && button.currentTarget == _ventTarget && button.canInteract)
        {
            if (engineer) engineer.UseAbility();
            else button.DoClick();
            return false; // 下一幀進去了再照 _ventTo 做
        }

        _target = _ventTarget;
        return Reachable($"{VentRoom(_ventTarget)} 的通風口", WalkSeconds);
    }

    // 破壞：交給原倉庫的 SabotageHandler（打開地圖、點按鈕）；破壞出現或 8 秒後算做了
    [HideFromIl2Cpp]
    private bool StepSabotage()
    {
        if (_sabotageAt <= 0)
        {
            _sabotageAt = Time.time;
            if (_sabotageDoors) Neuro.Impostor.SabotageHandler.Instance?.SabotageDoors(_sabotage);
            else Neuro.Impostor.SabotageHandler.Instance?.SabotageSystem(_sabotage);
        }

        bool started = _sabotageDoors || Tasks().Any(t => !t.IsComplete && PlayerTask.TaskIsEmergency(t));
        if ((started && Time.time - _sabotageAt > 2f) || Time.time - _sabotageAt > 8f)
        {
            _sabotageAt = 0;
            if (started) Finish("done", _sabotageDoors ? $"關了 {_sabotageName} 的門" : $"破壞了{_sabotageName}");
            else Finish("failed", $"按了破壞{_sabotageName}，但 8 秒內沒看到破壞開始（可能還在冷卻，或這張地圖沒有）");
        }

        return false;
    }

    // 假裝做任務：走到那個任務旁，原倉庫的 ImpostorHandler 讓任務跳一步、讓身體站著等真的做要的秒數；站完才算做完
    [HideFromIl2Cpp]
    private bool StepFake()
    {
        PlayerTask task = Tasks().FirstOrDefault(t => t.Id == _fakeTaskId);
        if (!task)
        {
            Finish("failed", "那個假任務不在清單上了");
            return false;
        }

        NormalPlayerTask normal = task.TryCast<NormalPlayerTask>();
        bool moved = task.IsComplete || (normal && normal.TaskStep != _fakeStep);
        if (moved && _fakeUntil < 0) _fakeUntil = Time.time + (normal ? Neuro.Impostor.ImpostorHandler.WaitTime(normal) : 3f);
        if (_fakeUntil > 0)
        {
            _note = $"站在 {task.StartAt} 假裝做 {task.TaskType}";
            if (Time.time < _fakeUntil) return false;
            Finish("done", $"在 {task.StartAt} 假裝做了 {task.TaskType}{(IsVisual(task.TaskType) ? "（這個任務別人看得到動畫，假裝的時候不會有動畫）" : "")}");
            return false;
        }

        Console console = task.FindConsoles()._items.Where(c => c).OrderBy(c => Vector2.Distance(c.transform.position, Me)).FirstOrDefault();
        if (!console)
        {
            Finish("failed", $"找不到 {task.TaskType} 的位置");
            return false;
        }

        _target = console;
        // 到了控制台旁、任務卻沒有動：是假裝不起來，不是還沒走到
        if (Vector2.Distance(console.transform.position, Me) < console.UsableDistance)
        {
            if (_fakeNearAt < 0) _fakeNearAt = Time.time;
            else if (Time.time - _fakeNearAt > FakeNearSeconds)
            {
                Finish("failed", $"到了 {task.StartAt} 的 {task.TaskType} 旁邊，但這個任務假裝不起來（站了 {FakeNearSeconds:F0} 秒它都沒動；你在 {RoomName(Me)}）");
                return false;
            }
        }

        return Reachable($"{task.StartAt} 的 {task.TaskType}", WalkSeconds);
    }

    // 原倉庫的 ImpostorHandler 走到任務旁會自己假裝做：她在下目標時，只假裝她說的那個任務
    public static bool WantsFake(PlayerTask task)
    {
        if (!GoalServer.HasClient) return true;
        return Instance && Instance._goal == "fake_task" && task && task.Id == Instance._fakeTaskId && Instance._fakeUntil < 0;
    }

    // 自由練習裡換職業來練（她說要練哪個）。回 { ok, note }
    [HideFromIl2Cpp]
    public Dictionary<string, object> Practice(string role)
    {
        if (!TutorialManager.InstanceExists) return GoalServer.Fail("只有自由練習能換職業練");
        if (!Enum.TryParse(role, true, out RoleTypes type) || role == "")
            return GoalServer.Fail($"不認得「{role}」。可以練：{string.Join("、", Enum.GetNames(typeof(RoleTypes)).Where(n => !n.EndsWith("Ghost")))}");
        ResetGoal();
        DestroyableSingleton<RoleManager>.Instance.SetRole(PlayerControl.LocalPlayer, type);
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"換成 {type} 了（只在這局自由練習）" };
    }

    // 她的角色看到誰鑽進／爬出通風口：同一個人 3 秒內只說一次
    private void WatchVents()
    {
        foreach (PlayerControl p in Others())
        {
            if (!VisiblePlayer(p)) continue;
            PlayerAnimations anim = p.MyPhysics.Animations;
            bool entering = anim.IsPlayingEnterVentAnimation();
            bool exiting = anim.Animator.GetCurrentAnimation() == anim.group.ExitVentAnim;
            if (!entering && !exiting) continue;
            if (_ventSeenAt.TryGetValue(p.PlayerId, out float at) && Time.time - at < 3f) continue;
            _ventSeenAt[p.PlayerId] = Time.time;
            GoalServer.Push(new Dictionary<string, object> { ["event"] = "saw", ["what"] = "vent", ["who"] = p.Data.PlayerName, ["how"] = entering ? "enter" : "exit", ["room"] = RoomName(p.GetTruePosition()) });
        }
    }

    private static float PathfindingLength(Component c) => Neuro.Pathfinding.PathfindingHandler.Instance.GetPathLength(c);

    // 通風口在哪個房間
    private static string VentRoom(Vent v)
    {
        if (!v) return "";
        string r = RoomName(v.transform.position);
        if (r != "" && r != "Hallway") return r;
        PlainShipRoom near = Rooms().OrderBy(x => Vector2.Distance(x.roomArea.ClosestPoint(v.transform.position), v.transform.position)).FirstOrDefault();
        return near ? $"Hallway-{near.RoomId}" : "Hallway";
    }

    // 破壞的系統給她看的名字
    private static string SabotageLabel(SystemTypes s) => s switch
    {
        SystemTypes.Electrical => "電燈",
        SystemTypes.Comms => "通訊",
        SystemTypes.LifeSupp => "氧氣",
        SystemTypes.Reactor => "反應爐",
        SystemTypes.Laboratory => "地震儀",
        SystemTypes.HeliSabotage => "墜機",
        _ => s.ToString(),
    };

    private static string VentLinks(Vent v) => v ? string.Join("、", v.NearbyVents.Where(n => n).Select(VentRoom)) : "";

    private static int LinkIndex(Vent v, string room)
    {
        if (!v) return -1;
        for (int i = 0; i < v.NearbyVents.Length; i++)
        {
            if (v.NearbyVents[i] && string.Equals(VentRoom(v.NearbyVents[i]), room, StringComparison.OrdinalIgnoreCase)) return i;
        }

        return -1;
    }

    private static bool LinkedVent(Vent v, string room) => LinkIndex(v, room) >= 0;

    // 破壞的名字（她說的）對到這張地圖的系統；沒有回 null
    private static SystemTypes? SabotageSystem(string what)
    {
        MapType map = ShipStatus.Instance.GetTypeForMessage();
        return what switch
        {
            "lights" or "電燈" => SystemTypes.Electrical,
            "comms" or "通訊" => SystemTypes.Comms,
            "oxygen" or "o2" or "氧氣" when map is MapType.Skeld or MapType.Dleks or MapType.MiraHq => SystemTypes.LifeSupp,
            "reactor" or "反應爐" when map is MapType.Skeld or MapType.Dleks or MapType.MiraHq => SystemTypes.Reactor,
            "reactor" or "seismic" or "反應爐" or "地震儀" when map is MapType.Polus => SystemTypes.Laboratory,
            "crash" or "heli" or "墜機" when map is MapType.Airship => SystemTypes.HeliSabotage,
            _ => null,
        };
    }

    [HideFromIl2Cpp]
    private static IEnumerable<string> SabotageNames()
    {
        MapType map = ShipStatus.Instance.GetTypeForMessage();
        yield return "lights（電燈）";
        yield return "comms（通訊）";
        if (map is MapType.Skeld or MapType.Dleks or MapType.MiraHq) { yield return "oxygen（氧氣）"; yield return "reactor（反應爐）"; }
        if (map is MapType.Polus) yield return "reactor（地震儀）";
        if (map is MapType.Airship) yield return "crash（墜機）";
    }

    // 有動畫的任務（別人看得到在做）：假裝做不會有動畫
    private static bool IsVisual(TaskTypes t) => t is TaskTypes.SubmitScan or TaskTypes.ClearAsteroids or TaskTypes.PrimeShields or TaskTypes.EmptyGarbage or TaskTypes.EmptyChute;

    // 內鬼的現況（給 State 用）：殺人冷卻、隊友、在不在通風口裡、破壞冷卻
    [HideFromIl2Cpp]
    private Dictionary<string, object> ImpostorState()
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        if (!me.Data.Role.IsImpostor) return null;
        SabotageSystemType sab = ShipStatus.Instance.Systems.ContainsKey(SystemTypes.Sabotage) ? ShipStatus.Instance.Systems[SystemTypes.Sabotage].TryCast<SabotageSystemType>() : null;
        // 不在通風口裡時，直線最近的通風口在哪、多遠、連到哪（殺人的動線用；
        Vent near = me.inVent ? null : ShipStatus.Instance.AllVents.Where(v => v && v.isActiveAndEnabled).OrderBy(v => Vector2.Distance(v.transform.position, Me)).FirstOrDefault();
        return new Dictionary<string, object>
        {
            ["nearestVent"] = near ? VentRoom(near) : null,
            ["nearestVentDist"] = near ? Math.Round(Vector2.Distance(near.transform.position, Me), 1) : 0,
            ["nearestVentLinks"] = near ? VentLinks(near) : null,
            ["killCooldown"] = Mathf.CeilToInt(Mathf.Max(0, me.killTimer)),
            ["teammates"] = Others().Where(p => p.Data.Role.IsImpostor).Select(p => p.Data.PlayerName).ToList(),
            ["inVent"] = me.inVent,
            ["ventRoom"] = me.inVent && Vent.currentVent ? VentRoom(Vent.currentVent) : null,
            ["ventLinks"] = me.inVent && Vent.currentVent ? VentLinks(Vent.currentVent) : null,
            ["sabotageCooldown"] = sab != null ? Mathf.CeilToInt(Mathf.Max(0, sab.Timer)) : 0,
            ["sabotageActive"] = sab != null && sab.AnyActive,
            ["canSabotage"] = string.Join("、", SabotageNames()),
        };
    }
}

// 她的角色看到殺人、自己被殺（汀晚專案加的，SPEC FR-32）
[HarmonyPatch]
public static class Witness
{
    [HarmonyPatch(typeof(PlayerControl), nameof(PlayerControl.MurderPlayer))]
    [HarmonyPostfix]
    public static void MurderPatch(PlayerControl __instance, PlayerControl __0, MurderResultFlags __1)
    {
        // 成功與失敗都交給同一個確認入口，保護生效也須結束等待。
        var handler = GoalHandler.Instance;
        if (handler && __instance && __0 && PlayerControl.LocalPlayer)
            handler.ObserveMurder(__instance, __0, __1);
    }
}
