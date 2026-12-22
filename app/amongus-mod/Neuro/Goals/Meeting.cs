// 開會（汀晚專案加的，SPEC FR-32）：記下她的角色開會時看得到的事——誰叫的會、報的是誰的屍體、誰還活著、誰投了、
// 聊天室裡別人說的話、投票結果、誰被趕出去——送給 Node 的身體；她說話（chat）、投票（vote）也從這裡送進遊戲。
// 說什麼、投誰都是她決定，這裡只檢查遊戲允不允許，不允許就回具體原因。
using System;
using System.Collections.Generic;
using System.Linq;
using HarmonyLib;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using Neuro.Impostor;
using UnityEngine;

namespace Neuro.Goals;

[HarmonyPatch]
public static class Meeting
{
    private const float ChatGapSeconds = 3f; // 遊戲兩句聊天之間至少要隔的秒數（ChatController.MAX_CHAT_SEND_RATE）
    private const int ChatKeep = 40; // 這次開會的聊天最多留幾句

    public static string Round { get; private set; } = "";
    public static string Id { get; private set; } = "";
    private static string _caller = "";
    private static string _body = ""; // 報的是誰的屍體；空字串＝按緊急按鈕
    private static readonly List<Dictionary<string, object>> _chat = new();
    private static Dictionary<string, object> _votes; // 這次開會的投票結果（投完才有）

    // 上一次開會的結果（誰被趕出去等）；新的一局清掉
    public static Dictionary<string, object> Last { get; private set; }

    private static PlayerControl Me => PlayerControl.LocalPlayer;

    // 有人叫了會（報屍體或按緊急按鈕）：每台電腦都會跑到這裡
    [HarmonyPatch(typeof(PlayerControl), nameof(PlayerControl.StartMeeting))]
    [HarmonyPostfix]
    public static void StartMeetingPatch(PlayerControl __instance, NetworkedPlayerInfo __0)
    {
        Id = Guid.NewGuid().ToString("N");
        _caller = __instance && __instance.Data != null ? __instance.Data.PlayerName : "";
        _body = __0 != null ? __0.PlayerName : "";
        _chat.Clear();
        _votes = null;
        Info($"[開會] {_caller} {(_body == "" ? "按了緊急按鈕" : $"報了 {_body} 的屍體")}");
        GoalServer.Push(new Dictionary<string, object> { ["event"] = "meeting", ["phase"] = "start", ["caller"] = _caller, ["body"] = _body == "" ? null : _body, ["mine"] = __instance && __instance.AmOwner });
    }

    // 聊天室多一句：只記她的角色看得到的（活著時看不到死人說的話），她自己說的不記
    [HarmonyPatch(typeof(ChatController), nameof(ChatController.AddChat))]
    [HarmonyPostfix]
    public static void AddChatPatch(PlayerControl __0, string __1)
    {
        if (!__0 || __0.AmOwner || __0.Data == null || !Me || Me.Data == null) return;
        if (__0.Data.IsDead && !Me.Data.IsDead) return;
        Dictionary<string, object> line = new() { ["playerId"] = __0.PlayerId, ["who"] = __0.Data.PlayerName, ["text"] = __1 ?? "", ["dead"] = __0.Data.IsDead };
        _chat.Add(line);
        if (_chat.Count > ChatKeep) _chat.RemoveAt(0);
        GoalServer.Push(new Dictionary<string, object> { ["event"] = "chat", ["playerId"] = __0.PlayerId, ["who"] = line["who"], ["text"] = line["text"], ["dead"] = line["dead"], ["meeting"] = (bool) MeetingHud.Instance });
    }

    // 投票結束：每個人投給誰（房間設定匿名投票時只給票數，跟遊戲畫面一樣）
    [HarmonyPatch(typeof(MeetingHud), nameof(MeetingHud.VotingComplete))]
    [HarmonyPostfix]
    public static void VotingCompletePatch(Il2CppStructArray<MeetingHud.VoterState> __0, NetworkedPlayerInfo __1, bool __2)
    {
        bool anonymous = GameManager.Instance && GameManager.Instance.LogicOptions != null && GameManager.Instance.LogicOptions.GetAnonymousVotes();
        Dictionary<string, int> counts = new();
        List<Dictionary<string, object>> who = new();
        int skipped = 0, missed = 0;
        bool iVoted = false;
        foreach (MeetingHud.VoterState v in __0)
        {
            if (v.AmDead) continue;
            // 最後一票可能立即進入結算，只確認自己有沒有投，匿名時不公開票向。
            if (Me && v.VoterId == Me.PlayerId && (v.SkippedVote || v.VotedForId < 250)) iVoted = true;
            string voter = Name(v.VoterId);
            if (v.SkippedVote) skipped++;
            else if (v.VotedForId < 250)
            {
                string target = Name(v.VotedForId);
                counts[target] = counts.TryGetValue(target, out int n) ? n + 1 : 1;
                if (!anonymous) who.Add(new Dictionary<string, object> { ["voter"] = voter, ["target"] = target });
                continue;
            }
            else missed++;

            if (!anonymous) who.Add(new Dictionary<string, object> { ["voter"] = voter, ["target"] = v.SkippedVote ? "skip" : "沒投" });
        }

        _votes = new Dictionary<string, object>
        {
            ["iVoted"] = iVoted, ["counts"] = counts, ["skipped"] = skipped, ["missed"] = missed, ["anonymous"] = anonymous,
            ["votes"] = anonymous ? null : who, ["exiled"] = __1 != null ? __1.PlayerName : null, ["tie"] = __2,
        };
        Info($"[開會] 投票結束：{(__1 != null ? $"{__1.PlayerName} 被投出去" : __2 ? "平手" : "沒人被投出去")}");
        GoalServer.Push(new Dictionary<string, object>(_votes) { ["event"] = "meeting", ["phase"] = "votes" });
    }

    // 驅逐畫面開始：誰被趕出去、是不是內鬼（房間設定公布身分時才知道）、還剩幾個內鬼（同上）
    [HarmonyPatch(typeof(ExileController), nameof(ExileController.Begin))]
    [HarmonyPostfix]
    public static void ExileBeginPatch(ExileController __instance)
    {
        ExileController.InitProperties init = __instance.initData;
        if (init == null) return;
        Last = new Dictionary<string, object>
        {
            ["exiled"] = init.networkedPlayer != null ? init.networkedPlayer.PlayerName : null,
            ["tie"] = init.voteTie,
            ["confirm"] = init.confirmImpostor,
            ["impostor"] = init.confirmImpostor && init.networkedPlayer != null ? init.isImpostor : null,
            ["remaining"] = init.confirmImpostor ? init.remainingImpostorCount : null,
            ["votes"] = _votes,
            ["caller"] = _caller,
            ["body"] = _body == "" ? null : _body,
        };
        GoalServer.Push(new Dictionary<string, object>(Last) { ["event"] = "meeting", ["phase"] = "exile" });
    }

    // 驅逐畫面結束、回到遊戲裡
    [HarmonyPatch(typeof(ExileController), nameof(ExileController.WrapUp))]
    [HarmonyPostfix]
    public static void ExileWrapUpPatch()
    {
        if (Id == "") return;
        GoalServer.Push(new Dictionary<string, object> { ["event"] = "meeting", ["phase"] = "over" });
        Id = "";
    }

    // 自由練習的會議公布結果後要按
    // 飛艇使用另一條出生流程，兩個掛點共用一次性的散會通知。
    [HarmonyPatch(typeof(AirshipExileController), nameof(AirshipExileController.WrapUpAndSpawn))]
    [HarmonyPostfix]
    public static void AirshipWrapUpPatch() => ExileWrapUpPatch();

    // 只轉交遊戲結算列出的勝方，斷線及其他模式不推算。
    [HarmonyPatch(typeof(AmongUsClient), nameof(AmongUsClient.OnGameEnd))]
    [HarmonyPrefix]
    public static void GameEndPatch(EndGameResult __0)
    {
        string winner = __0.GameOverReason switch
        {
            GameOverReason.CrewmatesByVote or GameOverReason.CrewmatesByTask => "crew",
            GameOverReason.ImpostorsByVote or GameOverReason.ImpostorsByKill or GameOverReason.ImpostorsBySabotage => "imp",
            _ => ""
        };
        if (winner != "") GoalServer.Push(new Dictionary<string, object> { ["event"] = "gameover", ["winner"] = winner });
    }

    private static float _resultsAt = -1f;

    public static void FreeplayProceed()
    {
        MeetingHud hud = MeetingHud.Instance;
        if (!TutorialManager.InstanceExists || !hud || hud.state != MeetingHud.MeetingStates.Results)
        {
            _resultsAt = -1f;
            return;
        }

        if (_resultsAt < 0) _resultsAt = Time.time;
        if (Time.time - _resultsAt < 5f || !hud.ProceedButton || !hud.ProceedButton.gameObject.activeInHierarchy) return;
        _resultsAt = float.MaxValue; // 只按一次
        Info("[開會] 自由練習：按「繼續」");
        hud.HandleProceed();
    }

    // 新的一局：上一局開會的結果清掉
    public static void Reset()
    {
        Round = Guid.NewGuid().ToString("N");
        Id = "";
        Last = null;
        _chat.Clear();
        _votes = null;
    }

    // 正在開會時的現況；沒開會回 null
    public static Dictionary<string, object> State()
    {
        MeetingHud hud = MeetingHud.Instance;
        if (!hud) return null;
        // 會議實際用的時間在 GameManager 的 LogicOptions（自由練習跟房間設定不同，直接讀房間設定會不準）
        LogicOptionsNormal opts = GameManager.Instance ? GameManager.Instance.LogicOptions?.TryCast<LogicOptionsNormal>() : null;
        int discussion = opts != null ? opts.GetDiscussionTime() : 0;
        int voting = opts != null ? opts.GetVotingTime() : 0;
        float t = hud.discussionTimer;
        string phase = hud.state switch
        {
            MeetingHud.MeetingStates.Discussion => "discussion",
            MeetingHud.MeetingStates.NotVoted or MeetingHud.MeetingStates.Voted => "voting",
            MeetingHud.MeetingStates.Results or MeetingHud.MeetingStates.Proceeding => "results",
            _ => "starting",
        };
        int left = phase switch
        {
            "discussion" => Mathf.Max(0, Mathf.CeilToInt(discussion - t)),
            "voting" => voting > 0 ? Mathf.Max(0, Mathf.CeilToInt(discussion + voting - t)) : -1,
            _ => 0,
        };

        List<Dictionary<string, object>> players = hud.playerStates.Where(a => a).Select(a =>
        {
            NetworkedPlayerInfo info = GameData.Instance.GetPlayerById((byte) a.PlayerId);
            return new Dictionary<string, object>
            {
                ["id"] = (byte) a.PlayerId,
                ["name"] = info != null ? info.PlayerName : "",
                ["me"] = info != null && Me && info.PlayerId == Me.PlayerId,
                ["dead"] = a.AmDead,
                ["voted"] = a.DidVote,
                ["reported"] = a.DidReport,
            };
        }).ToList();

        return new Dictionary<string, object>
        {
            ["phase"] = phase,
            ["left"] = left, // 這個階段還剩幾秒；投票不限時是 -1
            ["discussion"] = discussion,
            ["voting"] = voting,
            ["caller"] = _caller,
            ["body"] = _body == "" ? null : _body,
            ["players"] = players,
            ["iVoted"] = hud.state == MeetingHud.MeetingStates.Voted || players.Any(p => (bool) p["me"] && (bool) p["voted"]),
            ["chat"] = _chat.ToList(),
            ["votes"] = _votes,
            ["chatLimit"] = ChatLimit(),
        };
    }

    // 她在聊天室說一句。遊戲只在開會、大廳、死了之後開放聊天；一句有字數上限，兩句之間要隔幾秒。回 { ok, note }
    public static Dictionary<string, object> Say(string text)
    {
        if (!Me || Me.Data == null || !HudManager.InstanceExists) return GoalServer.Fail("現在不在遊戲裡");
        if (!MeetingHud.Instance && !LobbyBehaviour.Instance && !Me.Data.IsDead)
            return GoalServer.Fail("現在不能打字：遊戲裡只有開會時、在大廳、或死了之後才能用聊天室");
        text = (text ?? "").Trim();
        if (text == "") return GoalServer.Fail("要給 text（要說的話）");
        int limit = ChatLimit();
        if (text.Length > limit) return GoalServer.Fail($"一句最多 {limit} 字，這句 {text.Length} 字");
        ChatController chat = HudManager.Instance.Chat;
        if (chat && chat.timeSinceLastMessage < ChatGapSeconds)
            return GoalServer.Fail($"兩句之間要隔 {ChatGapSeconds:F0} 秒，再等 {Mathf.CeilToInt(ChatGapSeconds - chat.timeSinceLastMessage)} 秒");
        if (!Me.RpcSendChat(text)) return GoalServer.Fail("遊戲沒有送出這句（被聊天限制擋下了）");
        if (chat) chat.timeSinceLastMessage = 0f;
        Info($"[開會] 她說：{text}");
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"說了：{text}" };
    }

    // 她投票：player 給名字（或編號），skip 是跳過。回 { ok, note }
    public static Dictionary<string, object> Vote(string who)
    {
        MeetingHud hud = MeetingHud.Instance;
        if (!hud) return GoalServer.Fail("現在沒有在開會");
        if (!Me || Me.Data == null || Me.Data.IsDead) return GoalServer.Fail("你死了，不能投票");
        Dictionary<string, object> st = State();
        switch (hud.state)
        {
            case MeetingHud.MeetingStates.Animating:
                return GoalServer.Fail("會議還在開場，等一下");
            case MeetingHud.MeetingStates.Discussion:
                return GoalServer.Fail($"還在討論時間，再 {st["left"]} 秒才能投票");
            case MeetingHud.MeetingStates.Voted:
                return GoalServer.Fail("這次已經投過了");
            case MeetingHud.MeetingStates.Results:
            case MeetingHud.MeetingStates.Proceeding:
                return GoalServer.Fail("投票已經結束了");
        }

        if (!MeetingHandler.Instance) return GoalServer.Fail("模組開會的部分還沒準備好，等一下再投");
        who = (who ?? "").Trim();
        if (who == "") return GoalServer.Fail("要給 player（投誰的名字），或 skip 跳過");
        if (who.ToLowerInvariant() is "skip" or "跳過" or "棄票")
        {
            if (!MeetingHandler.Instance.VoteForSkip()) return GoalServer.Fail("目前不能投，或上一票還在操作中");
            return new Dictionary<string, object> { ["ok"] = true, ["note"] = "正在點選跳過，是否投成功以遊戲顯示為準" };
        }

        // 同名或數字名和編號同時命中時不能依顯示順序選人。
        var matches = hud.playerStates.Where(a =>
        {
            NetworkedPlayerInfo info = a ? GameData.Instance.GetPlayerById((byte) a.PlayerId) : null;
            return info != null && (string.Equals(info.PlayerName, who, StringComparison.OrdinalIgnoreCase) || info.PlayerId.ToString() == who);
        }).Take(2).ToList();
        if (matches.Count > 1) return GoalServer.Fail("投票對象不唯一，請核對完整名字和編號");
        PlayerVoteArea area = matches.FirstOrDefault();
        if (!area)
        {
            string can = string.Join("、", hud.playerStates.Where(a => a && !a.AmDead).Select(a => Name((byte) a.PlayerId)));
            return GoalServer.Fail($"沒有叫 {who} 的人。可以投：{can}，或 skip 跳過");
        }

        string name = Name((byte) area.PlayerId);
        if (area.AmDead) return GoalServer.Fail($"{name} 已經死了，不能投他");
        if (!MeetingHandler.Instance.VoteForPlayer((byte) area.PlayerId)) return GoalServer.Fail("目前不能投，或上一票還在操作中");
        return new Dictionary<string, object> { ["ok"] = true, ["note"] = $"正在點選投給 {name}，是否投成功以遊戲顯示為準" };
    }

    // 聊天一句最多幾個字（遊戲輸入框的上限，拿不到就 100）
    private static int ChatLimit()
    {
        try
        {
            int n = HudManager.Instance.Chat.freeChatField.textArea.characterLimit;
            return n > 0 ? n : 100;
        }
        catch (Exception)
        {
            return 100;
        }
    }

    private static string Name(byte id) => GameData.Instance.GetPlayerById(id)?.PlayerName ?? $"#{id}";
}
