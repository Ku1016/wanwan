
import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {judge, Controller, runChecks, makeBlind, reveal} from '../src/au/walk-v4.js';

const identity = {connection:1, round:2, phase:3, goal:4, request:5, target:6};
const order = {...identity, next:7, approved:true, destination:9, requestedAt:100};
const frame = {...identity, now:100, observed:100, pending:false, alive:true, movable:true, manual:false,
  vent:false, meeting:false, protected:false, cancelled:false, disconnected:false, planning:false, replaced:false};
const road = {destination:9, start:[0,0], goal:[2,0], steps:[
  {action:1, mask:3, control:'policy'}, {action:1,mask:3,control:'policy'}]};
const active = {...frame,goal:7};
const receipt = {...active, destination:9, before:0, after:1, complete:true, at:150};


function arrived() {
  const c=new Controller(frame,[road]);
  assert.ok(c.grant(order,frame));
  assert.equal(c.step(active).action,1);
  assert.equal(c.step({...active,now:150,observed:150}).action,1);
  assert.equal(c.mode,'operator');
  return c;
}

test('FR-32：無權限、過期、已接管不能起步，操作器中只能由同代真進度解除',()=>{
  for (const change of [{approved:false},{goal:1},{next:2},{destination:22},{requestedAt:105}]) {
    assert.equal(new Controller(frame,[road]).grant({...order,...change},frame),false);
  }
  for (const change of [{target:99},{goal:6},{request:13},{destination:3},{complete:false},
                        {at:149},{at:201},{after:0},{before:2,after:3},{after:NaN}]) {
    const c=arrived();
    const now={...active,now:200,observed:200};
    assert.equal(c.step(now).action,0);
    assert.equal(c.ack({...receipt,...change},now),false);
    assert.equal(c.mode,'operator');
    assert.equal(c.ack(receipt,now),true);
    assert.equal(c.ack(receipt,now),false);
    assert.equal(c.grant(order,frame),false);
  }
});

test('FR-32：失聯、換代、停止、手動、開會、死亡優先，缺有效推論不冒充通過',()=>{
  for (const patch of [{connection:99},{phase:9},{request:11},{goal:8},{round:3},{target:1},
        {alive:false},{cancelled:true},{manual:true},{meeting:true},{disconnected:true},
        {protected:true},{vent:true},{now:601},{observed:201}]) {
    const c=new Controller(frame,[road]);
    assert.ok(c.grant(order,frame));
    assert.equal(c.step({...active,...patch}).action,0);
    assert.equal(c.mode,'stopped');
    assert.equal(c.step(active).action,0);
    assert.equal(c.measure().pass,false);
    assert.equal(c.grant(order,frame),false);
  }
});

test('FR-32：未回覆的慢層不擋走位，抵達後遲到舊命令不能改寫目標',async()=>{
  const c=new Controller(frame,[road]);
  let release,settled=false;
  const slow=new Promise(resolve=>{release=resolve}).then(r=>{settled=true;return c.grant(r,frame)});
  try {
    assert.ok(c.grant(order,frame));
    await yieldTurn();
    assert.equal(c.step(active).action,1);
    await yieldTurn();
    c.step({...active,now:150,observed:150});
    assert.equal(c.mode,'operator');
    assert.equal(settled,false);
    c.step({...active,now:200,observed:200,manual:true});
    assert.equal(c.mode,'stopped');
  } finally { release(order); }
  assert.equal(await slow,false);
});

test('FR-32：盲評先鎖定預測才揭盲，無關外觀不得影響判讀',()=>{
  for (const seed of [1,42,0xffffffff]) {
    const {blind,key,groups}=makeBlind(seed);
    const votes=blind.map(({code,frames})=>({code,label:judge(frames)}));
    assert.equal(blind.length,24);
    for (const {frames,code} of blind) {
      assert.equal(judge(frames.map(r=>({...r,appearance:999}))),votes.find(v=>v.code===code).label);
    }
    const measured=reveal(groups,key,votes);
    assert.equal(measured.complete,true);
    assert.equal(measured.pass,true);
    assert.throws(()=>reveal(groups,key,votes.slice(1)));
    assert.throws(()=>reveal([groups[1],...groups.slice(1)],key,votes));
  }
  assert.equal(judge([]),'未知');
  assert.equal(judge([{complete:false}]),'未知');
});

test('FR-32：合成時鐘逐項判定缺回覆與延遲，另證明事件迴圈確實並行',async()=>{
  const next={...road,destination:10,start:[2,0],goal:[4,0]};
  const result=await runChecks([road,next]);
  assert.ok(result.normal.pass);
  assert.equal(result.normal.noPolicy,0);
  assert.ok(result.faults.every(v=>!v.pass));
  assert.equal(result.wall.lateAccepted,false);
  assert.equal(result.wall.pendingDuringMove,true);
  assert.equal(result.wall.pendingDuringStop,true);
});

test('FR-32：任務起點必須接著上次抵達位置，回執過期或缺漏不得推進',()=>{
  const c=arrived();
  const later={...active,now:350,observed:350};
  assert.equal(c.ack(null,later),false);
  assert.equal(c.ack(receipt,later),false);
  assert.equal(c.ack({...receipt,at:350},later),true);
  assert.equal(c.grant({...order,goal:7,next:8,requestedAt:350},later),false);
});

test('FR-32：確認接續限同代、時限內且無阻止，只有原在途拒絕能解鎖',()=>{
  const next={...order,then:'go'};
  const f={...frame,ready:100,impostor:true,standby:false,reserved:false};
  const proof={press:{...identity,own:true,at:50},death:{...identity,confirmed:true,at:90},
    done:{...identity,complete:true,at:100}};
  const auto={...order,then:'none',destination:0};
  const reserved={...road,destination:0};
  for (const change of [{meeting:true},{manual:true},{vent:true},{protected:true},{impostor:false},
      {now:2090,observed:2090},{alive:false},{standby:true},{reserved:true}]) {
    const c=new Controller(f,[reserved]);
    assert.equal(c.grant(auto,{...f,...change},proof),false);
    assert.equal(c.grant(auto,f,proof),false);
  }
  const wrong={...proof,death:{...proof.death,target:2}};
  assert.equal(new Controller(f,[road]).grant(next,f,wrong),false);
  const c=new Controller(f,[road]);
  assert.equal(c.grant(next,{...f,pending:true,pendingRequest:111},proof),false);
  assert.equal(c.grant(next,{...f,rejected:112,pendingRequest:111},proof),false);
  assert.equal(c.grant(next,{...f,rejected:111,pendingRequest:111},proof),true);
  assert.equal(c.grant(next,f,proof),false);
  for (const k of ['accepted','timedOut','aborted']) {
    const failed=new Controller(f,[road]);
    assert.equal(failed.grant(next,{...f,pending:true,pendingRequest:111},proof),false);
    assert.equal(failed.grant(next,{...f,[k]:111,pendingRequest:111},proof),false);
    assert.equal(failed.grant(next,{...f,rejected:111,pendingRequest:111},proof),false);
  }
});

test('FR-32：自動短離只消費一次，到界線或逾時不得繼續',()=>{
  const f={...frame,ready:100,impostor:true,standby:false,reserved:false};
  const proof={press:{...identity,own:true,at:50},death:{...identity,confirmed:true,at:90},
    done:{...identity,complete:true,at:100}};
  const c=new Controller(f,[{...road,destination:0,goal:[6,0],steps:Array(6).fill(road.steps[0])}]);
  assert.ok(c.grant({...order,then:'none',destination:0},f,proof));
  for (let i=0;i<4;i++) c.step({...active,now:100+50*i,observed:100+50*i});
  assert.equal(c.mode,'stopped');
  assert.equal(c.step({...active,now:300,observed:300}).action,0);
  assert.deepEqual(c.pos,[4,0]);
});


function departure(auto,conflict=false) {
  const f={...frame,ready:100,impostor:true,standby:false,reserved:false};
  const proof={press:{...identity,own:true,at:50},death:{...identity,confirmed:true,at:90},
    done:{...identity,complete:true,at:100}};
  const next={...order,then:auto?'none':'go',destination:auto?0:9};
  const c=new Controller(f,[{...road,destination:next.destination}]);
  assert.equal(c.grant(next,conflict?{...f,pending:true,pendingRequest:111}:f,proof),!conflict);
  return {c,next,f,proof};
}

test('FR-32：接續每幀重查角色，自動短離另查待命和預約，撤銷不能復活',()=>{
  for (const auto of [false,true]) {
    const changes=[{impostor:false},{impostor:undefined}];
    if (auto) changes.push({standby:true},{reserved:true},{reserved:null});
    for (const patch of changes) {
      const {c,f}=departure(auto);
      const now={...f,goal:7,now:150,observed:150};
      assert.equal(c.step({...now,...patch}).action,0);
      assert.equal(c.mode,'stopped');
      assert.equal(c.step(now).action,0);
      assert.deepEqual(c.pos,[0,0]);
    }
  }
  const {c,f}=departure(false);
  assert.equal(c.step({...f,goal:7,standby:true,reserved:true}).action,1);
  assert.equal(c.step({...f,goal:7,now:150,observed:150,impostor:false}).action,0);
  assert.equal(c.mode,'stopped');
});

test('FR-32：待決中間幀收到接受、逾時、取消或替換，之後拒絕不能再核可',()=>{
  for (const patch of [{accepted:111},{timedOut:111},{aborted:111},{cancelled:true},
      {pending:true,pendingRequest:112},{impostor:false},{now:2090,observed:2090}]) {
    const {c,f,next,proof}=departure(false,true);
    assert.equal(c.step({...f,...patch}).action,0);
    assert.equal(c.grant(next,{...f,rejected:111},proof),false);
    assert.equal(c.mode,'stopped');
  }
  const {c,f,next,proof}=departure(false,true);
  assert.equal(c.step({...f,pending:true,pendingRequest:111}).action,0);
  assert.equal(c.step({...f,accepted:112}).action,0);
  assert.ok(c.grant(next,{...f,rejected:111},proof));
  assert.equal(c.step({...f,goal:7,accepted:111}).action,0);
  assert.equal(c.mode,'stopped');
});

test('FR-32：策略回覆綁原始觀察，不得以新幀替 500 毫秒前的策略續期',()=>{
  const c=new Controller(frame,[road]);
  assert.ok(c.grant(order,frame));
  const delayed=c.suggest();
  for (let now=150;now<600;now+=50) {
    assert.ok(c.observe({...active,now,observed:now}));
    assert.equal(c.mode,'moving');
    assert.deepEqual(c.pos,[0,0]);
  }
  assert.equal(c.step({...active,now:600,observed:600},delayed).action,0);
  assert.equal(c.mode,'stopped');
  assert.equal(c.measure().noPolicy,1);
  assert.equal(c.measure().pass,false);
  const timely=new Controller(frame,[road]);
  assert.ok(timely.grant(order,frame));
  const reply=timely.suggest();
  assert.equal(timely.step({...active,now:150,observed:150},reply).action,1);
  assert.equal(timely.step({...active,now:200,observed:200},reply).action,0);
  assert.equal(timely.mode,'stopped');
});

test('FR-32：幀間隔過長即使新觀察與新策略同時抵達也要立即停步',async()=>{
  const c=new Controller(frame,[road]);
  assert.ok(c.grant(order,frame));
  assert.equal(c.step({...active,now:300,observed:300}).action,0);
  assert.equal(c.mode,'stopped');
  assert.equal(c.measure().pass,false);
  const {faults}=await runChecks([road,{...road,destination:10,start:[2,0],goal:[4,0]}]);
  assert.ok(faults.some(v=>v.policyAge===500&&v.frameGap===50&&v.noPolicy===1&&!v.pass));
  assert.ok(faults.some(v=>v.frameGap===200&&v.policyAge===0&&v.noPolicy===1&&!v.pass));
});
