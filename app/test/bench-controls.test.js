
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeCtx, runAction } from '../workbench/server.js';
import bridges from '../workbench/modules/bridges.js';
import group from '../workbench/modules/group.js';
import status from '../workbench/modules/status.js';
import { writeStatus, autoPick, picked } from '../src/providers/bridges.js';
import { createHome } from '../dsh-bridge/lib/home.js';


function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-control-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = () => Date.parse('2026-12-16T18:42:00+08:00');
  const ctx = makeCtx({ bridgeDir: dir, homeDir: dir, logFile: path.join(dir, 'bench.jsonl'), now });
  ctx.homeDir = dir;
  const page = async () => (await bridges.data(ctx, { procs: async () => [], logDir: dir })).blocks;
  const report = (id, st) => writeStatus(id, st, { dir, now });
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  return { dir, now, ctx, page, report, write };
}

test('FR-28：橋接剛關掉就重畫，空名單也優先於離線的橋回報，下一按能開回來', async t => {
  const { ctx, page, report } = setup(t);
  for (const id of ['qq', 'discord', 'qqbot']) report(id, { rooms: [{id:'123',name:id}], picked:['123'], owners:['OWNER999'], people:[{id:'OWNER999',where:'私訊',text:'早安'}] });
  const controls = async () => (await page()).flatMap(b => b.items ?? []).filter(x => ['bridge-room','qqbot-owner'].includes(x.button?.action));
  for (const yes of [true, false, true]) {
    const items = await controls();
    assert.equal(items.length, 4);
    for (const row of items) {
      assert.equal(row.on, yes, row.name);
      assert.equal(row.button.args.on, !yes);
      assert.equal((await runAction(bridges, ctx, row.button.action, row.button.args)).ok, true);
    }
  }
});

test('FR-28：群號只列一次，現名優先，同名不同群各可控制，別名原檔不動', async t => {
  const { ctx, write, report, dir } = setup(t);
  const places = { 'QQ・舊一':'qq:111', 'QQ・舊二':'qq:111', 'QQ・舊三':'qq:111', 'QQ・另群':'qq:222','DC・舊名':'dc:111' };
  write('group.json', { places });
  const rows = async () => (await group.data(ctx)).blocks.filter(b => /能在哪些群|拿不拿去學/.test(b.title)).map(b => b.items);
  const fallback = await rows();
  assert.equal(fallback.length, 2);
  for (const items of fallback) assert.deepEqual(items.map(i=>i.name), ['QQ・舊三','QQ・另群','DC・舊名']);
  report('qq',{ rooms: [{id:111,name:'示例社'},{id:222,name:'示例社'}] });
  report('discord',{ rooms: [{id:'111',name:'這裡・#聊天'}] });
  for (const items of await rows()) {
    assert.deepEqual(items.map(i=>i.button.args.room), ['qq:111','qq:222','dc:111']);
    assert.match(items[0].name,/示例社/);
    assert.match(items[1].name,/示例社/);
    assert.notEqual(items[0].name,items[1].name);
    assert.equal(items[2].name,'DC・這裡 #聊天');
    assert.ok((await runAction(group,ctx,items[0].button.action,items[0].button.args)).ok);
  }
  for (const items of await rows()) assert.deepEqual(items.map(i=>i.on),[false,true,true]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'group.json'))).places,places);
});

test('FR-28：從未登記或尚未看過的群，手動關掉後不會被自動收回來', async t => {
  const { ctx, report, dir, write } = setup(t);
  const file = path.join(dir, 'bridges.json');
  for (const known of [undefined,['222']]) {
    write('bridges.json', {qq:{known}});
    report('qq',{rooms:[{id:'111'},{id:'222'}],picked:['111']});
    await runAction(bridges,ctx,'bridge-room',{bridge:'qq',id:'111',on:false});
    assert.deepEqual(autoPick('qq',['111','222','333'],[],{file}),['333']);
    assert.deepEqual(picked('qq','groups',[],file),['333']);
  }
});

test('FR-28：只在本次休息中顯示結束按鈕，保留鬧鐘，留著的遊戲通知只交一次、沿用公開範圍', async t => {
  const { ctx, dir, write, now } = setup(t);
  const { lastRestText } = await import('../dsh-bridge/lib/home.js');
  const { endBenchRest } = await import('../workbench/rest.js');
  write('home.json',{wsId:'ws1'});
  let clock = now();
  ctx.now = () => clock;
  const handlers = new Set(), seen = [];
  const sc = { create:async()=>({sessionId:'s'}), rename:async()=>{}, resolveAgent:async id=>({agent:{followup:m=>{
    seen.push(m);
    for (const h of handlers) h({header:{id}},{type:'turn/end'});
  }}}) };
  const home = createHome({sessionController:sc,get:()=>undefined,on:(_,fn)=>{handlers.add(fn);return ()=>handlers.delete(fn)}},
    {dir, stateFile:path.join(dir,'home.json'),talkFile:path.join(dir,'talk.jsonl'),groupLogFile:'',now:()=>new Date(clock),log:()=>{}});
  t.after(()=>home.dispose());
  const buttons = async () => [
    await status.data(ctx,{procs:async()=>[],gpu:async()=>null,groupDir:'',feel:()=>null}),await group.data(ctx)
  ].map(p=>p.blocks.flatMap(b=>b.items??[]).find(i=>i.button?.action==='rest-end')?.button);
  assert.deepEqual(await buttons(),[undefined,undefined]);
  home.addAlarm('20:30','聽歌');
  const alarms = structuredClone(home.state.alarms);
  home.restFor({minutes:30});
  const [button,other] = await buttons();
  assert.ok(button);
  assert.deepEqual(button.args,other.args);
  assert.deepEqual(button.args,{from:clock,until:clock+1800000});
  clock += 60000;
  assert.ok(home.ownerEndRest(button.args).ok);
  assert.match(lastRestText(home.state),/星夢.*工作台/);
  assert.equal(home.ownerEndRest(button.args).ok,false);
  assert.equal(seen.length,0);
  home.restFor({minutes:50});
  await home.tell('小弟回報');
  await home.tell('遊戲通知','mc');
  assert.equal(home.ownerEndRest(button.args).ok,false);
  const [latest] = await buttons();
  fs.writeFileSync(path.join(dir,'url'),'http://127.0.0.1:3000/xiaxi-bridge/say');
  fs.writeFileSync(path.join(dir,'token'),'mock');
  const result = await endBenchRest(ctx,latest.args,async (url,opt)=>{
    assert.ok(url.endsWith('/xiaxi-bridge/rest-end'));
    assert.equal(opt.headers.authorization,'Bearer mock');
    return {status:200,body:home.ownerEndRest(JSON.parse(opt.body))};
  });
  assert.equal(result.ok,true);
  assert.doesNotMatch(result.note,/遊戲通知|小弟回報/);
  assert.equal(home.ownerEndRest(latest.args).ok,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seen.length,1);
  assert.equal(seen[0].source.publicOnly,true);
  assert.match(seen[0].content[0].text,/小弟回報[\s\S]*遊戲通知/);
  assert.deepEqual(home.state.alarms,alarms);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'home.json'))).rest,null);
  home.restFor({minutes:20});
  clock += 1200000;
  assert.equal(home.ownerEndRest({...home.state.rest}).ok,false);
  assert.ok(home.state.rest,'到期交給正常的 tick 處理');
  assert.deepEqual(await buttons(),[undefined,undefined]);
});

test('FR-28：好友即時更新，依登入帳號分開，新好友預設不接，不接受陌生人，刪好友後還能關掉', async t => {
  const { ctx, dir, report, page, now } = setup(t);
  const me = '770001', id = '770002';
  const refresh = (friends, login=me, more={}) => report('qq',{connected:true,me:login,friends,friendsAt:now(),...more});
  const list = async () => (await page()).find(b=>b.tab==='好友私訊');
  const toggle = args => runAction(bridges,ctx,'qq-friend',args);
  refresh([]);
  assert.equal((await list()).type,'text');
  refresh([{id,name:'小貓'}]);
  const [cat] = (await list()).items;
  assert.equal(cat.on,false);
  assert.match(cat.name,/小貓/);
  assert.equal((await toggle({...cat.button.args,id:me})).ok,false);
  assert.equal((await toggle({...cat.button.args,id:'777777'})).ok,false);
  assert.equal((await toggle({...cat.button.args,on:'false'})).ok,false);
  assert.equal((await toggle(cat.button.args)).ok,true);
  assert.deepEqual(picked('qq','friends:'+me,[],path.join(dir,'bridges.json')),[id]);
  assert.deepEqual((await list()).items.map(x=>x.on),[true]);
  refresh([{id,name:'小貓'}],'770003');
  assert.equal((await list()).items[0].on,false);
  assert.equal((await toggle(cat.button.args)).ok,false);
  refresh([],me,{connected:false});
  const [gone] = (await list()).items;
  assert.match(gone.note,/已不在|未連線|不在名單/);
  assert.ok((await toggle(gone.button.args)).ok);
  assert.deepEqual(picked('qq','friends:'+me,[],path.join(dir,'bridges.json')),[]);
  refresh([{id,name:'小貓'}],me,{friendsAt:now()-3600000});
  assert.equal((await toggle(cat.button.args)).ok,false);
});

test('FR-28：剛開橋接就成功停掉，程式開關不會繼續顯示正在啟動', async () => {
  const { startService, stopService, serviceItem, starting } = await import('../workbench/procs.js');
  for (const id of ['discord','qq','qqbot','snowluma']) {
    let up = false, stops = 0, throwOnStop = false;
    const run = async cmd => {
      if (cmd.includes('Get-CimInstance')) return up ? JSON.stringify([{ Name:id==='snowluma'?'com.docker.backend.exe':'node.exe',CommandLine:'node src/'+id+'.js',ProcessId:77 }]) : '[]';
      if (/Stop-Process|docker compose down/.test(cmd)) {
        stops++;
        if (throwOnStop) throw Error('停止失敗');
      }
      return up && cmd.includes('docker') ? 'true' : '';
    };
    const spawn = (...args) => { up = true; args.at(-1)(); };
    assert.ok((await startService(id,{run,spawn})).ok);
    assert.equal(serviceItem(id,[]).on,true);
    assert.ok((await stopService(id,{run})).ok);
    assert.equal(serviceItem(id,[]).on,false,id);
    up = false;
    assert.ok((await startService(id,{run,spawn})).ok);
    up = false;
    assert.ok((await stopService(id,{run})).ok);
    assert.equal(stops,1,'沒看到程序時沒有執行停止指令');
    assert.equal(serviceItem(id,[]).on,true,'還在啟動，不可誤顯示已關閉');
    up = true;
    throwOnStop = true;
    await assert.rejects(stopService(id,{run}),/停止失敗/);
    assert.equal(starting.has(id),true);
    starting.delete(id);
  }
});

test('FR-28：兩個現名相同的群登記只剩一筆，仍能看見橋接收到的另一群，未接收的新群不混入',async t=>{
  const {ctx,write,report} = setup(t);
  write('group.json',{places:{'QQ・示例社':'qq:111'}});
  report('qq',{rooms:[{id:'111',name:'示例社'},{id:'222',name:'示例社'},{id:'333',name:'旁觀'}],picked:['111','222']});
  const {blocks}=await group.data(ctx);
  for(const block of blocks.filter(x=>/能在哪些群|拿不拿去學/.test(x.title))){
    assert.deepEqual(block.items.map(i=>i.button.args.room),['qq:111','qq:222']);
  }
});

test('FR-28：橋接沒回報現名，群組關閉發言期間登記的新名字仍優先於上次開口的名稱',async()=>{
  const {roomList}=await import('../workbench/modules/group.js');
  assert.deepEqual(roomList({places:{'QQ・舊名':'qq:111','QQ・改名':'qq:111'},lastRoom:'qq:111',lastPlace:'QQ・舊名'},null),[['QQ・改名','qq:111']]);
});

test('FR-28：群組改名後恢復原名，關閉發言期間和重新開啟後都能從檔案讀回最新名稱',async t=>{
  const {dir,write}=setup(t);
  const {createGroup}=await import('../dsh-bridge/lib/group.js');
  const {roomList}=await import('../workbench/modules/group.js');
  const stateFile=path.join(dir,'group.json'),room='qq:111',quietFile=path.join(dir,'group-quiet.json');
  const g=createGroup({on:()=>()=>{}},{stateFile,quietFile,logFile:path.join(dir,'group-log.jsonl'),outboxFile:path.join(dir,'outbox'),log:()=>{},rand:()=>1,interestsFile:path.join(dir,'none')});
  t.after(()=>g.dispose());
  const names=()=>JSON.parse(fs.readFileSync(stateFile,'utf8'));
  for(const [place,quiet] of [['甲',false],['乙',true],['甲',false],['111',true],['甲',true]]){
    write('group-quiet.json',{rooms:quiet?{[room]:{}}:{}});
    g.hear({speaker:'群友',text:'今天好',place:'QQ・'+place,room});
    assert.deepEqual(roomList(names(),null),[['QQ・'+place,room]]);
  }
  assert.deepEqual(Object.values(names().places),[room,room,room]);
});


function restSetup(t,buildHome=createHome) {
  const {dir,ctx,now,write}=setup(t);
  let clock=now();
  ctx.now=()=>clock;
  const seen=[],handlers=new Set(),sc={create:async()=>({sessionId:'s'}),rename:async()=>{},resolveAgent:async id=>({agent:{followup:m=>{
    seen.push(m);
    for (const h of handlers) h({header:{id}},{type:'turn/end'});
  }}})};
  const make=()=>{
    const home=buildHome({sessionController:sc,get:()=>undefined,on:(_,fn)=>{handlers.add(fn);return ()=>handlers.delete(fn)}},
      {dir,stateFile:path.join(dir,'home.json'),talkFile:path.join(dir,'talk.jsonl'),groupLogFile:'',now:()=>new Date(clock),log:()=>{}});
    t.after(()=>home.dispose());
    return home;
  };
  write('home.json',{wsId:'ws1'});
  return {ctx,dir,seen,make,advance:ms=>{clock+=ms}};
}

test('FR-28：兩頁共用強制休息開關，選定分鐘送到有認證的入口，結束只對應當次',async t=>{
  const {ctx,dir,make,advance}=restSetup(t),home=make();
  const {startBenchRest}=await import('../workbench/rest.js');
  const controls=async()=>[
    await status.data(ctx,{procs:async()=>[],gpu:async()=>null,groupDir:'',feel:()=>null}),await group.data(ctx)
  ].map(p=>p.blocks.flatMap(b=>b.items??[]).find(i=>/^rest-/.test(i.button?.action)));
  for(const mod of [status,group]) assert.ok(mod.actions.some(a=>a.id==='rest-start'));
  const [first,second]=await controls();
  assert.deepEqual(first,second);
  assert.equal(first.switch,true);
  assert.equal(first.on,false);
  assert.equal(first.button.action,'rest-start');
  assert.deepEqual(first.minutes,{min:10,max:1440,def:60});
  fs.writeFileSync(path.join(dir,'url'),'http://localhost/xiaxi-bridge/say');
  fs.writeFileSync(path.join(dir,'token'),'mock');
  const res=await startBenchRest(ctx,{minutes:35,until:1},async(url,opt)=>{
    assert.ok(url.endsWith('/xiaxi-bridge/rest-start'));
    assert.equal(opt.headers.authorization,'Bearer mock');
    assert.deepEqual(JSON.parse(opt.body),{minutes:35});
    return {status:200,body:home.ownerStartRest(JSON.parse(opt.body))};
  });
  assert.ok(res.ok);
  const [active,other]=await controls();
  assert.deepEqual(active,other);
  assert.ok(active.switch && active.on);
  assert.equal(active.button.action,'rest-end');
  assert.deepEqual(active.button.args,{from:ctx.now(),until:ctx.now()+35*60000});
  const {herState}=await import('../workbench/modules/status.js');
  for(const info of [{},{since:ctx.now()},{recent:ctx.now()+61000}]){
    const state=herState({home:home.state,herOn:true,now:ctx.now()+62000,...info});
    assert.match(state.note,/強制休息|工作台/);
    assert.doesNotMatch(state.note,/她說要休息/);
  }
  advance(1000);
  assert.ok(home.ownerEndRest(active.button.args).ok);
  assert.ok(home.ownerStartRest({minutes:10}).ok);
  assert.equal(home.ownerEndRest(active.button.args).ok,false);
  advance(600000);
  assert.deepEqual(await controls(),[undefined,undefined]);
  const source=fs.readFileSync(new URL('../src/her.js',import.meta.url),'utf8');
  assert.match(source,/REST_START_ROUTE = .*'rest-start'/);
  assert.match(source,/u === REST_START_ROUTE[\s\S]*?home\.ownerStartRest\(input\)/);
});

test('FR-28：強制休息只接受整數 10～1440，重開保留，自己和舊畫面都不能改，原有鬧鐘保留',async t=>{
  const {make,advance,seen}=restSetup(t);
  let h=make();
  for(const minutes of [9,1441,10.5,'10',null,undefined,true,NaN,Infinity]) {
    assert.equal(h.ownerStartRest({minutes}).ok,false);
    assert.equal(h.state.rest,null);
  }
  h.addAlarm('20:30','原本的鬧鐘');
  const alarms=structuredClone(h.state.alarms);
  assert.ok(h.restFor({minutes:30}).ok);
  const own=structuredClone(h.state.rest);
  assert.equal(h.ownerStartRest({minutes:10}).ok,false);
  assert.deepEqual(h.state.rest,own);
  assert.ok(h.stopRest().ok);
  assert.ok(h.ownerStartRest({minutes:1440}).ok);
  await h.tell('遊戲留訊','mc');
  const r=structuredClone(h.state.rest);
  assert.equal(r.until-r.from,86400000);
  assert.ok(r.forced);
  h.dispose();
  h=make();
  advance(360000);
  for(const result of [h.stopRest(),h.restFor({minutes:11}),h.ownerStartRest({minutes:100})]){
    assert.equal(result.ok,false);
    assert.match(result.note,/休息/);
  }
  assert.deepEqual(h.state.rest,r);
  for (const text of [h.restNote(),h.listAlarms().note]) {
    assert.match(text,/星夢.*工作台/);
    assert.doesNotMatch(text,/你說要休息|end_rest/);
  }
  assert.ok(h.ownerEndRest(r).ok);
  assert.equal(h.ownerEndRest(r).ok,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seen.length,1);
  assert.equal(seen[0].source.publicOnly,true);
  assert.deepEqual(h.state.alarms,alarms);
  assert.ok(h.restFor({minutes:20}).ok);
  assert.ok(h.stopRest().ok);
});

test('FR-28：強制休息到點由原排程交付一次，通知不會誤認成她自己排休息',async t=>{
  const {make,advance,seen}=restSetup(t),h=make();
  const {lastRestText,restNow}=await import('../dsh-bridge/lib/home.js');
  assert.ok(h.ownerStartRest({minutes:10}).ok);
  await h.tell('留件甲');
  const r=structuredClone(h.state.rest);
  advance(599999);
  await h.tick();
  assert.equal(seen.length,0);
  advance(1);
  assert.equal(restNow(h.state,r.until),null);
  assert.equal(h.ownerStartRest({minutes:10}).ok,false);
  assert.deepEqual(h.state.rest,r);
  await h.tick();
  assert.equal(h.state.rest,null);
  await h.tick();
  assert.equal(seen.length,1);
  const text=seen[0].content[0].text;
  assert.match(text,/星夢.*工作台.*休息/);
  assert.doesNotMatch(text,/說要休息|end_rest/);
  assert.equal(text.split('留件甲').length,2);
  assert.match(lastRestText(h.state),/工作台/);
  assert.doesNotMatch(lastRestText(h.state),/提早/);
});


async function groupRestSetup(t,rand=()=>1){
  const {dir,ctx,make,advance}=restSetup(t),h=make();
  const {createGroup}=await import('../dsh-bridge/lib/group.js');
  const {restNow}=await import('../dsh-bridge/lib/home.js');
  const given=[],handlers=new Set();
  const sc={create:async()=>({sessionId:'g'}),rename:async()=>{},resolveAgent:async id=>({agent:{followup:m=>{
    given.push(m.content[0].text);
    setImmediate(()=>{for (const fn of handlers) fn({header:{id}},{type:'turn/end'});});
  }}})};
  const g=createGroup({sessionController:sc,on:(_,fn)=>{handlers.add(fn);return ()=>handlers.delete(fn)}},{
    stateFile:path.join(dir,'g.json'),quietFile:path.join(dir,'q.json'),outboxFile:path.join(dir,'o.jsonl'),logFile:path.join(dir,'g.jsonl'),
    batch:{calledMs:0,quietMs:0,maxMs:0},rand,log(){},interestsFile:path.join(dir,'none'),
    now:()=>new Date(ctx.now()),rest:()=>restNow(h.state,ctx.now()),endRest:()=>h.stopRest()
  });
  t.after(()=>g.dispose());
  const hear=(messageId,text='晚晚在嗎')=>g.hear({speaker:'甲',text,room:'qq:1',place:'QQ・測試群',called:true,messageId});
  return {hear,h,g,advance,given};
}

test('FR-28：強制休息時群組無法解除，休息結束後如實交代沒看的訊息',async t=>{
  const {hear,h,g,advance,given}=await groupRestSetup(t);
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  hear('a');
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(given.length,0);
  assert.equal(g.state.restMissed.forced,true);
  advance(360000);
  assert.ok(g.send('已經在處理的回話'));
  assert.ok(h.state.rest.forced);
  const elsewhere=g.sayFromElsewhere('還有一件事','測試群',{owner:true});
  assert.ok(elsewhere.ok);
  assert.match(elsewhere.note,/工作台/);
  assert.doesNotMatch(elsewhere.note,/end_rest/);
  assert.ok(h.state.rest.forced);
  assert.ok(h.ownerEndRest({...h.state.rest}).ok);
  hear('b');
  for(let i=0;i<50 && !given.length;i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(given[0],/工作台.*休息.*1 則沒給你看/);
  assert.match(given[0],/星夢在工作台讓你休息，你休息的那段時間群裡有 1 則/);
  assert.doesNotMatch(given[0],/在私訊那邊排鬧鐘/);
});

test('FR-28：工作台實際開關讀取修改後的分鐘，無效值不送，失敗復原，提早結束沿用起訖',async t=>{
  const {ctx,make}=restSetup(t),h=make();
  const {restControls}=await import('../workbench/rest.js');
  const {Script,runInNewContext}=await import('node:vm');
  const page=fs.readFileSync(new URL('../workbench/page.html',import.meta.url),'utf8');
  for(const [,script] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(script);
  const part=(a,b)=>page.slice(page.indexOf(a),page.indexOf(b,page.indexOf(a)));
  const sent=[],items=[];
  const document={createTextNode:x=>x,createElement:tag=>{
    const el={tag,attr:{},events:{},append(){},classList:{toggle(){}},
      setAttribute(k,v){this.attr[k]=String(v)},addEventListener(k,fn){this.events[k]=fn},
      reportValidity(){return this.valueAsNumber>=10 && this.valueAsNumber<=1440}};
    items.push(el);
    return el;
  }};
  const draw=runInNewContext([part('const $ = (t,','\n'),part('const toggle =','// iPhone'),
    '({'+part('  services: (b, m) =>','  table: (b) =>')+'}).services'].join('\n'),
    {document,state:{},setTimeout:fn=>fn(),act:async(m,id,args)=>{sent.push([m,id,JSON.stringify(args)]);return false}});
  draw(restControls(ctx,h.state)[0],'group');
  const input=items.find(x=>x.tag==='input'),button=items.find(x=>x.attr.role==='switch');
  assert.equal(input.attr.value,'60');
  input.valueAsNumber=2;
  await button.events.click();
  assert.equal(sent.length,0);
  input.valueAsNumber=42;
  await button.events.click();
  assert.deepEqual(sent[0],['group','rest-start','{"minutes":42}']);
  assert.equal(button.attr['aria-checked'],'false');
  h.ownerStartRest({minutes:42});
  items.length=0;
  draw(restControls(ctx,h.state)[0],'status');
  const on=items.find(x=>x.attr.role==='switch');
  assert.ok(on && !items.some(x=>x.tag==='input'));
  await on.events.click();
  assert.equal(on.attr['aria-checked'],'true');
  assert.deepEqual(sent[1],['status','rest-end',JSON.stringify({from:ctx.now(),until:ctx.now()+42*60000})]);
});

test('FR-28：強制休息期間鬧鐘如常叫醒，不會結束這次休息',async t=>{
  const {make,advance,seen}=restSetup(t),home=make();
  assert.ok(home.addAlarm('19:00','喝水').ok);
  assert.ok(home.ownerStartRest({minutes:60}).ok);
  advance(18*60000);
  await home.tick();
  assert.equal(seen.length,1);
  assert.match(seen[0].content[0].text,/喝水/);
  assert.match(seen[0].content[0].text,/星夢在工作台讓你休息到/);
  assert.equal(home.state.rest.forced,true);
});

test('FR-28：關閉「聊完醒一次」不會擋住強制休息到點的結算',async t=>{
  
  const {registerHooks}=await import('node:module');
  const file=new URL('../dsh-bridge/lib/home.js?afterChat-off',import.meta.url);
  const settings=new URL('./settings.js',file);
  const source="export { setting } from "+JSON.stringify(settings.href)+"; export const isOn=k=>k!=='mech:afterChat'";
  const hook=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===file.href && specifier==='./settings.js')
      return {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true};
    return next(specifier,context);
  }});
  let isolated;
  try { isolated=await import(file.href); } finally { hook.deregister(); }
  const {make,advance,seen}=restSetup(t,isolated.createHome);
  const h=make();
  h.state.afterChat=true;
  advance(20*60000); 
  const off=await h.tick();
  assert.match(off.why,/關掉聊完醒一次/);
  assert.ok(h.ownerStartRest({minutes:10}).ok);
  await h.tell('等醒來再交給她');
  advance(600000);
  await h.tick();
  assert.equal(h.state.rest,null);
  assert.equal(seen.length,1);
  assert.match(seen[0].content[0].text,/等醒來再交給她/);
});

test('FR-28：開啟強制休息失敗時仍查回狀態，保留未變的分鐘輸入欄',async()=>{
  const {runInNewContext}=await import('node:vm');
  const page=fs.readFileSync(new URL('../workbench/page.html',import.meta.url),'utf8');
  const source=page.slice(page.indexOf('async function act('),page.indexOf('// iOS 那種滑動開關'));
  const loads=[];
  const act=runInNewContext(source+'\nact',{state:{},api:async()=>({ok:false}),toast(){},load:(id,force)=>loads.push([id,force])});
  assert.equal(await act('status','rest-start',{minutes:240}),false);
  assert.deepEqual(loads,[['status',false]]);
});

test('FR-28：強制休息寫入失敗時可重試，結束失敗不丟留訊也不提前叫醒',async t=>{
  const {dir,make,seen}=restSetup(t),h=make(),block=path.join(dir,'home.json.tmp');
  fs.mkdirSync(block);
  assert.throws(()=>h.ownerStartRest({minutes:30}));
  assert.equal(h.state.rest,null);
  fs.rmdirSync(block);
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  await h.tell('保留這件事');
  const r=structuredClone(h.state.rest),last=structuredClone(h.state.lastRest);
  fs.mkdirSync(block);
  assert.throws(()=>h.ownerEndRest(r));
  assert.deepEqual(h.state.rest,r);
  assert.deepEqual(h.state.lastRest,last);
  assert.equal(seen.length,0);
  fs.rmdirSync(block);
  assert.ok(h.ownerEndRest(r).ok);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seen.length,1);
  assert.match(seen[0].content[0].text,/保留這件事/);
});

test('FR-28：兩種休息連著漏看的群訊只報合計，不把漏看的話全算成同一種來源',async t=>{
  for(const first of [true,false]){
    const {hear,h,advance,given}=await groupRestSetup(t);
    for(const forced of [first,!first]){
      assert.ok((forced?h.ownerStartRest({minutes:30}):h.restFor({minutes:30})).ok);
      hear('r'+forced);
      await new Promise(resolve=>setTimeout(resolve,30));
      advance(1000);
      assert.ok(h.ownerEndRest({...h.state.rest}).ok);
    }
    hear('back');
    for(let i=0;i<50 && !given.length;i++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.match(given[0],/2 則沒給你看/);
    assert.doesNotMatch(given[0],/星夢在工作台設定了休息|在私訊那邊排鬧鐘/);
    assert.doesNotMatch(given[0],/星夢在工作台讓你休息/);
  }
});

test('FR-28：強制休息收下的點名不能在立刻關閉後喚醒群組',async t=>{
  const {hear,h,g,given}=await groupRestSetup(t);
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  hear('a','晚晚 休息中叫你');
  assert.ok(h.ownerEndRest({...h.state.rest}).ok);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(given.length,0);
  assert.equal(g.state.restMissed?.n,1);
  assert.equal(g.state.restMissed?.called,1);
});

test('FR-28：強制休息到點寫檔失敗不會卡在忙碌，重試時只交一次留訊',async t=>{
  const {dir,make,advance,seen}=restSetup(t),h=make(),block=path.join(dir,'home.json.tmp');
  await h.tell('先建好對話，讓下一次寫入就是結算休息');
  seen.length=0;
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  await h.tell('到點還要保留');
  advance(1800000);
  const r=structuredClone(h.state.rest),last=structuredClone(h.state.lastRest);
  fs.mkdirSync(block);
  await assert.rejects(h.tick());
  assert.equal(h.state.running,false);
  assert.deepEqual(h.state.rest,r);
  assert.deepEqual(h.state.lastRest,last);
  assert.equal(seen.length,0);
  fs.rmdirSync(block);
  assert.ok((await h.tick()).woke);
  await h.tick();
  assert.equal(seen.length,1);
  assert.match(seen[0].content[0].text,/到點還要保留/);
  assert.equal(seen[0].source.casual,undefined);
});

test('FR-28：工作台強制休息中一般群訊不抽選，計數只算人的話',async t=>{
  const {g,h}=await groupRestSetup(t,()=>0);
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  g.state.wake={mode:'some',chance:1,perHour:6};
  g.hear({speaker:'甲',text:'午餐',room:'qq:1',place:'QQ・測試群',messageId:'dice'});
  assert.equal(g.state.diceHits.length,0);
  
  g.hear({speaker:'（通知）',called:true,text:'通知',room:'qq:1',place:'QQ・測試群',messageId:'sys'});
  assert.equal(g.state.restMissed?.n,1);
  assert.equal(g.state.diceHits.length,0);
});

test('FR-28：括號開頭的群友名片在強制休息中照算，提早解除也不補叫',async t=>{
  const {g,h,given}=await groupRestSetup(t,()=>0);
  assert.ok(h.ownerStartRest({minutes:30}).ok);
  g.state.wake={mode:'some',chance:1,perHour:6};
  for(const [i,speaker] of ['（休假）小明','你（小明）','（發送失敗）'].entries())
    g.hear({speaker,uid:'qq:12345',text:'群聊測試',called:i===1,room:'qq:1',place:'QQ・測試群',messageId:String(i+1)});
  assert.ok(h.ownerEndRest({...h.state.rest}).ok);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(g.state.diceHits.length,0);
  assert.equal(given.length,0);
  assert.equal(g.state.restMissed?.n,3);
  assert.equal(g.state.restMissed?.called,1);
});

test('FR-28：休息結算後下一次存檔失敗，手動與到點都不會卡住或遺失通知',async t=>{
  for(const scenario of ['手動','到點','手動新對話','到點有夢']){
    const {dir,make,seen,advance}=restSetup(t),h=make();
    if(scenario!=='手動新對話') await h.tell('事先開好對話');
    seen.length=0;
    assert.ok(h.ownerStartRest({minutes:30}).ok);
    await h.tell('第二次寫入失敗也要交付','mc');
    if(scenario==='到點有夢') h.state.dreamt={at:Date.now(),rel:'合成的夢.md'};
    const file=path.join(dir,'home.json.tmp'),write=fs.writeFileSync;
    let n=0;
    const mock=t.mock.method(fs,'writeFileSync',function(name,...args){
      if(name===file && ++n===2) throw new Error('測試第二次寫入失敗');
      return write.call(this,name,...args);
    });
    try{
      if(scenario.startsWith('到點')){
        advance(1800000);
        await h.tick();
      } else assert.ok(h.ownerEndRest({...h.state.rest}).ok);
      await new Promise(resolve=>setImmediate(resolve));
    } finally { mock.mock.restore(); }
    assert.ok(n>=2,scenario);
    assert.equal(h.state.running,false,scenario);
    assert.equal(seen.length,1,scenario);
    if(scenario==='到點有夢') assert.match(seen[0].content[0].text,/合成的夢/);
    assert.equal(h.state.rest,null);
    advance(60000);
    await h.tick();
    await new Promise(resolve=>setImmediate(resolve));
    const delivered=seen.filter(x=>x.content[0].text.includes('第二次寫入失敗也要交付'));
    assert.equal(delivered.length,1,scenario);
    assert.ok(delivered[0].source.publicOnly);
  }
});
