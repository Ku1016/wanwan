



import fs from 'node:fs';
import { discussion } from './discussion.js';

export const LEARNED_FILE = 'D:\\wanwan\\amongus\\models\\values-v1.json';

export const SCREEN = { x: 5.3, y: 3 };
const CRITICAL = /Reactor|Oxy|Seismic|Charles/; 
export const HEADS = ['kill', 'report', 'vent', 'sabotage', 'shift', 'vanish', 'together', 'leave', 'approach'];

export const MOVES = ['together', 'leave', 'approach'];
export const LABELS = { kill: '殺人', report: '報告', vent: '鑽通風口', sabotage: '打開破壞地圖', shift: '變身', vanish: '隱形', together: '跟旁邊的人一起走', leave: '離開旁邊的人', approach: '走向看得到的人' };
const CLOSE = 2.5, FAR = 4; 


export function loadLearned(file = LEARNED_FILE) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    return m?.heads && Array.isArray(m.features) ? m : null;
  } catch {
    return null;
  }
}





export function learnedFeatures(s, t = {}, heads = ['kill', 'report', 'vent']) {
  const me = s?.me?.pos;
  const seen = (s?.players ?? []).filter((p) => p.visible && p.pos && me && Math.abs(p.pos[0] - me[0]) <= SCREEN.x && Math.abs(p.pos[1] - me[1]) <= SCREEN.y);
  const n = Math.min(seen.length, 5);
  const hud = s?.hud ?? {};
  const impostor = s?.me?.impostor === true && s?.me?.dead !== true;
  const role = s?.me?.role;
  const walking = s?.me?.dead !== true && !s?.impostor?.inVent && !s?.meeting;
  const nearest = Math.min(6, ...seen.map((p) => p.dist ?? 6));
  const all = {
    kill: impostor && hud.kill === true && (s.impostor?.killCooldown ?? 1) <= 0,
    report: hud.report === true,
    vent: impostor && hud.vent === true && !s.impostor?.inVent,
    sabotage: impostor && !s.impostor?.inVent && !s.meeting, 
    shift: impostor && role === 'Shapeshifter' && hud.ability === true,
    vanish: impostor && role === 'Phantom' && hud.ability === true,
    together: walking && n > 0 && nearest <= CLOSE,
    leave: walking && n > 0 && nearest <= CLOSE,
    approach: walking && n > 0 && nearest > FAR,
  };
  const base = {
    impostor: +impostor, alone: +(n === 0), one: +(n === 1), seen: n,
    near: nearest,
    alert: +(s?.tasks ?? []).some((x) => x.emergency && !x.done && CRITICAL.test(x.type)),
    since_kill: Math.min(60, t.sinceKill ?? 60), since_meeting: Math.min(60, t.sinceMeeting ?? 60),
    since_sabotage: Math.min(60, t.sinceSabotage ?? 60),
    vent_on: +all.vent, report_on: +all.report, kill_on: +all.kill,
    
    my_speed: Math.min(6, t.mySpeed ?? 0), other_speed: Math.min(6, t.otherSpeed ?? 0), same_way: t.sameWay ?? 0,
    closing: Math.max(-6, Math.min(6, t.closing ?? 0)), hallway: +(s?.me?.room === 'Hallway'),
  };
  const on = Object.fromEntries(heads.map((h) => [h, all[h]]));
  return { on, ...Object.fromEntries(heads.map((h) => [h, { ...base, on_sec: Math.min(5, t[`${h}OnSec`] ?? 0) }])) };
}


export function learnedValues(model, s, t) {
  const f = learnedFeatures(s, t, HEADS);
  const one = (h) => {
    const m = model?.heads?.[h];
    if (!m) return null;
    if (!f.on[h]) return 0;
    const z = model.features.reduce((acc, name, i) => acc + ((f[h][name] - m.mean[i]) / (m.std[i] || 1)) * m.w[i], m.b);
    return 1 / (1 + Math.exp(-z));
  };
  return { ...Object.fromEntries(HEADS.map((h) => [h, one(h)])), on: f.on };
}



export function roomsText(model, s, zh = (x) => x) {
  const room = s?.me?.room;
  const imp = s?.me?.impostor === true;
  const table = room ? model?.rooms?.[imp ? 'impostor' : 'crew']?.[room] : null;
  const total = Object.values(table ?? {}).reduce((a, n) => a + n, 0);
  if (total < 8) return '';
  const top = Object.entries(table).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([to, n]) => `${zh(to)} ${Math.round((n / total) * 100)}%`);
  return `從 YouTube 真人實況學的：真人當${imp ? '內鬼' : '船員'}時，從${zh(room)}接著常去${top.join('、')}（看過 ${total} 次）。`;
}



export function habitText(model, s, t = {}) {
  const h = model?.habits;
  const pct = (k) => (h?.[k]?.[1] >= 200 ? Math.round((h[k][0] / h[k][1]) * 100) : null); 
  const imp = s?.me?.impostor === true;
  const alert = (s?.tasks ?? []).some((x) => x.emergency && !x.done && CRITICAL.test(x.type));
  const cases = [
    [imp && (t.sinceKill ?? 99) <= 10, '當內鬼殺完人 10 秒內', 'after_kill'],
    [alert, '紅色警報時', 'alert'],
    [(t.sinceMeeting ?? 99) <= 15, '開完會 15 秒內', 'after_meeting'],
    [true, imp ? '當內鬼' : '當船員', imp ? 'impostor' : 'crew'],
  ];
  const hit = cases.find(([when, , k]) => when && pct(k) != null);
  return hit ? `YouTube 真人實況裡，真人${hit[1]}走路時，${pct(hit[2])}% 的時間身邊 2.5 格內有人。` : '';
}




export function abilityText(model, s) {
  const role = s?.me?.role;
  const d = role === 'Scientist' ? model?.abilities?.scientist : role === 'Engineer' ? model?.abilities?.engineer : null;
  if (!d || d.frames < 5 * 60 * 5) return '';
  const min = d.frames / 5 / 60;
  const every = d.uses ? `，大約每 ${(min / d.uses).toFixed(1)} 分鐘一次` : '';
  return role === 'Scientist'
    ? `YouTube 真人實況裡，真人當科學家的 ${Math.round(min)} 分鐘裡打開生命徵象 ${d.uses} 次${every}${d.uses ? `，每次看 ${(d.look / 5 / d.uses).toFixed(1)} 秒左右` : ''}。`
    : `YouTube 真人實況裡，真人當工程師的 ${Math.round(min)} 分鐘裡鑽了 ${d.uses} 次通風口${every}。`;
}












export function meetingText(model, s) {
  const imp = s?.me?.impostor === true;
  const side = model?.meetings?.[imp ? 'impostor' : 'crew'];
  const n = (k) => side?.[k] ?? 0;
  const total = n('impostor') + n('innocent') + n('ejected') + n('skipped') + n('tie');
  if (total < 20) return '';
  const out = n('impostor') + n('innocent');
  const hidden = n('ejected') ? `、${n('ejected')} 場投出了人但房間沒公布是不是內鬼` : '';
  const mid = (xs) => (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2); 
  const d = [...(side?.vote_delays ?? [])].sort((a, b) => a - b);
  const w = [...(side?.with_me ?? [])].sort((a, b) => a - b);
  const known = n('my_skip') + n('my_none') + n('my_pick');
  const callers = [['body', '報屍體開的', '報屍體的人'], ['button', '按緊急按鈕開的', '按緊急按鈕的人']]
    .filter(([k]) => n(`called_${k}`) >= 10)
    .map(([k, how, who]) => `別人${how} ${n(`called_${k}`)} 場裡，他投給${who} ${n(`voted_caller_${k}`)} 場`);
  
  const rate = (skip, all, label) => (side?.[skip] != null && n(all) >= 10 ? `${label} ${Math.round((n(skip) / n(all)) * 100)}%（${n(all)} 場）` : '');
  const skips = [
    rate('skip_alive_11', 'alive_11', '活著 11 人以上時'), rate('skip_alive_8', 'alive_8', '8～10 人'),
    rate('skip_alive_6', 'alive_6', '6～7 人'), rate('skip_alive_5', 'alive_5', '5 人以下'),
    rate('skip_body', 'called_body', '別人報屍體開的'), rate('skip_button', 'called_button', '別人按緊急按鈕開的'),
    rate('skip_self', 'called_self', '他自己開的'),
  ].filter(Boolean);
  return `YouTube 真人實況裡，真人當${imp ? '內鬼' : '船員'}的那幾局 ${total} 場會議：${n('impostor')} 場投出了內鬼、${n('innocent')} 場投出了不是內鬼的人${hidden}、`
    + `${n('skipped') + n('tie')} 場沒人被投出去（大家跳過 ${n('skipped')} 場、平手 ${n('tie')} 場）`
    + `${out ? `；${hidden ? '公布了身分的那幾場，' : ''}被投出去的人裡 ${Math.round((n('impostor') / out) * 100)}% 真的是內鬼` : ''}。`
    + (d.length >= 10 ? `他自己通常在投票開始後 ${Math.round(mid(d))} 秒才投（看得到的 ${d.length} 場，最快 ${Math.round(d[0])} 秒、最慢 ${Math.round(d[d.length - 1])} 秒）。` : '')
    + (known >= 20 ? `看得到他投給誰的 ${known} 場裡，他跳過 ${n('my_skip')} 場${n('my_none') ? `、時間到了還沒投 ${n('my_none')} 場` : ''}、投了人 ${n('my_pick')} 場`
      + (n('pick_seen') >= 10 ? `；投了人又看得到結算的 ${n('pick_seen')} 場裡，他投的那個人被投出去 ${n('pick_out')} 場`
        + `（其中 ${n('pick_out_imp')} 場那個人真的是內鬼），他投的那個人通常另外還拿到 ${Math.round(mid(w))} 票` : '') + '。' : '')
    + (callers.length ? `${callers.join('；')}。` : '')
    + (skips.length ? `他跳過的比例：${skips.join('、')}。` : '')
    + (n('chat_pick') >= 10 ? `看得到聊天、他投了人的 ${n('chat_pick')} 場裡，他投的那個人被別人在聊天指控過 ${n('pick_accused')} 場`
      + `（同一場隨便挑一個活人，平均只有 ${Math.round((n('accused_share') / n('chat_pick')) * 100)}% 被指控過），其中是被指控最多的 ${n('pick_top_accused')} 場；`
      + `被別人幫忙說話過的 ${n('pick_defended')} 場；他自己在聊天指控過那個人的 ${n('pick_self_accused')} 場。` : '')
    + (n('chat_skip') >= 10 ? `看得到聊天、他跳過的 ${n('chat_skip')} 場裡，有人被別人指控 2 次以上的 ${n('skip_accused')} 場。` : '');
}








const CHAT_CASES = [['acc2', '被別人指控 2 次以上的'], ['acc1', '被指控 1 次的'], ['acc0', '沒被指控的'], ['role', '被說是內鬼職業（viper、phantom、變身）的'],
  ['def', '有人幫忙說話的'], ['acc_me', '在聊天指控過他的'], ['def_me', '幫他說過話的'], ['spoke', '這場講過話的'], ['silent', '沒講話的'],
  ['claim', '說了自己是什麼職業的'], ['place', '講了地點的']];


const SIGHT_CASES = [['seen', '這一輪他看到過的'], ['unseen', '沒看到過的'], ['victim', '跟這一輪死掉的人一起出現過的'],
  ['victim_last', '死掉的人最後一次被他看到時在旁邊的'], ['body', '他自己報屍體時就在畫面上的']];
export function suspectText(model, s) {
  const imp = s?.me?.impostor === true;
  const side = model?.meetings?.[imp ? 'impostor' : 'crew'];
  const n = (k) => side?.[k] ?? 0;
  const pct = (a, b) => Math.round((a / b) * 100);
  const rates = (pre, cases) => cases.filter(([k]) => n(`${pre}_${k}`) >= 20)
    .map(([k, label]) => `${label} ${pct(n(`${pre}_${k}_v`), n(`${pre}_${k}`))}%（${n(`${pre}_${k}`)} 筆）`).join('、');
  const both = n('order_me_first') + n('order_others_first') + n('order_only_me') + n('order_only_others');
  const out = [
    n('said_acc') >= 10 ? `他在聊天指控人 ${n('said_acc')} 次，其中 ${n('said_first')} 次是他第一個講那個人（之後別人也跟著指控的 ${n('said_followed')} 次），`
      + `其餘 ${n('said_acc') - n('said_first')} 次是別人先講他才跟。` : '',
    n('order_seen') >= 10 ? `看得到聊天、他投了人的 ${n('order_seen')} 場裡，他投的那個人：只有他在聊天指控 ${n('order_only_me')} 場、他先講別人後來也指控 ${n('order_me_first')} 場、`
      + `別人先指控他才跟著講 ${n('order_others_first')} 場、只有別人指控（他沒講就投）${n('order_only_others')} 場、沒有人在聊天指控過 ${n('order_seen') - both} 場。` : '',
    n('cand_all') >= 100 ? `把每場每個活著的人各算一筆（看得到聊天的 ${n('cand_all')} 筆），他投了其中 ${pct(n('cand_all_v'), n('cand_all'))}%；照聊天分：${rates('cand', CHAT_CASES)}。` : '',
    n('see_all') >= 100 ? `照這一輪他親眼看到的分（${n('see_all')} 筆，他投了其中 ${pct(n('see_all_v'), n('see_all'))}%）：`
      + `${rates('see', SIGHT_CASES)}。` : '',
  ].filter(Boolean);
  return out.length ? `YouTube 真人實況裡，真人當${imp ? '內鬼' : '船員'}時懷疑誰：${out.join('')}` : '';
}







export function suspectNow(model, s, seen = new Set()) {
  const m = s?.meetingInfo;
  const side = model?.suspect?.[s?.me?.impostor === true ? 'impostor' : 'crew'];
  const alive = (m?.players ?? []).filter((p) => !p.dead);
  const me = alive.findIndex((p) => p.me);
  if (!side || me < 0 || alive.length < 2) return null;
  const lines = discussion(s, m.chat);
  const claims = lines.filter(l => l.kind);
  const people = alive.flatMap((p, k) => {
    if (k === me) return [];
    const accused = new Set(claims.filter(l => l.kind === '指控' && l.target === p).map(l => l.by)).size;
    const has = { acc1: accused === 1, acc2: accused >= 2, spoke: lines.some(l => l.by === p),
      def: claims.some(l => l.kind === '作證' && l.target === p), caller: p.name === m.caller, seen: seen.has(p.name),
      acc_me: claims.some(l => l.by === p && l.kind === '指控' && l.target === alive[me]) };
    return [{ name: p.name, accused, has, score: side.cand.reduce((z, f, i) => z + (has[f] ? side.w[i] : 0), 0) }];
  });
  const z = { crowd: people.length / 10, button: m.body ? 0 : 1, my_call: alive[me].name === m.caller ? 1 : 0 };
  const skip = side.skip.reduce((sum, f, i) => sum + (z[f] ?? 0) * side.u[i + 1], side.u[0]);
  const top = Math.max(skip, ...people.map((p) => p.score));
  const total = Math.exp(skip - top) + people.reduce((sum, p) => sum + Math.exp(p.score - top), 0);
  return { people: people.map(({ score, ...p }) => ({ ...p, p: Math.exp(score - top) / total })), skip: Math.exp(skip - top) / total,
    chat: { lines: lines.length, accused: claims.filter(l => l.kind === '指控').length, defended: claims.filter(l => l.kind === '作證').length } };
}




export function suspectNowText(model, s, seen, team = new Set()) {
  const v = suspectNow(model, s, seen);
  if (!v) return '';
  const imp = s?.me?.impostor === true;
  const pct = (x) => (x < 0.005 ? '不到 1%' : `${Math.round(x * 100)}%`);
  const after = (word, x) => `${word}${x < 0.005 ? '' : ' '}${pct(x)}`; 
  const why = (p) => [p.accused ? `被別人指控 ${p.accused} 次` : '', p.has.acc_me ? '指控過你' : '', p.has.def ? '有人幫他說話' : '', p.has.caller ? '開會的人' : '',
    p.has.spoke ? '講過話' : '沒講話', p.has.seen ? '這一輪你看到過' : ''].filter(Boolean).join('、');
  const groups = new Map();
  for (const p of v.people.filter((x) => !team.has(x.name))) groups.set(why(p), [...(groups.get(why(p)) ?? []), p]);
  const list = [...groups].sort((a, b) => b[1][0].p - a[1][0].p).map(([reason, ps]) => `${ps.map((p) => p.name).join('、')} ${ps.length > 1 ? after('各', ps[0].p) : pct(ps[0].p)}（${reason}）`);
  const exam = model.suspect[imp ? 'impostor' : 'crew'].exam;
  const hidden = v.people.filter((x) => team.has(x.name)).map((x) => x.name);
  return `從 YouTube 真人實況學的：真人當${imp ? '內鬼' : '船員'}碰到現在這種局面，會投每個人的機率（照聊天裡別人的指控、誰講過話、誰開的會、這一輪看到誰算的）——`
    + `${list.join('；')}；${after('跳過', v.skip)}。`
    + `聊天室 ${v.chat.lines} 句裡，照字認出指控 ${v.chat.accused} 次、幫人說話 ${v.chat.defended} 次。`
    + (hidden.length ? `內鬼隊友 ${hidden.join('、')} 沒列（影片裡分不出真人的隊友是誰）。` : '')
    + (exam?.top1 != null && exam?.random != null ? `這樣算，拿沒看過的影片考，他投的人機率排第一的有 ${Math.round(exam.top1 * 100)}%（亂猜 ${Math.round(exam.random * 100)}%）。` : '');
}






export function toolText(model, s) {
  const imp = s?.me?.impostor === true;
  const t = model?.tools?.[imp ? 'impostor' : 'crew'];
  const mid = (xs) => { const a = [...xs].sort((x, y) => x - y); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
  const who = `YouTube 真人實況裡，真人當${imp ? '內鬼' : '船員'}`;
  const out = [];
  if (s?.me?.room === 'Security' && t?.cams?.frames >= 10 * 60 * 5) {
    const min = t.cams.frames / 5 / 60;
    out.push(t.cams.uses ? `${who}活著的 ${Math.round(min)} 分鐘裡看了 ${t.cams.uses} 次監控（大約每 ${Math.round(min / t.cams.uses)} 分鐘一次），一次通常 ${Math.round(mid(t.cams.secs))} 秒。`
      : `${who}活著的 ${Math.round(min)} 分鐘裡沒看過監控。`);
  }
  if (s?.me?.role === 'Detective' && t?.notes?.uses >= 5) out.push(`${who}、是偵探的那幾局打開偵探筆記 ${t.notes.uses} 次，一次通常 ${Math.round(mid(t.notes.secs))} 秒。`);
  return out.join('\n');
}




export function reportText(model, s) {
  const imp = s?.me?.impostor === true;
  const d = model?.reports?.[imp ? 'impostor' : 'crew'];
  if (!d || d.times < 10) return '';
  const secs = [...(d.secs ?? [])].sort((a, b) => a - b);
  const mid = secs.length % 2 ? secs[(secs.length - 1) / 2] : (secs[secs.length / 2 - 1] + secs[secs.length / 2]) / 2;
  return `YouTube 真人實況裡，真人當${imp ? '內鬼' : '船員'}時，報告鍵亮起來（屍體在旁邊）的 ${d.times} 次裡，他自己報了 ${d.self} 次`
    + `${secs.length ? `（通常亮了 ${mid.toFixed(1)} 秒就按）` : ''}、別人先報了 ${d.other} 次、走開沒報 ${d.left} 次。`;
}




export function taskText(model, s) {
  const imp = s?.me?.impostor === true;
  const t = model?.tasks, e = model?.emergency?.[imp ? 'impostor' : 'crew'];
  const parts = [];
  if (!imp && t?.frames >= 10 * 60 * 5 && t.opened && t.median != null) {
    parts.push(`一分鐘大約打開 ${(t.opened / (t.frames / 5 / 60)).toFixed(1)} 次任務畫面、一次通常 ${Math.round(t.median)} 秒（做任務的時間佔 ${Math.round(t.share * 100)}%）`);
  }
  if (e?.frames >= 10 * 60 * 5) {
    const min = e.frames / 5 / 60, meetings = e.button + e.body;
    parts.push(`${e.presses ? `活著的時間大約每 ${Math.round(min / e.presses)} 分鐘自己按一次緊急按鈕` : `活著的 ${Math.round(min)} 分鐘裡沒自己按過緊急按鈕`}`
      + `${meetings ? `（那幾局的會議 ${Math.round((e.button / meetings) * 100)}% 是按緊急按鈕開的，其他是報屍體）` : ''}`);
  }
  return parts.length ? `YouTube 真人實況裡，真人當${imp ? '內鬼' : '船員'}時${parts.join('；')}。` : '';
}




export function killWaitText(model) {
  const rate = model?.heads?.kill?.rate;
  if (rate == null) return '';
  const n = Object.values(model.presses ?? {}).reduce((sum, p) => sum + (p?.kill ?? 0), 0);
  
  
  const w = model.kill_watch, sec = (x) => (x < 10 ? String(Math.round(x * 10) / 10) : String(Math.round(x)));
  const watch = w?.on ? `殺人之前，被殺的人連著在畫面上的時間中位數 ${sec(w.on[1])} 秒（一半在 ${sec(w.on[0])}～${sec(w.on[2])} 秒之間）`
    + `${w.quick_sec ? `，一出現 ${w.quick_sec} 秒內就殺的占 ${Math.round(w.quick * 100)}%` : ''}（認得出被殺的人的 ${w.n} 次）。` : '';
  return `YouTube 真人實況裡，真人當內鬼時殺人鍵亮著（有人在殺人範圍裡、冷卻好了）的那些時刻，接下來 1 秒內就按下去的占 ${Math.round(rate * 100)}%${n ? `（影片裡一共殺了 ${n} 次）` : ''}。${watch}`;
}




export function afterKillText(model) {
  const a = model?.after_kill;
  if (!a?.kills) return '';
  const pct = (x) => `${Math.round(x * 100)}%`;
  const vent = a.vent_secs ? `（鑽進去的在裡面待的時間中位數 ${a.vent_secs[1]} 秒，一半在 ${a.vent_secs[0]}～${a.vent_secs[2]} 秒之間）` : '';
  const every = [a.sab_every_min ? `活著當內鬼時大約每 ${a.sab_every_min} 分鐘打開一次破壞地圖` : '', a.shift_every_min ? `當變形者時大約每 ${a.shift_every_min} 分鐘變一次` : ''].filter(Boolean).join('，');
  return `YouTube 真人實況裡，真人當內鬼殺完人：10 秒內鑽通風口的占 ${pct(a.vent10)}${vent}，60 秒內打開破壞地圖（破壞或關門）的占 ${pct(a.sab60)}（一共 ${a.kills} 次殺人）。${every ? `${every}。` : ''}`;
}



export function walkAwayText(model) {
  const w = model?.walk_away;
  if (!w?.n) return '';
  const secs = w.walk_secs ? `（走開的中位數是殺完 ${w.walk_secs[1]} 秒，一半在 ${w.walk_secs[0]}～${w.walk_secs[2]} 秒之間）` : '';
  return `YouTube 真人實況裡，真人當內鬼殺完人：5 秒內走開（離屍體 3 格以上）的占 ${Math.round(w.walk5 * 100)}%${secs}，10 秒後還站在屍體 3 格內的占 ${Math.round(w.stay10 * 100)}%（看得出位置的 ${w.n} 次）。`;
}



export function ventStayText(model) {
  const v = model?.vent_stay;
  if (!v?.n || !v.secs) return '';
  const moved = v.moved != null ? `；看得出從哪出來的 ${v.moved_n} 次裡，移到連著的通風口、從別的房間出來的占 ${Math.round(v.moved * 100)}%` : '';
  return `YouTube 真人實況裡，真人當內鬼鑽進通風口，在裡面待的時間中位數 ${v.secs[1]} 秒（一半在 ${v.secs[0]}～${v.secs[2]} 秒之間，超過 10 秒的占 ${Math.round(v.over10 * 100)}%，最久 ${v.max} 秒；一共 ${v.n} 次）${moved}。`;
}

export function learnedText(v) {
  const pick = (hs) => hs.filter((h) => v?.on?.[h] && v[h] != null).map((h) => `${LABELS[h]} ${Math.round(v[h] * 100)}%`);
  const press = pick(HEADS.filter((h) => !MOVES.includes(h))), move = pick(MOVES);
  return [
    press.length ? `從 YouTube 真人實況學的：真人在這種局面下，接下來 1 秒內按下去的機率——${press.join('、')}。` : '',
    move.length ? `從 YouTube 真人實況學的：真人在這種局面下，接下來 5 秒${move.join('、')}。` : '',
  ].filter(Boolean).join('\n');
}
