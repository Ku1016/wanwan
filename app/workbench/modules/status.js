

import { restAction, startRestAction, restControls } from '../rest.js';
import path from 'node:path';
import fs from 'node:fs';
import { clockStamp, dayKey, WAKE } from '../../dsh-bridge/lib/home.js';
import { FEEL, feelNow, feelSeries, feelWord } from '../../dsh-bridge/lib/feel.js';
import { setting } from '../../dsh-bridge/lib/settings.js';
import { gpuMemory, listProcs, procsOf, serviceItem, SERVICES, startService, restartService, stopAll, stopService } from '../procs.js';
import { dshGroupEvents, dshSessionsDir, phaseLabel } from './mind.js';
import { LEGACY_HOME_DIR } from '../../dsh-bridge/lib/paths.js';
import { GROUP_CALLED_MAX } from '../../dsh-bridge/lib/group.js';
import { PLAN, readPlan, STATUS } from '../../dsh-bridge/lib/plan.js';


export function groupTurns(g, now) {
  const max = setting('groupDailyMax');
  return { n: g?.day === dayKey(new Date(now)) ? g.turns ?? 0 : 0, max, calledMax: Math.max(GROUP_CALLED_MAX, max + 250) };
}


export const AWAKE_MS = 10 * 60_000;


export const ago = (ms, now) => { if (!ms) return '還沒有'; const m = Math.max(0, Math.round((now - ms) / 60_000)); return m < 1 ? '剛剛' : m < 60 ? `${m} 分鐘前` : m < 48 * 60 ? `${Math.round(m / 60)} 小時前` : `${Math.round(m / 1440)} 天前`; };



export function awakeSince(events, now) {
  const ev = events.filter((e) => e.type !== 'mind/react'); 
  const last = ev.at(-1);
  if (!last || last.type === 'turn/end' || now - last.time > 10 * 60_000) return 0;
  return ev[ev.findLastIndex((e) => e.type === 'turn/end') + 1]?.time ?? last.time;
}



export function herState({ herOn, since, home, now, recent = 0, where = '' }) {
  if (!herOn) return { value: '程式沒開', tone: 'bad', note: '她的程式沒在跑，誰都叫不醒她' };
  const rest = home.rest && now < home.rest.until ? home.rest : null;
  const restLabel = rest?.forced ? '工作台設定強制休息到' : '她說要休息到';
  if (since) return { value: '醒著', tone: 'ok', note: `${clockStamp(new Date(since))} 開始在想、在做事${rest ? `（${restLabel} ${clockStamp(new Date(rest.until))}${rest.forced ? '' : '，這次是被叫起來的'}）` : ''}` };
  
  
  const justSaidRest = rest && recent - rest.from < 60_000;
  if (recent && now - recent < AWAKE_MS && !justSaidRest) return { value: '醒著', tone: 'ok', note: `${clockStamp(new Date(recent))} 還在${where}想、說話（10 分鐘內有動靜就算醒著）${rest ? `；${restLabel} ${clockStamp(new Date(rest.until))}` : ''}` };
  if (rest) return { value: '休息中', tone: '', note: `${restLabel} ${clockStamp(new Date(rest.until))}：程式不叫她、群組的話不給她；你私訊照樣會叫醒她` };
  const next = Math.min(...(home.alarms ?? []).map((a) => a.at));
  return { value: '睡著', tone: '', note: `沒在想。${Number.isFinite(next) ? `她排的下一個鬧鐘 ${clockStamp(new Date(next))}；` : ''}你傳話、鬧鐘響、自己玩的時間到都會叫醒她` };
}



const TOOL_DOING = {
  bili: (a, bili) => (a.action === 'watch' ? `在看 B 站${bili?.bvid === a.bvid && bili.title ? `《${bili.title}》` : ''}` : a.action === 'search' ? `在 B 站搜「${a.keyword ?? ''}」` : a.action === 'frame' ? '在看 B 站的一格畫面' : '在逛 B 站首頁'),
  forum: (a) => (/zhihu/.test(a.url ?? '') ? '在逛知乎' : /tieba/.test(a.url ?? '') ? '在逛貼吧' : '在逛論壇'),
  helper: () => '在交代小弟做事', meme_wiki: () => '在翻梗百科', my_files: () => '在翻自己的檔案', group_log: () => '在翻群組紀錄',
  study: () => '在記學到的說法', plan: () => '在寫計畫本', alarm: () => '在排鬧鐘', rest: () => '準備休息', remember: () => '在記東西',
  discord_say: () => '在傳訊息', voice_say: () => '在用聲音說話', voice_channel: () => '在弄語音頻道', group_wake: () => '在改群組怎麼叫她', mc: () => '在玩 Minecraft',
};

const textOf = (e) => { const c = e?.data?.message?.content ?? e?.data?.content; return Array.isArray(c) ? c.map((x) => x?.text ?? '').join('\n') : String(c ?? ''); };

const argsOf = (e) => { try { return JSON.parse(e?.data?.arguments ?? '{}') ?? {}; } catch { return {}; } };


export function helperBusy(ev, now) {
  const starts = ev.filter((e) => e.type === 'tool/result' && now - e.time < 11 * 60_000 && textOf(e).includes('小弟還在做'));
  if (!starts.length) return '';
  const done = ev.filter((e) => e.type === 'user/message' && e.time >= starts[0].time && textOf(e).includes('小弟做完你交代的')).length;
  if (done >= starts.length) return '';
  return String(argsOf(ev.find((e) => e.type === 'tool/call' && e.data?.callId === starts.at(-1).data?.message?.toolCallId)).task ?? '');
}


export function doingNow({ herOn, dm = [], group = [], home = {}, bili = null, now, state, collecting }) {
  if (!herOn) return { text: '程式沒開', tone: 'bad', live: false };
  const busy = helperBusy(dm, now);
  const plus = (t) => (busy ? `${t}・小弟在幫她做事` : t);
  for (const [ev, where] of [[dm, '私訊'], [group, '群組']]) {
    if (!awakeSince(ev, now)) continue;
    const round = ev.slice(ev.findLastIndex((e) => e.type === 'turn/end') + 1);
    const done = new Set(round.filter((e) => e.type === 'tool/result').map((e) => e.data?.message?.toolCallId));
    const call = round.findLast((e) => e.type === 'tool/call' && !done.has(e.data?.callId));
    if (call) { const f = TOOL_DOING[call.data?.name]; return { text: plus(f ? f(argsOf(call), bili) : `在用 ${call.data?.name}`), tone: 'ok', live: true }; }
    const latest = round.findLast(e => ['mind/progress','assistant/message','tool/call','tool/result'].includes(e.type));
    if (latest?.type === 'mind/progress') return { text: plus(where + '正在' + phaseLabel(latest.data)), tone: 'ok', live: true };
    const fromOwner = /星夢從/.test(textOf(round.find((e) => e.type === 'user/message')));
    return { text: plus(where === '群組' ? '在看群組的話' : fromOwner ? '在想怎麼回你' : '在想事情'), tone: 'ok', live: true };
  }
  if (busy) return { text: `小弟在幫她做事：${busy.replace(/\s+/g, ' ').slice(0, 40)}`, tone: 'ok', live: true };
  const wait = now - collecting?.since;
  if (state.value !== '休息中' && wait >= 0 && wait < 600_000) return { text: `群組收訊等待 ${Math.floor(wait / 1000)} 秒・尚未開輪`, tone: 'ok', live: true };
  if (bili?.at && now - bili.at < 3 * 60_000) return { text: `剛在看 B 站《${bili.title}》`, tone: 'ok', live: false };
  if (dm.some((e) => e.type === 'mind/react' && now - e.time < 3 * 60_000)) return { text: '在語音頻道聽大家說話', tone: 'ok', live: true };
  if (state.value === '休息中') return { text: `休息中（到 ${clockStamp(new Date(home.rest.until)).slice(11, 16)}）`, tone: '', live: false };
  return { text: state.value === '醒著' ? '醒著，沒在做事' : state.value, tone: '', live: false };
}


let lastFeel;
function latestFeeling(dir, now) {
  try {
    const { size, mtimeMs } = fs.statSync(path.join(dir, 'feel-log.jsonl'));
    const version = `${size}:${mtimeMs}`;
    if (lastFeel?.dir !== dir || lastFeel.version !== version) {
      const rows = feelSeries(dir, now);
      lastFeel = { dir, version, row: rows.findLast(r => r.text), last: rows.at(-1) };
    }
    return lastFeel;
  } catch { return { version: '' }; }
}

export default {
  id: 'status', title: '狀態', order: 10,
  actions: [
    restAction, startRestAction,
    
    
    
    { id: 'stop-all', label: '全部停止', tone: 'danger', run: () => stopAll() },
    { id: 'restart-her', label: '重開汀晚', run: () => restartService('her') }, 
    ...Object.entries(SERVICES).flatMap(([id, s]) => [
    { id: `start-${id}`, label: `開${s.name}`, run: () => startService(id) },
    ...(s.noStop ? [] : [{ id: `stop-${id}`, label: `停${s.name}`, tone: 'danger', run: () => stopService(id) }]),
    ]),
  ],
  
  
  detail(ctx, { k, since }) {
    if (k === 'feeling') return { rows: feelSeries(ctx.bridgeDir, ctx.now()).filter((r) => r.at > (Number(since) || 0)) };
  },
  async data(ctx, { procs = listProcs, gpu = gpuMemory, groupDir = ctx.homeDir ? dshSessionsDir(LEGACY_HOME_DIR) : '', feel = (now) => feelNow({ now }) } = {}) {
    const now = ctx.now();
    const list = await procs().catch(() => []);
    const on = (def) => procsOf(list, def).length > 0;
    const half = (s) => Boolean(s.also) && on(s.also); 
    const vram = await gpu().catch(() => null);
    const home = ctx.readJson(path.join(ctx.bridgeDir, 'home.json'), {});
    const today = home.wakeDay === dayKey(new Date(now));
    const lastHelper = ctx.readTail(path.join(ctx.bridgeDir, 'acts.jsonl'), 200).filter((a) => a.name === 'helper').at(-1);
    
    
    
    const { row: latest, last, version } = latestFeeling(ctx.bridgeDir, now), old = feel(now);
    const fresh = latest && now - latest.at < FEEL.fadeMs && (!old || latest.at >= Date.parse(old.at));
    const missing = last && !last.text && now - last.at < FEEL.fadeMs ? '只有刻度' : '平常';
    const felt = String((fresh ? latest : old)?.text ?? '').trim(), mood = feelWord(felt) || (felt ? `${[...felt].slice(0, FEEL.word).join('')}…` : '');
    const herOn = on(SERVICES.her);
    const dm = ctx.readTail(path.join(ctx.bridgeDir, 'mind-events.jsonl'), 60);
    
    const groupEv = ctx.readTail(path.join(ctx.bridgeDir, 'group-events.jsonl'), 60);
    const dmAt = dm.at(-1)?.time ?? 0, groupAt = Math.max(groupDir ? (dshGroupEvents(groupDir).at(-1)?.time ?? 0) : 0, groupEv.at(-1)?.time ?? 0);
    const groupState = ctx.readJson(path.join(ctx.bridgeDir, 'group.json'), {});
    const gt = groupTurns(groupState, now);
    const collecting = procsOf(list, SERVICES.her).some(p => p.pid === groupState.collecting?.pid) ? groupState.collecting : null;
    const gtValue = `${gt.n}／${gt.max} 輪`, gtTone = gt.n >= gt.max ? 'bad' : '';
    const state = herState({ herOn, since: awakeSince(dm, now), home, now, recent: Math.max(dmAt, groupAt), where: groupAt > dmAt ? '群組' : '私訊那邊' });
    
    const doing = doingNow({ herOn, dm: ctx.readTail(path.join(ctx.bridgeDir, 'mind-events.jsonl'), 300), group: groupEv, collecting, home, bili: ctx.readJson(path.join(ctx.bridgeDir, 'bili-now.json'), null), now, state });
    return { doing, summary: [{ label: '她現在', value: state.value, tone: state.tone }, { label: '她的程式', value: herOn ? '開著' : '沒開', tone: herOn ? 'ok' : 'bad' }, { label: '心情', value: mood || missing }, { label: '你最後傳話', value: ago(home.lastOwner, now) }, { label: '群組今天', value: gtValue, tone: gtTone }], blocks: [
      
      { type: 'services', title: '程式', items: [
        
        
        ...Object.keys(SERVICES).map((id) => serviceItem(id, list, now)),
        
        { name: '全部停止，回桌面', note: '她、Discord、QQ、聲音、模型、記憶庫、外網通道、工作台都關掉，視窗也關掉', on: list.length > 0, button: { label: '全部停止', action: 'stop-all', tone: 'danger' } },
      ] },
      ...(vram ? [{ type: 'cards', title: '顯示卡', items: [{ label: '顯示卡記憶體', value: `${(vram.used / 1024).toFixed(1)}／${(vram.total / 1024).toFixed(1)} GB`, tone: vram.used / vram.total > 0.85 ? 'warn' : '', note: on(SERVICES.voice) || half(SERVICES.voice) ? '她的聲音的模型在裡面（約 7 GB），停掉聲音會放出來' : '她的聲音沒有佔用' }] }] : []),
      { type: 'cards', title: '她現在', items: [
        { label: '睡著還是醒著', value: state.value, tone: state.tone, note: state.note },
        { label: '心情', value: felt || missing, ...(fresh ? { note: (latest.channel === 'dm' ? '私訊' : '群聊') + ' · ' + (latest.src === 'self' ? '自述' : '估計') } : felt ? {} : { note: `${FEEL.fadeMs / 3600_000} 小時內沒有新的心情` }) },
        { label: '你最後傳話給她', value: ago(home.lastOwner, now), note: home.lastVia === 'qq' ? '從 QQ' : '從 Discord' },
        { label: '她上次自己醒來', value: ago(home.lastWake, now) },
        ...(home.rest && now < home.rest.until ? [{ label: '她在休息', value: `到 ${clockStamp(new Date(home.rest.until))}`, note: home.rest.forced ? '你在工作台設定的強制休息。你的私訊和原有鬧鐘照常。' : `她自己說要休息的：程式不叫醒她、群組的話不給她看，時間到叫醒她一次；你私訊她照樣會給她` }] : []),
        { label: '今天醒了幾次', value: `${today ? home.wakesToday ?? 0 : 0} 次`, note: `其中自己玩 ${today ? home.freeToday ?? 0 : 0}／${WAKE.freeDailyMax}` },
        { label: '群組今天給她看了', value: gtValue, tone: gtTone, note: gt.n >= gt.max ? `到上限了：之後只給叫到她的（@、回覆、叫名字），到 ${gt.calledMax} 輪為止；你叫她不受限。半夜 0 點重算，「群組」頁可以現在歸零；上限在「調整」頁改` :`每輪問一次模型；到 ${gt.max} 輪之後只給叫到她的，到 ${gt.calledMax} 輪為止` },
        { label: '潛意識今天看了', value: `${home.subDay === dayKey(new Date(now)) ? home.subCount ?? 0 : 0}／${setting('subDailyMax')} 次` },
      ] },
      { type: 'table', title: '她排的鬧鐘', head: ['編號', '什麼時候', '重複', '她留的話'], empty: '她現在沒有排。',
        rows: [...(home.alarms ?? [])].sort((a, b) => a.at - b.at).map((a) => [`#${a.id}`, clockStamp(new Date(a.at)), a.every ? `每 ${a.every} 小時` : '只一次', a.note ?? ''])
          .concat((home.pending ?? []).map((p) => [`#${p.id}`, `${clockStamp(new Date(p.rang))} 響過`, '等她決定', p.note ?? ''])) },
      ...restControls(ctx, home),
      
      
      { type: 'table', title: '她的計畫本（她自己寫的，只能看）', head: ['編號', '想做什麼', '狀態', '打算幾點', '記下／最後進度'], empty: `她的計畫本現在是空的（做完、不做了、沒排時間又 ${PLAN.staleMs / 3600_000} 小時沒動的都不算）。`,
        rows: readPlan(ctx.homeDir ? path.join(ctx.homeDir, 'live', 'plan.json') : '', now).map((it) => { const n = it.notes?.at(-1); const hm = (t) => clockStamp(new Date(t)).slice(5, 16); return [`#${it.id}`, it.text, STATUS[it.status] ?? it.status, it.when ? `${hm(it.when)}${now > it.when ? '（過了）' : ''}` : '沒排時間', n?.text ? `${hm(n.at)} ${n.text}` : `${hm(it.at)} 記下`]; }) },
      { type: 'text', title: '小弟最後做的事', text: lastHelper ? `${ago(lastHelper.at, now)}・她交代：${lastHelper.what}\n交回來：${lastHelper.got}` : '新腦上線後她還沒派過小弟。' },
      { type: 'text', title: '她自己定的（只能看，要改先問她）', text: `自己玩一天最多 ${WAKE.freeDailyMax} 次、隔 ${WAKE.freeGapMs / 60_000} 分鐘，${WAKE.freeQuietHours[0]} 點到 ${WAKE.freeQuietHours[1]} 點不叫。\n你聊完走開 ${WAKE.ownerQuietMs / 60_000} 分鐘她醒一次。她排的鬧鐘一天最多叫 ${WAKE.alarmDailyMax} 次。` },
      { type: 'feeling', title: '心情曲線', wide: true, version, rows: fresh ? [latest] : [], last: last && { at:last.at, channel:last.channel, scale:last.scale, src:last.src }, now: Math.max(last?.at ?? 0, Math.floor(now / 60000) * 60000) },
    ] };
  },
};
