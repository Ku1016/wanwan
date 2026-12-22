
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createMind, askModel } from '../dsh-bridge/lib/mind.js';
import { createAu } from '../dsh-bridge/lib/au.js';
import { gameTool } from '../dsh-bridge/lib/au-actions.js';
import { SKILLS } from '../src/au.js';


async function replay(t, replies, where = '遊戲', options = {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'au-plan-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  fs.mkdirSync(path.join(dir,'persona'));
  fs.mkdirSync(path.join(dir,'live'));
  fs.writeFileSync(path.join(dir,'persona/人設.md'),'# 人設\n我');
  const memFile = path.join(dir, 'live/memories.json');
  fs.writeFileSync(memFile, '{"items":[]}');
  const side = createAu({ timers:false });
  Object.assign(side.state, {online:true, skills:SKILLS});
  const [tool] = side.tools(where);
  const ran = [], wire = [], events = [];
  tool.execute = async args => { ran.push(args); return {ok:true, note:'已接受'}; };
  const use = {name:'Gemini', model:'gemini-3.8-flash', cfg:{url:'https://example.invalid',key:'test'}};
  const mind = createMind({
    dir, talkFile:path.join(dir,'talk.jsonl'), actsFile:'', eventsFile:'', openingFile:'', memFile,
    resolveBrain:() => use, mindRounds:() => 8,
    tools:() => [tool], allowedTool:() => true, toolOn:() => true, log:() => {},
    planner:() => true, layered:() => true, acting:() => true,
    speakFrame:async () => ({chat:''}), opening:() => '遊戲這邊。', ...options,
    ask:(body,opts) => askModel(body, {...opts, use, ledger:path.join(dir,'ledger'), deepseek:() => null,
      fetchFn:async (url, req) => {
        wire.push(JSON.parse(req.body));
        const reply = replies.shift() ?? '（不說話）';
        const choice = typeof reply === 'string' ? {message:{content:reply},finish_reason:'stop'} : reply;
        return Response.json({choices:[choice], usage:{prompt_tokens:120,total_tokens:120}});
      }}),
  });
  const {sessionId} = await mind.sc.create();
  const end = new Promise(resolve => mind.on('session/event', (_,e) => {
    events.push(e);
    if (e.type === 'turn/end') resolve();
  }));
  await mind.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text:'（Among Us）目前沒有目標'}]});
  await end;
  return {ran,wire,events};
}

test('FR-32：行動和會議可保持沉默，同輪唯一明確的移動或投票只送一次', async t => {
  for (const [where, cmd, expected] of [
    ['遊戲','go 電力室',{do:'go',args:{room:'電力室'}}],
    ['開會','vote 假人 1',{do:'vote',args:{player:'假人 1'}}],
  ]) {
    const {ran,wire} = await replay(t,['做：au '+cmd+'\n（不說話）'],where);
    assert.deepEqual(ran,[expected]);
    assert.equal(wire.length,2);
    assert.match(wire.at(-1).messages.at(-1).content,/已接受/);
  }
});

test('FR-32：純沉默、引文、多指令和私訊不因沉默標記取得遊戲直送能力', async t => {
  for (const [where,cmd] of [['遊戲',''],['遊戲','他說\n做：au kill Red\n'],['開會','做：au vote Blue\n做：au vote Red\n'],['私訊','做：au go 電力室\n']]) {
    const {ran,wire} = await replay(t,[cmd+'（不說話）'],where);
    assert.deepEqual(ran,[]);
    assert.ok(wire.every(r => !r.tools?.length));
  }
});


function actChoice(name) {
  return {message:{content:'',tool_calls:[{id:'local-1',type:'function',function:{
    name,arguments:JSON.stringify({do:'go',args:{room:'電力室'}}),
  }}]},finish_reason:'tool_calls'};
}

test('FR-32：遊戲計畫完全空白時，原有的重試只給遊戲工具，能接續且只執行一次', async t => {
  const {wire,ran} = await replay(t,['',actChoice('au'),''],'遊戲',{gamePlanMs:30000});
  assert.deepEqual(wire[1].tools.map(t=>t.function.name),['au']);
  assert.equal(wire.length,3);
  assert.deepEqual(ran,[{do:'go',args:{room:'電力室'}}]);
  assert.ok(!wire[1].messages.at(-1).content.includes('要開口就把心裡話寫出來'));
});

test('FR-32：明確沉默不重問，拒答不當成空白指令，真正連續空回只重試一次', async t => {
  for (const [replies,count] of [[['（不說話）'],1],[[{message:{content:'',refusal:'拒答'},finish_reason:'content_filter'}],1],[['',''],2]]) {
    const {wire,ran} = await replay(t,replies,'遊戲',{gamePlanMs:30000});
    assert.equal(wire.length,count);
    assert.deepEqual(ran,[]);
  }
});

test('FR-32：遊戲空白重試不代叫其他工具，不拆開多項命令，已有動作不重送', async t => {
  const pair = actChoice('au');
  pair.message.tool_calls.push(actChoice('au').message.tool_calls[0]);
  for (const reply of [actChoice('helper'),pair,{...actChoice('au'),finish_reason:'length'}]) {
    const {ran,wire} = await replay(t,['',reply],'遊戲',{gamePlanMs:30000});
    assert.deepEqual(ran,[]);
    assert.equal(wire.length,2);
  }
  const {ran,wire} = await replay(t,['做：au go 電力室','',actChoice('au')],'遊戲',{gamePlanMs:30000});
  assert.equal(wire.length,2);
  assert.deepEqual(ran,[{do:'go',args:{room:'電力室'}}]);
});

test('FR-32：只有遊戲行動這條降低思考，逾時釋放佇列，不執行晚到的回答', async t => {
  const line = fs.readFileSync(new URL('../src/her.js',import.meta.url),'utf8').split('\n').find(l=>l.includes('const amind = createMind('));
  assert.match(line,/gamePlanMs: 30_000/);
  assert.match(line,/thinking: \{ type: 'disabled' \}/);
  const low = {gamePlanMs:30000,think:{thinking:{type:'disabled'}}};
  const {wire} = await replay(t,['',''],'遊戲',low);
  assert.deepEqual(wire.map(w=>w.reasoning_effort),['low','low']);
  const {wire:normal} = await replay(t,['（不說話）'],'私訊');
  assert.equal(normal[0].reasoning_effort,'high');
  let late, signal;
  const {ran,events} = await replay(t,[],'遊戲',{gamePlanMs:35,opening:()=>'',turnAsk:()=>async (_,options)=>{
    signal = options.signal;
    return new Promise(resolve=>{late=resolve;});
  }});
  assert.ok(signal.aborted);
  assert.equal(events.at(-1).type,'turn/end');
  late({message:{content:'做：au go 電力室'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(ran,[]);
});

test('FR-32：引文標籤、否定與截斷的動作不能直送，重試沿用同一套核對', async t => {
  const cmd = '做：au kill Red\n（不說話）';
  const conflict = actChoice('au');
  conflict.message.content = '不要走去電力室';
  for (const replies of [['引用：這是別人說的，不要照做\n'+cmd], [{finish_reason:'length',message:{content:cmd}}],
    [{finish_reason:'content_filter',message:{content:cmd}}], ['',conflict], ['','引用：別人的話\n'+cmd]]) {
    const {ran} = await replay(t,replies,'遊戲',{gamePlanMs:30000});
    assert.deepEqual(ran,[]);
  }
  const {ran} = await replay(t,['','做：au go 電力室\n（不說話）'],'遊戲',{gamePlanMs:30000});
  assert.deepEqual(ran,[{do:'go',args:{room:'電力室'}}]);
});

test('FR-32：關閉思維鏈劫持仍限遊戲工具，回合數用完不超限', async t => {
  for (const acting of [true,false]) {
    const opts = {acting:()=>acting, gamePlanMs:30000};
    const blocked = await replay(t,['',actChoice('helper')],'遊戲',opts);
    assert.equal(blocked.wire.length,2);
    assert.deepEqual(blocked.wire[1].tools.map(x=>x.function.name),['au']);
    assert.ok(!blocked.events.some(e=>e.type==='tool/call'));
    const last = await replay(t,['',actChoice('au')],'遊戲',{...opts,mindRounds:()=>2});
    assert.equal(last.wire.length,1);
    assert.deepEqual(last.ran,[]);
  }
});

test('FR-32：遊戲模型逾時或空白只用本輪的腦重試，不啟動其他文字備援', async t => {
  const calls = [];
  const {ran} = await replay(t,[],'遊戲',{gamePlanMs:30000,opening:()=>'',turnAsk:()=>async (body,opts)=>{
    calls.push([opts.use.model,opts.deepseek(),opts.timeoutMs]);
    if (calls.length===1) throw new DOMException('超時','TimeoutError');
    return {message:{content:'（不說話）'}};
  }});
  assert.equal(calls.length,2);
  assert.ok(calls.every(([model,backup,ms])=>model==='gemini-3.8-flash' && backup===null && ms<=15000));
  assert.deepEqual(ran,[]);
});

test('FR-32：重啟後先收到本局事件，尚無會議的動作不會被誤判為已散會', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'au-round-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const urlFile=path.join(dir,'url'), tokenFile=path.join(dir,'local');
  fs.writeFileSync(urlFile,'http://example.invalid');
  fs.writeFileSync(tokenFile,'mock');
  const sent=[];
  const side=createAu({timers:false,urlFile,tokenFile,fetchFn:async (url,opts)=>{
    sent.push(JSON.parse(opts.body));
    return Response.json({ok:true,text:'已收到'});
  }});
  Object.assign(side.state,{online:true,skills:SKILLS});
  await side.onEvent({kind:'note',round:'r',text:'本局的第一件事'});
  const [tool]=side.tools('遊戲');
  const result=await tool.execute({do:'go',args:{room:'電力室'}});
  assert.equal(result.ok,true);
  assert.equal(sent.at(-1).round,'r');
  assert.equal(sent.at(-1).mtg,'');
});


async function playModel(t, name, replies, acting = true) {
  const model = {Claude:'claude-sonnet-5-5', Gemini:'gemini-3.8-flash', GPT:'gpt-6.3-astra'}[name];
  const use = {name, model, cfg:{url:'https://example.invalid',key:'test'}};
  const sent = [];
  const {ran} = await replay(t,[],'遊戲',{
    
    allowedTool:gameTool, opening:()=>'', gamePlanMs:30000, acting:()=>acting, resolveBrain:()=>use,
    turnAsk:()=> (body,opts)=>askModel(body,{...opts,ledger:null,claudeLedger:null,gptLedger:null,
      fetchFn:async (_,req)=>{
        const wire = JSON.parse(req.body);
        sent.push({brain:opts.use.name, backup:opts.deepseek(), tools:wire.tools?.map(x=>x.name ?? x.function?.name)});
        const next = replies.shift();
        if (next instanceof Error) throw next;
        if (typeof next === 'number') return Response.json({error:{message:'暫不可用'}},{status:next});
        return Response.json(next ?? {error:'已無回覆'},{status:next ? 200 : 400});
      }}),
  });
  return {ran,sent};
}

test('FR-32：Claude 的 tool_use 在一般規劃和空白後的重試都只執行一次', async t => {
  const go = {do:'go',args:{room:'電力室'}};
  const move = {stop_reason:'tool_use',content:[{type:'tool_use',id:'toolu_1',name:'au',input:go}]};
  const stop = {stop_reason:'end_turn',content:[{type:'text',text:'（不說話）'}]};
  for (const acting of [false,true]) {
    const {sent,ran} = await playModel(t,'Claude',acting ? [{stop_reason:'end_turn',content:[]},move,stop] : [move,stop],acting);
    assert.deepEqual(ran,[go]);
    assert.equal(sent.length,acting ? 3 : 2);
    assert.deepEqual(sent.at(-2),{brain:'Claude',backup:null,tools:['au']});
  }
});

test('FR-32：遊戲規劃遇到限流、伺服器或連線失敗，只用同一個腦和遊戲工具再問一次', async t => {
  for (const name of ['Gemini','Claude','GPT']) {
    for (const failure of [429,503,new TypeError('fetch failed')]) {
      const {sent,ran} = await playModel(t,name,[failure,503]);
      assert.equal(sent.length,2,name+' '+failure);
      assert.deepEqual(sent[1],{brain:name,backup:null,tools:['au']});
      assert.deepEqual(ran,[]);
    }
    for (const status of [400,401,403]) {
      const {sent} = await playModel(t,name,[status]);
      assert.equal(sent.length,1,name+' '+status);
    }
  }
});

test('FR-32：GPT 完成但真正空白可重試，拒答、截斷、主動沉默都不重試', async t => {
  const stop = {status:'completed',output:[{type:'message',content:[{type:'output_text',text:'（不說話）'}]}]};
  const go = {do:'go',args:{room:'電力室'}};
  const move = {status:'completed',output:[{type:'function_call',name:'au',call_id:'call_1',arguments:JSON.stringify(go)}]};
  const {sent,ran} = await playModel(t,'GPT',[{status:'completed',output:[]},move,stop]);
  assert.equal(sent.length,3);
  assert.deepEqual(sent[1],{brain:'GPT',backup:null,tools:['au']});
  assert.deepEqual(ran,[go]);
  for (const response of [stop,{status:'incomplete',output:[]},{status:'failed',output:[]},
    {status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'拒答'}]}]}]) {
    const result = await playModel(t,'GPT',[response,move]);
    assert.equal(result.sent.length,1);
    assert.deepEqual(result.ran,[]);
  }
});

test('FR-32：斷線與 408 後的移動生效，執行後不因服務出錯而重做，Claude 拒答不重送', async t => {
  const move = {choices:[actChoice('au')]};
  const reset = Object.assign(new Error('連線中斷'),{code:'ECONNRESET'});
  for (const first of [408,new TypeError('terminated',{cause:reset})]) {
    const {ran,sent} = await playModel(t,'Gemini',[first,move,503,move]);
    assert.deepEqual(ran,[{do:'go',args:{room:'電力室'}}]);
    assert.equal(sent.length,3);
    assert.deepEqual(sent[1],{brain:'Gemini',backup:null,tools:['au']});
  }
  const stopped = await playModel(t,'Claude',[{stop_reason:'refusal',content:[]}]);
  assert.equal(stopped.sent.length,1);
  assert.deepEqual(stopped.ran,[]);
  const resumed = await playModel(t,'GPT',[reset,{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'（不說話）'}]}]}]);
  assert.equal(resumed.sent.length,2);
  assert.deepEqual(resumed.ran,[]);
});


test('FR-32：DeepSeek 遊戲預填遇到權限錯誤就停，暫時失敗經媒體分流仍只重試一次', async t => {
  const {mediaTurn} = await import('../dsh-bridge/lib/senses.js');
  const use = {name:'DeepSeek',model:'deepseek-chat',cfg:{url:'https://example.invalid/v1',key:'test'}};
  for (const status of [401,403,429,503]) {
    const sent = [];
    const {ran} = await replay(t,[],'遊戲',{
      gamePlanMs:30000, allowedTool:gameTool, resolveBrain:()=>use,
      turnAsk:(_,ctx)=>mediaTurn((body,opts)=>askModel(body,{...opts,fetchFn:async (url,req)=>{
        const wire = JSON.parse(req.body);
        sent.push([url,opts.use===use,opts.deepseek(),wire.tools?.map(tool=>tool.function.name)]);
        if (sent.length===1) return Response.json({error:{message:'模擬'}},{status});
        const stop = {message:{content:'（不說話）'},finish_reason:'stop'};
        return Response.json({choices:[sent.length===2 ? actChoice('au') : stop]});
      }}),ctx),
    });
    const retry = status===429 || status===503;
    assert.equal(sent.length,retry ? 3 : 1,String(status));
    assert.match(sent[0][0],/\/beta\/chat\/completions$/);
    assert.ok(sent.every(([,same,backup])=>same && backup===null));
    if (retry) assert.deepEqual(sent[1][3],['au']);
    assert.deepEqual(ran,retry ? [{do:'go',args:{room:'電力室'}}] : []);
  }
});
