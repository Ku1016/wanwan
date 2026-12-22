
import fs from 'node:fs';
import path from 'node:path';
import { isOn, waysOf } from '../../dsh-bridge/lib/settings.js';

const maps = ['Skeld', 'MiraHq', 'Polus', 'Airship'];
const results = { win: '勝', loss: '敗', crew: '船員出局', imp: '內鬼出局', tie: '平票', skip: '無人出局', unknown: '陣營未公開' };
const kinds = { report: '報屍體', button: '緊急會議', game: '整局' };
const sides = { crew: '船員', imp: '內鬼' };


function context(s, meeting, brain) {
  if (s?.freeplay !== false || !maps.includes(s.map) || typeof s.me?.impostor !== 'boolean') return null;
  return { brain, map: s.map, side: s.me.impostor ? 'imp' : 'crew', kind: !meeting ? 'game' : meeting.body ? 'report' : 'button' };
}


function parse(line) {
  try {
    const { brain, map, side, kind, result, voted } = JSON.parse(line);
    if (['Gemini', 'Claude', 'DeepSeek', 'GPT'].includes(brain) && maps.includes(map) && Object.hasOwn(sides, side)
        && Object.hasOwn(kinds, kind) && Object.hasOwn(results, result) && typeof voted === 'boolean'
        && (kind === 'game') === ['win', 'loss'].includes(result)) return { brain, map, side, kind, result, voted };
  } catch { /* 公開版省略內部註記 */ }
  return null;
}


export function outcomes(dir, warn = () => {}) {
  const file = path.join(dir, 'au-games.jsonl'), switches = path.join(dir, 'switches.json');
  const enabled = () => isOn('mech:auRsi', switches);
  const brain = () => waysOf(switches);
  
  function read() {
    if (!enabled() || !fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-300).map(parse).filter(Boolean);
  }
  
  function recent(s, meeting) {
    const key = context(s, meeting, brain());
    if (!key || !enabled()) return [];
    try {
      return read().filter(row => Object.keys(key).every(k => row[k] === key[k])).slice(-3);
    } catch { warn('暫時讀不到 Among Us 對局結果'); return []; }
  }
  
  function recall(s, meeting) {
    const rows = recent(s, meeting);
    if (!rows.length) return '';
    const r = rows[0];
    return `你以前在 ${r.map} 當${sides[r.side]}（${kinds[r.kind]}，最近 ${rows.length} 次，由舊到新）／${rows.map(x => results[x.result]).join('、')}。只記結果，無法判定原因。`;
  }
  
  function save(s, meeting, event, initialBrain) {
    const key = context(s, meeting, brain());
    if (!key || !enabled() || initialBrain !== key.brain) return;
    let result;
    if (meeting) {
      if (event.phase !== 'exile' || typeof event.tie !== 'boolean') return;
      if (event.tie) result = 'tie';
      else if (event.exiled === null) result = 'skip';
      else if (event.exiled) result = event.confirm === true && typeof event.impostor === 'boolean' ? (event.impostor ? 'imp' : 'crew') : 'unknown';
      else return;
    } else {
      if (!['crew', 'imp'].includes(event.winner)) return;
      result = event.winner === key.side ? 'win' : 'loss';
    }
    try {
      const rows = [...read().slice(-299), { ...key, result, voted: meeting?.voted === true }];
      fs.writeFileSync(file + '.tmp', rows.map(x => JSON.stringify(x)).join('\n') + '\n', { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    } catch { warn('這次的 Among Us 結果未存檔'); }
  }
  return { read, recent, save, recall, enabled, brain };
}


export function outcomeBlocks(dir) {
  const store = outcomes(dir);
  if (!store.enabled()) return [{ type: 'text', text: '對局回顧已關閉，停止收集、統計及回顧。' }];
  let rows;
  try { rows = store.read(); } catch { return [{ type: 'text', text: '暫時讀不到對局紀錄。' }]; }
  const summary = { type: 'text', text: `對局回顧 · ${rows.filter(x => x.kind === 'game').length} 局結算，${rows.filter(x => x.kind !== 'game').length} 場會議。只計遊戲公布的結果，未見已投不等於棄票。最新 300 筆，無法從輸贏推斷哪種打法有效。可在她的機制關閉。` };
  const groups = new Map();
  for (const x of rows) {
    const key = [x.brain, x.map, sides[x.side], kinds[x.kind]];
    const group = groups.get(key.join('/')) ?? { key, count: 0, voted: 0, results: new Map() };
    group.count++;
    if (x.voted) group.voted++;
    group.results.set(x.result, (group.results.get(x.result) ?? 0) + 1);
    groups.set(key.join('/'), group);
  }
  if (!groups.size) return [summary];
  return [summary, { type: 'table', title: '相同局面', head: ['大腦', '地圖', '陣營', '局面', '樣本', '確認已投', '公開結果'],
    rows: [...groups.values()].map(g => [...g.key, String(g.count), g.key[3] === kinds.game ? '—' : String(g.voted), [...g.results].map(([r, n]) => results[r] + ' ' + n).join('、')]) }];
}
