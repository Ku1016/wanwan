using System;
using System.Collections;
using System.Linq;
using BepInEx.Unity.IL2CPP.Utils;
using Neuro.Cursor;
using Neuro.Events;
using Reactor.Utilities.Attributes;
using UnityEngine;

namespace Neuro.Impostor;

[RegisterInIl2Cpp]
public sealed class MeetingHandler : MonoBehaviour
{
    public MeetingHandler(IntPtr ptr) : base(ptr)
    {
    }

    public static MeetingHandler Instance { get; private set; }

    private bool _voting;

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;
    }

    public void HighlightPlayer(byte playerId)
    {
        if (MeetingHud.Instance.CurrentState != MeetingHud.MeetingStates.NotVoted) return;

        this.StartCoroutine(CoHighlight(GetVoteAreaForPlayer(playerId)));
    }

    public void HighlightSkip()
    {
        if (MeetingHud.Instance.CurrentState != MeetingHud.MeetingStates.NotVoted) return;

        this.StartCoroutine(CoHighlight(MeetingHud.Instance.SkipVoteButton));
    }

    // 嘗試投給指定玩家，回傳是否已開始操作。
    public bool VoteForPlayer(byte playerId) => TryVote(GetVoteAreaForPlayer(playerId));

    // 嘗試投跳過，回傳是否已開始操作。
    public bool VoteForSkip() => TryVote(MeetingHud.Instance.SkipVoteButton);

    // 只有操作期間互斥，是否已投由遊戲判斷。
    private bool TryVote(PlayerVoteArea area)
    {
        var hud = MeetingHud.Instance;
        if (_voting || !area || !hud || hud.CurrentState != MeetingHud.MeetingStates.NotVoted) return false;
        _voting = true;
        this.StartCoroutine(CoVoteFor(hud, area));
        return true;
    }

    private static IEnumerator CoHighlight(PlayerVoteArea votedPlayer)
    {
        InGameCursor.Instance.HideWhen(() => !MeetingHud.Instance);
        yield return InGameCursor.Instance.CoMoveTo(votedPlayer);
        yield return InGameCursor.Instance.CoPressLMB();
    }

    // 每次按鍵前都核對同一場會仍能投票，失敗後可以再試。
    private IEnumerator CoVoteFor(MeetingHud hud, PlayerVoteArea area)
    {
        bool CanVote() => hud && hud == MeetingHud.Instance && hud.CurrentState == MeetingHud.MeetingStates.NotVoted
                          && area && (area == hud.SkipVoteButton || !area.AmDead);
        var cursor = InGameCursor.Instance;
        try
        {
            if (!CanVote() || !cursor) yield break;
            cursor.HideWhen(() => !hud || hud != MeetingHud.Instance);
            yield return cursor.CoMoveTo(area);
            if (!CanVote()) yield break;
            yield return InGameCursor.Instance.CoPressLMB();
            yield return new WaitForSeconds(0.35f);
            if (!CanVote() || !area.ConfirmButton) yield break;
            yield return InGameCursor.Instance.CoMoveTo(area.ConfirmButton);
            if (!CanVote()) yield break;
            yield return InGameCursor.Instance.CoPressLMB();
        }
        finally
        {
            _voting = false;
            if (cursor && (!MeetingHud.Instance || hud == MeetingHud.Instance)) cursor.Hide();
        }
    }

    private static PlayerVoteArea GetVoteAreaForPlayer(byte playerId) => MeetingHud.Instance.playerStates.Single(s => (byte) s.PlayerId == playerId);

    [EventHandler(EventTypes.MeetingStarted)]
    private static void CreateMeetingHandler(MeetingHud meetingHud)
    {
        meetingHud.gameObject.AddComponent<MeetingHandler>();
    }
}
