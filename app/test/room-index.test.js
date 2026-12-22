
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { roomDirectory, leftRoom } from '../dsh-bridge/lib/rooms.js';
import { createQQRooms } from '../src/providers/qq-rooms.js';
import { roomSnapshot } from '../src/providers/bridges.js';
import { keepChat } from '../dsh-bridge/lib/chatlog.js';
import { chatList, chatMessages } from '../workbench/modules/chats.js';
import { roomList } from '../workbench/modules/group.js';
import { roomBlock } from '../workbench/modules/bridges.js';
import { groupRounds } from '../workbench/modules/context.js';
import { buildLib, list, node, overview, people, signals, targetOf } from '../scripts/memory-lib.js';
import learn from '../workbench/modules/learn.js';

const now = Date.now(), me = '777777', room = 'qq:100001';
const places = { 'QQ・第一名':room, 'QQ・第二名':room, 'QQ・第三名':room, 'QQ・現名':room };
const members = [{id:'100001',name:'現名'}, {id:'222222',name:'新群'}];

function status(rooms = members, last, gone = []) {
  return { connected:true, me, picked:rooms.map(r=>r.id), ...roomSnapshot(last,me,rooms,now,gone) };
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-index-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const ctx = {bridgeDir:dir,homeDir:dir,now:()=>now};
  const write = (file,data) => fs.writeFileSync(path.join(dir,file),typeof data === 'string' ? data : JSON.stringify(data));
  const db = path.join(dir,'memory.db');
  write('group.json',{places});
  write('bridge-qq.json',status());
  return {ctx,dir,write,db};
}

test('FR-28：改名三次與群號佔位合成一個會話，同毫秒翻頁不漏，舊連結仍可讀，沒講話的新群立即出現',t=>{
  const {ctx,db}=fixture(t);
  const rows=[...Object.keys(places),'QQ・100001'].map((place,i)=>({place,at:now-50+Math.floor(i/2),speaker:'小明',room:i%2?room:'',text:'對話'+i}));
  keepChat(db,rows,now,{all:true});
  const before=fs.readFileSync(db);
  const chats=chatList(ctx);
  assert.deepEqual(chats.map(c=>[c.name,c.n,c.last.text]),[['現名',5,'對話4'],['新群',0,'']]);
  const all=[];
  let cursor={};
  for(let page=0;page<6;page++) {
    const d=chatMessages(ctx,{id:'g:QQ・第一名',limit:1,...cursor});
    const m=d.messages[0];
    all.push(m.text);
    if(!d.more)break;
    cursor={before:m.at,beforeId:m.rowId};
  }
  assert.deepEqual(all,['對話4','對話3','對話2','對話1','對話0']);
  assert.equal(chatMessages(ctx,{id:chats[0].id}).messages[0].originalPlace,'QQ・第一名');
  assert.deepEqual(chatMessages(ctx,{id:chats[1].id}).messages,[]);
  assert.deepEqual(fs.readFileSync(db),before);
});

test('FR-28：同名不同群的已知原話各歸各群，無群號的舊話另外保留，跨平台不合併', t=>{
  const {ctx,db,write}=fixture(t);
  write('bridge-qq.json',status(members.map(r=>({...r,name:'同名'}))));
  keepChat(db,[room,'qq:222222','','dc:100001'].map((room,i)=>({room,place:i===3?'DC・同名':'QQ・同名',at:now-10+i,speaker:'同名',text:'內容'+i})),now,{all:true});
  const all=chatList(ctx);
  assert.equal(new Set(all.map(x=>x.id)).size,4);
  assert.ok(all.some(x=>x.name==='同名（群號不明）'));
  for (const [i,id] of [room,'qq:222222',undefined,'dc:100001'].entries()) {
    const c=all.find(x=>x.room===id);
    assert.deepEqual(chatMessages(ctx,{id:c.id}).messages.map(m=>m.text),['內容'+i]);
  }
  assert.equal(chatMessages(ctx,{id:'g:QQ・同名'}),null);
});

test('FR-28：名單兩次缺席才隱藏，斷線、過期、空名單與換號不猜，明確退群通知加名單可確認最後一群',()=>{
  const first=status(members.slice(1)), second=status(members.slice(1),first);
  const hidden=qq=>leftRoom('qq',qq,'100001',now);
  assert.equal(hidden(first),false);
  assert.equal(hidden(second),true);
  for(const x of [{connected:false},{roomsAt:now-180_000},{roomsAt:now+1},{me:'123456'},{rooms:[]}]) assert.equal(hidden({...second,...x}),false);
  assert.equal(hidden(status([],second,['100001'])),true);
  assert.equal(hidden(status(members,second)),false);
  assert.equal(leftRoom('discord',{...second,account:'其他帳號'},'100001',now),false);
  assert.equal(leftRoom('qqbot',{rooms:[]},'abc123',now),false);
  assert.equal(leftRoom('qqbot',{rooms:[{id:'abc123',left:true}]},'abc123',now),true);
});

test('FR-28：QQ 只重查本人通知，重連、較早回應和格式不完整的名單不覆蓋新結果',async()=>{
  const queries=[],updates=[];
  const roster=createQQRooms({bot:{ready:()=>true,call:(name,opts)=>new Promise(resolve=>queries.push({name,opts,resolve}))},updated:r=>updates.push(r),now:()=>now});
  const notice={post_type:'notice',notice_type:'group_decrease',group_id:100001,user_id:me};
  roster.login(me);
  const old=roster.refresh();
  roster.login(me);
  assert.equal(roster.notice({...notice,user_id:7}),false);
  assert.equal(roster.notice(notice),true);
  assert.equal(queries.length,2);
  assert.equal(queries[1].name,'get_group_list');
  queries[1].resolve([{group_id:222222,group_name:'新群'}]);
  queries[0].resolve([{group_id:100001}]);
  assert.equal(await old,false);
  assert.deepEqual(roster.status().confirmed,['100001']);
  const bad=roster.refresh();queries[2].resolve([{}]);assert.equal(await bad,false);
  const late=roster.refresh();
  assert.equal(roster.notice({...notice,notice_type:'group_increase'}),true);
  queries[4].resolve([{group_id:100001}]);queries[3].resolve([]);
  assert.equal(await late,false);
  assert.equal(updates.length,2);
  assert.deepEqual(roster.status().confirmed,[]);
  assert.equal(roster.status().rooms[0].id,'100001');
});

test('FR-28：退群後聊天、群組、橋接和上下文同步隱藏，回來沿用原來的權限和原文',t=>{
  const {ctx,db,write,dir}=fixture(t);
  keepChat(db,[{room,place:'QQ・第一名',at:now-10,speaker:'甲',text:'舊的話'}],now,{all:true});
  write('context-group.jsonl',Object.keys(places).map((place,i)=>JSON.stringify({place,at:now-i,writes:[]})).join('\n'));
  const cfg={qq:{known:['100001'],groups:['100001'],noLearn:['100001']}};
  write('bridges.json',cfg);
  assert.deepEqual([...new Set(groupRounds(dir).map(r=>r.scope))],['QQ・現名']);
  const gone={...status(members.slice(1),status(),['100001']),picked:['100001']};
  write('bridge-qq.json',gone);
  assert.equal(chatMessages(ctx,{id:'g:QQ・第一名'}),null);
  assert.deepEqual(roomList({places},dir,now),[]);
  assert.deepEqual(groupRounds(dir),[]);
  assert.deepEqual(roomBlock({id:'qq',name:'QQ',what:'群'},gone,now).items.map(x=>x.name),['新群']);
  write('bridge-qq.json',status());
  assert.equal(chatMessages(ctx,{id:'g:QQ・現名'}).messages[0].text,'舊的話');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'bridges.json'))),cfg);
});

test('FR-28：舊資料庫沒有群號欄也能查，查詢不遷移表',t=>{
  const {ctx,db}=fixture(t);
  const sql=new DatabaseSync(db);
  sql.exec("CREATE TABLE chat(id INTEGER PRIMARY KEY,at INTEGER,place TEXT,speaker TEXT,text TEXT,mine INTEGER); INSERT INTO chat VALUES(1,1,'QQ・第一名','朋友','以前的話',0)");
  sql.close();
  assert.equal(chatMessages(ctx,{id:'g:QQ・現名'}).messages[0].text,'以前的話');
  const got=new DatabaseSync(db,{readOnly:true});assert.equal(got.prepare("PRAGMA table_info(chat)").all().length,6);got.close();
});


test('FR-28：好友自動出現，按登入帳號隔離原有二十則和待處理訊息，刪除後清單和舊連結均隱藏',t=>{
  const {dir,ctx,write}=fixture(t);
  const friend='333333',other='999999',id='f:'+me+':'+friend;
  const publish=(account,friends)=>write('bridge-qq.json',{...status(),me:account,friends,friendsAt:now});
  const friends=[{id:friend,name:'小貓'},{id:'444444',name:'還沒聊過'},{id:'../錯誤',name:'無效'}];
  for(const account of [me,other])fs.mkdirSync(path.join(dir,'qq-friends',account,friend),{recursive:true});
  const file='qq-friends/'+me+'/'+friend+'/chat.json';
  const saved=Array.from({length:21},(_,i)=>({at:now-100+i,text:String(i),done:true,mine:i%2===0}));
  saved.push({text:'等一下',at:now,done:false,files:['不能顯示檔名.jpg']});
  write(file,saved);
  write('qq-friends/'+other+'/'+friend+'/chat.json',[{at:now,text:'另一個帳號',done:true}]);
  write('talk.jsonl',JSON.stringify({at:now,kind:'say',me:'主人私訊'}));
  publish(me,friends);
  const list=chatList(ctx).filter(c=>c.via==='QQ 好友');
  assert.deepEqual(list.map(x=>[x.name,x.n]),[['小貓',21],['還沒聊過',0]]);
  const d=chatMessages(ctx,{id});
  assert.equal(d.messages.at(-1).tag,'待處理');
  assert.equal(d.messages[0].text,'1');
  assert.doesNotMatch(JSON.stringify(d),/不能顯示檔名|另一個帳號|主人私訊/);
  assert.equal(chatMessages(ctx,{id:'dm'}).n,1);
  assert.equal(fs.existsSync(path.join(dir,'bridges.json')),false);
  publish(other,friends);
  assert.equal(chatMessages(ctx,{id}),null);
  assert.equal(chatMessages(ctx,{id:'f:'+other+':'+friend}).messages[0].text,'另一個帳號');
  publish(me,[]);
  assert.equal(chatList(ctx).some(x=>x.id===id),false);
  assert.equal(chatMessages(ctx,{id}),null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,file))),saved);
});

test('FR-28：記憶圖、搜尋、人物來源與翻閱訊號對準現名，已退群的舊名不再命中其他群',()=>{
  const gone='QQ・離開';
  const directory=roomDirectory({places:{...places,[gone]:'qq:555555'},bridges:{qq:status(members,null,['555555'])},now});
  const nodes=[...Object.keys(places),gone].map((place,i)=>({id:'m:'+i,cat:'QQ 群組',place,who:'小張',text:'小張（'+place+'）：記憶'+i,at:now-i}));
  nodes.push({id:'p:小張',cat:'人',from:[...Object.keys(places),gone],count:5});
  const full=new Map(nodes.map(n=>[n.id,{text:n.text??'',links:[]}]));
  const lib=buildLib({data:{nodes,edges:[]},full},directory);
  assert.deepEqual(overview(lib).places.map(x=>[x.name,x.count]),[['QQ・現名',4]]);
  assert.equal(list(lib,{q:'記憶'}).total,4);
  assert.equal(node(lib,'m:0').text,'記憶0');
  assert.equal(node(lib,'m:4'),null);
  assert.deepEqual(people(lib).rows[0].from,['QQ・現名']);
  const src='群裡 2025-01-01 10:10（QQ・第一名）',hidden=src.replace('第一名','離開');
  assert.deepEqual(targetOf(lib,src),{p:0});
  assert.equal(targetOf(lib,hidden),null);
  assert.deepEqual(signals(lib,{events:[{sent:[src,hidden],left:[{src:hidden}]}]}).events[0].sent,[{src,to:{p:0}}]);
});

test('FR-28：長期往來的範圍跨四個舊名，橋接改名和退群會使快取更新，私人對話保留',async t=>{
  const {ctx,write,db}=fixture(t);
  const sql=new DatabaseSync(db);
  sql.exec('CREATE TABLE talk(id INTEGER PRIMARY KEY, at INTEGER, channel TEXT, place TEXT, who TEXT, heard TEXT, reply TEXT)');
  for(const place of Object.keys(places)) sql.prepare("INSERT INTO talk(at,channel,place,who,heard,reply) VALUES(?,'group',?,'甲','提問','回覆')").run(now,place);
  sql.prepare("INSERT INTO talk(at,channel,place,who,heard,reply) VALUES(?,'dm','私訊','乙','另外','回覆')").run(now);sql.close();
  const query=scope=>learn.detail(ctx,{k:'rows',view:'talk',scope});
  assert.equal((await query('QQ・現名')).total,4);
  write('bridge-qq.json',status([{id:'100001',name:'新現名'}]));
  assert.equal((await query('QQ・新現名')).total,4);
  write('bridge-qq.json',status([],null,['100001']));
  assert.equal((await query('')).total,1);
});


test('FR-28、FR-38：接話對照只比較同群兩格，未交付的候選沒有反應，不會改動原始稿',async()=>{
  const {compareOrder,comparisonRow}=await import('../workbench/rsi-trial.js');
  const rounds=[],outbox=[],receipts=[],rows=[];
  for (let i=0;i<19;i++) {
    const at=now-(40-i)*60000,id='批'+i,text='原答'+i;
    const w={model:'甲',delivered:true,mix:{room:2},rsi:{接續:0},text:'本群真人 「前言」→「'+(i===16?'甲0':'甲'+i)+'」\n本群真人 「'+(i===17?'哪裡？':'另一句')+'」→「乙'+i+'」'};
    rounds.push({at,where:'group',batches:[id],writes:[w]});
    outbox.push({room,at:new Date(at).toISOString(),replyBatch:id,replyPart:1,text});
    receipts.push({id,part:1,state:'accepted'});
    rows.push({room,at:new Date(at).toISOString(),text,mine:true});
  }
  const lessons=[{from:'group:'+room,her:'原答16',at:rounds[16].at+1000},{from:'group:qq:555555',her:'原答18',at:rounds[18].at+1000}];
  const previous=JSON.stringify(rounds);
  const stats=compareOrder({room,rounds,outbox,receipts,rows,lessons,now}).get('甲');
  assert.equal(stats.skip,17);
  assert.deepEqual([stats.swap.n,stats.swap.first,stats.swap.after,stats.swap.corrected,stats.keep.corrected],[1,1,0,1,0]);
  assert.equal(stats.keep.neutral,1);
  const view=comparisonRow({id:'a',model:'甲',scope:'測試群'},stats);
  assert.match(view.more,/候選未交付/);
  assert.doesNotMatch(JSON.stringify(view),/原答|前言|另一句/);
  assert.equal(JSON.stringify(rounds),previous);
  assert.equal(compareOrder({room:'qq:999999',rounds,outbox,receipts,rows,lessons,now}).size,0);
});

test('FR-28、FR-38：停學或已退群時工作台不計算該群的接話對照',async t=>{
  const {ctx,write}=fixture(t);
  const w={delivered:true,text:'不出現在回應裡',rsi:{節奏:5,避開重複:3,接續:1,待核:2}};
  write('context-group.jsonl',JSON.stringify({place:'QQ・第一名',model:'甲',at:now-1,writes:[w]}));
  const trial=()=>learn.detail(ctx,{k:'rows',view:'trial'});
  const first=await trial();
  assert.equal(first.total,1);
  assert.doesNotMatch(JSON.stringify(first),/不出現在回應裡/);
  write('bridges.json',{qq:{noLearn:['100001']}});
  assert.equal((await trial()).total,0);
  write('bridges.json',{qq:{noLearn:[]}});
  write('bridge-qq.json',status([],null,['100001']));
  assert.equal((await trial()).total,0);
});

test('FR-28：開著的群改名，原名被別群沿用時，舊分頁仍按群號核對，已退出就不顯示',t=>{
  const {ctx,db,write}=fixture(t);
  keepChat(db,members.map(({id,name},i)=>({at:now-10+i,room:'qq:'+id,place:'QQ・'+name,speaker:'小明',text:'對話'+i})),now,{all:true});
  const query={id:'g:QQ・現名',room};
  const renamed=members.map((r,i)=>({...r,name:i?'現名':'改名後'}));
  write('bridge-qq.json',status(renamed));
  assert.deepEqual(chatMessages(ctx,query).messages.map(x=>x.text),['對話0']);
  write('bridge-qq.json',status(renamed.slice(1),null,[members[0].id]));
  assert.equal(chatMessages(ctx,query),null);
});

test('FR-28：兩群同名且第三群名稱像系統附註，會話和交付批號仍各歸各群，退群不會移交給同名群',async t=>{
  const {ctx,db,dir,write}=fixture(t);
  const rooms=[...members,{id:'333333'}].map((x,i)=>({...x,name:i<2?'重名':'重名（qq:100001）'}));
  write('bridge-qq.json',status(rooms));
  keepChat(db,rooms.map((x,i)=>({at:now-100+i,place:'QQ・'+x.name,room:'qq:'+x.id,speaker:'甲',text:'內容'+i})),now,{all:true});
  const chats=chatList(ctx);
  assert.equal(new Set(chats.map(x=>x.id)).size,3);
  for(const [i,r] of rooms.entries())assert.equal(chatMessages(ctx,{id:chats.find(c=>c.room==='qq:'+r.id).id}).messages[0].text,'內容'+i);
  const w={delivered:true,model:'甲',rsi:{節奏:5,避開重複:3,接續:1,待核:2}};
  const jsonl=items=>items.map(x=>JSON.stringify(x)).join('\n');
  write('context-group.jsonl',jsonl([0,1].map(i=>({at:now-30+i,where:'group',place:'QQ・重名',batches:['批'+i],writes:[w]}))));
  write('group-outbox.jsonl',jsonl([0,1].map(i=>({room:'qq:'+rooms[i].id,replyBatch:'批'+i}))));
  assert.equal(new Set(groupRounds(dir).map(x=>x.scope)).size,2);
  const trial=()=>learn.detail(ctx,{k:'rows',view:'trial'});
  assert.equal((await trial()).total,2);
  write('bridge-qq.json',status(rooms.slice(1),null,['100001']));
  assert.deepEqual(groupRounds(dir).map(x=>x.batches[0]),['批1']);
  assert.equal((await trial()).total,1);
});

test('FR-28：過期、斷線或損壞的好友回報不能用舊網址、舊快取或另一帳號讀好友內容',async t=>{
  const {dir,ctx,write}=fixture(t), friend='555555';
  const {recordFriend}=await import('../dsh-bridge/lib/acquaintances.js');
  for(const account of [me,'999999']) {
    const pathName='qq-friends/'+account+'/'+friend;
    recordFriend(path.join(dir,pathName),'舊友',now);
    write(pathName+'/chat.json',[{at:now,text:'私訊',done:true}]);
  }
  const ok={...status(),friends:[{id:friend,name:'舊友'}],friendsAt:now};
  const list=()=>learn.detail(ctx,{k:'rows',view:'wiki',f:'friend'});
  write('bridge-qq.json',ok);
  assert.equal((await list()).total,1);
  for (const bad of [{...ok,connected:false},{...ok,friendsAt:now-180000},'損壞']) {
    write('bridge-qq.json',bad);
    assert.equal((await list()).total,0);
    assert.equal(chatMessages(ctx,{id:'f:'+me+':'+friend}),null);
  }
});

test('FR-28：最後一群有本人退出通知，回報先傳舊名單再傳空名單仍會隱藏，重新加入立即恢復',async()=>{
  let response=[{group_id:100001}];
  const tracker=createQQRooms({bot:{ready:()=>true,call:async()=>response},updated:()=>{},now:()=>now});
  tracker.login(me);
  tracker.notice({post_type:'notice',notice_type:'group_decrease',user_id:me,group_id:100001});
  await new Promise(resolve=>setImmediate(resolve));
  response=[];await tracker.refresh();
  const left=()=>leftRoom('qq',{...tracker.status(),connected:true,me},'100001',now);
  assert.equal(left(),true);
  response=[{group_id:100001}];await tracker.refresh();
  assert.equal(left(),false);
});

test('FR-28：隱藏只在退群中認識的群友和糾正，保留其他群及私訊，原檔不變',async t=>{
  const {ctx,write,dir}=fixture(t);
  write('bridge-qq.json',status([],null,['100001']));
  write('acquaintances.json',{people:{x:{kind:'group',names:['甲'],name:'甲',places:['QQ・第一名'],impression:'已退的群友',written:now}}});
  const off={at:now-10,from:'group:'+room,said:'已退的話',lesson:'已退的糾正'};
  const raw=JSON.stringify({items:[{id:'1',...off},{id:'2',at:now-20,from:'dm',said:'還在',lesson:'保留資料',also:[off]}]});
  write('lessons.json',raw);
  for(const view of ['wiki','lesson']) {
    const got=await learn.detail(ctx,{k:'rows',view});
    assert.doesNotMatch(JSON.stringify(got),/已退的/);
    if(view==='lesson')assert.match(JSON.stringify(got),/保留資料/);
  }
  assert.equal(fs.readFileSync(path.join(dir,'lessons.json'),'utf8'),raw);
});

test('FR-28、FR-38：接話觀察從平台接受起算，已核實的糾正不算無反應',async()=>{
  const {compareOrder}=await import('../workbench/rsi-trial.js');
  const rows=[],outbox=[],receipts=[],rounds=[],lessons=[];
  const sent=now-600500;
  for(let i=0;i<=16;i++){
    const at=sent-(16-i)*60000,id='b'+i,text='實際發言'+i;
    const w={model:'甲',delivered:true,mix:{room:2},rsi:{},text:'本群真人 「一句」→「甲'+i+'」\n本群真人 「兩句」→「乙'+i+'」'};
    rounds.push({where:'group',at,batches:[id],writes:[w]});
    outbox.push({at:new Date(at).toISOString(),replyBatch:id,replyPart:1,room,text});
    receipts.push({id,part:1,at:at+5000,state:'accepted'});
    rows.push({at:new Date(at).toISOString(),mine:true,text,room});
  }
  const stats=when=>compareOrder({room,rounds,rows,outbox,lessons,receipts,now:when}).get('甲').keep;
  assert.equal(stats(now).checking,1);
  lessons.push({from:'group:'+room,at:sent+6000,her:'實際發言16'});
  assert.equal(stats(now+10000).corrected,1);
  assert.equal(stats(now+10000).neutral,0);
  rows.push({at:new Date(sent+601000).toISOString(),uid:'qq:111111',speaker:'甲',room,text:'（回覆 你那則「實際發言16」）\n你回錯人了'});
  assert.equal(stats(now+10000).objection,1);
});

test('FR-28：不明群號後綴與舊名相同仍分開，隱藏糾正的主條保留私訊補充',async t=>{
  const {ctx,write,db}=fixture(t);
  write('bridge-qq.json',status(members.map(r=>({...r,name:'重名'}))));
  keepChat(db,['重名','重名（群號不明）'].map((name,i)=>({at:now-10+i,place:'QQ・'+name,speaker:'甲',text:'舊話'+i})),now,{all:true});
  const unknown=chatList(ctx).filter(x=>!x.room);
  assert.equal(new Set(unknown.map(x=>x.id)).size,2);
  for(const x of unknown) assert.equal(chatMessages(ctx,{id:x.id}).messages[0].text,x.last.text);
  const before=(await learn.data(ctx)).blocks[0].visible;
  write('bridge-qq.json',status([],null,['100001']));
  write('lessons.json',{items:[{id:'3',at:now,from:'group:'+room,said:'已隱藏',lesson:'已隱藏',also:[{at:now,from:'dm',said:'還在的私訊'}]}]});
  assert.notEqual((await learn.data(ctx)).blocks[0].visible,before);
  const got=JSON.stringify(await learn.detail(ctx,{k:'rows',view:'lesson'}));
  assert.doesNotMatch(got,/已隱藏/);
  assert.match(got,/還在的私訊/);
});


test('FR-28：原話過期只留糾正的群，第二次有效缺席時也刷新已開啟的學習清單',async t=>{
  const {ctx,write}=fixture(t);
  write('group.json',{places:{}});
  const first=status([members[1]],status());
  write('bridge-qq.json',first);
  write('lessons.json',{items:[{id:'貓',at:now,from:'group:'+room,said:'只剩糾正',lesson:'只剩糾正'}]});
  const load=async()=>JSON.stringify(await learn.detail(ctx,{k:'rows',view:'lesson'}));
  assert.match(await load(),/只剩糾正/);
  write('bridge-qq.json',status([members[1]],first));
  assert.doesNotMatch(await load(),/只剩糾正/);
});
