// 各職業的能力（汀晚專案加的，SPEC FR-32；計畫檔 10.4、10.6 第 6 步）。她說 ability 才用，用不用、對誰用是她決定。
// 這一批
// 工程師的能力是鑽通風口，走 vent。噪音製造者、毒蛇的能力是被動的，沒有要按的。偵探、法官、守護天使、引路靈還不會。
// 職業的名字和說明用遊戲自己的字（RoleBehaviour.NiceName、BlurbLong），不自己寫玩法。
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using AmongUs.GameOptions;
using Il2CppInterop.Runtime.Attributes;
using UnityEngine;

namespace Neuro.Goals;

public sealed partial class GoalHandler
{
    private bool _abilityUsed; // ability：能力按下去了，在等結果
    private bool _abilityRevert; // ability：變形者要變回自己
    private bool _abilityWas; // ability：按之前的狀態（幻影原本是不是隱形）
    private float _abilityTime; // ability：按下去之後過了幾秒
    private byte _trackedId = byte.MaxValue; // 追蹤者正在追蹤誰

    // 秒數往上取整，給她看用；回傳整數
    private static int Secs(float seconds) => Mathf.CeilToInt(Mathf.Max(0, seconds));

    // 下 ability 目標時先檢查；回 null＝可以下，回 Fail＝不行（原因）。note 是給她看的這個目標在幹嘛
    [HideFromIl2Cpp]
    private Dictionary<string, object> SetAbility(JsonElement req, ref string note, ref byte playerId)
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        RoleBehaviour role = me.Data.Role;
        string who = GoalServer.Str(req, "player");
        string names = string.Join("、", Others().Where(p => !p.Data.IsDead).Select(p => p.Data.PlayerName));
        _abilityUsed = _abilityRevert = false;
        _abilityTime = 0;
        if (me.Data.IsDead) return GoalServer.Fail("你已經死了，這個能力用不了");

        switch (role.Role)
        {
            case RoleTypes.Engineer:
                return GoalServer.Fail("工程師的能力是鑽通風口：用 vent");

            case RoleTypes.Scientist:
            {
                ScientistRole scientist = role.Cast<ScientistRole>();
                if (scientist.IsCoolingDown) return GoalServer.Fail($"生命徵象還在冷卻，還要 {Secs(scientist.currentCooldown)} 秒");
                if (scientist.currentCharge <= 0) return GoalServer.Fail("生命徵象沒電了");
                note = "打開生命徵象看";
                return null;
            }

            case RoleTypes.Shapeshifter:
            {
                ShapeshifterRole shifter = role.Cast<ShapeshifterRole>();
                if (who == "")
                {
                    if (!Shifted(me)) return GoalServer.Fail($"要變成誰？player 給名字。有：{names}");
                    _abilityRevert = true;
                    note = "變回自己的樣子";
                    return null;
                }

                if (shifter.IsCoolingDown) return GoalServer.Fail($"變形還在冷卻，還要 {Secs(shifter.cooldownSecondsRemaining)} 秒");
                PlayerControl target = FindPlayer(who);
                if (!target) return GoalServer.Fail($"沒有叫 {who} 的玩家。有：{names}");
                playerId = target.PlayerId;
                note = $"變成 {target.Data.PlayerName} 的樣子";
                return null;
            }

            case RoleTypes.Phantom:
            {
                PhantomRole phantom = role.Cast<PhantomRole>();
                if (!phantom.IsInvisible && phantom.IsCoolingDown) return GoalServer.Fail($"隱形還在冷卻，還要 {Secs(phantom.cooldownSecondsRemaining)} 秒");
                _abilityWas = phantom.IsInvisible;
                note = _abilityWas ? "現身" : "隱形";
                return null;
            }

            case RoleTypes.Tracker:
            {
                TrackerRole tracker = role.Cast<TrackerRole>();
                if (tracker.isTrackingActive) return GoalServer.Fail($"正在追蹤 {PlayerById(_trackedId)?.Data.PlayerName ?? "一個人"}，還有 {Secs(tracker.durationSecondsRemaining)} 秒");
                if (tracker.IsCoolingDown) return GoalServer.Fail($"追蹤還在冷卻，還要 {Secs(tracker.cooldownSecondsRemaining)} 秒");
                if (who == "") return GoalServer.Fail($"要追蹤誰？player 給名字。有：{names}");
                PlayerControl target = FindPlayer(who);
                if (!target) return GoalServer.Fail($"沒有叫 {who} 的玩家。有：{names}");
                if (target.Data.IsDead) return GoalServer.Fail($"{target.Data.PlayerName} 已經死了");
                if (!Sees(target) && !_seen.ContainsKey(target.PlayerId)) return GoalServer.Fail($"這一局還沒看到 {target.Data.PlayerName}，不知道他在哪（要走到他旁邊才能開始追蹤）");
                playerId = target.PlayerId;
                note = $"去追蹤 {target.Data.PlayerName}（要走到他旁邊）";
                return null;
            }

            case RoleTypes.Noisemaker:
            case RoleTypes.Viper:
                return GoalServer.Fail($"{role.NiceName}的能力是被動的，沒有要按的（看現況裡遊戲對這個職業的說明）");

            case RoleTypes.Detective:
            case RoleTypes.Judge:
            case RoleTypes.GuardianAngel:
            case RoleTypes.SpiritGuide:
                return GoalServer.Fail($"{role.NiceName}的能力身體還不會用");

            default:
                return GoalServer.Fail($"你的職業（{role.NiceName}）沒有特殊能力");
        }
    }

    // ability 每一幀做的事；回 true＝還要走路
    [HideFromIl2Cpp]
    private bool StepAbility()
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        RoleBehaviour role = me.Data.Role;
        if (_abilityUsed) _abilityTime += Time.fixedDeltaTime;

        switch (role.Role)
        {
            case RoleTypes.Scientist:
            {
                if (!_abilityUsed)
                {
                    role.UseAbility();
                    _abilityUsed = true;
                    return false;
                }

                // 生命徵象的畫面開了：把每個人的狀態念出來，關掉
                VitalsMinigame vitals = Minigame.Instance ? Minigame.Instance.TryCast<VitalsMinigame>() : null;
                VitalsPanel[] panels = vitals && _abilityTime > 0.6f ? vitals.GetComponentsInChildren<VitalsPanel>().Where(p => p && p.PlayerInfo != null).ToArray() : Array.Empty<VitalsPanel>();
                if (panels.Length > 0)
                {
                    string text = string.Join("、", panels.Select(p => $"{p.PlayerInfo.PlayerName} {(p.IsDiscon ? "斷線" : p.IsDead ? "死了" : "活著")}"));
                    vitals.Close();
                    Finish("done", $"生命徵象：{text}");
                }
                else if (_abilityTime > 3f)
                {
                    if (vitals) vitals.Close();
                    Finish("failed", "生命徵象的畫面沒打開，或裡面是空的");
                }

                return false;
            }

            case RoleTypes.Shapeshifter:
            {
                PlayerControl target = _abilityRevert ? null : PlayerById(_playerId);
                if (!_abilityRevert && !target)
                {
                    Finish("failed", "那個人不在這一局了");
                    return false;
                }

                if (!_abilityUsed)
                {
                    if (_abilityRevert) me.CmdCheckRevertShapeshift(true);
                    else me.CmdCheckShapeshift(target, true);
                    _abilityUsed = true;
                    return false;
                }

                if (_abilityRevert ? !Shifted(me) : me.shapeshiftTargetPlayerId == target.PlayerId)
                {
                    ShapeshifterRole shifter = role.Cast<ShapeshifterRole>();
                    Finish("done", _abilityRevert ? "變回自己的樣子了" : $"變成 {target.Data.PlayerName} 的樣子了，{Lasts(shifter.durationSecondsRemaining)}（ability 不給 player 變回來）");
                }
                else if (_abilityTime > 5f)
                {
                    Finish("failed", _abilityRevert ? "沒變回來" : "變形沒成功（遊戲沒讓你變）");
                }

                return false;
            }

            case RoleTypes.Phantom:
            {
                PhantomRole phantom = role.Cast<PhantomRole>();
                if (!_abilityUsed)
                {
                    role.UseAbility();
                    _abilityUsed = true;
                    return false;
                }

                if (phantom.IsInvisible != _abilityWas && !phantom.IsFading)
                    Finish("done", phantom.IsInvisible ? $"隱形了，持續 {Secs(phantom.durationSecondsRemaining)} 秒（ability 可以提早現身；隱形時不能殺人、不能做別的互動，看遊戲的說明）" : "現身了");
                else if (_abilityTime > 5f)
                    Finish("failed", _abilityWas ? "沒現身成功" : "隱形沒成功（遊戲沒讓你隱形）");
                return false;
            }

            case RoleTypes.Tracker:
            {
                TrackerRole tracker = role.Cast<TrackerRole>();
                PlayerControl target = PlayerById(_playerId);
                if (!target || target.Data.IsDead)
                {
                    Finish("failed", target ? $"{target.Data.PlayerName} 死了" : "那個人不在這一局了");
                    return false;
                }

                if (_abilityUsed)
                {
                    if (tracker.isTrackingActive || tracker.IsDelayed)
                    {
                        _trackedId = target.PlayerId;
                        Finish("done", $"開始追蹤 {target.Data.PlayerName}，持續 {Secs(tracker.durationSecondsRemaining)} 秒（他在哪看現況）");
                    }
                    else if (_abilityTime > 3f)
                    {
                        Finish("failed", "追蹤沒開始（遊戲沒讓你用）");
                    }

                    return false;
                }

                // 走到他旁邊：遊戲把他當成能力的對象（最近的那個人）時按下去
                if (Sees(target) && tracker.currentTarget == target)
                {
                    role.UseAbility();
                    _abilityUsed = true;
                    return false;
                }

                _note = $"往 {target.Data.PlayerName} 靠近（要在他旁邊才能開始追蹤）";
                float keep = _keep;
                _keep = 0.5f;
                bool move = StepFollow(target);
                _keep = keep;
                return move || Sees(target);
            }

            default:
                Finish("failed", "你的職業換了，這個能力用不了");
                return false;
        }
    }

    // 變形還會維持多久，給她看的一句（這一局設定成不限時間時，遊戲裡剩下的秒數是 0）；回傳字串
    private static string Lasts(float seconds) => seconds > 0 ? $"還有 {Secs(seconds)} 秒" : "這一局的設定是不會自己變回來";

    // 遊戲對這個職業的說明：長的沒有字（新職業在這個語言缺字時遊戲回 STRMISS）就用中的、短的；回傳字串
    private static string Blurb(RoleBehaviour role)
    {
        foreach (string text in new[] { role.BlurbLong, role.BlurbMed, role.Blurb })
            if (!string.IsNullOrWhiteSpace(text) && !text.Contains("STRMISS")) return text;
        return "（遊戲在這個語言沒有這個職業的說明）";
    }

    // 現在是不是變成別人的樣子；回傳布林
    private static bool Shifted(PlayerControl me) => me.shapeshiftTargetPlayerId >= 0 && me.shapeshiftTargetPlayerId != me.PlayerId;

    // 內鬼的能力鍵現在亮不亮（給 HudState 用，跟真人實況影片裡讀的一樣：冷卻好了、還沒在用）：變形者、魅影；其他職業 false
    [HideFromIl2Cpp]
    private static bool AbilityReady(PlayerControl me)
    {
        RoleBehaviour role = me.Data.Role;
        if (role.Role == RoleTypes.Shapeshifter) return !role.Cast<ShapeshifterRole>().IsCoolingDown && !Shifted(me);
        if (role.Role == RoleTypes.Phantom)
        {
            PhantomRole phantom = role.Cast<PhantomRole>();
            return !phantom.IsCoolingDown && !phantom.IsInvisible;
        }
        return false;
    }

    // 她這個職業的現況（給 State 用）：遊戲裡的名字和說明、能力現在的狀態（一句話）；一般船員、一般內鬼的 ability 是空的
    [HideFromIl2Cpp]
    private Dictionary<string, object> RoleState()
    {
        PlayerControl me = PlayerControl.LocalPlayer;
        RoleBehaviour role = me.Data.Role;
        string ability = "";
        switch (role.Role)
        {
            case RoleTypes.Engineer:
            {
                EngineerRole engineer = role.Cast<EngineerRole>();
                Vent here = me.inVent ? Vent.currentVent : null;
                ability = here
                    ? $"你在 {VentRoom(here)} 的通風口裡，連到：{VentLinks(here)}，還能待 {Secs(engineer.inVentTimeRemaining)} 秒（vent 的 to 給房間名移過去，out 出來）"
                    : $"能鑽通風口（用 vent）：{(engineer.IsCoolingDown ? $"冷卻還要 {Secs(engineer.cooldownSecondsRemaining)} 秒" : "現在可以")}，一次最多待 {Secs(engineer.GetVentTime())} 秒";
                break;
            }

            case RoleTypes.Scientist:
            {
                ScientistRole scientist = role.Cast<ScientistRole>();
                ability = $"能隨身看生命徵象（用 ability）：電量 {Secs(scientist.currentCharge)} 秒{(scientist.IsCoolingDown ? $"，冷卻還要 {Secs(scientist.currentCooldown)} 秒" : "")}";
                break;
            }

            case RoleTypes.Shapeshifter:
            {
                ShapeshifterRole shifter = role.Cast<ShapeshifterRole>();
                PlayerControl like = Shifted(me) ? PlayerById((byte) me.shapeshiftTargetPlayerId) : null;
                ability = Shifted(me)
                    ? $"你現在是 {(like ? like.Data.PlayerName : "別人")} 的樣子，{Lasts(shifter.durationSecondsRemaining)}（ability 不給 player 變回來）"
                    : $"能變成別人的樣子（ability 的 player 給名字）：{(shifter.IsCoolingDown ? $"冷卻還要 {Secs(shifter.cooldownSecondsRemaining)} 秒" : "現在可以")}";
                break;
            }

            case RoleTypes.Phantom:
            {
                PhantomRole phantom = role.Cast<PhantomRole>();
                ability = phantom.IsInvisible
                    ? $"你現在隱形，還有 {Secs(phantom.durationSecondsRemaining)} 秒（ability 現身）"
                    : $"能隱形（用 ability）：{(phantom.IsCoolingDown ? $"冷卻還要 {Secs(phantom.cooldownSecondsRemaining)} 秒" : "現在可以")}";
                break;
            }

            case RoleTypes.Tracker:
            {
                TrackerRole tracker = role.Cast<TrackerRole>();
                PlayerControl tracked = tracker.isTrackingActive ? PlayerById(_trackedId) : null;
                ability = tracker.isTrackingActive
                    ? $"你正在追蹤 {(tracked ? $"{tracked.Data.PlayerName}，他在 {RoomName(tracked.GetTruePosition())}" : "一個人")}，還有 {Secs(tracker.durationSecondsRemaining)} 秒"
                    : $"能追蹤一個人（ability 的 player 給名字，要走到他旁邊）：{(tracker.IsCoolingDown ? $"冷卻還要 {Secs(tracker.cooldownSecondsRemaining)} 秒" : "現在可以")}";
                break;
            }

            case RoleTypes.Noisemaker:
            case RoleTypes.Viper:
                ability = "能力是被動的，沒有要按的";
                break;

            case RoleTypes.Detective:
            case RoleTypes.Judge:
            case RoleTypes.GuardianAngel:
            case RoleTypes.SpiritGuide:
                ability = "這個職業的能力身體還不會用";
                break;
        }

        return new Dictionary<string, object>
        {
            ["name"] = role.Role.ToString(),
            ["nice"] = role.NiceName,
            ["blurb"] = Blurb(role),
            ["ability"] = ability,
        };
    }
}
