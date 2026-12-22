





export const WEIGHTS = {
  suspect: { sawKill: 100, sawVent: 80, nearBody: 40, lastWithVictim: 30, followsMe: 15, accused: 10, sawVisualTask: -40, withMeMinute: -5 },
  suspectCaps: { followsMe: 30, withMeMinute: 20, accused: 30 },
  
  fear: { alone: 25, lightsOff: 30, recentDeath: 25, aloneWithSuspect: 40, witnessedKiller: 40, stuckWith: 25, company: -30 },
  impulse: { quietPerMinute: 20, quietMax: 40, accusedMe: 30, suspectInSight: 30 },
  
  
  kill: { pressurePer30s: 10, pressureMax: 40, targetAlone: 20, noWitness: 20, close: 10, closeDist: 3, accusedMe: 20, witness: -40, cooldownCap: 20 },
  
  
  exposed: { justKilled: 30, justKilledSec: 30, seenAfterKill: 30, accused: 30, seenVenting: 40, seenVentingSec: 60, nearBody: 30 },
  bored: { taskPerMinute: 10, taskMax: 60 }, 
  suspectHigh: 60, 
  recentDeathSec: 60,
  aloneFullSec: 90, aloneEndSec: 300, 
  accusedSec: 120,
  stuckSec: 120, 
  longSinceKillSec: 60,
  urgentFear: 80, 
};

const SUSPECT_WHY = {
  sawKill: '你看到他殺人', sawVent: '你看到他鑽通風口', nearBody: '屍體被發現時他在旁邊', lastWithVictim: '死者最後是跟他在一起',
  followsMe: '他一直跟著你', accused: '開會時有人指控他', sawVisualTask: '你看到他做有動畫的任務', withMeMinute: '你們同行了一陣子都沒事',
};

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));


function total(parts) {
  const hit = parts.filter(([n]) => n);
  return { v: clamp(hit.reduce((s, [n]) => s + n, 0)), why: hit.map(([, w]) => w) };
}



export function createValues({ weights = WEIGHTS, now = () => Date.now() } = {}) {
  const W = weights;
  const evidence = new Map(), accusers = new Set(), stuck = new Map();
  let lastEvent = now(), accusedMeAt, taskSince, seenVentingAt, inMeeting = false, accusedHere = false;

  
  function record(who) {
    if (!evidence.has(who)) evidence.set(who, { counts: new Map(), adjustment: 0, reason: '' });
    return evidence.get(who);
  }

  
  function scores(e) {
    const parts = [];
    for (const [kind, count] of e.counts) {
      if (e.counts.has('sawKill') && kind !== 'sawKill') continue;
      const raw = W.suspect[kind] * count;
      const cap = kind === 'sawKill' ? 100 : W.suspectCaps?.[kind] ?? Infinity;
      parts.push([Math.sign(raw) * Math.min(Math.abs(raw), cap), SUSPECT_WHY[kind] + (count > 1 ? `（${count} 次）` : '')]);
    }
    const raw = parts.reduce((sum, [points]) => sum + points, 0);
    if (clamp(raw) !== raw) parts.push([clamp(raw) - raw, raw > 100 ? '自動分數上限' : '自動分數下限']);
    if (e.adjustment) parts.push([e.adjustment, e.reason]);
    return parts;
  }

  
  
  function onEvent(ev = {}) {
    if (Object.hasOwn(W.suspect, ev.kind) && ev.who) {
      const { counts } = record(ev.who);
      counts.set(ev.kind, (counts.get(ev.kind) ?? 0) + 1);
      lastEvent = now();
    } else if (ev.kind === 'accusedMe') {
      accusedMeAt = lastEvent = now();
      accusedHere = inMeeting;
      if (ev.by) accusers.add(ev.by);
    } else if (ev.kind === 'meetingStart') {
      inMeeting = true;
      taskSince = undefined;
      stuck.clear();
    } else if (ev.kind === 'meetingEnd') {
      if (accusedHere) accusedMeAt = now();
      inMeeting = accusedHere = false;
      taskSince = undefined;
      lastEvent = now();
    }
    else if (ev.kind === 'nearMe' && ev.who) { stuck.set(ev.who, now()); }
    else if (ev.kind === 'notNearMe') { stuck.delete(ev.who); }
    else if (ev.kind === 'taskStart') { taskSince ??= now(); }
    else if (ev.kind === 'otherThing') { taskSince = undefined; lastEvent = now(); }
    else if (ev.kind === 'idle') { taskSince = undefined; }
    else if (ev.kind === 'seenVenting') { seenVentingAt = now(); lastEvent = now(); } 
  }

  
  function suspect(who, delta, why = '') {
    const n = Number(delta);
    if (!who || !Number.isFinite(n) || !n) return { ok: false, note: '要給名字，和要加減多少（例如 +20、-30）。' };
    const e = record(String(who));
    const previous = total(scores(e)).v, v = clamp(previous + n);
    if (v === previous) return { ok: true, note: `${who} 的懷疑值現在是 ${v}。` };
    e.adjustment = 0;
    e.adjustment = v - total(scores(e)).v;
    e.reason = `你自己調的${why ? `：${String(why).slice(0, 40)}` : ''}`;
    return { ok: true, note: `${who} 的懷疑值現在是 ${v}。` };
  }

  
  
  
  
  function values(snap = {}) {
    const meeting = snap.meeting || inMeeting, playing = !meeting && !snap.dead;
    const nearby = playing ? (snap.nearby ?? []).filter(n => !snap.out?.has(n)) : [];
    const alone = playing && nearby.length === 0;
    const parts = { sus: {}, kill: {} };
    const active = snap.dead ? [] : [...evidence].filter(([who, e]) => !snap.out?.has(who) && (!snap.impostor || e.reason));
    parts.sus = Object.fromEntries(active.map(([who, e]) => [who, scores(e)]));
    const sus = Object.fromEntries(active.map(([who]) => [who, total(parts.sus[who])]));
    const suspects = nearby.filter((n) => (sus[n]?.v ?? 0) >= W.suspectHigh);
    
    const aloneWith = nearby.length === 1 ? suspects[0] : undefined;
    const witnessed = aloneWith && evidence.get(aloneWith)?.counts.has('sawKill');
    const accused = accusedHere || (accusedMeAt != null && now() - accusedMeAt < W.accusedSec * 1000);
    
    function sum(key, list) {
      parts[key] = snap.dead ? [] : list.filter(([n]) => n);
      return total(parts[key]);
    }
    
    
    const age = snap.sinceDeathSec;
    const death = Number.isFinite(age) && age >= 0;
    const danger = snap.lightsOff || Object.values(sus).some(s => s.v >= W.suspectHigh);
    const aloneRisk = !alone ? 0 : danger || (death && age <= W.aloneFullSec) ? W.fear.alone
      : death && age < W.aloneEndSec ? Math.round(W.fear.alone * (W.aloneEndSec - age) / (W.aloneEndSec - W.aloneFullSec)) : 0;
    const justKilled = snap.sinceKillSec != null && snap.sinceKillSec < W.exposed.justKilledSec;
    const fear = sum('fear', snap.impostor ? [
      [justKilled ? W.exposed.justKilled : 0, '剛殺完人'],
      [justKilled && nearby.length && !snap.inVent ? W.exposed.seenAfterKill : 0, `這時 ${nearby.join('、')} 看得到你`], 
      [accused ? W.exposed.accused : 0, '剛被人指控'],
      [seenVentingAt != null && now() - seenVentingAt < W.exposed.seenVentingSec * 1000 ? W.exposed.seenVenting : 0, '鑽通風口時有人看得到'],
      [playing && snap.bodyNear != null ? W.exposed.nearBody : 0, `屍體就在你旁邊（離你 ${snap.bodyNear}）`],
    ] : [
      [aloneRisk, !danger && age > W.aloneFullSec ? '你落單，先前的死亡影響減弱' : '你落單'],
      [playing && snap.lightsOff ? W.fear.lightsOff : 0, '燈被關了'],
      [death && age < W.recentDeathSec ? W.fear.recentDeath : 0, '剛有人死'],
      [aloneWith ? W.fear.aloneWithSuspect : 0, `你跟 ${aloneWith} 獨處`],
      [witnessed ? W.fear.witnessedKiller : 0, `你親眼看到 ${aloneWith} 殺人`],
      [nearby.length === 1 && stuck.has(nearby[0]) && now() - stuck.get(nearby[0]) < W.stuckSec * 1000 ? W.fear.stuckWith : 0, `${nearby[0]} 一直在你旁邊、附近沒有別人`],
      [nearby.length >= 2 ? W.fear.company : 0, `身邊有 ${nearby.length} 個人`],
    ]);
    
    
    const quietSec = playing ? Math.max(0, Math.min(snap.idleSec ?? 0, (now() - lastEvent) / 1000)) : 0;
    const quietMin = Math.floor(quietSec / 60);
    const impulse = sum('impulse', [
      [quietMin ? Math.min((quietSec / 60) * W.impulse.quietPerMinute, W.impulse.quietMax) : 0, `站著沒事做 ${quietMin} 分鐘`],
      [accused ? W.impulse.accusedMe : 0, '剛被人指控'],
      [suspects.length ? W.impulse.suspectInSight : 0, `${suspects.join('、')} 就在眼前`],
    ]);
    const taskSec = playing ? snap.taskSec ?? (taskSince != null ? (now() - taskSince) / 1000 : 0) : 0, taskMin = Math.floor(taskSec / 60);
    const bored = sum('bored', [[taskMin ? Math.min((taskSec / 60) * W.bored.taskPerMinute, W.bored.taskMax) : 0, snap.taskSec == null ? `連續做任務 ${taskMin} 分鐘` : `這串任務累計 ${taskMin} 分鐘`]]);
    const out = { suspect: sus, fear, impulse, bored, parts };
    
    if (snap.impostor && !playing) { out.killPressure = { v: 0, why: [] }; out.kill = {}; }
    else if (snap.impostor) {
      const sec = snap.pressureSec ?? snap.sinceKillSec ?? 0;
      const pressure = Math.min(Math.floor(sec / 30) * W.kill.pressurePer30s, W.kill.pressureMax);
      const waited = [pressure, `${Math.floor(sec)} 秒沒殺人了`];
      
      function limited(list) {
        const hit = list.filter(([n]) => n);
        if (!snap.cooldownReady || snap.inVent || snap.ventBlocked) {
          const raw = hit.reduce((sum, [points]) => sum + points, 0);
          hit.push([Math.min(0, W.kill.cooldownCap - raw), snap.inVent || snap.ventBlocked ? '還在通風口裡' : '冷卻還沒好']);
        }
        return hit;
      }
      function score(list) {
        return { v: total(list).v, why: list.map(([, reason]) => reason) };
      }
      parts.killNone = limited([waited]);
      out.killPressure = score(parts.killNone);
      parts.kill = Object.fromEntries(nearby.map((n) => {
        const seen = snap.witnesses?.[n];
        return [n, limited([
          waited,
          [nearby.length === 1 ? W.kill.targetAlone : 0, '他落單'],
          [seen === 0 ? W.kill.noWitness : seen > 0 ? W.kill.witness : 0, seen === 0 ? '附近沒人看得到' : `有 ${seen} 個人看得到`],
          [(snap.near?.[n] ?? Infinity) <= W.kill.closeDist ? W.kill.close : 0, '他離你很近'],
          [accusers.has(n) ? W.kill.accusedMe : 0, '他指控過你'],
        ])];
      }));
      out.kill = Object.fromEntries(nearby.map(n => [n, score(parts.kill[n])]));
    }
    return out;
  }

  
  function text(snap = {}) {
    const v = values(snap);
    const one = (label, x) => (x.v ? `${label} ${x.v}（${x.why.join('、')}）` : '');
    const each = (label, map) => { const got = Object.entries(map).filter(([, x]) => x.v).sort((a, b) => b[1].v - a[1].v).map(([n, x]) => `${n} ${x.v}（${x.why.join('、')}）`); return got.length ? `${label}：${got.join('；')}` : ''; };
    const kill = v.kill ? (Object.keys(v.kill).length ? each('殺意', v.kill) : one('殺意（眼前沒有人）', v.killPressure)) : '';
    return [each('懷疑', v.suspect), one(snap.impostor ? '怕被發現' : '害怕', v.fear), one('衝動', v.impulse), one('想做別的', v.bored), kill].filter(Boolean).join('\n');
  }

  
  
  function urgent(snap = {}) {
    if (snap.dead || snap.meeting || inMeeting || snap.impostor) return null;
    const v = values(snap);
    if (v.fear.v < W.urgentFear) return null;
    const nearby = (snap.nearby ?? []).filter(n => !snap.out?.has(n));
    const from = nearby.length === 1 && (v.suspect[nearby[0]]?.v ?? 0) >= W.suspectHigh ? nearby[0] : '';
    if (from) return { do: 'flee', from, why: `害怕 ${v.fear.v}（${v.fear.why.join('、')}）` };
    if (snap.lightsOff) return { do: 'group', why: `害怕 ${v.fear.v}（${v.fear.why.join('、')}）` };
    return null;
  }

  
  function reset() {
    evidence.clear(); accusers.clear(); stuck.clear();
    lastEvent = now();
    accusedMeAt = taskSince = seenVentingAt = undefined;
    inMeeting = accusedHere = false;
  }

  return { onEvent, suspect, values, text, urgent, reset };
}


function riskKey(why) {
  const named = / (看得到你|就在眼前|獨處|殺人|一直在你旁邊、附近沒有別人)$/u.exec(why);
  if (named) return named[1];
  return why.split('，')[0].replace(/\d+(?:\.\d+)?(?= 秒| 分鐘| 個人|）)/g, '');
}


function riskReason(previous, current) {
  const delta = current.v - previous.v;
  const before = new Map(previous.parts.map(([n, why]) => [riskKey(why), [n, why]]));
  const changes = current.parts.map(([n, why]) => {
    const key = riskKey(why), old = before.get(key)?.[0] ?? 0;
    before.delete(key);
    return [n - old, why];
  });
  for (const [n, why] of before.values()) changes.push([-n, why + ' 已結束']);
  const top = (parts) => parts.reduce((best, pair) => Math.abs(pair[0]) > Math.abs(best[0]) ? pair : best, [0, ''])[1];
  if (!delta) return top(current.parts);
  const why = top(changes.filter(([n]) => n * delta > 0));
  return (delta > 0 ? '+' : '−') + Math.abs(delta) + (why ? ' ' + why : '');
}


export function createHudTrend() {
  const keys = ['fear', 'impulse', 'bored'], history = [];
  
  function sample(at, round, impostor, scores) {
    const last = history.at(-1);
    if (last && (last.round !== round || last.impostor !== impostor || last.at > at)) history.length = 0;
    while (history.length && at - history[0].at >= 120_000) history.shift();
    const row = { at, round, impostor };
    for (const key of keys) row[key] = { v: scores[key].v, parts: scores.parts[key] };
    if (last?.at === at && history.length) history.pop();
    history.push(row);
  }
  
  function read(live) {
    const trend = {}, reasons = {}, last = history.at(-1);
    if (!last) return { trend, reasons };
    let first = history.length - 1;
    while (first > 0 && last.at - history[first - 1].at <= 20_000 && history[first].at - history[first - 1].at <= 5000) first--;
    for (const key of keys) {
      const points = trend[key] = Array(60).fill(-1);
      for (const row of history) points[59 - Math.floor((last.at - row.at) / 2000)] = row[key].v;
      
      const current = live ? { v: live[key].v, parts: live.parts[key] } : last[key];
      points[59] = current.v;
      reasons[key] = riskReason(history[first][key], current);
    }
    return { trend, reasons };
  }
  return { sample, read };
}
