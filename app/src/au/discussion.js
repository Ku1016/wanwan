
import { colorOf } from './chat.js';

const colors = { red: '紅红', blue: '藍蓝', green: '綠绿', pink: '粉', orange: '橘橙', yellow: '黃黄', black: '黑', white: '白', purple: '紫', brown: '棕褐', cyan: '青', gray: '灰' };


export function chatLine(text) {
  return String(text ?? '').replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
}


export function speaker(name) {
  const who = chatLine(name).replace(/[：:]/g, '·').replace(/[（(]叫你[）)]/g, '');
  return /^(星夢|星梦|你|主人)$/.test(who) ? who + '（遊戲名，身分未核對）' : who;
}


export function discussion(s, chat = []) {
  const people = s?.meetingInfo?.players ?? [];
  const aliases = new Map();
  for (const p of people) {
    const info = p.me ? s.me : s.players?.find(x => p.id != null && x.id != null ? x.id === p.id : x.name === p.name);
    const color = colorOf(info ?? p);
    for (const a of [p.name, color, ...colors[color] ?? '', ...p.me ? ['晚晚', '汀晚'] : []]) {
      if (!a) continue;
      const key = a.toLowerCase();
      aliases.set(key, aliases.has(key) && aliases.get(key) !== p ? null : p);
    }
  }
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length)
    .map(a => a.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'));
  if (!names.length) return [];
  const pattern = new RegExp('(?<![a-z0-9_])(' + names.join('|') + ')(?![a-z0-9_])', 'gu');
  return chat.map((line, i) => {
    const by = people.filter(p => line.playerId != null && p.id != null ? p.id === line.playerId : p.name === line.who);
    if (by.length !== 1 || by[0].me || by[0].dead || line.dead) return {};
    const row = { i, by: by[0], called: false };
    const text = chatLine(line.text).toLowerCase();
    const matches = [...text.matchAll(pattern)];
    const first = matches[0], target = aliases.get(first?.[0]);
    if (!target || target.dead || target === by[0]) return row;
    const left = text.slice(0, first.index).trim();
    const right = text.slice(first.index + first[0].length).replace(/^色/, '').trim();
    const called = !!target.me && /^(?:@|欸|喂|hey|hi)?$/.test(left) &&
      /^(?:$|[，,！!？?]|你|妳|請問|请问|在哪|在[嗎吗]|在[幹干]嘛|有看到|怎[麼么]|[為为]什[麼么]|投[誰谁]|where\b|why\b|did you\b|wya\b)/.test(right);
    row.called = called;
    if (matches.length !== 1 || /[?？嗎吗麼么誰谁]|聽說|听说|說|说|還是|还是|\b(?:said|says|who|why|where|or)\b/.test(text)) return row;
    const claim = (left + ' # ' + right).trim().replace(/[!！。.,，]+$/, '');
    let kind;
    if (/^(?:(?:我覺得 |我觉得 |我懷疑 |我怀疑 |我看到 |i saw |i think )?# (?:很?可疑|是?內鬼|是?内鬼|殺人了?|杀人了?|鑽洞了?|(?:is )?(?:sus|imp|impost[oe]r|vent|vented|killed|lying))|(?:投|我投|懷疑|怀疑|是|vote|sus|it'?s) #)$/.test(claim)) kind = '指控';
    if (/^(?:# (?:安全|是好人|不是內鬼|不是内鬼|(?:is )?(?:safe|clear|innocent))|(?:我保|保|i vouch for) #)$/.test(claim)) kind = '作證';
    return kind ? { ...row, target, kind } : row;
  });
}
