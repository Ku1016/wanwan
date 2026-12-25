// FR-32、D-13　離線物理步測試。只讀匿名管道與合成事件，無 Unity 依賴。
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Threading;
using System.Text.Json;
using Neuro.Movement;

internal static class Check
{
    static readonly WalkScope Old = new(1,2,3,4);
    static readonly WalkScope Next = new(1,2,3,5);
    static readonly int[] Grant = {2,1,1,2,3,5,1,4,7,1,0};
    static readonly int[] Stop = {2,2,1,2,3,5,2};
    static readonly WalkView Open = new(1,2,3,true, 0, 511, 1, 5,0,0,0, 42,0,Goal:5,Impostor:true);
    static readonly KillProof Proof = new(Old,5,7,1,0,400,500,510,535,550, true);
    static readonly WarmStep Route = new(Old,7,1,0,42,490,1);

    // 條件不成立便阻止產出成功報告。
    static void Require(bool ok, string why)
    {
        if (!ok) throw new InvalidDataException(why);
    }

    // 建立獨立串流和一份未消費證據。
    static WalkMotor New(out WalkChannel channel, bool warm = true)
    {
        channel = new WalkChannel(Old);
        var motor = new WalkMotor(channel);
        motor.Arm(Proof, warm ? Route : null);
        return motor;
    }

    // 核對拆包、黏包、重送、缺號、背壓及收發邊界。
    static void Wire()
    {
        var both = WalkChannel.Encode(Grant).Concat(WalkChannel.Encode(Stop)).ToArray();
        for (int i=0; i<=both.Length; i++) {
            var m = New(out var c);
            c.Feed(both.AsSpan(0,i),551);
            c.Feed(both.AsSpan(i),552);
            m.Pump(560,Open);
            Require(m.Tick(560,Open).Direction==0 && !m.Active, "同批停止");
        }
        foreach (var bad in new[]{new byte[]{0,0,1,0},new byte[]{0,0,0,1},
                 WalkChannel.Encode(Grant.Concat(new[]{1}).ToArray()),WalkChannel.Encode(new[]{2,2,1,2,3,5,3})}) {
            var m = New(out var c);
            c.Feed(bad,560);
            Require(m.Tick(560,Open).Direction==0 && c.Faulted,"格式或缺號");
        }
        var motor=New(out var channel);
        channel.Feed(WalkChannel.Encode(Grant),560);
        channel.Feed(WalkChannel.Encode(Grant),560);
        Require(motor.Tick(560,Open).Direction==0 && channel.Faulted,"重送不得執行");
        var full=New(out var q);
        for(int i=1;i<=40;i++) q.Feed(WalkChannel.Encode(new[]{2,2,1,2,3,4,i}),560);
        Require(q.Faulted && full.Tick(560,Open).Direction==0,"背壓未鎖住");
        var guarded=New(out var ctl);
        ctl.Feed(WalkChannel.Encode(Grant),560,true);
        Require(ctl.Faulted && !guarded.Active,"推論端不准冒用目標核可");
        var mixed=New(out var wrong);
        wrong.Feed(WalkChannel.Encode(Grant),560);
        mixed.Tick(560,Open);
        wrong.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,1,1}),561);
        Require(wrong.Faulted && mixed.Tick(562,Open).Direction==0,"命令端不可充當策略端");
        var split=New(out var dual);
        dual.Feed(WalkChannel.Encode(Grant),560);
        split.Tick(560,Open);
        byte[] suggestion=WalkChannel.Encode(new[]{2,4,1,2,3,5,1,1});
        dual.Feed(suggestion.AsSpan(0,3),561,true);
        dual.Feed(WalkChannel.Encode(Stop),562);
        Require(split.Tick(563,Open).Direction==0,"推論拆包期間停止仍要優先");
    }

    // 針對權限、接管、換代、快取期限及停止順序逐一注入反證。
    static void Safety()
    {
        foreach(var view in new[]{Open with {Phase=4}, Open with {Round=1},Open with {Connection=9},
            Open with {Verified=false},Open with {Goal=6},Open with {Destination=8},Open with {Impostor=false},
            Open with {Hazard=Hazard.Manual},Open with {Hazard=Hazard.Meeting},
            Open with {Hazard=Hazard.Dead},Open with {Hazard=Hazard.Stopped}, Open with {Hazard=Hazard.Vent}}) {
            var m=New(out var c);
            c.Feed(WalkChannel.Encode(Grant),560);
            Require(m.Tick(560,Open).Source=="warm","核可暖路");
            Require(m.Tick(561,view).Direction==0 && m.Tick(562,Open).Direction==0,"撤銷後仍移動");
        }
        foreach(var proof in new[]{Proof with {Confirmed=false},Proof with {Death=901},
                Proof with {Observed=400},Proof with {Request=8},Proof with {NextGoal=6},Proof with {Branch=2}}) {
            var m=New(out var c);
            m.Arm(proof, Route);
            c.Feed(WalkChannel.Encode(Grant),560);
            Require(m.Tick(560,Open).Direction==0,"不相符的擊殺");
        }
        var motor=New(out var pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        Require(motor.Tick(641,Open).Source=="navigation","暖路重綁刷新時效");
        pipe.Close();
        Require(motor.Tick(642,Open).Direction==0,"斷線");
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        Require(motor.Tick(560,Open with {Mask=1}).Direction==0,"碰撞");
        Require(!motor.Active && motor.Tick(580,Open).Direction==0,"無路必須結束自動走離");
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        motor.Tick(560,Open);
        pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,1,3}),580,true);
        Require(motor.Tick(580,Open).Direction==3,"新目標策略");
        pipe.Feed(WalkChannel.Encode(Stop),590);
        Require(motor.Tick(590,Open).Direction==0,"延後停止");
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        motor.Tick(560,Open);
        pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,4,1,1}),561,true);
        Require(motor.Tick(760,Open).Direction==0 && motor.PolicyAt==null,"舊目標或低幀率");
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        motor.Tick(560,Open);
        pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,1,3}),1060,true);
        Require(motor.Tick(1060,Open).Direction==0 && motor.PolicyAt==null,"整整晚五百毫秒的舊推論");
        foreach(int age in new[]{150,151}) {
            motor=New(out pipe);
            pipe.Feed(WalkChannel.Encode(Grant),560);
            motor.Tick(560,Open);
            pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,1,3}),560+age,true);
            Require(motor.Tick(560+age,Open).Direction==(age==150?3:0),"建議的原始時效邊界");
        }
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        motor.Tick(560,Open);
        motor.Arm(Proof,Route);
        Require(motor.Active,"舊擊殺證據撤銷新目標");
        motor.Tick(610,Open);
        int prior=pipe.Sent;
        pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,prior,3}),615,true);
        Require(motor.Tick(620,Open with {Hint=7}).Direction==0 && pipe.Sent>2,"轉向時清掉舊方向");
        Require(pipe.Sent==prior+1,"同目標轉向不切斷策略記憶");
        motor.Tick(630,Open with {Revision=43,Hint=7});
        Require(pipe.Sent==prior+3,"重設觀察歷史須通知策略");
        motor=New(out pipe);
        pipe.Feed(WalkChannel.Encode(Grant),560);
        motor.Tick(560,Open);
        motor.ArmGoal(Next,6,8,12,570);
        pipe.Feed(WalkChannel.Encode(new[]{2,1,1,2,3,6,2,5,8,3,12}),575);
        pipe.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,1,1}),580,true);
        var crew=Open with {Hint=3,Goal=6,Destination=12,Impostor=false};
        Require(motor.Tick(580,crew).Direction==3 && motor.PolicyAt==null,"明確換目標先清舊方向");
        Require(motor.Tick(590,crew with {Hazard=Hazard.Operator}).Direction==0,"操作器優先");
        foreach (var d in new[]{2900,3000,4000}) {
            motor=New(out pipe);
            pipe.Feed(WalkChannel.Encode(Grant),560);
            motor.Tick(560,Open);
            var end=motor.Tick(d==4000 ? 580 : 6560,Open with {DistanceMm=d});
            Require(end.Direction==0 && !motor.Active && motor.Success==(d>=3000),"離場距離與期限");
        }
        foreach (var d in new[]{2900,3200}) {
            motor=New(out pipe);
            pipe.Feed(WalkChannel.Encode(Grant),560);
            motor.Tick(560,Open);
            motor.Tick(6559,Open with {DistanceMm=d});
            Require(motor.Tick(6561,Open with {DistanceMm=4100}).Direction==0 &&
                    !motor.Active && motor.Success==(d>=3000),"跨過六秒只認到期前最後距離");
        }
    }

    // 只在可見、核准且正對的端點互動一次。等待期間禁用恢復動作。
    static void Interactions()
    {
        foreach (int kind in new[]{1,2}) {
            var motor=New(out var pipe);
            motor.Arm(Proof with {Branch=2,Destination=9}, null);
            pipe.Feed(WalkChannel.Encode(new[]{2,1,1,2,3,5,1,4,7,2,9}),560);
            var door=Open with {Destination=9,Endpoint=new WalkEndpoint(kind,9,1,300,true)};
            Require(motor.Tick(560,door with {Endpoint=new WalkEndpoint(kind,8,1,300,true)}).Use==0,"錯門");
            Require(motor.Tick(580,door with {Hint=2}).Use==0,"斜向誤觸");
            Require(motor.Tick(600,door).Use==9,"正向核可");
            for(int t=620;t<=3620;t+=20) {
                var step=motor.Tick(t,door with {Hazard=Hazard.Wait});
                Require(step.Use==0 && step.Direction==0,"等待三秒誤脫困或重按");
            }
            Require(motor.Tick(3640,door).Use==0,"重複使用");
            int before=pipe.Sent;
            var clear=door with {Endpoint=default};
            Require(motor.Tick(3700,clear).Direction==0 && pipe.Sent==before,"未確認就走");
            motor.Tick(3720,clear with {ConfirmedUse=9});
            Require(pipe.Sent>before,"確認互動後才能恢復策略");
            motor=New(out pipe);
            motor.Arm(Proof with {Branch=2,Destination=9}, null);
            pipe.Feed(WalkChannel.Encode(new[]{2,1,1,2,3,5,1,4,7,2,9}),560);
            Require(motor.Tick(560,door).Use==9,"確認前須有實際互動");
            motor.Tick(580,door with {Hazard=Hazard.Wait,ConfirmedUse=8});
            before=pipe.Sent;
            motor.Tick(590,clear);
            Require(pipe.Sent==before,"錯誤確認解除了鎖");
            Require(motor.Tick(600,door with {Hazard=Hazard.Wait,ConfirmedUse=9}).Direction==0,"等待時不可移動");
            before=pipe.Sent;
            motor.Tick(620,clear);
            Require(pipe.Sent>before,"等待期間遺失一次性確認");
            foreach (var hazard in new[]{Hazard.Wait,Hazard.Operator}) {
                motor=New(out pipe);
                motor.Arm(Proof with {Branch=2,Destination=9},null);
                pipe.Feed(WalkChannel.Encode(new[]{2,1,1,2,3,5,1,4,7,2,9}),560);
                Require(motor.Tick(560,door).Use==9,"先核准互動");
                motor.Pump(570,door with {Hazard=hazard,ConfirmedUse=8});
                Require(motor.Tick(575,clear).Direction==0 && pipe.Sent==0,"非物理錯號確認放行");
                motor.Pump(580,door with {Hazard=hazard,ConfirmedUse=9});
                motor.Pump(590,door with {Hazard=hazard});
                Require(pipe.Sent==0,"非物理入口送出走位");
                motor.Tick(620,clear);
                Require(pipe.Sent>0 && motor.Active,"非物理入口未保存門梯回執");
            }
        }
    }

    // 在合成時鐘注入推論延遲與慢層不回覆，整段時間仍按物理步處理控制。
    static object Sim(int delay,int interval,bool warm,int? thinking=null,bool cancel=false)
    {
        var motor=New(out var c,warm);
        c.Feed(WalkChannel.Encode(Grant),560);
        int? first=null, moved=null;
        int x=0,previous=0;
        int nav=0,prepared=0,frames=0;
        var responses=new Queue<(int Id,int Due)>();
        for (int ms=0;ms<1000;ms+=interval) {
            int t=560+ms;
            if (cancel && ms==interval) {
                c.Feed(WalkChannel.Encode(Stop),t);
                Require(motor.Tick(t,Open).Direction==0 && !motor.Active,"中途取消未立刻生效");
                break;
            }
            while (responses.TryPeek(out var item) && item.Due<=t) {
                responses.Dequeue();
                c.Feed(WalkChannel.Encode(new[]{2,4,1,2,3,5,item.Id,1}),item.Due,true);
            }
            x+=previous*interval;
            int sent=c.Sent;
            var step=motor.Tick(t,Open with {DistanceMm=x});
            if (sent!=c.Sent) responses.Enqueue((c.Sent,t+delay));
            if (thinking==ms) motor.ArmGoal(Old,6,9,11,t);
            if(step.Direction!=0) first??=t;
            if(x>0) moved??=t;
            previous=step.Direction==1 ? 1 : 0;
            frames++;
            if(step.Source=="warm")prepared++;
            if(step.Source=="navigation")nav++;
        }
        // 在一秒量測窗之後交回真正的過代意圖，驗證即使完整慢回覆抵達也不可改寫控制。
        if (thinking>=1000) {
            motor.ArmGoal(Old,6,9,11,560+thinking.Value);
            Require(motor.Active && motor.Tick(560+thinking.Value,Open).Direction==0,"過代慢回覆搶走控制");
        }
        return new {eligible=true,first=first-535,policy=motor.PolicyAt-560,total=first-400,
                    moved=moved-535,frames,fallback=nav,warm=prepared>0,ended=cancel?"cancel":null};
    }

    // 逐一執行起步前已失去資格的視圖，留下分母與原因。
    static object Exclude(string reason,WalkView v,int at=560)
    {
        var motor=New(out var c);
        c.Feed(WalkChannel.Encode(Grant),560);
        Require(motor.Tick(at,v).Direction==0 && !motor.Active,"不合資格仍有移動");
        return new {eligible=false,reason};
    }

    // 使用實際匿名管道、背景收發與單調牆鐘，不把合成時步換算成實機延遲。
    static object Loop(string python,int connection)
    {
        var info=new ProcessStartInfo(python) { UseShellExecute=false, RedirectStandardInput=true,
            RedirectStandardOutput=true,CreateNoWindow=true };
        foreach (string arg in new[]{"-B","-m","walk_v2","infer"}) info.ArgumentList.Add(arg);
        using var proc=Process.Start(info);
        try {
            var incoming=proc.StandardOutput.BaseStream;
            Require(incoming.ReadByte()==2,"策略未就緒");
            var watch=new Stopwatch();
            var start=Old with {Connection=connection};
            var view=Open with {Connection=connection};
            var c=new WalkChannel(start);
            var m=new WalkMotor(c);
            m.Arm(Proof with {Source=start},Route with {Source=start});
            Func<long> now=()=>560+watch.ElapsedMilliseconds;
            c.Connect(incoming,proc.StandardInput.BaseStream,now);
            var orders=c.Listen(Console.OpenStandardInput(),now,false);
            long? first=null;
            int frames=0,nav=0,pre=0;
            bool active=false,stopped=false;
            watch.Start();
            Console.WriteLine("ready");
            while(watch.ElapsedMilliseconds<5000) {
                if (frames==0 && !c.Pending && !c.Faulted) { Thread.Sleep(1); continue; }
                var step=m.Tick(now(),view);
                if (!m.Active) {
                    Require(active && c.Faulted && step.Direction==0 && m.Tick(now(),view).Direction==0,
                            "起步前失效或停止後仍在移動");
                    stopped=true;
                    break;
                }
                if(step.Direction!=0) first??=watch.ElapsedMilliseconds;
                if(step.Source=="warm") pre++;
                if(step.Source=="navigation") nav++;
                frames++;
                if (!active && first.HasValue && m.PolicyAt.HasValue && watch.ElapsedMilliseconds>=1000) {
                    active=true;
                    Console.WriteLine("active");
                }
                Thread.Sleep(20);
            }
            Require(stopped && c.Sent>3 && m.StoppedByOrder==(connection==1) &&
                    (connection==1 || orders.Wait(500)) && !proc.HasExited,"跨程序停止方式或回應不符");
            return new {connection,closedBy=m.StoppedByOrder?"stop":"eof",
                        eligible=true,first=first+25,policy=m.PolicyAt-m.StartedAt,total=first+160,
                        moved=(int?)null,frames,fallback=nav,warm=pre>0};
        } finally {
            proc.StandardInput.Close();
            if(!proc.WaitForExit(4000)) proc.Kill(true);
        }
    }

    // 在控制管道仍開啟時起步，先完成本機反例，再收發持續串流。
    static void Main(string[] args)
    {
        Console.OutputEncoding=new System.Text.UTF8Encoding(false);
        ThreadPool.SetMinThreads(4,4);
        Wire(); Safety(); Interactions();
        Console.WriteLine(JsonSerializer.Serialize(new {normal=Sim(20,20,true,0),nav=Sim(20,20,false),
            think5=Sim(20,20,true,5000),think15=Sim(20,20,true,15000),silent=Sim(20,20,true),
            slow=Sim(500,20,true),background=Sim(20,200,true),cancel=Sim(20,20,true,cancel:true),
            meeting=Exclude("meeting",Open with {Hazard=Hazard.Meeting}),
            manual=Exclude("manual",Open with {Hazard=Hazard.Manual}),
            noRoute=Exclude("noRoute",Open with {Hint=0}),expired=Exclude("expired",Open,2500),
            pipe=Loop(args[0],int.Parse(args[1]))}));
    }
}
