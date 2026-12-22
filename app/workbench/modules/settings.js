
import path from 'node:path';
import { MAI } from '../../dsh-bridge/lib/mai.js';
import { isOn, readSettings, saveSettings, SETTINGS } from '../../dsh-bridge/lib/settings.js';
import { clockStamp } from '../../dsh-bridge/lib/home.js';


const scope = {
  recentChars: '傳統私訊、語音與遊戲等傳統回合。Mai 文字規劃不讀這個值',
  groupRecentChars: '傳統群聊和遊戲會議。Mai 群聊不讀這個值',
  mindRounds: '傳統架構含語音與遊戲。Mai 文字規劃最多 ' + MAI.steps + ' 步，另計寫稿',
  sureCards: '回憶卡保底，群聊自動回憶不保底。沒有查卡就不佔用',
  sureScore: '只影響回憶卡的篩選，不影響同群原話',
  maxCards: '限制回憶卡選取，不改變最近聊天的長度',
  lookWaitSec: '收件排隊保護會在這個值上加 10 秒。舊版預聽已停用',
};


function firstInput(events, last) {
  if (!last?.sid) return '未記錄';
  for (const e of events.slice(events.lastIndexOf(last) + 1)) {
    if (e.sid !== last.sid || ['user/message', 'turn/end', 'mind/context'].includes(e.type)) break;
    if (e.type !== 'assistant/message') continue;
    const {stage, usage} = e.data ?? {};
    if (stage === 'speak' || (last.data.arch === 'mai' && stage !== 'plan')) break;
    const {inputTokens, cacheReadTokens = 0} = usage ?? {};
    if (!Number.isFinite(inputTokens) || !Number.isFinite(cacheReadTokens) || inputTokens + cacheReadTokens <= 0) break;
    return (inputTokens + cacheReadTokens) + ' 詞元 · 快取 ' + cacheReadTokens;
  }
  return '未記錄';
}


function recentUsage(ctx, group, mai) {
  const file = ctx.bridgeDir && path.join(ctx.bridgeDir, group ? 'group-events.jsonl' : 'mind-events.jsonl');
  const same = e => e.type === 'mind/context' && e.data && (e.data.arch === 'mai') === mai;
  let events = file ? ctx.readTail(file, 48) : [];
  let last = events.findLast(same);
  if (file && !last) {
    events = ctx.readTail(file, 1500);
    last = events.findLast(same);
  }
  const d = last?.data;
  const chars = n => Number.isFinite(n) ? n + ' 字' : '未記錄';
  return [group ? '群聊' : '私訊／自醒', last?.time ? clockStamp(new Date(last.time)) : '未記錄',
    chars(d?.systemChars), chars(d?.recentChars) + (mai && Number.isFinite(d?.recentTurns) ? ' · ' + d.recentTurns + ' 行' : ''), firstInput(events, last)];
}

export default {
  id: 'settings', title: '調整', order: 40, collapsed: true, 
  async data(ctx) {
    const now = readSettings(ctx.settingsFile);
    const mai = !isOn('arch:classic', ctx.switchesFile);
    const mode = mai ? 'Mai 文字聊天' : '傳統架構';
    const limits = mai ? `群聊最多 ${MAI.groupLines} 則，私訊最多 ${MAI.privateLines} 行。規劃最多 ${MAI.steps} 步，查記憶單次正文最多 ${MAI.memChars} 字。寫稿另取群聊 20 則或私訊 15 行。` :
      `私訊預算 ${now.recentChars} 字，群聊預算 ${now.groupRecentChars} 字。每輪最多 ${now.mindRounds} 次規劃。`;
    const log = ctx.readTail(ctx.logFile, 200).filter((r) => String(r.what).startsWith('調整・')).slice(-15).reverse();
    return { blocks: [
      { type: 'form', title: mode + ' · ' + (mai ? `規劃上限為群聊 ${MAI.groupLines} 則、私訊 ${MAI.privateLines} 行` : '下一輪使用存好的參數'), action: 'save', submit: '存起來', fields: Object.entries(SETTINGS).map(([key, s]) => ({ key, label: key === 'lookWaitSec' ? '私訊收件排隊基準秒數' : s.label, note: scope[key], value: now[key], def: s.def, min: s.min, max: s.max, step: s.step })) },
      { type: 'text', title: '不在這裡的', text: '她自己定的規則（自己玩的次數和時段、她排的鬧鐘、群組什麼時候叫她）不能在這裡改，要改先問她；只有群組叫醒的 all／some 你可以在「群組」頁直接改（2026-11-18 你要的，她會看到是你改的）。在「狀態」那頁看得到。' },
      { type: 'table', title: '最近改過什麼', head: ['什麼時候', '改了什麼'], empty: '還沒改過。', rows: log.map((r) => [clockStamp(new Date(r.at)), String(r.what).replace(/^調整・[^：]*：/, '')]) },
      { type: 'text', title: mode + '的用量說明', text: limits + ' 字數分列系統提示和最近聊天，首輪輸入含快取。行數含換行、間隔提示及待送內容，可能超過訊息則數。另有當輪訊息、事實及工具說明。字數不能直接換算成模型詞元。' },
      { type: 'table', title: mode + ' · 最近一次規劃', head: ['來源', '時間', '系統提示', '最近聊天', '首輪輸入'], rows: [true, false].map(group => recentUsage(ctx, group, mai)) },
    ] };
  },
  actions: [
    { id: 'save', label: '存參數', run: (ctx, args) => saveSettings(args.values, ctx.settingsFile) },
  ],
};
