
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createMc, MC } from '../dsh-bridge/lib/mc.js';


function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'mc-play-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const urlFile = path.join(dir,'url'), tokenFile = path.join(dir,'test');
  fs.writeFileSync(urlFile,'http://mc.invalid');
  fs.writeFileSync(tokenFile,'dummy');
  const calls = [], told = [];
  let now = 50_000_000;
  const body = {online:true, look:async () => ({ok:true,text:'HP 20/20 | 位置 (148, -46, -297) | 旁邊有岩漿'})};
  const mc = createMc({
    timers:false,urlFile,tokenFile,now:()=>now,turnsPerHour:()=>2,tell:async s=>{told.push(s);},
    fetchFn:async url=>{
      const route = new URL(url).pathname;
      calls.push(route);
      if (!body.online) throw new Error('離線');
      if (route==='/mc/skills') return Response.json({ok:true,skills:[{name:'go_to'}]});
      if (route==='/mc/look') return Response.json(await body.look());
      throw new Error('不該自行呼叫動作');
    }, ...options,
  });
  return {mc,told,calls,body,advance:(ms=MC.gapMs)=>{now+=ms;}};
}

test('FR-29：上限為零時不自動查狀況，不發無效的下次時間',async t=>{
  const {mc,told,calls,advance}=setup(t,{turnsPerHour:()=>0});
  await mc.refresh();
  await mc.tools()[0].execute({do:'keep'});
  advance();
  assert.equal((await mc.tick()).woke,false);
  assert.deepEqual(told,[]);
  assert.deepEqual(calls,['/mc/skills']);
});

test('FR-29：等待現況途中說休息或離線，晚到結果不喚醒、不計額度',async t=>{
  for(const stop of ['rest','left']){
    const {mc,told,body,advance}=setup(t);
    await mc.refresh();
    const [tool]=mc.tools();
    await tool.execute({do:'keep'});
    const result=Promise.withResolvers();
    body.look=()=>result.promise;
    advance();
    const pending=mc.tick();
    if (stop==='rest') await tool.execute({do:'rest'});
    else await mc.onEvent({kind:'left',text:'已離線'});
    result.resolve({ok:true,text:'過期的現況'});
    assert.equal((await pending).woke,false);
    assert.ok(!told.join('').includes('過期的現況'));
    assert.deepEqual(mc.state.shown,[]);
    assert.equal(mc.state.keep,false);
  }
});

test('FR-29：手動開 MC 立即呈現現況，休息後同次啟動與重連都不重新開始，新程序共用時限',async t=>{
  const {mc,told,calls,advance}=setup(t);
  const first={kind:'joined',session:'a',play:true,text:'進服'};
  await mc.onEvent(first);
  assert.equal(mc.state.keep,true);
  assert.match(told[0],/Minecraft[\s\S]*岩漿/);
  assert.doesNotMatch(told[0],/你說過要繼續/);
  assert.equal(mc.state.shown.length,1);
  await mc.tools()[0].execute({do:'rest'});
  await mc.onEvent(first);
  await mc.onEvent({kind:'joined',session:'a'});
  advance(); await mc.tick();
  assert.equal(told.length,1);
  assert.equal(mc.state.keep,false);
  await mc.onEvent({...first,session:'b'});
  assert.equal(mc.state.keep,true);
  assert.equal(mc.state.shown.length,2);
  advance(); await mc.tick();
  await mc.tools()[0].execute({do:'keep'});
  advance(); await mc.tick();
  assert.equal(told.filter(s=>s.includes('到主人設的上限')).length,1);
  assert.equal(calls.filter(x=>x==='/mc/look').length,2);
  assert.ok(!calls.includes('/mc/do'));
  await mc.onEvent({kind:'left',session:'b'});
  await mc.onEvent({kind:'joined',session:'b'});
  assert.equal(mc.state.keep,false);
});

test('FR-29：休息中手動開 MC 只在醒後開始，開玩後休息或關掉工具不再自動叫醒',async t=>{
  let sleep=true,enabled=true;
  const {mc,told,body,advance}=setup(t,{resting:()=>sleep,enabled:()=>enabled});
  await mc.onEvent({kind:'joined',session:'a',play:true});
  advance();await mc.tick();
  assert.deepEqual(told,[]);
  sleep=false;advance();await mc.tick();
  assert.equal(told.length,1);
  sleep=true;advance();await mc.tick();
  sleep=false;advance();await mc.tick();
  assert.equal(mc.state.keep,false);
  assert.equal(told.length,1);
  await mc.tools()[0].execute({do:'keep'});
  const result=Promise.withResolvers();
  body.look=()=>result.promise;
  advance();const pending=mc.tick();
  enabled=false;
  result.resolve({ok:true,text:'工具關閉'});
  await pending;
  assert.equal(told.length,1);
  assert.equal(mc.state.shown.length,1);
  assert.equal(mc.state.keep,false);
});

test('FR-29：只有鏡像重連能保留遊玩模式，超時只通知一次，普通離線就停止',async t=>{
  const {mc,told,advance}=setup(t,{turnsPerHour:()=>9});
  const joined={kind:'joined',session:'s'};
  const link={kind:'left',session:'s',relink:true,text:'觀看重連'};
  await mc.onEvent({...joined,play:true});
  await mc.onEvent(link);
  assert.equal(mc.state.keep,true);
  assert.equal(mc.state.online,false);
  advance(10_000);await mc.onEvent(joined);
  assert.equal(told.length,1);
  advance();await mc.tick();
  assert.equal(told.length,2);
  await mc.onEvent(link);
  advance(60_001);await mc.tick();await mc.tick();
  assert.equal(mc.state.keep,false);
  assert.equal(told.length,3);
  await mc.onEvent(joined);
  await mc.tools()[0].execute({do:'keep'});
  await mc.onEvent({...link,relink:false});
  assert.equal(mc.state.keep,false);
});

test('FR-29：查現況回報離線，不轉給她也不計次',async t=>{
  const {mc,told,body,advance}=setup(t);
  await mc.refresh();
  await mc.tools()[0].execute({do:'keep'});
  body.look=async()=>({ok:false,text:'離線'});
  advance();await mc.tick();
  assert.deepEqual(told,[]);
  assert.deepEqual(mc.state.shown,[]);
});


async function firstPlan(t,text,{wake=false,group=false,on=true,online=true,au=false}={}) {
  const {createMind}=await import('../dsh-bridge/lib/mind.js');
  const dir=fs.mkdtempSync(path.join(tmpdir(),'mc-mai-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'persona'));
  fs.writeFileSync(path.join(dir,'persona/人設.md'),'# 測試');
  const actsFile=path.join(dir,'acts.jsonl');
  fs.writeFileSync(actsFile,JSON.stringify({at:Date.now()-2000,name:'au',what:'曾經交辦的舊任務',got:'已交辦'})+'\n');
  const tools=[...(online?['mc']:[]),...(au?['au']:[])].map(name=>({name,description:name,parameters:{type:'object',properties:{}}}));
  let sent;
  const mind=createMind({dir,actsFile,talkFile:'',eventsFile:'',openingFile:'',memFile:path.join(dir,'m.json'),log:()=>{},
    toolOn:name=>name!=='mc'||on, tools:()=>tools, audience:group?'群組':'',arch:()=>'mai',fast:()=>true,
    resolveBrain:()=>({name:'Gemini',model:'gemini-3.8-flash'}), toolFacts:()=>true,mindRounds:()=>4,
    chatLines:()=>'',maiFrame:async()=>({chat:''}),memory:async()=>'',
    ask:async body=>{sent??=JSON.parse(JSON.stringify(body));return {message:{content:'',tool_calls:[
      {id:'a',type:'function',function:{name:'wait',arguments:'{}'}},
    ]}};}});
  const {sessionId}=await mind.sc.create();
  const done=new Promise(resolve=>mind.on('session/event',(_,e)=>{if(e.type==='turn/end')resolve();}));
  const content=[{type:'text',text}];
  if(wake) (await mind.sc.resolveAgent(sessionId)).agent.followup({source:{kind:'plugin:xiaxi-bridge',publicOnly:true},content});
  else await mind.sc.prompt({sessionId,mode:'queue',content});
  await done;
  return {names:sent.tools.map(x=>x.function.name),request:JSON.stringify(sent.messages)};
}

test('FR-38、FR-29：MC 叫醒與本人詢問首輪直接有工具，舊 AU 任務不當成本局現況，原紀錄和其他對話仍在',async t=>{
  for(const [text,options] of [['（Minecraft）已進遊戲',{wake:true}],['（Minecraft 的聊天室）星夢對你說：來',{wake:true}],['晚晚開mc了 你怎麼不動',{}],['玩麥塊嗎',{}]]){
    const {names,request}=await firstPlan(t,text,options);
    assert.equal(names.filter(x=>x==='mc').length,1);
    assert.doesNotMatch(request,/曾經交辦的舊任務/);
  }
  const other=await firstPlan(t,'MCP 是什麼');
  assert.ok(!other.names.includes('mc'));
  assert.match(other.request,/曾經交辦的舊任務/);
  for(const o of [{on:false},{online:false},{group:true}]) assert.ok(!(await firstPlan(t,'玩 MC',o)).names.includes('mc'));
  assert.match((await firstPlan(t,'玩 MC',{au:true})).request,/曾經交辦的舊任務/);
});


test('FR-29：身體重試首次進服通知直到成功，斷線立刻中斷動作，重連不重開遊玩模式',async t=>{
  const {createBody}=await import('../src/mc.js');
  const {ActionRunner}=await import('../src/control/runner.js');
  const seen=[];
  const body=createBody({atlas:{},play:true,session:'s1',tell:async e=>{seen.push(e);if(seen.length===1) throw new Error('尚未開啟');}});
  const bot={username:'test',companion:{}},runner=new ActionRunner(bot);
  const entered=Promise.withResolvers();
  const skills={explore:{run:async()=>{entered.resolve();return new Promise(()=>{});}}};
  const b={bot,runner,skills};
  body.state.body=b;
  await body.announce(b);
  assert.equal(seen.length,1);
  await body.announce(b);
  assert.ok(seen.every(e=>e.play===true && e.session==='s1'));
  const pending=body.act('explore',{});
  await entered.promise;
  body.ended(bot,'離線');
  const r=await pending;
  assert.equal(r.ok,false);
  assert.match(r.text,/被中斷.*離線/);
  assert.equal(body.state.body,null);
  const next={...b,bot:{username:'test'}};
  body.state.body=next;
  await body.announce(next);
  assert.equal(seen.at(-1).play,false);
  body.ended(bot,'晚到');
  assert.equal(body.state.body,next);
  next.relink=true;
  body.ended(next.bot,'畫面');
  assert.equal(seen.at(-1).relink,true);
  assert.match(body.look().text,/重新連線/);
});

test('FR-03：只接續她指定的可見玩家，離開視野就取消尋路，反射、停止跟隨和其他動作優先',async()=>{
  const {playerSkills,followStep}=await import('../src/skills/players.js');
  const {ActionRunner}=await import('../src/control/runner.js');
  const {Vec3}=await import('vec3');
  const bot={username:'MC',entity:{position:new Vec3(0,64,0)},players:{},companion:{}};
  const runner=new ActionRunner(bot),skills=playerSkills(bot);
  const player=bot.players.P={username:'P',gamemode:0,entity:{position:new Vec3(2,64,0)}};
  const moves=[];
  const move=async(_bot,goal,signal)=>{moves.push({goal,signal});await new Promise(r=>signal.addEventListener('abort',r,{once:true}));};
  const step=()=>followStep(bot,runner,move);
  assert.equal(step(),false);
  await skills.follow_player.run({player:'P'});
  assert.equal(step(),false);
  player.entity.position.x=9;
  runner.reflexBusy=true;assert.equal(step(),false);runner.reflexBusy=null;
  runner.current={};assert.equal(step(),false);runner.current=null;
  assert.equal(step(),true);
  await Promise.resolve();
  assert.equal(moves.length,1);
  assert.equal(moves[0].goal.entity,player.entity);
  const done=runner.background.promise;
  player.entity=null;
  assert.equal(step(),false);
  assert.equal(moves[0].signal.aborted,true);
  await done;
  await assert.rejects(skills.come_to_player.run({player:'P'}),/在線上.*看不到/);
  await assert.rejects(skills.follow_player.run({player:'Q'}),/不在線上/);
  player.entity={position:new Vec3(10,64,0)};
  await skills.stop_following.run({});
  assert.equal(step(),false);
});

test('FR-12：HUD 能區分待命、跟隨和保命，待命保留上次結果',async()=>{
  const {createPanel}=await import('../src/display/panel.js');
  const panel=createPanel({name:'汀晚'});
  const bot={username:'test',companion:{follow:'P'},entity:{position:{x:1,y:65,z:2}},inventory:{slots:[]}};
  const runner={};
  panel.attach({bot,runner});
  panel.result('go_to',true,'已抵達');
  assert.equal(panel.state().doing.idle,true);
  assert.match(panel.state().stage,/已抵達/);
  runner.background={name:'follow_player'};
  assert.match(panel.state().doing.label,/跟著 P/);
  assert.equal(panel.state().actionPct,null);
  runner.reflexBusy=true;
  assert.match(panel.state().doing.label,/保命/);
});

test('FR-29：進服先核對身體再回執，主程式晚開、身體未就緒能再試，強制關閉後新程序不沿用舊狀態', async t=>{
  let session='s1',online=false;
  const {mc,told,advance}=setup(t,{fetchFn:async url=>Response.json(url.endsWith('/skills')?
    {ok:online,session,skills:[{name:'go_to'}]}:{ok:true,text:'遊戲狀態'})});
  const ack=[];
  const join=()=>mc.onEvent({kind:'joined',session,play:true},ok=>ack.push(ok));
  await join();
  assert.deepEqual(ack,[false]);
  assert.equal(mc.state.keep,false);
  online=true;await join();
  assert.deepEqual(ack,[false,true]);
  assert.equal(told.length,1);
  session='s2';
  await mc.refresh();
  assert.equal(mc.state.keep,false);
  advance();await join();
  assert.equal(told.length,2);
  assert.equal(mc.state.shown.length,2);
  await mc.onEvent({kind:'left',session:'s1'});
  assert.equal(mc.state.keep,true);
  assert.equal(mc.state.online,true);
});

test('FR-29、FR-03：她說休息時停止背景跟隨，舊程序的休息不能停止新程序的動作',async t=>{
  const {createBody}=await import('../src/mc.js');
  const me=createBody({atlas:{},session:'s'});
  const bot={companion:{follow:'P'}},ac=new AbortController();
  const runner={background:{name:'follow_player',ac},interrupt:()=>assert.fail('休息不打斷已交代的其他動作')};
  me.state.body={bot,runner,skills:{}};
  me.stop({followOnly:true,session:'old'});
  assert.equal(bot.companion.follow,'P');
  const {mc}=setup(t,{fetchFn:async(url,opts)=>Response.json(url.endsWith('/skills')?me.skills():me.stop(JSON.parse(opts.body)))});
  await mc.refresh();
  await mc.tools()[0].execute({do:'rest'});
  assert.equal(bot.companion.follow,null);
  assert.equal(ac.signal.aborted,true);
  assert.equal(mc.state.keep,false);
});

test('FR-29：首次回執遺失後鏡像帶相同開場重連，只解除重連期限，不重送開場', async t=>{
  const {mc,told,advance}=setup(t);
  const event={kind:'joined',session:'start',play:true};
  await mc.onEvent(event);
  await mc.onEvent({kind:'left',session:event.session,relink:true});
  advance(10_000);
  await mc.onEvent(event);
  assert.equal(told.length,1);
  advance(60_000);
  await mc.tick();
  assert.equal(mc.state.keep,true);
  assert.equal(mc.state.shown.length,2);
  assert.doesNotMatch(told.join(''),/重連超過/);
});

test('FR-29：普通離線通知遺失，同一個身體回來也不沿用接續，不因晚到的離線通知再停一次', async t=>{
  const {createBody}=await import('../src/mc.js');
  const notices=[];
  const me=createBody({atlas:{},session:'same',play:true,tell:async e=>{notices.push(e);}});
  const make=()=>({bot:{username:'test'},runner:{interrupt(){}},skills:{}});
  me.state.body=make();
  const {mc,advance,told}=setup(t,{fetchFn:async url=>Response.json(url.endsWith('/skills')?me.skills():{ok:true,text:'現況'})});
  await me.announce(me.state.body);await mc.onEvent(notices[0]);
  me.ended(me.state.body.bot,'中斷');
  advance(10_000);
  me.state.body=make();
  await me.announce(me.state.body);await mc.onEvent(notices[2]);
  assert.equal(mc.state.online,true);
  assert.equal(mc.state.keep,false);
  await mc.tick();
  assert.equal(told.length,1);
  await mc.tools()[0].execute({do:'keep'});
  await mc.onEvent(notices[1]);
  assert.equal(mc.state.online,true);
  assert.equal(mc.state.keep,true);
});

test('FR-03、FR-29：自動輪數為零，手動跟隨後進入工作台休息也會停一次',async t=>{
  let paused=false;
  const stops=[];
  const {mc,told}=setup(t,{turnsPerHour:()=>0,resting:()=>paused,fetchFn:async (url,opts)=>{
    if(url.endsWith('/skills'))return Response.json({ok:true,session:'one',skills:[{name:'follow_player'}]});
    if(url.endsWith('/stop'))stops.push(JSON.parse(opts.body));
    return Response.json({ok:true,text:'已處理'});
  }});
  await mc.onEvent({kind:'joined',play:true,session:'one'});
  await mc.tools()[0].execute({do:'follow_player',args:{player:'P'}});
  assert.equal(mc.state.keep,false);
  paused=true;mc.turnEnded();
  await mc.tick();await mc.tick();
  assert.deepEqual(stops,[{followOnly:true,session:'one'}]);
  assert.deepEqual(told,[]);
});

test('FR-03：第一次跟隨還沒到，對方離開視野時也中斷舊路徑',async()=>{
  const {EventEmitter}=await import('node:events');
  const {playerSkills,followStep}=await import('../src/skills/players.js');
  const {ActionRunner}=await import('../src/control/runner.js');
  const {Vec3}=await import('vec3');
  const bot=Object.assign(new EventEmitter(),{username:'MC',entity:{position:new Vec3(1,64,1)},players:{},companion:{}});
  const reached=Promise.withResolvers();
  let last;
  bot.pathfinder={setGoal:g=>{last=g;bot.emit('goal_updated',g);if(g) reached.resolve();}};
  const runner=new ActionRunner(bot),skills=playerSkills(bot);
  bot.players.P={username:'P',gamemode:0,entity:{position:new Vec3(11,64,1)}};
  const result=runner.run('follow_player',signal=>skills.follow_player.run({player:'P'},signal),2000);
  await reached.promise;
  bot.players.P.entity=null;
  followStep(bot,runner);
  const stopped=last===null;
  if(!stopped)runner.interrupt('測試收尾');
  assert.equal(stopped,true);
  assert.match((await result).text,/看不到跟隨/);
});

test('FR-29：離線通知真的未送達，回來補報一次原因，先輪詢也不漏，休息和關閉工具時不補',async t=>{
  const {createBody}=await import('../src/mc.js');
  for(const mode of ['refresh','joined','sleep','disabled']){
    const inbox=[];
    const me=createBody({atlas:{},session:'same',play:true,tell:async e=>{
      if(e.kind==='left')throw Error('沒接上');
      inbox.push(e);
    }});
    let running=true;
    const {mc,told,advance}=setup(t,{resting:()=>!running&&mode==='sleep',enabled:()=>running||mode!=='disabled',
      fetchFn:async u=>Response.json(u.endsWith('/skills')?me.skills():{ok:true,text:'現況'})});
    const make=()=>({bot:{username:'test'},runner:{interrupt(){}},skills:{}});
    me.state.body=make();
    await me.announce(me.state.body);await mc.onEvent(inbox[0]);
    me.ended(me.state.body.bot,'連線逾時');
    running=false;
    advance(10_000);
    me.state.body=make();
    if(mode!=='joined')await mc.refresh();
    await me.announce(me.state.body);
    await mc.onEvent(inbox[1]);
    running=true;
    await mc.onEvent(inbox[1]);
    assert.equal(mc.state.keep,false);
    const notify=mode==='refresh'||mode==='joined';
    assert.equal(told.length,notify?2:1);
    if(notify){
      assert.match(told[1],/連線逾時.*回到遊戲.*停止/);
      assert.doesNotMatch(told[1],/不在遊戲裡/);
    }
  }
});

test('FR-03、FR-29：零輪休息碰到離線或停止失敗，同一連線恢復後補停，換身體或重新進服不補', async t=>{
  for(const scenario of ['timeout','failed','changed','rejoined','rest']){
    let session='a',epoch=0,sleep=false,reach=true;
    const stops=[];
    const {mc}=setup(t,{turnsPerHour:()=>0,resting:()=>sleep,fetchFn:async (url,opts)=>{
      if(url.endsWith('/skills')){
        if(!reach)throw Error('查詢逾時');
        return Response.json({ok:true,session,epoch,skills:[{name:'follow_player'}]});
      }
      if(url.endsWith('/stop')){
        const req=JSON.parse(opts.body);
        if(!reach)throw Error('暫時離線');
        stops.push(req.session);
        if(scenario!=='timeout' && stops.length===1)return Response.json({ok:false});
      }
      return Response.json({ok:true,text:'完成'});
    }});
    await mc.refresh();
    const [tool]=mc.tools();
    await tool.execute({do:'follow_player',args:{player:'P'}});
    if(scenario==='timeout'){reach=false;await mc.refresh();}
    if(scenario==='rest')await tool.execute({do:'rest'});
    else { sleep=true;await mc.tick(); }
    reach=true;
    if(scenario==='changed')session='b';
    if(scenario==='rejoined')epoch++;
    await mc.refresh();
    await mc.tick();await mc.tick();
    assert.deepEqual(stops,['failed','rest'].includes(scenario)?['a','a']:['a'],scenario);
    assert.equal(mc.state.shown.length,0);
  }
});
