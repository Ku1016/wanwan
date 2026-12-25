
const identity = ['connection', 'round', 'phase', 'goal', 'request', 'target'];
const positive = ['alive', 'impostor', 'movable'];
const blocked = ['vent', 'manual', 'meeting', 'protected', 'cancelled', 'disconnected', 'planning', 'replaced'];
const integer = n => Number.isInteger(n) && n >= 0 && n <= 0x7fffffff;


export function walkOrder(request, frame, sequence) {
  if (!request || !frame || request.approved !== true ||
      !identity.every(k => integer(request[k]) && request[k] > 0 && request[k] === frame[k]) ||
      ![request.next, request.destination, sequence].every(n => integer(n) && n > 0) ||
      request.next <= frame.goal || ![request.requestedAt, frame.now, frame.observed].every(integer) ||
      request.requestedAt > frame.observed || frame.observed > frame.now || frame.now-request.requestedAt > 150 ||
      frame.alive !== true || frame.movable !== true || frame.pending !== false ||
      !blocked.every(k => frame[k] === false)) return null;
  return [2, 1, frame.connection, frame.round, frame.phase, request.next, sequence,
    frame.goal, frame.request, 3, request.destination];
}


export function continuation(order, sequence = 1) {
  const spec = { ...order };
  const same = obj => identity.every(k => obj?.[k] === spec[k]);
  let closed = false, conflict = 0, original, lastNow = -1, lastObserved = -1;
  
  return function grant(proof, f) {
    if (closed) return null;
    closed = true;
    const auto = spec.then === 'none' && spec.destination === 0;
    if (!auto && !(spec.then === 'go' && integer(spec.destination) && spec.destination > 0)) return null;
    if (![...identity.map(k => spec[k]), spec.next, sequence].every(n => integer(n) && n > 0)
        || spec.next <= spec.goal || !same(f) || !positive.every(k => f[k] === true)
        || !blocked.every(k => f[k] === false) || typeof f.standby !== 'boolean' || typeof f.reserved !== 'boolean'
        || (auto && (f.standby || f.reserved))) return null;
    const { press, death, done } = proof ?? {};
    if (![press, death, done].every(same) || press.own !== true || death.confirmed !== true || done.complete !== true) return null;
    const times = [press.at, death.at, done.at, f.ready, f.observed, f.now];
    if (!times.every(integer) || press.at > death.at || death.at - press.at > 500 || death.at > done.at
        || death.at > f.ready || Math.max(f.ready, done.at) > f.observed || f.observed > f.now
        || f.now - f.observed > 150 || f.now - death.at >= 2000) return null;
    const key = times.slice(0, 4).join('/');
    if (conflict && (original !== key || f.now < lastNow || f.observed < lastObserved)) return null;
    
    if (f.pending === true) {
      if (!integer(f.pendingRequest) || !f.pendingRequest || (conflict && conflict !== f.pendingRequest)) return null;
      conflict = f.pendingRequest;
    } else if (f.pending !== false || (f.pendingRequest !== undefined && f.pendingRequest !== conflict)) return null;
    if (conflict && [f.accepted, f.timedOut, f.aborted].includes(conflict)) return null;
    if (f.pending === true && f.rejected === conflict) return null;
    if (conflict && f.rejected !== conflict) {
      original = key;
      lastNow = f.now;
      lastObserved = f.observed;
      closed = false;
      return null;
    }
    return [2, 1, spec.connection, spec.round, spec.phase, spec.next, sequence,
      spec.goal, spec.request, auto ? 1 : 2, spec.destination];
  };
}


export function packet(words) {
  if (!Array.isArray(words) || words.length < 7 || words.length > 32 || !words.every(integer)) throw Error('控制封包錯誤');
  const bytes = Buffer.alloc((words.length + 1) * 4);
  bytes.writeInt32BE(words.length * 4);
  words.forEach((n, i) => bytes.writeInt32BE(n, (i + 1) * 4));
  return bytes;
}


export function measure(events) {
  const rows = events.filter(e => e.eligible === true), excluded = {}, interrupted = {};
  const reasons = ['manual','meeting','cancel','protected','noRoute','expired','operator','disconnect'];
  for (const e of events) {
    if (e.eligible === false && reasons.includes(e.reason)) {
      excluded[e.reason] = (excluded[e.reason] ?? 0) + 1;
    } else if (e.eligible !== true || ![e.first,e.policy,e.total,e.moved].every(n => n === null || (Number.isFinite(n) && n >= 0))
        || !integer(e.frames) || !e.frames || !integer(e.fallback) || e.fallback > e.frames || typeof e.warm !== 'boolean') {
      throw Error('反應樣本不完整');
    } else if (e.ended) {
      if (!reasons.includes(e.ended)) throw Error('中途終止原因不明');
      interrupted[e.ended] = (interrupted[e.ended] ?? 0) + 1;
    }
  }
  
  function p95(k) {
    const times = rows.map(r => r[k] ?? Infinity).sort((a,b) => a-b);
    const ms = times[Math.ceil(.95 * times.length) - 1];
    return Number.isFinite(ms) ? ms : null;
  }
  const count = k => rows.reduce((n, r) => n + Number(r[k]), 0);
  const first95 = p95('first'), policy95 = p95('policy'), frames = count('frames'), fallback = count('fallback');
  const missed = rows.filter(r => r.first === null).length, noPolicy = rows.filter(r => r.policy === null).length;
  return { events: rows.length, excluded, interrupted, first95, policy95, total95: p95('total'), moved95: p95('moved'),
    missed, noPolicy, warm: count('warm'), fallback, frames, fallbackRate: frames ? fallback / frames : null,
    pass: !!frames && !missed && !noPolicy && first95 <= 100 && policy95 <= 100 && fallback * 20 <= frames };
}
