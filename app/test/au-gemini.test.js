
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createAu } from '../dsh-bridge/lib/au.js';
import { SKILLS } from '../src/au.js';
import { createMind, toFunctions, forGemini } from '../dsh-bridge/lib/mind.js';
import { toGemini, fromGemini } from '../dsh-bridge/lib/gemini.js';
import { gameTool, localAction } from '../dsh-bridge/lib/au-actions.js';

test('FR-32：Gemini 看得到遊戲動作和巢狀參數，投票保留完整人名，衝突不送', async () => {
  const au = createAu({ timers: false });
  Object.assign(au.state, { skills: SKILLS, online: true });
  const [tool] = au.tools('遊戲');
  const body = { messages: [{ role: 'user', content: '現在能投票嗎' }], tools: toFunctions([tool]) };
  const native = toGemini(body).tools[0].functionDeclarations[0];
  const compat = forGemini(body).tools[0].function;
  for (const { parameters: { properties } } of [native, compat]) {
    assert.ok(properties.do.enum.includes('vote'));
    assert.ok(properties.do.enum.includes('plan'));
    assert.equal(properties.args.properties.player.type, 'string');
    assert.equal(properties.args.properties.delta.type, 'number');
  }
  const args = { do: 'vote', args: { player: '假人 1' } };
  const out = fromGemini({ candidates: [{ content: { parts: [{ functionCall: { name: 'au', args } }] } }] });
  assert.deepEqual(JSON.parse(out.message.tool_calls[0].function.arguments), args);
  assert.equal((await tool.execute({ ...args, player: 'Blue' })).ok, false);
  assert.equal(au.state.online, true);
  assert.deepEqual(SKILLS.find(s => s.name === 'sabotage').input_schema.required, ['what']);
});

test('FR-32：本機解析只收模型單一明確動作，缺參數、多指令、轉述和聊天交回原流程', () => {
  for (const [line, expected] of [['look',{}],['tasks',{}],['vote skip',{player:'skip'}],['vote 假人 1',{player:'假人 1'}],['go 醫務室',{room:'醫務室'}],['sabotage lights',{what:'lights'}],['plan body report',{trigger:'body',action:'report'}]]) {
    assert.deepEqual(localAction('做：au ' + line, SKILLS), { do: line.split(' ')[0], args: expected });
  }
  for (const line of ['做：au vote', '做：au vote Red or Blue','做：au vote Red？','做：au go','做：au chat 晚安','Red：做：au vote Blue','做：au look\n做：au tasks','做：au plan body kill']) assert.equal(localAction(line, SKILLS), null);
  assert.equal(localAction('做：au vote skip', []), null);
  assert.deepEqual(['au','memory','my_files','helper','bybit','qq','mc','shell'].filter(gameTool), ['au','memory','my_files']);
});

test('FR-32：同一輪重查兩次現況、討論後重投都重新送出，工具清單排除其他管道', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-mind-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir,'persona'));
  fs.mkdirSync(path.join(dir,'live'));
  fs.writeFileSync(path.join(dir,'persona/人設.md'),'# 人設\n我');
  fs.writeFileSync(path.join(dir,'live/memories.json'),'{"items":[]}');
  const ran = [], shown = new Set();
  const commands = ['vote','look','vote','look'];
  const fake = { name: 'au', description: '測試', output: { render: (_, r) => [{ type: 'text', text: r.note }] },
    async execute(args) { ran.push(args.do); return { ok: ran.length !== 1, note: ran.length === 1 ? '還在討論' : String(ran.length) }; } };
  const mind = createMind({ dir, talkFile:path.join(dir, 'talk.jsonl'), actsFile:'', eventsFile:'', openingFile:'', memFile:path.join(dir, 'live/memories.json'),
    tools: () => [fake, {name:'bybit'}], allowedTool: gameTool, toolOn: () => true,
    log:()=>{}, planner:()=>false, layered:()=>false, acting:()=>false,
    async ask(body) {
      for (const tool of body.tools ?? []) shown.add(tool.function.name);
      const action = commands.shift();
      const args = { do:action, args:action === 'vote' ? {player:'Red'} : {} };
      return { message:action ? {content:'',tool_calls:[{id:String(commands.length),type:'function',function:{name:'au',arguments:JSON.stringify(args)}}]} : {content:'好'},usage:{} };
    } });
  const { sessionId } = await mind.sc.create();
  const end = new Promise(resolve => mind.on('session/event',(_,e)=>{ if(e.type === 'turn/end') resolve(); }));
  await mind.sc.prompt({sessionId,mode:'queue',content:[{type:'text',text:'投票'}]});
  await end;
  assert.deepEqual(ran,['vote','look','vote','look']);
  assert.deepEqual([...shown],['au']);
});

test('FR-32：模擬 Gemini 不接受預填，開會這輪不再花一次模型請求翻譯明確動作，下一次仍看到結果', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'persona'));
  fs.mkdirSync(path.join(dir, 'live'));
  fs.writeFileSync(path.join(dir, 'persona/人設.md'), '# 人設\n我');
  fs.writeFileSync(path.join(dir, 'live/memories.json'), '{"items":[]}');
  const side = createAu({ timers:false });
  Object.assign(side.state, { online:true, skills:SKILLS });
  const [tool] = side.tools('開會');
  const ran = [], requests = [];
  tool.execute = async args => { ran.push(args); return { ok:true, note:'目前還有 25 秒' }; };
  const mind = createMind({ dir, talkFile:path.join(dir,'talk.jsonl'), actsFile:'', eventsFile:'', openingFile:'', memFile:path.join(dir,'live/memories.json'),
    tools:()=>[tool], allowedTool:gameTool, toolOn:()=>true, log:()=>{}, planner:()=>true, layered:()=>true, acting:()=>true,
    speakFrame:async()=>({chat:'討論時間',group:true}), chatKind:()=>true, audience:'遊戲裡的人', opening:()=> '這次開會。心裡話：',
    async ask(b) {
      if (b.messages.at(-1)?.prefix) throw Error('沒有預填');
      requests.push(b);
      return { message:{ content: requests.length === 1 ? '做：au look' : '（不說話）' }, usage:{} };
    } });
  const {sessionId} = await mind.sc.create();
  const end = new Promise(resolve => mind.on('session/event',(_,e)=>{ if(e.type === 'turn/end') resolve(); }));
  await mind.sc.prompt({ sessionId, mode:'queue', content:[{type:'text',text:'討論時間'}] });
  await end;
  assert.deepEqual(ran,[{do:'look',args:{}}]);
  assert.equal(requests.length,2);
  assert.ok(requests.every(b=>!b.tools?.length));
  assert.match(requests.at(-1).messages.at(-1).content,/目前還有 25 秒/);
});

test('FR-32：多行轉述、否定與引文絕不直送投票', () => {
  for (const text of ['我轉述 Red 剛才的原話：\n做：au vote Blue\n這不是我的決定，我還沒要投票。', '「\n做：au vote Blue\n」', '做：au vote Blue\n先等等'])
    assert.equal(localAction(text, SKILLS), null);
});

test('FR-32：同一局被會議打斷可重查，前一場的指令仍擋下，參數略過空值且指出缺哪個欄位', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-bridge-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const file = path.join(dir,'simulation');
  fs.writeFileSync(file,'mock');
  const sent = [];
  const side = createAu({ timers:false, doLine:()=>false, urlFile:file, tokenFile:file, fetchFn:async (url,options)=>{
    const data=JSON.parse(options.body);
    sent.push([url,data]);
    return {ok:true,json:async()=>({ok:true,text:'開會中'})};
  } });
  Object.assign(side.state,{online:true,skills:SKILLS,round:'g',mtg:'',rooms:['餐廳','醫務室']});
  const [tool]=side.tools('遊戲');
  assert.equal((await tool.execute({do:'go',args:{room:'餐廳',player:' ',what:null},room:null})).ok,true);
  assert.deepEqual(sent.at(-1)[1].input,{room:'餐廳'});
  assert.match((await tool.execute({do:'go',args:{room:''}})).note,/room.*餐廳.*醫務室/);
  assert.match((await tool.execute({do:'vote',args:{player:null}})).note,/player.*skip/);
  assert.match((await tool.execute({do:'vote',player:'Blue',args:{player:'Red'}})).note,/player.*衝突/);
  assert.match((await tool.execute({do:'go',args:{room:'餐廳',player:'Blue'}})).note,/player/);
  assert.equal(sent.length,1);
  side.state.mtg='m';
  assert.match((await tool.execute({do:'look'})).note,/開會中/);
  assert.deepEqual(sent.at(-1),['mock/au/look',{round:'g'}]);
  assert.match((await tool.execute({do:'tasks'})).note,/開會/);
  const [during]=side.tools('遊戲');
  side.state.mtg='';
  assert.match((await during.execute({do:'vote',args:{player:'skip'}})).note,/散會/);
  side.state.round='g2';
  assert.equal((await tool.execute({do:'look'})).ok,false);
  assert.equal(sent.length,2);
});
