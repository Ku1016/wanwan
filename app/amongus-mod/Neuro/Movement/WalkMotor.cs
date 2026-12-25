// FR-32、D-13　無 Unity 相依的走位核心。時間一律為宿主同一單調時鐘的毫秒數。
using System;
using System.Collections.Generic;

namespace Neuro.Movement;

[Flags]
internal enum Hazard { None=0, Manual=1, Meeting=2, Dead=4, Stopped=8, Vent=16, Wait=32, Operator=64, Protected=128 }
internal readonly record struct WalkEndpoint(int Kind,int Id,int Normal,int RangeMm,bool Visible);
internal readonly record struct WalkView(int Connection,int Round,int Phase,bool Verified,Hazard Hazard,
    int Mask,int Hint,int Dx,int Dy,int Previous,int BlockedTicks,int Revision,int DistanceMm,
    WalkEndpoint Endpoint=default,int Goal=0,int Destination=0,bool Impostor=false,int ConfirmedUse=0);
internal readonly record struct KillProof(WalkScope Source,int NextGoal,int Request,int Branch,int Destination,
    long Press,long Death,long Done,long Ready,long Observed,bool Confirmed);
internal readonly record struct WarmStep(WalkScope Source,int Request,int Branch,int Destination,
    int Revision,long Observed,int Direction);
internal readonly record struct WalkStep(int Direction,string Source,int Use=0);

internal sealed class WalkMotor
{
    private readonly WalkChannel _pipe;
    private readonly Dictionary<int,(long At,int Mask,int Revision)> _issued=new();
    private KillProof? _proof;
    private (int Goal,int Request,int Destination,long At)? _order;
    private WarmStep? _prepared;
    private WalkScope _scope;
    private int _branch,_destination,_lastUse,_revision,_high,_lastHint,_control,_distance;
    private bool _awaitingUse;
    private long _time=-1,_start,_published,_navUntil,_expires;
    private int _direction=-1;
    private static readonly WalkStep Halt=new(0,"stop");
    internal bool Active {get; private set;}
    internal bool Success {get; private set;}
    internal long StartedAt => _start;
    internal bool StoppedByOrder {get; private set;}
    internal long? PolicyAt {get; private set;}

    // 初始只有高階來源，不持有任何移動權。
    internal WalkMotor(WalkChannel pipe)
    {
        _pipe=pipe;
        _scope=pipe.Start;
        _high=_scope.Goal;
    }

    // 來源只可前進。先撤掉前一目標，預算資料不會直接產生操作。
    internal void Arm(KillProof proof, WarmStep? route)
    {
        if (_pipe.Faulted || proof.Source!=_scope || proof.NextGoal<=_high) return;
        Revoke();
        _proof=proof;
        _prepared=route;
    }

    // 已核可的新移動意圖取代舊接續，保留原請求時間，不能當成另一張擊殺回執。
    internal void ArmGoal(WalkScope source,int next,int request,int destination,long at)
    {
        if (source!=_scope || next<=_high || request<=0 || destination<=0 || at<0 || _pipe.Faulted) return;
        Revoke();
        _order=(next,request,destination,at);
    }

    // 清掉累積方向、等待、舊觀察與導航期限，禁用舊協定的迫移。
    private void ClearMotion(bool resetMemory=true)
    {
        _issued.Clear();
        _pipe.Reply();
        _direction=-1;
        _lastHint=0;
        if (resetMemory) _control=-1;
        _published=-1;
        _navUntil=-1;
        _prepared=null;
    }

    // 停止與切場只撤銷，不回送任何按鍵。
    private void Revoke()
    {
        ClearMotion();
        Active=false;
        _proof=null;
        _order=null;
        _lastUse=0;
        _awaitingUse=false;
    }

    // 檢查控制權、代次、當下可動資料和宿主時間。
    private bool Valid(long now, WalkView v) => !_pipe.Faulted && now>=0 && now>=_time &&
        v.Connection==_scope.Connection && v.Round==_scope.Round && v.Phase==_scope.Phase &&
        v.Verified && v.Hazard is Hazard.None or Hazard.Wait or Hazard.Operator &&
        v.Mask is >=1 and <=511 && (v.Mask&1)!=0 && v.DistanceMm>=0 && v.Revision>0 &&
        v.Hint is >=0 and <=8 && v.Dx is >=-32 and <=32 && v.Dy is >=-32 and <=32 &&
        v.Previous is >=0 and <=8 && v.BlockedTicks is >=0 and <=20;

    // 同一連線的確認、來源、指定分支、當下角色與接續時效必須全數吻合。
    private bool Accept(WalkMessage m, long now, WalkView v)
    {
        if (_order is { } order) {
            if (order.Goal!=m.Scope.Goal || order.Request!=m.Words[8] || m.Words[7]!=_scope.Goal ||
                m.Words[9]!=3 || m.Words[10]!=order.Destination || order.At>m.At || m.At>now ||
                now-order.At>150 || v.Hazard!=Hazard.None) return false;
            Begin(m.Scope,3,order.Destination,now,v.Revision);
            return true;
        }
        if (_proof is not KillProof p || !p.Confirmed || p.Source!=_scope || m.Scope.Goal<=_high ||
            m.Scope.Goal!=p.NextGoal || m.Words[7]!=p.Source.Goal || m.Words[8]!=p.Request || p.Request<=0 ||
            m.Words[9]!=p.Branch || m.Words[10]!=p.Destination ||
            !(p.Branch==1 && p.Destination==0 || p.Branch==2 && p.Destination>0) ||
            p.Press<0 || p.Death<p.Press || p.Death-p.Press>500 || p.Death>p.Done || p.Death>p.Ready ||
            p.Observed<Math.Max(p.Done,p.Ready) || m.At<p.Observed || m.At>now ||
            now-p.Observed>150 || now-p.Death>=2000 || v.Hazard!=Hazard.None) return false;
        var route=_prepared;
        Begin(m.Scope,p.Branch,p.Destination,now,v.Revision);
        if (route is WarmStep r && r.Source==p.Source && r.Request==p.Request && r.Branch==p.Branch &&
            r.Destination==p.Destination && r.Revision==v.Revision && r.Observed>=p.Press && r.Observed<=now)
            _prepared=r;
        return true;
    }

    // 所有權限檢查通過才換代，舊建議和計時器在同一個入口清除。
    private void Begin(WalkScope scope,int branch,int destination,long now,int revision)
    {
        Revoke();
        _scope=scope;
        _high=scope.Goal;
        _branch=branch;
        _destination=destination;
        _revision=revision;
        _start=now;
        _distance=0;
        _navUntil=now+100;
        Success=false;
        PolicyAt=null;
        Active=true;
    }

    // 物理步最前或非物理畫面使用同一消費端。同批任一停止使全部移動失效。
    internal void Pump(long now, WalkView view)
    {
        if (!Valid(now,view)) { Revoke(); _pipe.Close(); return; }
        _time=now;
        bool stop=false;
        for(int i=0;i<32 && _pipe.Take(out var cmd);i++) {
            if (cmd.Words[1]==2) StoppedByOrder=true;
            if (stop || cmd.Words[1]==2 || !Accept(cmd,now,view)) stop=true;
        }
        if (stop || _pipe.Pending || _pipe.Faulted || Active &&
            (view.Goal!=_scope.Goal || view.Destination!=_destination || _branch!=3 && !view.Impostor)) {
            Revoke(); _pipe.Close();
        }
        if (!Active) return;
        // 任何一幀都可能是唯一的確認或最後一次期限內的觀察，不能等物理步才保存。
        if (_awaitingUse && view.ConfirmedUse==_lastUse) _awaitingUse=false;
        if (_branch==1) {
            if (now-_start<=6000) _distance=view.DistanceMm;
            if (_distance>=4000 || now-_start>=6000) {
                Success=_distance>=3000;
                Revoke();
                return;
            }
        }
        if (_revision!=view.Revision) {
            ClearMotion(); _revision=view.Revision;
        } else if (_lastHint!=0 && _lastHint!=view.Hint) {
            // 同目標轉彎只淘汰舊方向，與離線連續策略段共用記憶邊界。
            ClearMotion(resetMemory:false);
        }
        if (view.Hazard!=Hazard.None && _control is not (1 or 2)) ClearMotion();
    }

    // 合法路點必須符合當幀碰撞遮罩。零表示明確停留。
    private static bool Legal(int mask,int direction) => direction is >=0 and <=8 && (mask & (1<<direction))!=0;

    // 同一目標下，只有已發出且未過期的建議能更新方向；到達延遲按背景接收時刻。
    private void Consume(long now, WalkView v)
    {
        var reply=_pipe.Reply();
        if (reply==null || reply.Scope!=_scope || !_issued.Remove(reply.Sequence,out var sent)
            || reply.At<sent.At || reply.At>now || now-sent.At>150 || sent.Revision!=v.Revision) return;
        int action=reply.Words[7];
        if (!Legal(sent.Mask,action) || !Legal(v.Mask,action)) return;
        PolicyAt??=reply.At;
        _direction=action;
        _expires=sent.At+150;
    }

    // 僅使用當下局部相對座標與合法方向，不提供整圖狀態或真身。
    private void Publish(long now,WalkView v,int control)
    {
        if (_control==control && _published>=0 && now-_published<50) return;
        int id=_pipe.Post(_scope,new[]{control==0?v.Mask:1,control==0?v.Hint:0,v.Dx,v.Dy,
            v.Previous,v.BlockedTicks,control},_control!=control);
        _control=control;
        _published=now;
        if (control!=0) return;
        _issued[id]=(now,v.Mask,v.Revision);
        _issued.Remove(id-8);
    }

    // 唯一物理輸出。每一次都先查生命、目標、階段、操作器及合法路點。
    internal WalkStep Tick(long now, WalkView v)
    {
        Pump(now,v);
        if (!Active) return Halt;
        if (v.Hazard!=Hazard.None) {
            Publish(now,v,v.Hazard==Hazard.Operator ? 2 : 1);
            return Halt;
        }
        if (_awaitingUse) return Halt;
        if (v.Hint==0 || !Legal(v.Mask,v.Hint)) { Revoke(); return Halt; }
        _lastHint=v.Hint;
        if (v.Endpoint is {Kind:>0} point && point.RangeMm<=500) {
            ClearMotion();
            if (point.Kind is not (1 or 2) || !point.Visible || point.Id!=_destination || _branch==1 ||
                point.RangeMm<0 || point.Normal is not (1 or 3 or 5 or 7) || point.Normal!=v.Hint ||
                _lastUse==point.Id || v.ConfirmedUse!=0 || _pipe.Faulted || _pipe.Pending) return Halt;
            _lastUse=point.Id;
            _awaitingUse=true;
            return new WalkStep(point.Normal,"interact",point.Id);
        }
        Consume(now,v);
        Publish(now,v,0);
        if (_pipe.Faulted || _pipe.Pending) { Revoke(); return Halt; }
        var first=_prepared;
        _prepared=null;
        if (_direction>=0 && now<=_expires && Legal(v.Mask,_direction))
            return new WalkStep(_direction,"policy");
        _direction=-1;
        if (first is WarmStep r && now-r.Observed<=150 && r.Direction==v.Hint && Legal(v.Mask,r.Direction))
            return new WalkStep(r.Direction,"warm");
        return now<=_navUntil ? new WalkStep(v.Hint,"navigation") : Halt;
    }
}
