using System;
using System.Diagnostics;
using Neuro.Events;
using Reactor.Utilities.Attributes;
using UnityEngine;
using Neuro.Communication.AmongUsAI;
using Neuro.Pathfinding;

namespace Neuro.Movement;

[RegisterInIl2Cpp, FullShipStatusComponent]
public sealed class MovementHandler : MonoBehaviour
{
    public static MovementHandler Instance { get; private set; }

    public MovementHandler(IntPtr ptr) : base(ptr)
    {
    }

    public Vector2 ForcedMoveDirection { get; set; }

    // 她的目標說
    public bool Hold { get; set; }
    public Vector2 HoldDirection { get; set; }

    private LineRenderer _arrow;

    private void Awake()
    {
        if (Instance)
        {
            Destroy(this);
            return;
        }

        Instance = this;

        CreateArrow();
    }

    private Vector2 _lastPosition;
    private float _timeSinceLastPositionUpdate;
    private float _unstuckTimer;
    private float _unstuckSide = 1f;

    private float _waitTimer;

    public void Wait(float time)
    {
        _waitTimer = time;
    }

    // 想走卻 1 秒沒移動算卡在牆邊（尋路的格子貼牆，身體比格子胖一點）：往要走的方向的垂直方向挪 0.35 秒，左右輪流。
    // 原本是
    // 腳本老師和神經網路走路都用這一段。
    private void FixedUpdate()
    {
        if (MeetingHud.Instance || Minigame.Instance || !PlayerControl.LocalPlayer) return;

        Vector2 truePos = PlayerControl.LocalPlayer.GetTruePosition();
        if ((Hold ? HoldDirection : ForcedMoveDirection) == Vector2.zero || (truePos - _lastPosition).sqrMagnitude > 0.0004f)
        {
            _lastPosition = truePos;
            _timeSinceLastPositionUpdate = 0;
        }
        else
        {
            _timeSinceLastPositionUpdate += Time.fixedDeltaTime;
        }

        if (_timeSinceLastPositionUpdate > 1)
        {
            _unstuckTimer = 0.35f;
            _unstuckSide = -_unstuckSide;
            _timeSinceLastPositionUpdate = 0;
        }
    }

    [Conditional("FULL")]
    public void GetForcedMoveDirection(ref Vector2 direction)
    {
        if (direction != Vector2.zero) return;

        // TODO: We need to adjust this based on player speed setting // TODO: It seems like this already what's happening, but the player still is faster(?)
        direction = (Hold ? HoldDirection : ForcedMoveDirection).normalized;

        if (_waitTimer > 0f)
        {
            _waitTimer -= Time.fixedDeltaTime;
            _unstuckTimer = 0f;
            direction = Vector2.zero;
            return;
        }

        if (_unstuckTimer > 0f)
        {
            _unstuckTimer -= Time.fixedDeltaTime;
            direction = new Vector2(-direction.y, direction.x) * _unstuckSide;
        }

        LineRenderer renderer = _arrow;
        renderer.SetPosition(0, PlayerControl.LocalPlayer.GetTruePosition());
        renderer.SetPosition(1, PlayerControl.LocalPlayer.GetTruePosition() + direction);
    }

    private void CreateArrow()
    {
        GameObject arrowObject = new("Arrow");
        arrowObject.transform.parent = transform;
        _arrow = arrowObject.AddComponent<LineRenderer>();

        _arrow.startWidth = 0.4f;
        _arrow.endWidth = 0.05f;
        _arrow.positionCount = 2;
        _arrow.material = new Material(Shader.Find("Sprites/Default"));
        _arrow.startColor = Color.blue;
        _arrow.endColor = Color.cyan;
    }
}
