






import fs from 'node:fs';
import path from 'node:path';
import { SILENT } from '../../dsh-bridge/lib/home.js';
import { isOn } from '../../dsh-bridge/lib/settings.js';
import { MAI_COMMON } from '../../dsh-bridge/lib/mai.js';
import { handTools, TOOLBOX, toolUses } from '../../dsh-bridge/lib/toolbox.js';
import { deliveryOf } from '../../dsh-bridge/lib/qq-delivery.js';
import { draftLabel, phaseLabel, fromGroupMind, recallFor, turnsOf, withGroupGates } from './mind.js';
import { listJobs } from './sing.js';
import { singPaths } from '../../scripts/sing-job.js';

const RUNS = 14; 
const TAIL = 700_000; 
const STALE = 10 * 60_000; 
const TEXT = 600; 
const took = (ms) => (ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`);
const cut = (s, n = TEXT) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };


const G = { cw: 160, rh: 78, w: 128, h: 46, pad: 16 }; 
const gx = (c) => G.pad + c * G.cw, gy = (r) => G.pad + r * G.rh;

const nodeOf = (n) => (Array.isArray(n) ? { id: n[0], x: gx(n[1]), y: gy(n[2]), w: G.w, h: G.h, label: n[3], ...(n[4] ? { sub: n[4] } : {}), ...(n[5] === 'g' ? { ghost: true } : {}) } : n);

const edgeOf = (e) => {
  const [s, via] = Array.isArray(e) ? e : [e];
  const m = /^([^>=~!]+)([>=~!])(.+)$/.exec(s);
  return { a: m[1], b: m[3], kind: m[2], ...(via ? { via: via.map(([c, r]) => [gx(c) + G.w / 2, gy(r) + G.h / 2]) } : {}) };
};

function chart(id, name, lanes, nodes, edges, map, frames = []) {
  const ns = nodes.map(nodeOf), es = edges.map(edgeOf), adj = new Map(ns.map((n) => [n.id, []]));
  for (const e of es) { if (!adj.has(e.a) || !adj.has(e.b)) throw new Error(`圖 ${id} 的線 ${e.a}${e.kind}${e.b} 接到不存在的站`); adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); }
  for (const v of Object.values(map)) for (const n of [].concat(v)) if (!adj.has(n.replace(/^~/, ''))) throw new Error(`圖 ${id} 的對照表指到不存在的站 ${n}`);
  const xs = [...ns.map((n) => n.x + n.w), ...frames.map((f) => f.x + f.w), ...es.flatMap((e) => (e.via ?? []).map((p) => p[0]))];
  const ys = [...ns.map((n) => n.y + n.h), ...frames.map((f) => f.y + f.h), ...es.flatMap((e) => (e.via ?? []).map((p) => p[1]))];
  return { id, name, lanes, w: Math.max(...xs) + G.pad, h: Math.max(...ys) + G.pad, nodes: ns, edges: es, frames, map, adj };
}


const TOOLS = ['discord_say', 'voice_say', 'voice_channel', 'qq', 'group_log', 'group_wake', 'remember', 'my_files', 'search_talk', 'alarm', 'plan', 'study', 'forum', 'audio_text', 'meme_wiki', 'read_doc', 'rest', 'mc', 'au', 'other', 'helper', 'sing'];
const chip = (name, i) => ({ id: `t.${name}`, x: 186 + (i % 5) * 120, y: 42 + Math.floor(i / 5) * 40, w: 112, h: 30, label: name === 'other' ? '其他工具' : name, small: true });
const box = (id, x, y, label, sub = '', ghost = false) => ({ id, x, y, w: G.w, h: G.h, label, ...(sub ? { sub } : {}), ...(ghost ? { ghost: true } : {}) });
const MIND = { ctx: 'mind', plan: 'mind', speak: 'mind', gate: 'mind', out: 'mind', 'tool:*': 'mind' }; 

export const CHARTS = [
  chart('all', '總覽', ['dm', 'wake', 'group', 'voice'], [
    ['tm', 0, 1, '星夢'], ['fr', 0, 3, '群友'],
    ['voice', 1, 0, '語音服務', '聽寫、她的聲音'], ['djs', 1, 1, 'Discord 收發', 'src/discord.js'], ['qjs', 1, 3, 'QQ 收發', 'src/qq.js'],
    ['her', 2, 2, '她的程式', 'src/her.js 收下、送出'],
    ['rec', 3, 0, '回憶', '向量＋重排翻舊記憶'], ['home', 3, 1, '她的家', '附事實、叫醒'], ['subc', 3, 2, '潛意識', '接話、想起、開話題'], ['grp', 3, 3, '群組', '叫醒判斷、攢一批'],
    ['mind', 4, 1, '新腦（私訊）', '組上下文、出口檢查'], ['ds', 4, 2, 'DeepSeek', '想、說'], ['gmind', 4, 3, '新腦（群組）', '第二個新腦'],
    ['tools', 5, 2, '她的工具'],
    ['helper', 6, 1, '小弟', 'DSH'], ['sing', 6, 2, '唱歌', '本機渲染'], ['body', 6, 3, '遊戲裡的身體', '沒有即時紀錄', 'g'],
  ], ['tm=djs', 'tm=qjs', 'fr=djs', 'fr=qjs', 'voice=djs', 'djs=her', 'qjs=her', 'her=home', 'her=grp', 'rec=home', 'home=subc', 'subc=grp', 'home>mind', 'grp>gmind', 'subc=ds', 'mind=ds', 'gmind=ds', 'mind=tools', 'gmind=tools', 'tools=helper', 'tools=sing', 'tools~body'], {
    'in.dc': ['tm', 'djs', 'her'], 'in.qq': ['tm', 'qjs', 'her'], 'in.voice': ['tm', 'djs', 'voice', 'djs', 'her'], in: ['tm', 'her'],
    her: 'her', look: 'home', recall: ['home', 'rec'], facts: 'home',
    
    ctx: 'mind', 'group/ctx': 'gmind', plan: ['~mind', 'ds'], 'group/plan': ['~gmind', 'ds'], speak: ['~mind', 'ds'], 'group/speak': ['~gmind', 'ds'], gate: 'mind', 'group/gate': 'gmind', trigger: 'mind', 'group/trigger': 'gmind', check: 'mind', 'group/check': 'gmind',
    'tool:*': ['~mind', 'tools'], 'tool:helper': ['~mind', 'tools', 'helper'], 'tool:sing': ['~mind', 'tools', 'sing'], 'tool:mc': ['~mind', 'tools', 'body'],
    'group/tool:*': ['~gmind', 'tools'], 'group/tool:helper': ['~gmind', 'tools', 'helper'], 'group/tool:sing': ['~gmind', 'tools', 'sing'],
    out: ['~mind', '~home', 'her'], 'group/out': ['~gmind', '~grp', 'her'], send: 'her', 'send.dc': ['djs', 'tm'], 'send.qq': ['qjs', 'tm'], 'group/send.dc': ['djs', 'fr'], 'group/send.qq': ['qjs', 'fr'],
    'g.in.qq': ['fr', 'qjs', 'her'], 'g.in.dc': ['fr', 'djs', 'her'], 'g.in': ['fr', 'her'], g: 'grp',
    'w.follow': ['subc', 'home'], 'w.urge': ['subc', 'home'], 'w.assoc': ['subc', 'home'], 'w.helper': ['helper', 'home'], 'w.sing': ['sing', 'home'], w: 'home',
    'v.hear': ['tm', 'djs'], 'v.class': 'djs', 'v.silence': 'djs', 'v.stt': 'voice', 'v.judge': 'subc', 'v.wait': 'her', 'v.interrupt': 'djs', 'v.think': ['mind', 'ds'], 'v.tts': ['~mind', '~home', '~her', '~djs', 'voice'], 'v.play': ['djs', 'tm'],
  }),
  chart('dm', '私訊一輪', ['dm'], [
    ['tm', 0, 0, '星夢'], ['relay', 1, 0, 'Discord／QQ', '收發程序，不問模型'], ['her', 2, 0, '她的程式收下', '只收星夢本人的私訊'], ['look', 3, 0, '音檔預聽', '本機轉字或語音服務'], ['recall', 4, 0, '翻舊記憶', '回憶卡'], ['facts', 5, 0, '附事實', '時間、心情、從哪傳來'],
    ['send', 0, 1, 'Discord／QQ 發出', '幾點發出去沒有紀錄', 'g'], ['out', 1, 1, '送出去', '一行一則、寫進寄件匣'], ['gate', 2, 1, '出口檢查', '只擺她的說話備忘'], ['speak', 3, 1, '說', 'DeepSeek'], ['plan', 4, 1, '想', 'DeepSeek，可能叫工具'], ['ctx', 5, 1, '組上下文', '開頭＋最近的對話'],
    ['claim', 1, 2, '一輪要結束前', '說了沒做？還沒記？'], ['end', 3, 2, '這一輪結束', '寫紀錄、轉給心情'], ['tool', 4, 2, '用工具', '結果接回去再想'],
  ], ['tm>relay', 'relay>her', 'her>look', 'look>recall', 'recall>facts', 'facts>ctx', 'ctx>plan', 'plan=tool', 'plan>speak', 'speak>gate', 'gate>out', 'out>send', 'send>tm', 'out>claim', 'claim>end', 'speak>end'], {
    in: ['tm', 'relay'], her: 'her', look: 'look', recall: 'recall', facts: 'facts', ctx: 'ctx', plan: 'plan', 'tool:*': 'tool', speak: 'speak', gate: 'gate', out: 'out', send: ['send', 'tm'], trigger: 'claim', 'check.gate': 'gate', check: 'claim', quiet: 'end', end: 'end',
  }),
  chart('group', '群組一批', ['group'], [
    ['hold', 3, 0, '沒叫到她：先留著', '下次一起給', 'g'], ['bg', 4, 0, '背景每分鐘看一次', '安靜叫醒有紀錄'],
    ['fr', 0, 1, '群友／星夢'], ['relay', 1, 1, 'Discord／QQ', '收發程序'], ['log', 2, 1, '寫進群組紀錄', 'group-log.jsonl'], ['wake', 3, 1, '要不要叫醒她', '叫到她、模式、在意的事'], ['batch', 4, 1, '攢一批', '等安靜一下'], ['facts', 5, 1, '附事實', '提示詞、心情、梗'],
    ['send', 0, 2, 'Discord／QQ 發出', '幾點發出去沒有紀錄', 'g'], ['out', 1, 2, '群組寄件匣', 'group-outbox.jsonl'], ['gate', 2, 2, '出口檢查', '附群裡最近幾則原話'], ['speak', 3, 2, '說', 'DeepSeek'], ['plan', 4, 2, '想', 'DeepSeek，可能叫工具'], ['ctx', 5, 2, '組上下文', '開頭＋這個群的紀錄'],
    ['claim', 1, 3, '一輪要結束前', '說了沒做？還沒傳出去？'], ['end', 3, 3, '這一輪結束'], ['tool', 4, 3, '用工具', '結果接回去再想'],
  ], ['fr>relay', 'relay>log', 'log>wake', 'wake~hold', 'bg>batch', 'wake>batch', 'batch>facts', 'facts>ctx', 'ctx>plan', 'plan=tool', 'plan>speak', 'speak>gate', 'gate>out', 'out>send', 'send>fr', 'out>claim', 'claim>end', 'speak>end'], {
    'g.in': ['fr', 'relay'], 'g.log': 'log', 'g.wake': 'wake', 'g.batch': 'batch', 'g.idle': 'bg', 'g.facts': 'facts', ctx: 'ctx', plan: 'plan', 'tool:*': 'tool', speak: 'speak', gate: 'gate', out: 'out', send: ['send', 'fr'], trigger: 'claim', 'check.gate': 'gate', check: 'claim', quiet: 'end', end: 'end',
  }),
  chart('mind', '新腦一輪裡面', ['dm', 'wake', 'group'], [
    ['p1', 0, 0, '說話備忘'], ['p2', 1, 0, '約定'], ['p3', 2, 0, '人設、名字'], ['p4', 3, 0, '其他筆記', '預算內全文'], ['p5', 4, 0, '記憶條目、學到的', '還在開場期限內的'],
    ['start', 0, 1, '這一輪開始', '私訊、叫醒、群組一批'], ['sys', 2, 1, '開頭', 'systemText'], ['recent', 3, 1, '最近的對話', '她用過的工具接在中間'], ['now', 4, 1, '這次的話＋事實'],
    ['out', 0, 2, '送出去'], ['gate', 1, 2, '出口檢查', '改不改她決定'], ['speak', 2, 2, '說（speak）', '再問一次要說什麼'], ['stage', 3, 2, '想完了', '想好的話能直接用？'], ['plan', 4, 2, '想（plan）', '她寫的字不會傳出去'], ['tool', 5, 2, '執行工具', '結果接回去'],
    ['claim', 0, 3, '說了沒做？', '旁觀模型比對'], ['trig', 1, 3, '用了工具還沒記？', '觸發器'], ['end', 2, 3, '這一輪結束', '寫 talk、acts、事件'], ['tell', 4, 3, '照實告訴她一次', '補不補她決定'],
  ], ['p1>sys', 'p2>sys', 'p3>sys', 'p4>sys', 'p5>sys', 'start!p1', 'p1!p2', 'p2!p3', 'p3!p4', 'p4!p5', 'start>sys', 'sys>recent', 'recent>now', 'now>plan', 'plan=tool', 'plan>stage', 'stage>speak', ['stage>gate', [[3, 2.5], [1, 2.5]]], 'speak>gate', 'gate>out', 'out>claim', 'claim>trig', 'trig>end', 'speak>end', ['claim>tell', [[0, 3.62], [4, 3.62]]], ['trig>tell', [[1, 3.62], [4, 3.62]]], 'tell>plan'], {
    in: 'start', 'g.in': 'start', w: 'start', 'ctx.p1': 'p1', 'ctx.p2': 'p2', 'ctx.p3': 'p3', 'ctx.p4': 'p4', 'ctx.p5': 'p5', 'check.gate': 'gate', 'check.claim': 'claim', 'check.trigger': 'trig', 'ctx.system': 'sys', 'ctx.recent': 'recent', 'ctx.now': 'now', plan: 'plan', 'tool:*': 'tool', stage: 'stage', speak: 'speak', gate: 'gate', out: 'out', trigger: 'tell', quiet: 'end', end: ['~claim', '~trig', 'end'], 
  }),
  chart('wake', '她什麼時候醒', ['wake'], [
    ['alarm', 0, 0, '她排的鬧鐘', 'alarm 排的時間到了'], ['self', 1, 0, '聊完走開／自己玩', '分不出是哪一種'], ['follow', 2, 0, '潛意識① 接話', '沒人再說話'], ['urge', 3, 0, '潛意識② 開新話題', '有想開口的理由'], ['assoc', 4, 0, '潛意識③ 突然想起', '聊到的讓她想起舊事'],
    ['rest', 0, 1, '她在休息', '只有她排的鬧鐘照響', 'g'], ['tell', 2, 1, '叫醒她', 'home.tell：一段事實'], ['mind', 3, 1, '新腦跑一輪', '想、用工具、說'], ['next', 4, 1, '她排下一次', 'alarm 工具'],
    ['helper', 0, 2, '小弟晚點做完'], ['sing', 1, 2, '翻唱', '量好、唱好、沒唱成'], ['other', 2, 2, '其他', '遊戲裡的事…'],
  ], ['rest~alarm', 'alarm>tell', 'self>tell', 'follow>tell', 'urge>tell', 'assoc>tell', 'helper>tell', 'sing>tell', 'other>tell', 'tell>mind', 'mind=next'], {
    'w.alarm': 'alarm', 'w.self': 'self', 'w.follow': 'follow', 'w.urge': 'urge', 'w.assoc': 'assoc', 'w.helper': 'helper', 'w.sing': 'sing', 'w.other': 'other', 'w.tell': 'tell', ...MIND, 'tool:alarm': 'next',
  }),
  chart('mem', '記憶', ['dm', 'wake', 'group'], [
    ['notes', 0, 0, '她的筆記', '說話備忘、約定、人設'], ['sys', 1, 0, '開頭', 'systemText'], ['tfiles', 4, 0, 'my_files', '寫日記、筆記'], ['files2', 5, 0, '她的家', 'notes、diary'],
    ['mems', 0, 1, '記憶條目', '骨、釘、絮、塵'], ['mind', 3, 1, '新腦的上下文'], ['tmem', 4, 1, 'remember', '記什麼她決定'], ['mems2', 5, 1, '記憶條目', 'live/memories.json'],
    ['talk', 0, 2, '對話紀錄', 'talk.jsonl、acts.jsonl'], ['recent', 1, 2, '最近的對話'], ['tsearch', 4, 2, 'search_talk', '翻以前的對話'], ['talk2', 5, 2, '對話紀錄'],
    ['q', 0, 3, '這次的話', '太短不翻'], ['emb', 1, 3, 'bge-m3 向量', 'LM Studio :1234'], ['rr', 2, 3, 'bge 重排', 'llama-server :1235'], ['card', 3, 3, '回憶卡', '讓她想起的舊東西'],
  ], ['notes>sys', 'mems>sys', 'sys>mind', 'talk>recent', 'recent>mind', 'q>emb', 'emb>rr', 'rr>card', 'card>mind', 'q!mind', 'mind>tfiles', 'mind>tmem', 'mind>tsearch', 'tfiles>files2', 'tmem>mems2', 'tsearch=talk2'], {
    in: 'q', recall: 'card', 'recall.embed': 'emb', 'recall.rank': 'rr', 'ctx.p1': ['notes', 'sys'], 'ctx.p2': ['notes', 'sys'], 'ctx.p3': ['notes', 'sys'], 'ctx.p4': ['notes', 'sys'], 'ctx.p5': ['mems', 'sys'], 'ctx.system': 'sys', 'ctx.recent': 'recent', 'ctx.now': 'mind', plan: 'mind', speak: 'mind', 'tool:my_files': ['tfiles', 'files2'], 'tool:remember': ['tmem', 'mems2'], 'tool:search_talk': ['tsearch', 'talk2'],
  }),
  chart('voice', '語音頻道', ['voice'], [
    ['filter', 0, 0, '分辨是不是說話', '雜音不送；聲紋沒紀錄'], ['warm', 1, 0, '先翻記憶', '/warm，沒有紀錄', 'g'], ['react', 2, 0, '先出一聲', '/react，沒有紀錄', 'g'], ['judge', 3, 0, '潛意識先聽', '沒叫她的要不要給她'],
    ['hear', 0, 1, '有人說完一句', '星夢／頻道裡的人'], ['cut', 1, 1, '停頓算一句'], ['stt', 2, 1, '聽寫', 'Fun-ASR-Nano'], ['wait', 3, 1, '交給她', '聽寫好到開始問她'], ['think', 4, 1, '新腦想', '語音不開思考'],
    ['intr', 1, 2, '被打斷', '只有星夢能打斷她'], ['play', 2, 2, '頻道裡播出', '她的聲音'], ['tts', 3, 2, '合成聲音', 'CosyVoice 3'],
  ], ['hear>filter', 'filter>cut', 'hear>cut', 'cut>stt', 'stt~warm', 'stt~react', 'stt>judge', 'judge>wait', 'stt>wait', 'wait>think', 'think>tts', 'tts>play', 'play>intr'], {
    'v.hear': 'hear', 'v.class': 'filter', 'v.judge': 'judge', 'v.interrupt': 'intr', 'v.silence': 'cut', 'v.stt': 'stt', 'v.wait': 'wait', 'v.think': 'think', 'v.tts': 'tts', 'v.play': 'play',
  }),
  chart('tools', '小弟和工具', ['dm', 'wake', 'group', 'sing'], [
    box('mind', 16, 109, '新腦', '想的那段叫工具'), ...TOOLS.map(chip),
    box('dsh', 186, 290, 'DSH 裡的小弟', '工作對話，不帶人設'), box('work', 346, 290, '多步工作', '群組不收本機檔案', true), box('report', 506, 290, '報告回來', '只交回原始材料'), box('late', 666, 290, '做太久', '晚點做完再叫醒她'),
    box('snew', 186, 368, '開翻唱工作', 'sing check'), box('sconv', 346, 368, '轉格式'), box('ssep', 506, 368, '拆人聲、去混響'), box('srange', 666, 368, '量原唱的音域'), box('sask', 826, 368, '叫醒她：量好了', '唱不唱她決定'),
    box('sdone', 186, 446, '叫醒她：唱好了', '發不發她決定'), box('smix', 346, 446, '混音'), box('sdiff', 506, 446, '擴散'), box('srvc', 666, 446, '轉聲 RVC'), box('skey', 826, 446, '轉調'),
    box('sfail', 16, 407, '沒唱成', '照實寫原因'),
  ], [...TOOLS.map((t) => `mind!t.${t}`), 't.helper>dsh', 'dsh>work', 'work>report', 'report~late', 'report!mind', 'late!mind', 't.sing!snew', 'snew>sconv', 'sconv>ssep', 'ssep>srange', 'srange>sask', 'sask>skey', 'skey>srvc', 'srvc>sdiff', 'sdiff>smix', 'smix>sdone', 'ssep!sfail', 'srvc!sfail', 'sask!mind', 'sdone!mind', 'sfail!mind'], {
    ctx: 'mind', plan: 'mind', speak: 'mind', ...Object.fromEntries(TOOLS.map((t) => [`tool:${t}`, `t.${t}`])), 'tool:helper': ['t.helper', 'dsh'], 'tool:*': 't.other', 'helper.back': 'report',
    'w.helper': 'late', 'w.sing.checked': 'sask', 'w.sing.done': 'sdone', 'w.sing.failed': 'sfail',
    's.new': 'snew', 's.conv': 'sconv', 's.sep': 'ssep', 's.range': 'srange', 's.ask': 'sask', 's.key': 'skey', 's.rvc': 'srvc', 's.diff': 'sdiff', 's.mix': 'smix', 's.done': 'sdone', 's.fail': 'sfail',
  }, [{ x: 176, y: 16, w: 620, h: 232, label: '她直接用的工具（一個一站）' }]),
];




const MAI_DM = chart('dm', '私訊一輪（MaiBot 式）', ['dm'], [
  ['tm', 0, 0, '星夢'], ['relay', 1, 0, 'Discord／QQ', '收發程序，不問模型'], ['her', 2, 0, '她的程式收下', '只收星夢本人的私訊'], ['look', 3, 0, '音檔預聽', '本機轉字或語音服務'], ['facts', 4, 0, '附在後面的事實', '想的那層不看'], ['ctx', 5, 0, '組上下文', '小範本＋最近 75 行＋他這句'],
  ['send', 0, 1, 'Discord／QQ 發出', '幾點發出去沒有紀錄', 'g'], ['out', 1, 1, '送出去', '轉繁體、併一行、拆則'], ['speak', 3, 1, '寫回覆的那層', '真人樣本、分析、回覆長短'], ['plan', 5, 1, '想的那層', '叫 reply、wait、工具'],
  ['end', 1, 2, '這一輪結束'], ['quiet', 4, 2, '叫 wait', '這次不說話'], ['tool', 5, 2, '用工具', '常用的、搜到才接上、查記憶'],
], ['tm>relay', 'relay>her', 'her>look', 'look>facts', 'facts>ctx', 'ctx>plan', 'plan=tool', 'plan>speak', 'speak>out', 'out>send', 'send>tm', 'out>end', 'plan>quiet', 'quiet>end'], {
  in: ['tm', 'relay'], her: 'her', look: 'look', recall: 'facts', facts: 'facts', ctx: 'ctx', plan: 'plan', 'tool:*': 'tool', speak: 'speak', out: 'out', send: ['send', 'tm'], quiet: 'quiet', end: 'end',
});
const MAI_GROUP = chart('group', '群組一批（MaiBot 式）', ['group'], [
  ['hold', 3, 0, '沒叫到她：先留著', '下次一起給', 'g'], ['bg', 4, 0, '背景每分鐘看一次', '安靜叫醒有紀錄'],
  ['fr', 0, 1, '群友／星夢'], ['relay', 1, 1, 'Discord／QQ', '收發程序'], ['log', 2, 1, '寫進群組紀錄', 'group-log.jsonl'], ['wake', 3, 1, '要不要叫醒她', '叫到她、模式、在意的事'], ['batch', 4, 1, '攢一批', '等安靜一下'], ['facts', 5, 1, '這批附的事實', '想的那層只看訊息那幾行'],
  ['send', 0, 2, 'Discord／QQ 發出', '幾點發出去沒有紀錄', 'g'], ['out', 1, 2, '群組寄件匣', '轉繁體、併一行、拆則'], ['speak', 3, 2, '寫回覆的那層', '真人樣本、分析、回覆長短'], ['plan', 5, 2, '想的那層', '這個群最近 50 則＋這一批'],
  ['end', 1, 3, '這一輪結束'], ['quiet', 4, 3, '叫 wait', '這次不說話'], ['tool', 5, 3, '用工具', '常用的、搜到才接上、查記憶'],
], ['fr>relay', 'relay>log', 'log>wake', 'wake~hold', 'bg>batch', 'wake>batch', 'batch>facts', 'facts>plan', 'plan=tool', 'plan>speak', 'speak>out', 'out>send', 'send>fr', 'out>end', 'plan>quiet', 'quiet>end'], {
  'g.in': ['fr', 'relay'], 'g.log': 'log', 'g.wake': 'wake', 'g.batch': 'batch', 'g.idle': 'bg', 'g.facts': 'facts', ctx: 'plan', plan: 'plan', 'tool:*': 'tool', speak: 'speak', out: 'out', send: ['send', 'fr'], quiet: 'quiet', end: 'end',
});
const MAI_MIND = chart('mind', 'MaiBot 式一輪裡面', ['dm', 'wake', 'group'], [
  ['p3', 0, 0, '人設三份', '人設、名字、約定'], ['scene', 1, 0, '這個情境', '群組、私訊各一份'], ['rules', 2, 0, '工具規則', 'reply、wait、搜工具、查記憶'],
  ['start', 0, 1, '這一輪開始', '私訊、叫醒、群組一批'], ['sys', 1, 1, '系統提示', '本輪實際組裝'], ['recent', 2, 1, '最近的聊天', '群組 50 則、私訊 75 行'], ['now', 3, 1, '這次的話', '群組只取訊息那幾行'], ['plan', 4, 1, '想的那層', '叫 reply、wait、工具'], ['tool', 5, 1, '用工具', '常用的先接上、搜到才接上'],
  ['out', 1, 2, '送出去', '轉繁體、併一行、拆則'], ['speak', 3, 2, '寫回覆的那層', '另外問一次，不思考'], ['memq', 5, 2, 'query_memory', '翻記憶、群組和私訊原話'],
  ['end', 1, 3, '這一輪結束'], ['quiet', 4, 3, '叫 wait', '這次不說話'],
], ['p3>sys', 'scene>sys', 'rules>sys', 'start!p3', 'p3!scene', 'scene!rules', 'start!scene', 'start>sys', 'sys>recent', 'recent>now', 'now>plan', 'plan=tool', 'plan=memq', 'plan>speak', 'speak>out', 'out>end', 'plan>quiet', 'quiet>end'], {
  in: 'start', 'g.in': 'start', w: 'start', 'ctx.p3': 'p3', 'ctx.scene': 'scene', 'ctx.rules': 'rules', 'ctx.system': 'sys', 'ctx.recent': 'recent', 'ctx.now': 'now', plan: 'plan', 'tool:query_memory': 'memq', 'tool:*': 'tool', speak: 'speak', out: 'out', quiet: 'quiet', end: 'end',
});

const MAI_MEMORY = chart('mem', '記憶', ['dm', 'wake', 'group'], [
  ['persona', 0, 0, '人設檔案', '人設、名字、約定'], ['sys', 1, 0, '系統提示', '組合這一輪的開頭'],
  ['q', 0, 1, '這次的話'], ['recent', 1, 1, '最近聊天', '群聊或私訊'], ['mind', 2, 1, '想的那層', '依需要查記憶'],
  ['lookup', 3, 0, '查記憶', 'query_memory'], ['search', 4, 0, '翻對話', 'group_log、search_talk'],
  ['write', 3, 1, '寫回覆', '另組寫稿前文'], ['out', 4, 1, '送出去'],
  ['note', 3, 2, '筆記與記憶', 'my_files、remember'],
], ['q!persona', 'q!sys', 'persona>sys', 'sys>recent', 'recent>mind', 'q>recent', 'mind=lookup', 'mind=search', 'mind=note', 'mind>write', 'write>out'], {
  in: 'q', 'g.in': 'q', w: 'q', 'ctx.p3': 'persona', 'ctx.system': 'sys', 'ctx.recent': 'recent',
  'ctx.now': 'mind', plan: 'mind', 'tool:query_memory': 'lookup', 'tool:group_log': 'search',
  'tool:search_talk': 'search', 'tool:remember': 'note', 'tool:my_files': 'note', speak: 'write', out: 'out',
});
const relabel = (c, name, subs) => ({ ...c, name, nodes: c.nodes.map((n) => (subs[n.id] ? { ...n, sub: subs[n.id] } : n)) });
export const MAI_CHARTS = CHARTS.map((c) => ({ all: relabel(c, '總覽（MaiBot 式）', { mind: '想的那層、寫回覆的那層', gmind: '群組：想的那層、寫回覆的那層' }), dm: MAI_DM, group: MAI_GROUP, mind: MAI_MIND, mem: MAI_MEMORY })[c.id] ?? c);



export function nodesFor(chart, lane, s) {
  const tries = [s];
  if (s.includes(':')) tries.push(`${s.split(':')[0]}:*`);
  for (let p = s; p.includes('.');) { p = p.slice(0, p.lastIndexOf('.')); tries.push(p); }
  for (const k of tries) { const v = chart.map[`${lane}/${k}`] ?? chart.map[k]; if (v) return [].concat(v); }
  return [];
}

function between(chart, a, b) {
  const from = new Map([[a, null]]), queue = [a];
  while (queue.length) {
    const x = queue.shift();
    if (x === b) { const out = []; for (let p = from.get(b); p && p !== a; p = from.get(p)) out.unshift(p); return out; }
    for (const y of chart.adj.get(x) ?? []) if (!from.has(y)) { from.set(y, x); queue.push(y); }
  }
  return [];
}


export function pathOf(chart, run) {
  if (!chart.lanes.includes(run.lane)) return [];
  const out = [];
  run.hops.forEach((h, i) => {
    
    if (h.s === 'ctx.p3' && ['mem','mind'].includes(chart.id) && (run.arch === 'mai') !== (chart === MAI_MIND || chart === MAI_MEMORY)) return;
    const to = nodesFor(chart, run.lane, h.s).map((n) => (n.startsWith('~') ? [n.slice(1), -1] : [n, i])); 
    const k = to.findLastIndex(([n]) => n === out.at(-1)?.[0]), rest = to.slice(k + 1); 
    for (const [n, idx] of k < 0 ? to : rest.length ? rest : to.slice(-1)) {
      const last = out.at(-1)?.[0];
      if (last && last !== n) for (const mid of between(chart, last, n)) out.push([mid, -1]);
      out.push([n, idx]);
    }
  });
  return new Set(out.map((p) => p[0])).size >= 2 ? out : [];
}



const WAKES = [
  [/^（潛意識：他 \d+ 秒沒再說話/, 'w.follow', '潛意識①接話'], [/^（潛意識：你 \d+ 分鐘前自己傳了話/, 'w.follow', '潛意識①接話（她自己傳的沒人回）'],
  [/^（潛意識，現在/, 'w.urge', '潛意識②開新話題'], [/^（潛意識：/, 'w.assoc', '潛意識③突然想起'],
  [/^（翻唱）.*量好音域了/, 'w.sing.checked', '翻唱量好了'], [/^（翻唱）.*唱好了/, 'w.sing.done', '翻唱唱好了'], [/^（翻唱）/, 'w.sing.failed', '翻唱沒唱成'],
  [/^（程式轉字完成/, 'w.other', '音檔轉字完成'],
  [/^（小弟做完/, 'w.helper', '小弟晚點做完'],
];

export function wakeOf(text) {
  const head = String(text ?? '').split('\n')[0];
  for (const [re, s, name] of WAKES) if (re.test(head)) return [s, name];
  if (/^【\d{4}-\d\d-\d\d/.test(head)) return /自己定的時間|這是你定的每|次提醒 #/.test(text) ? ['w.alarm', '她排的鬧鐘'] : ['w.self', '聊完走開／自己玩'];
  return ['w.other', '其他叫醒'];
}

function batchOf(body, at, rows) {
  const hit = rows.filter((r) => { const t = Date.parse(r.at), text = String(r.text ?? ''); return !r.mine && text.length >= 2 && t <= at && at - t < 10 * 60_000 && body.includes(text.slice(0, 40)); });
  return { first: hit.length ? Date.parse(hit[0].at) : null, n: hit.length, called: hit.some((r) => r.called) };
}


const PARTS = [[/說話備忘/, 'ctx.p1', '說話備忘'], [/約定/, 'ctx.p2', '約定'], [/^(persona\/|起點)/, 'ctx.p3', '人設、名字'], [/^你(記的條目|學到的說法)/, 'ctx.p5', '記憶條目、學到的說法'], [/./, 'ctx.p4', '其他筆記']];

export const whyBatch = (b) => [b.owner ? '星夢叫她' : b.called ? `有人叫到她（${b.called} 則）` : '', b.follow ? `接她的話 ${b.follow} 則` : '', b.listed ? `名單裡的人 ${b.listed} 則` : '', b.worth ? `該給她看的 ${b.worth} 則` : '', b.idle ? '群安靜了一陣子' : '', b.mode ? `模式 ${b.mode}` : ''].filter(Boolean).join('、') || '這一批沒有標原因';



export function runOfTurn(t, { file = 'mind', logs = [], rows = [], batches = [], checks = [], now = Date.now() } = {}) {
  const lane = file === 'group' ? 'group' : t.kind === '星夢' ? 'dm' : 'wake';
  const mai = t.ctx?.arch === 'mai'; 
  const firstText = t.steps[0]?.text ?? '';
  const [said, ...facts] = firstText.split(/\n\n(?=（)/); 
  const hops = [];
  const add = (s, at, label, tone, meta = '', text = '') => hops.push({ s, at, label, tone, ...(meta ? { meta } : {}), ...(text ? { text: cut(text) } : {}) });
  let plat = '', title = '';
  if (lane === 'dm') {
    plat = /^（語音頻道）/.test(said) ? 'voice' : /這句是星夢從 Discord/.test(firstText) ? 'dc' : /這句是星夢從 QQ/.test(firstText) ? 'qq' : '';
    const recall = recallFor(t, logs), rAt = recall ? Date.parse(recall.at) : t.at, rms = recall?.ms ?? null; 
    const t0 = Math.min(t.at, rAt - (rms ? rms.embed + rms.rank : 0));
    title = `星夢：${said.replace(/\s+/g, ' ').slice(0, 24)}`;
    add(plat ? `in.${plat}` : 'in', t0, `星夢傳來（${{ voice: '語音頻道聽寫', dc: 'Discord 私訊', qq: 'QQ 私訊' }[plat] ?? '私訊'}）`, 'in', '', said);
    add('her', t0, '她的程式收下', 'note');
    const look = facts.find((f) => /^（(?:小弟|程式轉的字|程式正在轉字)/.test(f));
    if (look) add('look', t0, look.startsWith('（小弟') ? '小弟先看圖、先聽' : '音檔預聽', 'tool', '等了多久沒有紀錄', look);
    const card = facts.find((f) => f.startsWith('（這句話讓你想起'));
    if (rms) { add('recall.embed', rAt - rms.rank - rms.embed, '翻舊記憶：算向量', 'note', took(rms.embed)); add('recall.rank', rAt - rms.rank, '翻舊記憶：重排', 'note', took(rms.rank)); }
    if (recall || card) add('recall', rAt, '翻舊記憶：回憶卡', 'note', recall ? `給了 ${recall.sent?.length ?? 0} 張、沒給 ${recall.left?.length ?? 0} 張${rms ? '' : '（向量和重排各花多久沒有紀錄）'}` : '', recall ? `給了：${recall.sent?.length ? recall.sent.join('、') : '一張都沒有'}${recall.left?.length ? `\n沒給的：${recall.left.map((x) => `${x.src}（${x.why}）`).join('、')}` : ''}` : card);
    if (facts.length) add('facts', t.at, '附在話後面的事實', 'note', `${facts.length} 段、共 ${facts.join('').length} 字`, facts.map((f) => `${f.replace(/\s+/g, ' ').slice(0, 36)}…（${f.length} 字）`).join('\n'));
  } else if (lane === 'wake') {
    const [s, name] = wakeOf(firstText);
    title = `醒來：${name}`;
    add(s, t.at, name, 'in');
    add('w.tell', t.at, '叫醒她：一段事實', 'note', `${firstText.length} 字`, firstText);
  } else {
    const [head, ...lines] = firstText.split('\n'), body = lines.join('\n');
    
    const rec = t.batchTime
      ? batches.findLast(x => Date.parse(x.at) === t.batchTime.batchAt && x.firstAt === t.batchTime.firstAt)
      : batches.findLast(x => Date.parse(x.at) <= t.at + 1000 && t.at - Date.parse(x.at) < 120_000);
    const b = rec ? { first: rec.firstAt, n: rec.n, called: Boolean(rec.called) } : t.batchTime ? { first:t.batchTime.firstAt } : batchOf(body, t.at, rows), t0 = Math.min(b.first ?? t.at, t.at);
    plat = /^【Discord 群組/.test(head) ? 'dc' : /^【QQ 群組/.test(head) ? 'qq' : '';
    title = `群組：${(lines.find((l) => l.trim()) ?? head).replace(/\s+/g, ' ').slice(0, 24)}`;
    add(plat ? `g.in.${plat}` : 'g.in', t0, `群裡傳來${b.n ? ` ${b.n} 則` : ''}（${{ dc: 'Discord', qq: 'QQ' }[plat] ?? '群組'}）`, 'in', '', body || head);
    add('g.log', t0, '寫進群組紀錄', 'note');
    add('g.wake', t0, '要叫醒她', 'note', rec ? whyBatch(rec) : b.called ? '這一批裡有人叫到她' : '為什麼叫醒（模式、在意的事、接著說）沒有紀錄');
    if (rec?.idle) add('g.idle', t0, '背景看到群安靜了一陣子', 'note');
    add('g.batch', t0, t.batchTime ? '收訊等待' : '攢一批', 'note', t.batchTime ? `從第一則進來等了 ${took(t.batchTime.batchAt - t0)}` : rec ? `${rec.n} 則，從第一則進來等了 ${took(Math.max(0, Date.parse(rec.at) - (rec.firstAt ?? Date.parse(rec.at))))}` : b.first === null ? '等了多久看不出來（群組紀錄裡對不到這一批）' : `等了約 ${took(t.at - b.first)}（照群組紀錄推估）`);
    add('g.facts', t.at, '這批附的事實', 'note', `${head.length} 字`, head);
  }
  const asks = t.steps.filter((s) => s.kind === 'ask');
  if (t.ctx) {
    const at = asks[0] ? asks[0].at - asks[0].ms : t.at;
    
    const groups = new Map();
    if (mai && t.ctx.parts) {
      const blocks = new Map(t.ctx.parts);
      const files = ['人設.md', '名字.md', '約定.md'];
      const sizes = files.map(name => blocks.get('persona/' + name) ?? 0);
      if (sizes.some(Boolean)) add('ctx.p3', at, '規劃人設', 'note',
        sizes.filter(Boolean).length + '／3 份 · ' + sizes.reduce((n,x) => n+x,0) + ' 字（含標頭）',
        files.map((name,i) => name + '　' + (sizes[i] ? sizes[i] + ' 字' : '未載入')).join('\n'));
      for (const [name, key] of [['情境', 'ctx.scene'], ['工具規則', 'ctx.rules']]) {
        if (blocks.get(name)) add(key, at, name, 'note', blocks.get(name) + ' 字');
      }
    }
    for (const [name, chars] of mai ? [] : t.ctx.parts ?? []) { const [, s, label] = PARTS.find(([re]) => re.test(name)); groups.set(s, { label, list: [...(groups.get(s)?.list ?? []), [name, chars]] }); }
    for (const [s, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) add(s, at, `開頭：${g.label}`, 'note', `${g.list.reduce((n, x) => n + x[1], 0)} 字${g.list.length > 1 ? `（${g.list.length} 塊）` : ''}`, g.list.map(([name, chars]) => `${name}　${chars} 字`).join('\n'));
    add('ctx.system', at, mai ? '上下文：系統提示（小範本）' : '上下文：開頭', 'note', `${t.ctx.systemChars ?? '?'} 字${!t.ctx.parts ? '（分項未記錄）' : mai && !t.ctx.parts.some(([name]) => name.startsWith('persona/')) ? '（三份人設均未載入）' : ''}`);
    add('ctx.recent', at, mai ? '上下文：最近的聊天' : '上下文：最近的對話', 'note', `${t.ctx.recentChars ?? '?'} 字、${Math.round(t.ctx.recentTurns ?? 0)} ${mai ? '行' : '則來回'}`);
    add('ctx.now', at, '上下文：這次的話＋事實', 'note', [`${firstText.length} 字`, t.ctx.model ? `模型 ${t.ctx.model}` : '', t.ctx.tools ? `可用工具 ${t.ctx.tools} 個` : ''].filter(Boolean).join('　'));
  }
  
  const base = hops.length, CHECK = { gate: ['出口檢查：看過，沒改', 'check.gate'], claim: ['說了沒做：比對過，沒事', 'check.claim'], trigger: ['用了工具還沒記：沒有要提醒的', 'check.trigger'] };
  for (const c of checks) if (c.time >= t.at && c.time <= (t.end ?? Infinity) && CHECK[c.data?.check]) add(CHECK[c.data.check][1], c.time, CHECK[c.data.check][0], 'note', c.data.ms ? took(c.data.ms) : '');
  let n = 0;
  const send = () => (lane === 'wake' || !plat ? 'send' : `send.${plat === 'voice' ? 'dc' : plat}`);
  t.steps.forEach((s, i) => {
    if (s.kind === 'got' && i > 0) {
      if (s.from === '觸發器告訴她') add('trigger', s.at, '照實告訴她一次', 'note', '', s.text);
      else add(lane === 'group' ? (plat ? `g.in.${plat}` : 'g.in') : plat ? `in.${plat}` : 'in', s.at, s.from, 'in', '', s.text);
    } else if (s.kind === 'ask') {
      n += 1;
      const u = s.usage ?? {};
      const source = !mai || s.stage !== 'speak' ? '' : s.personaChars === null ? '僅身分短句' :
        s.personaChars === 0 ? '人設正文未載入' : Number.isFinite(s.personaChars) ? '人設正文 ' + s.personaChars + ' 字' : '人設用量未記錄';
      add(s.stage === 'speak' ? 'speak' : 'plan', s.at - s.ms, `${s.draft ? draftLabel(s.draft) : s.rewrite ? '重寫回覆' : s.stage === 'speak' ? (mai ? '寫回覆的那層' : '說') : s.stage === 'plan' ? (mai ? '想的那層' : '想') : '問模型'}（第 ${n} 次問模型）`, 'plan', `${took(s.ms)}　進 ${(u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0)} 詞元（快取 ${u.cacheReadTokens ?? 0}）、出 ${u.outputTokens ?? 0}`, [source, s.think ? `模型的思考：${s.think}` : '', s.inner && !SILENT.test(s.inner) ? `她想的（沒有傳出去）：${s.inner}` : ''].filter(Boolean).join('\n'));
    } else if (s.kind === 'tool') {
      const c = s.call;
      
      if (mai && c.name === 'reply') return;
      if (mai && c.name === 'wait') { add('quiet', s.at, '叫 wait：這次不說話', 'say'); return; }
      add(`tool:${c.name}`, s.at, `用工具 ${c.name}`, 'tool', c.ms === null ? '還沒做完' : took(c.ms), `${c.args}\n→ ${cut(c.result, 300)}`);
      if (c.name === 'helper' && c.ms !== null) add('helper.back', s.at + c.ms, '小弟報告回來', 'tool', took(c.ms), c.result);
    } else if (s.kind === 'stage') { if (!mai) add('stage', s.at, '想完了，換開口', 'note', s.tools ? `用了 ${s.tools} 次工具` : '沒用工具'); } 
    else if (s.kind === 'gate') add('gate', s.at, '出口檢查：她自己改過', 'note', '', `原本：${s.before}\n改成：${s.after}`);
    else if (s.kind === 'say') {
      if (SILENT.test(s.text)) add('quiet', s.at, '她決定不說話', 'say');
      else if (s.status || (lane === 'group' && plat === 'qq')) {
        add('out', s.at, '已交付', 'say', '', s.text);
        add(send(), s.at, s.status || 'QQ 回執未記', 'note', '時間為交付時間，QQ 接受不代表已讀');
      }
      else { add('out', s.at, s.early ? '送出去（第一句先送出去念）' : '送出去', 'say', '', s.text); add(send(), s.at, 'Discord／QQ 發出去', 'note', '幾點真的發出去沒有紀錄'); }
    }
  });
  hops.splice(base, Infinity, ...hops.slice(base).map((h, i) => [h, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([h]) => h));
  const running = Boolean(t.running) && now - t.at < STALE;
  if (running && t.phase) {
    const {phase, at} = t.phase;
    const tool = phase === 'tool';
    add(tool ? 'tool:pending' : phase === 'plan' ? 'plan' : 'speak', at, phaseLabel(t.phase), tool ? 'tool' : 'plan', took(Math.max(0, now - at)));
  }
  if (t.end) add('end', t.end, '這一輪結束', 'done', `${took(t.end - t.at)}　問了 ${t.usage.calls} 次模型、進 ${t.usage.in + t.usage.cache} 詞元、出 ${t.usage.out}`);
  let last = hops[0]?.at ?? t.at;
  for (const h of hops) { h.at = Math.max(h.at, last); last = h.at; } 
  return { key: `${file}:${t.at}`, lane, at: hops[0]?.at ?? t.at, ...(t.end ? { end: t.end } : {}), ...(running ? { running: true } : {}), ...(mai ? { arch: 'mai' } : {}), title: mai ? `MaiBot 式・${title}` : title, hops };
}



export function runOfVoice(r, rows = []) {
  const end = Date.parse(r.at), start = end - (r.total ?? 0);
  let at = start;
  const near = (kind, from, to) => rows.findLast((x) => { const t = Date.parse(x.at); return x.kind === kind && t >= from && t <= to; });
  const cls = near('class', start - 5000, start + (r.silence ?? 0) + (r.stt ?? 0)), judge = near('judge', start, end);
  const next = rows.find((x) => x.kind === 'turn' && Date.parse(x.at) > end), intr = rows.find((x) => { const t = Date.parse(x.at); return x.kind === 'interrupt' && t > end && t < end + 60_000 && (!next || t < Date.parse(next.at) - (next.total ?? 0)); });
  const hops = [{ s: 'v.hear', at, label: `${r.who ?? '有人'}說完一句`, tone: 'in' }];
  if (cls) hops.push({ s: 'v.class', at, label: '分辨是不是說話', tone: 'note', meta: cls.class === 'speech' ? '是說話' : String(cls.class ?? '') });
  for (const [s, ms, label] of [['v.silence', r.silence, '停頓算一句'], ['v.stt', r.stt, '聽寫'], ['v.wait', r.wait, '交給她'], ['v.think', r.think, '新腦想'], ['v.tts', r.tts, '合成聲音']]) {
    if (s === 'v.wait' && judge) hops.push({ s: 'v.judge', at, label: '潛意識先聽', tone: 'note', meta: `${judge.wake ? '要給她' : '不用給她'}　${took(judge.ms ?? 0)}` });
    hops.push({ s, at, label, tone: s === 'v.think' ? 'plan' : 'note', meta: took(ms ?? 0) });
    at += ms ?? 0;
  }
  hops.push({ s: 'v.play', at: end, label: '頻道裡播出', tone: 'say', meta: `從說完到播出 ${took(r.total ?? 0)}` });
  if (intr) hops.push({ s: 'v.interrupt', at: Date.parse(intr.at), label: '被打斷', tone: 'note', meta: `說了 ${intr.said ?? '?'} 個字、還有 ${intr.unsaid ?? '?'} 個字沒說` });
  return { key: `voice:${end}`, lane: 'voice', at: hops[0].at, end, title: `語音：${r.who ?? ''}`, hops };
}


const SING_STEPS = [[/轉格式/, 's.conv'], [/拆|混響|和聲/, 's.sep'], [/量|音域/, 's.range'], [/轉調/, 's.key'], [/轉聲/, 's.rvc'], [/擴散/, 's.diff'], [/混音/, 's.mix']];

export function runOfJob(j, now = Date.now()) {
  const hops = [{ s: 's.new', at: j.createdAt ?? 0, label: '開翻唱工作', tone: 'in', text: cut(j.title) }];
  let at = j.startedAt ?? j.createdAt ?? 0;
  const step = (name, sec) => { hops.push({ s: SING_STEPS.find(([re]) => re.test(name))?.[1] ?? 's.other', at, label: name, tone: 'tool', meta: sec == null ? '正在做' : `${sec} 秒` }); at += (sec ?? 0) * 1000; };
  for (const s of j.steps ?? []) step(s.name, s.sec ?? 0);
  const running = ['queued', 'running'].includes(j.status) && now - (j.startedAt ?? j.createdAt ?? 0) < 6 * STALE;
  if (running && j.step && j.step !== (j.steps ?? []).at(-1)?.name) step(j.step, null);
  const end = j.finishedAt ?? (running ? null : at);
  if (j.status === 'checked') hops.push({ s: 's.ask', at: end, label: '量好了，叫醒她', tone: 'done' });
  else if (j.status === 'done') hops.push({ s: 's.done', at: end, label: '唱好了，叫醒她', tone: 'done' });
  else if (!running) hops.push({ s: 's.fail', at: end, label: '沒唱成', tone: 'done', text: cut(j.error) });
  let last = hops[0].at;
  for (const h of hops) { h.at = Math.max(h.at, last); last = h.at; }
  return { key: `sing:${j.id}`, lane: 'sing', at: hops[0].at, ...(end ? { end: Math.max(end, hops[0].at) } : {}), ...(running ? { running: true } : {}), title: `翻唱：${cut(j.title, 24)}`, hops };
}


export function tailRows(file, bytes = TAIL) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - bytes), buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8').split('\n').slice(from ? 1 : 0).flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

export default {
  id: 'flow', title: '訊息流動：一則訊息經過哪些站', order: 6, wide: true,
  
  async data(ctx, { jobs } = {}) {
    const now = ctx.now?.() ?? Date.now(), dir = ctx.bridgeDir;
    
    const mai = !isOn('arch:classic', ctx.switchesFile), charts = mai ? MAI_CHARTS : CHARTS;
    const logs = tailRows(path.join(dir, 'recall-log.jsonl')), rows = tailRows(path.join(dir, 'group-log.jsonl'));
    const mindEv = tailRows(path.join(dir, 'mind-events.jsonl')), groupEv = tailRows(path.join(dir, 'group-events.jsonl')), voice = tailRows(path.join(dir, 'voice-timing.jsonl'));
    const checksOf = (ev) => ev.filter((e) => e.type === 'mind/check');
    let sung = jobs;
    if (!sung) { try { sung = listJobs(singPaths()); } catch { sung = []; } }
    const runs = [
      ...turnsOf(mindEv).slice(-RUNS).map((t) => runOfTurn(t, { file: 'mind', logs, checks: checksOf(mindEv), now })),
      ...turnsOf(withGroupGates(fromGroupMind(groupEv), rows), deliveryOf(dir)).slice(-RUNS).map((t) => runOfTurn(t, { file: 'group', rows, batches: tailRows(path.join(dir, 'group-batch.jsonl'), 60_000), checks: checksOf(groupEv), now })),
      ...voice.filter((r) => r.kind === 'turn' && r.total != null).slice(-6).map((r) => runOfVoice(r, voice)),
      ...sung.slice(0, 6).map((j) => runOfJob(j, now)),
    ].sort((a, b) => b.at - a.at).map((r) => ({ ...r, paths: Object.fromEntries(charts.map((c) => [c.id, pathOf(c, r)]).filter(([, p]) => p.length)) }));
    return { blocks: [{ type: 'flow', arch: mai ? 'mai' : 'classic', charts: charts.map(({ map, adj, lanes, ...c }) => c), runs }, ...(mai ? [handBlock(dir, now, ctx.switchesFile)] : [])] };
  },
};




export function handBlock(dir, now = Date.now(), switchesFile) {
  const since = now - TOOLBOX.days * 86_400_000;
  const item = (label, kind, file) => {
    const uses = toolUses(path.join(dir, file), since);
    const hand = handTools({ names: [...uses.keys(), ...MAI_COMMON[kind], ...TOOLBOX.always[kind]], uses, take: MAI_COMMON[kind].length, always: TOOLBOX.always[kind], fallback: MAI_COMMON[kind] });
    const ownerOnly = kind === 'group' && hand.some((t) => t.name === 'bybit') && isOn('mech:bybitowner', switchesFile) ? '；bybit 只有你叫她的那批才先接上（開關「群組不是你叫她的那批，Bybit 不放手邊」開著），其他批她要用 tool_search 搜' : '';
    return { label, value: hand.map((t) => t.name).join('、'), note: `最近 ${TOOLBOX.days} 天叫過幾次：${hand.map((t) => `${t.name} ${t.uses}`).join('、')}；${TOOLBOX.always[kind].length ? `${TOOLBOX.always[kind].join('、')} 不管用量都放手邊；` : ''}以上是常用候選，大份工具按當輪話題接上，其他仍能用 tool_search 搜尋。收到網址可直接用讀網頁工具${ownerOnly}` };
  };
  return { type: 'cards', title: '她手邊的工具（每天照用量換）', items: [item('私訊', 'private', 'acts.jsonl'), item('群組', 'group', 'group-acts.jsonl')] };
}
