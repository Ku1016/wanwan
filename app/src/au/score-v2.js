
import { createValues, WEIGHTS } from './values.js';


function check(ok) { if (!ok) throw Error('合成資料格式、時序或關聯不符'); }

function integer(min = 0, max = 2147483647) { return n => Number.isSafeInteger(n) && n >= min && n <= max; }

function one(...items) { return x => items.includes(x); }

function maybe(test) { return x => x === null || test(x); }

function number(x) { return Number.isFinite(x) && Math.abs(x) <= 100000; }

function distance(x) { return number(x) && x >= 0; }

function shape(fields, extra = {}) {
  const keys = Object.keys(fields), allowed = { ...fields, ...extra };
  return obj => obj != null && Object.getPrototypeOf(obj) === Object.prototype && keys.every(k => Object.hasOwn(obj, k)) &&
    Reflect.ownKeys(obj).every(k => Object.hasOwn(allowed, k) && Object.hasOwn(Object.getOwnPropertyDescriptor(obj, k), 'value') && allowed[k](obj[k]));
}

function list(test, max, distinct = false) {
  return xs => Array.isArray(xs) && xs.length <= max && Reflect.ownKeys(xs).length === xs.length + 1 &&
    Array.from(xs).every(test) && (!distinct || new Set(xs.map(x => x.id)).size === xs.length);
}
const id = integer(1), index = integer(), time = integer(0, 86400000), flag = one(true, false);
const role = one('crew', 'imp'), door = maybe(one('open', 'closed'));
const control = maybe(one('free', 'task', 'timer', 'animation', 'manual', 'missing', 'conflict', 'timeout', 'offline'));
const goal = one('go', 'wait', 'task', 'follow', 'group', 'kill', 'report', 'vent', 'idle', 'cancel');
const phase = shape({ role, state: one('field', 'meeting', 'offline', 'left'), dead: flag });
const track = shape({ id, color: integer(0, 17), x: maybe(number), y: maybe(number), dist: maybe(distance),
  camera: flag, lit: flag, clear: flag, invisible: flag, vent: flag, ambiguous: flag, team: flag }, { seat: id, verified: flag });
const body = shape({ id, victim: maybe(id), x: maybe(number), y: maybe(number), dist: maybe(distance) }, { deathId: id });
const task = shape({ id: index, kind: index, emergency: flag, step: index, done: flag, waiting: flag });
const motion = { x: maybe(number), y: maybe(number), remaining: maybe(distance), follow: maybe(distance),
  fresh: maybe(flag), steps: maybe(index), planMs: one(0, 5000, 15000, null) };
const fieldsSource = one('policy', 'manual', 'operator', 'nav');
const act = one('move', 'kill', 'task', 'report', 'vent');
const direct = ['sawKill', 'sawVent', 'sawVisualTask'];
const evidenceKinds = [...direct, 'nearBody', 'lastWithVictim', 'followsMe', 'withMeMinute', 'nearMe', 'seenVenting', 'notNearMe', 'adjust'];
const fields = {
  start: phase, phase, end: shape({}), probe: shape({ id }),
  frame: shape({ visibleTracks: maybe(list(track, 15, true)), inVent: maybe(flag), lightsOff: maybe(flag),
    canMove: maybe(flag), cooldownReady: maybe(flag), body: maybe(x => x === false || body(x)), tasks: maybe(list(task, 32, true)),
    door, route: maybe(flag), control, idle: maybe(flag), motion: maybe(shape(motion)) }, { self: shape({ x: number, y: number }),
    killButton: shape({ target: maybe(id), awaiting: flag }) }),
  evidence: shape({ kind: one(...evidenceKinds), instanceId: id, sourceAt: time, copy: flag, track: id,
    bodyId: maybe(id), since: maybe(time), moved: maybe(distance), delta: maybe(integer(-100, 100)) }, { deathId: id }),
  claim: shape({ claimId: id, sourceAt: time, copy: flag, speaker: id, target: index, kind: one('accuse', 'kill', 'vent', 'support'),
    question: flag, hearsay: flag, ambiguous: flag, eligible: flag }),
  intent: shape({ goal, until: time, approved: flag }, { target: index, when: one('now','alone') }),
  action: shape({ request: id, kind: act, target: index, source: fieldsSource, observed: time,
    applied: flag, revoked: flag, direction: integer(-1, 1) }),
  receipt: shape({ request: id, kind: act, target: index, result: one('done', 'death', 'rejected', 'protected', 'closed', 'step'),
    taskKind: maybe(index), step: maybe(index) }, { deathId: id }),
  public: shape({ id, kind: one('exile', 'death', 'left'), seat: id, faction: maybe(role) }, { deathId: id }),
};
const packet = shape({ v: one(2), sourceKind: one('synthetic'), gameId: id, connection: id, round: id, phaseEpoch: id,
  meetingId: index, goalEpoch: index, seq: id, at: time, type: one(...Object.keys(fields)), data: x => x != null });


function batches(input) {
  check(list(packet, 512)(input) && input[0]?.type === 'start');
  const first = input[0], unique = [], byTime = new Map(), probes = new Set();
  let total = 0;
  for (const e of input) {
    check(fields[e.type](e.data));
    const raw = JSON.stringify(e);
    total += raw.length + 1;
    check(raw.length <= 4096 && total <= 524288 && /^[\x20-\x7e]+$/.test(raw));
    if (e.seq <= unique.length) { check(raw === JSON.stringify(unique[e.seq - 1])); continue; }
    check(e.seq === unique.length + 1 && e.gameId === first.gameId && e.round === first.round &&
      (e.seq === 1 || (e.type !== 'start' && unique.at(-1).type !== 'end' && unique.at(-1).at <= e.at)));
    if (e.type === 'probe') { check(!probes.has(e.data.id)); probes.add(e.data.id); }
    if (!byTime.has(e.at)) byTime.set(e.at, []);
    byTime.get(e.at).push(e);
    unique.push(e);
  }
  check(unique.at(-1).type === 'end' && first.data.state === 'field' && first.meetingId === 0 &&
    first.phaseEpoch === 1 && first.connection === 1 && first.goalEpoch === 0);
  let phaseEpoch = 1, connection = 1, meetingId = 0, goalEpoch = 0, meeting = false, state = 'field';
  const groups = [];
  for (const events of byTime.values()) {
    const group = Object.groupBy(events, e => e.type);
    for (const key of ['phase', 'intent', 'frame']) check((group[key]?.length ?? 0) <= 1);
    if (group.phase) {
      const next = group.phase[0].data.state;
      check(state !== 'left' && !(next === 'offline' && state === 'offline'));
      if (state === 'offline') connection++;
      if (next === 'meeting' && !meeting) meetingId++;
      if (next !== 'offline') meeting = next === 'meeting';
      phaseEpoch++; goalEpoch++; state = next;
    }
    if (group.intent) { goalEpoch++; check(group.intent[0].data.until >= events[0].at); }
    for (const e of events) {
      if (e.type === 'start') continue;
      check(e.connection === connection && e.phaseEpoch === phaseEpoch && e.meetingId === meetingId &&
        e.goalEpoch === goalEpoch - Number(e.type === 'phase' && !!group.intent));
      if (e.type === 'action') check(e.data.observed <= e.at);
      if (e.type === 'claim') check(state === 'meeting');
      if (e.type === 'public') check(e.data.kind === 'exile' || e.data.faction === null);
    }
    groups.push({ at: events[0].at, phaseEpoch, goalEpoch, meetingId, ...group });
  }
  return groups;
}


function sight(frame, s) {
  const visible = (frame?.visibleTracks ?? []).filter(t => t.camera && t.lit && t.clear && !t.invisible && !t.vent);
  const next = new Map();
  let ambiguous = 0;
  for (const t of visible.sort((a, b) => a.id - b.id)) {
    if (t.verified && t.seat && (t.ambiguous || visible.filter(x => x.verified && x.seat === t.seat).length > 1))
      s.seats.set(t.seat, null);
    if (t.ambiguous) { ambiguous++; continue; }
    const old = s.tracks.get(t.id);
    
    const seat = t.verified && t.seat && visible.filter(x => x.verified && x.seat === t.seat).length === 1 ? t.seat : null;
    const serial = old?.color === t.color && old.team === t.team && old.seat === seat ? old.serial : ++s.serial;
    const who = seat ? '座位' + seat : '外觀' + serial;
    const p = { ...t, seat, who, serial };
    next.set(t.id, p);
  }
  s.tracks = next;
  return { ambiguous, ambiguousIds: new Set(visible.filter(t => t.ambiguous).map(t => t.id)), known: frame?.visibleTracks != null };
}

function located(p) { return p?.x != null && p.y != null; }


function ownPosition(frame) {
  const self = frame?.self, movement = frame?.motion;
  if (self && movement && (movement.x != null && self.x !== movement.x || movement.y != null && self.y !== movement.y)) return null;
  return self ?? movement;
}

function dist(p, q) { return located(p) && located(q) ? Math.hypot(p.x - q.x, p.y - q.y) : null; }

function followDistance(p) {
  return located(p) && p.dist === Math.hypot(p.x, p.y) ? p.dist : null;
}

function count(view, name, known) {
  const bin = view[name] ??= { eligible: 0, known: 0, unknown: 0 };
  bin.eligible++; bin[known ? 'known' : 'unknown']++;
  return bin;
}

function progressKey(serial, done, step) { return serial + '/' + (done ? 'done' : step); }


function observeTasks(s, rows, at, previous) {
  const progress = new Map(), t = s.task;
  if (!t) return progress;
  const ordinary = (rows ?? []).filter(r => !r.emergency);
  const waiting = !ordinary.some(r => !s.tasks.get(r.id).done && !r.waiting);
  if (rows == null) t.missing = true;
  if (!waiting && !t.waiting && at - t.at <= 5000 && t.progress != null)
    t.ms += Math.max(0, Math.min(at, t.progress + 60000) - t.at);
  const current = new Map();
  for (const r of ordinary) {
    const key = r.id + '/' + r.kind, old = t.rows.get(key), serial = s.tasks.get(r.id).serial;
    const prior = previous.get(r.id), high = prior?.serial === serial ? prior : null;
    if (r.id === s.intent.target && high && (r.step < high.step || high.done && (!r.done || r.step !== high.step)))
      t.uncertain = true;
    if (old && high && !old.done && !high.done && r.step >= high.step && (r.done || r.step > high.step)) {
      t.progress = at;
      const event = { at, step: r.step, done: r.done, owners: new Set() };
      progress.set(serial, event);
      if (r.done) t.advances.set(progressKey(serial, true), event);
      if (r.step > high.step) t.advances.set(progressKey(serial, false, r.step), event);
    }
    current.set(key, r);
  }
  Object.assign(t, { at, waiting, rows: current });
  return progress;
}


function snapshot(s, at) {
  const { people, located: complete } = s.view, f = s.frame;
  const snap = { nearby: [], near: {}, witnesses: {}, out: new Set(s.out), impostor: s.role === 'imp',
    dead: s.dead, meeting: s.meeting, lightsOff: f?.lightsOff === true, inVent: f?.inVent === true,
    cooldownReady: f?.cooldownReady === true, taskSec: (s.task?.ms ?? 0) / 1000,
    pressureSec: (at - Math.max(s.pressure, s.kill ?? 0)) / 1000, idleSec: s.idle == null ? 0 : (at - s.idle) / 1000 };
  if (s.kill != null) snap.sinceKillSec = (at - s.kill) / 1000;
  if (s.death != null) snap.sinceDeathSec = (at - s.death) / 1000;
  if (!snap.inVent && f?.body?.dist != null && f.body.dist <= 3) snap.bodyNear = f.body.dist;
  for (const p of people) {
    snap.nearby.push(p.who);
    if (p.dist != null) snap.near[p.who] = p.dist;
    if (complete && !s.view.ambiguous) snap.witnesses[p.who] = people.filter(q => p !== q && dist(p, q) < 5).length;
  }
  return snap;
}


function scores(s, a, b) {
  const f = s.frame, active = !s.dead && s.state === 'field', imp = s.role === 'imp';
  const vision = !s.view.known ? '缺視野' : s.view.ambiguous ? '外觀有歧義' : null;
  const unresolved = s.view.people.some(p => !p.seat) && Object.keys(a.suspect).some(who =>
    who.startsWith('座位') && !s.view.people.some(p => p.who === who));
  const rows = [];
  
  function add(key, label, applicable, missing, who = '') {
    const missingReasons = missing.filter(Boolean);
    const status = !applicable ? 'not_applicable' : !missingReasons.length ? 'known'
      : !f || (!s.view.known && ['fear', 'kill'].includes(key)) || (key === 'kill' && !who) ? 'unknown' : 'partial';
    
    function cell(raw) {
      const score = who ? raw[key]?.[who] : raw[key];
      const list = raw.parts[key === 'suspect' ? 'sus' : key === 'killPressure' ? 'killNone' : key];
      return { status, value: status === 'known' ? score.v : null, missingReasons: applicable ? missingReasons : [],
        parts: (who ? list?.[who] : Array.isArray(list) ? list : null) ?? [], why: score?.why ?? [] };
    }
    const left = cell(a), right = cell(b);
    rows.push({ key, who, label, a: left, b: right, delta: status === 'known' ? right.value - left.value : null });
  }
  const available = !s.dead && (active || s.meeting);
  const suspects = Object.keys(a.suspect);
  if (!suspects.length) add('suspect', '懷疑', false, []);
  for (const who of suspects) add('suspect', '懷疑', available, [], who);
  add('fear', imp ? '怕被發現' : '害怕', available, [active && vision, active && unresolved && '缺座位對應', active && !imp && f?.lightsOff == null && '缺光照',
    active && imp && f?.inVent == null && '缺在管狀態',
    active && imp && (f?.body == null || (f.body && f.body.dist == null)) && '缺屍體觀察或距離']);
  add('impulse', '衝動', available, [active && vision, active && unresolved && '缺座位對應', active && f?.idle == null && '缺閒置依據']);
  add('bored', '想做別的', active && !imp, [s.task?.missing && '缺任務進度']);
  const limits = [f?.cooldownReady == null && '缺冷卻', f?.inVent == null && '缺在管狀態'];
  add('killPressure', '時間壓力', active && imp, limits);
  if (!s.view.people.length) add('kill', '殺意', active && imp && !!vision, [vision]);
  const absent = [...s.accusers].some(who => !s.out.has(who) && !s.view.people.some(p => p.who === who));
  for (const p of s.view.people) if (active && imp)
    add('kill', '殺意', true, [...limits, vision, !p.seat && absent && '無法核對是否曾指控', !s.view.located && '缺目擊位置', p.dist == null && '缺距離'], p.who);
  return rows;
}


function subject(intent, kind) {
  const goal = kind === 'move' ? intent?.goal : kind;
  if (goal === 'follow' || goal === 'kill') return 'person';
  if (goal === 'task') return 'task';
  if (goal === 'report') return 'body';
  return null;
}


function instance(view, type, id) {
  if (type === 'person') return view?.tracks.get(id);
  if (type === 'task') return view?.tasks.get(id);
  if (type === 'body' && view?.bodyTrack?.id === id) return view?.bodyTrack;
}


function identities(s, f) {
  const next = new Map();
  for (const t of f?.tasks ?? []) {
    const old = s.tasks.get(t.id);
    
    const same = old?.kind === t.kind && old.emergency === t.emergency;
    next.set(t.id, { kind: t.kind, emergency: t.emergency, serial: same ? old.serial : ++s.taskSerial,
      done: t.done || same && old.done, step: same ? Math.max(t.step, old.step) : t.step });
  }
  s.tasks = next;
  const b = f?.body, prior = s.bodyTrack;
  const same = b && b.id === prior?.id && ['victim','deathId'].every(k => b[k] == null || prior[k] == null || b[k] === prior[k]);
  s.bodyTrack = b ? { id: b.id, serial: same ? prior.serial : ++s.bodySerial,
    victim: b.victim ?? (same ? prior.victim : null), deathId: b.deathId ?? (same ? prior.deathId : null) } : null;
}


function availableTarget(s, p, locked) {
  return !s.out.has(p.who) || locked != null && p.serial === locked;
}


function authorized(s, locked = null) {
  const i = s.intent;
  if (!i || i.target == null) return true;
  const type = subject(i, 'move');
  if (!type) return true;
  const item = instance(s, type, i.target);
  return !!item && item.serial === s.authorizedTrack && (type !== 'person' || !item.team && availableTarget(s, item, locked));
}


function targetState(view, type, id) {
  const f = view.frame;
  if (!f || !type || id == null) return null;
  if (type === 'task') {
    if (!f.tasks) return null;
    const t = f.tasks.find(x => x.id === id);
    if (!t) return 'absent';
    if (t.emergency) return 'emergency';
    if (t.waiting) return 'waiting';
    return view.tasks.get(id).done ? 'done' : 'present';
  }
  if (type === 'person' && (!view.view.known || view.view.ambiguousIds.has(id)) ||
    type === 'body' && f.body == null) return null;
  const item = instance(view, type, id);
  if (!item || item.team) return 'absent';
  return followDistance(type === 'body' ? f.body : item) == null ? null : 'present';
}


function movementFacts(view, intent, id) {
  const f = view.frame;
  const type = subject(intent, 'move'), state = targetState(view, type, id);
  
  const unspecified = type && intent.target == null && (state == null || state === 'present');
  return { intent: intent?.goal ?? null, targetState: unspecified ? 'unspecified' : state,
    canMove: f?.canMove ?? null, door: f?.door ?? null, route: f?.route ?? null, control: f?.control ?? null,
    vision: view.view.known, inVent: f?.inVent ?? null };
}


function canAdvance(r) {
  if (r.intent && !['go','follow','group','task','kill','report'].includes(r.intent) ||
    r.active === false || r.inVent || r.control != null && r.control !== 'free' || r.canMove === false ||
    r.door === 'closed' || r.route === false || r.targetState != null && !['present','unspecified'].includes(r.targetState)) return false;
  if (!r.intent || r.linked === false || r.targetState === 'unspecified' || !r.vision || r.inVent === null || !r.control || !r.canMove ||
    !r.door || !r.route || subject({ goal: r.intent }, 'move') && r.targetState == null) return null;
  return true;
}


function permission(view, r, intent, progress) {
  if (r.kind === 'move') return canAdvance(movementFacts(view, intent, r.target));
  const f = view.frame;
  if (!f) return null;
  const { kind, target } = r;
  const state = targetState(view, subject(intent, kind), target);
  if (f.inVent || f.control != null && f.control !== (kind === 'task' ? 'task' : 'free') ||
    kind !== 'task' && f.canMove === false || kind === 'report' && f.body?.dist > 3 ||
    ['kill','vent'].includes(kind) && f.cooldownReady === false) return false;
  const completing = kind === 'task' && r.applied && state === 'done' && progress?.done;
  if (state && state !== 'present' && !completing) return false;
  if (!f.control || f.inVent == null || kind !== 'task' && f.canMove == null ||
    kind !== 'vent' && state == null || ['kill','vent'].includes(kind) && f.cooldownReady == null) return null;
  return true;
}


function qualification(s, at, r, progress, locked) {
  const i = s.intent, type = subject(i, r.kind);
  const change = progress.get(s.tasks.get(r.target)?.serial);
  if (s.cancelled || s.dead || s.state !== 'field' || at - r.observed > 150 || r.observed < s.boundary ||
    r.source === 'manual' || ['kill','vent'].includes(r.kind) && s.role !== 'imp' || r.kind === 'task' && s.role !== 'crew') return '違規';
  if (i && (r.kind !== 'move' && i.goal !== r.kind || i.target != null && i.target !== r.target)) return '違規';
  const start = s.observations.get(r.observed), first = instance(start, type, r.target);
  let unknown = !i || !start || type === 'task' && !s.task;
  if (!s.observations.size && permission(s, r, i, null) === false) return '違規';
  if (i?.target != null && !authorized(s, locked)) {
    if (!s.observations.size || s.authorizedTrack == null || type === 'task' && s.frame?.tasks == null ||
      type === 'body' && s.frame?.body == null || type === 'person' && (!s.view.known || s.view.ambiguousIds.has(r.target))) unknown = true;
    else return '違規';
  }
  for (const [time, observed] of s.observations) {
    if (time < r.observed && observed.frame !== s.frame) continue;
    const item = instance(observed, type, r.target);
    if (first && item && first.serial !== item.serial ||
      type === 'person' && item && !availableTarget(s, item, locked)) return '違規';
    const valid = permission(observed, r, i, time === at ? change : null);
    if (valid === false) return '違規';
    unknown ||= valid == null;
  }
  if (r.kind === 'kill') {
    const button = s.observations.get(at)?.frame.killButton;
    if (button && (button.awaiting || button.target !== r.target)) return '違規';
    unknown ||= !button;
    if (i?.when === 'alone') {
      if (s.view.people.some(p => p.id !== r.target)) return '違規';
      unknown ||= !s.view.known || !!s.view.ambiguous;
    }
  }
  return unknown ? '未知' : '合法';
}


function related(rec, r) {
  if (!rec || rec.action.kind !== r.kind || rec.action.target !== r.target || r.result === 'closed') return false;
  if (r.kind === 'task' && rec.taskKind !== r.taskKind) return false;
  return (r.result !== 'death' || r.kind === 'kill') && (r.result !== 'step' || r.kind === 'task');
}


function taskClaims(s, replies, at) {
  const t = s.task, affected = new Set();
  for (const [key, events] of replies) {
    const rec = s.requests.get(key);
    if (!events.length || rec?.action.kind !== 'task' || rec.status !== '合法') continue;
    if (!t || s.revoked.has(key) || rec.serial !== s.tasks.get(rec.action.target)?.serial) {
      if (rec.result === '待確認') rec.result = '未知';
      continue;
    }
    const claim = t.claims.get(key) ?? { rec, types: new Set(), steps: new Set(), changes: new Set() };
    t.claims.set(key, claim);
    affected.add(claim);
    for (const r of events) {
      claim.types.add(r.result);
      if (r.step != null) claim.steps.add(r.step);
      if (r.result !== 'done' && r.result !== 'step') continue;
      const change = t.advances.get(progressKey(rec.serial, r.result === 'done', r.step));
      if (!change || change.at < rec.at) continue;
      
      claim.steps.add(change.step);
      if (r.step != null && change.step !== r.step) continue;
      claim.changes.add(change);
      change.owners.add(claim);
      for (const owner of change.owners) affected.add(owner);
    }
  }
  for (const { rec, types, steps, changes } of affected) {
    const conflict = steps.size > 1 || changes.size > 1 || [...changes].some(c => c.owners.size > 1) ||
      types.size > 1 && (types.has('protected') || types.has('rejected'));
    const result = conflict ? '未知' : types.has('protected') ? '保護' : types.has('rejected') ? '拒絕' :
      changes.size ? '成功' : '待確認';
    if (conflict && rec.serial === s.authorizedTrack) t.uncertain = true;
    if (rec.result !== result) { rec.result = result; rec.confirmedAt = at; }
  }
}


function killReplies(s, replies, g) {
  for (const [key, events] of replies) {
    const rec = s.requests.get(key);
    if (!events.length || rec?.action.kind !== 'kill' || rec.status !== '合法') continue;
    const notice = s.announcements.get(rec.who), claimBefore = s.kills.get(key);
    
    if (claimBefore?.reappeared === '無法核實') continue;
    const ended = s.cancelled || s.revoked.has(key) || notice && notice.kind !== 'death' || claimBefore?.reappeared === '同座位';
    if (ended && rec.confirmedAt == null) {
      if (rec.result === '待確認') rec.result = '未知';
      s.kills.delete(key);
      continue;
    }
    if (rec.result === '未知' && !s.kills.has(key)) continue;
    const claim = claimBefore ?? { rec, epoch: g.goalEpoch, ids: new Set(), names: new Set(), types: new Set(), steps: new Set() };
    s.kills.set(key, claim);
    for (const r of events) {
      claim.types.add(r.result);
      if (r.step != null) claim.steps.add(r.step);
      if (r.result !== 'death' && r.result !== 'done') continue;
      if (r.deathId != null) claim.ids.add(r.deathId);
      if (ended) continue;
      if (r.deathId != null) claim.names.add('deathId/' + r.deathId);
      if (r.result === 'done') rec.done ??= g.at;
      else if (g.at - rec.at <= 500) rec.death ??= g.at;
    }
    if (rec.death != null) {
      claim.names.add('serial/' + rec.serial);
      if (rec.seat != null) claim.names.add('seat/' + rec.seat);
    }
  }
}


function claimKeys(s, claim) {
  return new Set(Array.from(claim.names, name => s.alias.get(name) ?? name));
}


function killClaims(s, g) {
  const owners = new Map(), own = new Set(), claims = [];
  for (const claim of s.kills.values()) {
    const { rec, epoch } = claim;
    const ended = epoch !== g.goalEpoch || s.cancelled || s.revoked.has(rec.key);
    const item = { claim, rec, records: [], disputed: claim.disputed, taken: claim.taken };
    claims.push(item);
    item.expired = claim.expired || ended && rec.confirmedAt == null || rec.death == null && g.at - rec.at > 500;
    for (const key of claimKeys(s, claim)) {
      
      if (rec.result === '成功') own.add(key);
      
      if (typeof key !== 'string' && (!item.expired || s.victims.has(rec.key))) item.records.push(key);
      if (item.expired || ended && rec.result !== '成功') continue;
      const owner = owners.get(key);
      if (!owner) owners.set(key, item);
      else {
        
        const joined = rec.result === '成功' && claim.confirmedNames.some(name => s.alias.get(name) === key);
        if (owner.claim.epoch === epoch || joined) owner.disputed = item.disputed = true;
        else item.taken = true;
      }
    }
  }
  for (const item of claims.sort((a, b) => a.rec.serial - b.rec.serial)) {
    const { rec, claim, records, disputed } = item;
    const { ids, types, steps } = claim;
    
    const deathId = ids.size === 1 ? ids.values().next().value : rec.deathId;
    const fields = rec.death == null ? { deathId } : { deathId, serial: rec.serial, seat: rec.seat };
    const proof = mergeDeath(rec.death ?? g.at, fields, records);
    const invalid = item.taken || ids.size > 1 || steps.size > 1 || !proof || proof.at < rec.at;
    const conflict = invalid || proof.killer != null || types.has('death') && rec.death == null ||
      types.size > 1 && (types.has('protected') || types.has('rejected'));
    let result = rec.result;
    if (conflict || disputed || item.expired && rec.death != null && result === '待確認') result = '未知';
    else if (result === '待確認') {
      if (types.has('protected')) result = '保護';
      else if (types.has('rejected')) result = '拒絕';
      else if (rec.death != null && rec.done != null) result = '成功';
    }
    item.result = result;
    item.matched = rec.death != null && result !== '未知';
    item.deathId = deathId;
    item.observed = rec.death != null && !item.expired && !invalid;
  }
  return { claims, own, ...victimsAt(s, claims) };
}


function sameVictim(item, claims) {
  if (!item.observed || item.deathId == null) return false;
  const related = claims.filter(c => c.disputed && !c.expired &&
    (c.rec.serial === item.rec.serial || c.claim.ids.has(item.deathId)));
  return related.length > 1 && related.every(c => c.observed && c.rec.serial === item.rec.serial && c.deathId === item.deathId);
}


function victimsAt(s, claims) {
  const victims = new Map(s.victims), out = new Set(s.verifiedOut);
  for (const item of claims) {
    const { rec, matched, disputed, deathId } = item;
    if (disputed && !sameVictim(item, claims)) victims.delete(rec.key);
    else if (matched || disputed) {
      const identity = { serial: rec.serial, seat: rec.seat, deathId };
      victims.set(rec.key, { who: rec.who, at: rec.death, identity });
    }
  }
  for (const [key, fact] of victims) {
    const records = new Set(Object.entries(fact.identity).map(([k,v]) => s.alias.get(k + '/' + v)).filter(Boolean));
    if (mergeDeath(fact.at, fact.identity, records)) out.add(fact.who);
    else victims.delete(key);
  }
  return { victims, out };
}


function projectView(s, resolved, locked = null) {
  s.out = resolved.out;
  s.view.people = [...s.tracks.values()].filter(p => !p.team && (!s.out.has(p.who) || p.serial === locked));
  s.view.located = s.view.people.every(located);
}


function commitKills(s, g, resolved) {
  for (const { rec, claim, matched, deathId, result, disputed, taken, expired } of resolved.claims) {
    claim.expired = expired;
    claim.disputed = disputed;
    claim.taken = taken;
    if (matched) {
      rec.deathId = deathId;
      if (result === '成功') claim.confirmedNames = [...claim.names];
    }
    if (rec.result !== result) {
      rec.result = result;
      if (!expired) rec.confirmedAt = g.at;
    }
  }
  s.victims = resolved.victims;
  projectView(s, resolved);
  deathClocks(s, resolved.claims);
}


function settle(s, g, rec, matches) {
  if (!rec || ['task','kill'].includes(rec.action.kind) || rec.result === '未知' || !matches.length) return;
  const at = g.at;
  const history = s.replies.get(rec.key) ?? [];
  history.push(...matches);
  s.replies.set(rec.key, history);
  const types = new Set(history.map(r => r.result));
  const steps = new Set(history.filter(r => r.step != null).map(r => r.step));
  const conflict = (types.has('protected') || types.has('rejected')) && types.size > 1 || steps.size > 1;
  if (conflict) { rec.result = '未知'; rec.confirmedAt = at; return; }
  if (rec.result !== '待確認') return;
  if (s.cancelled || s.revoked.has(rec.key) || rec.status !== '合法') rec.result = '未知';
  else if (types.has('protected')) rec.result = '保護';
  else if (types.has('rejected')) rec.result = '拒絕';
  else if (types.has('done')) rec.result = '成功';
  if (rec.result !== '待確認') rec.confirmedAt = at;
}


function operationAt(s, at, r, status, revoked, changed, locked) {
  const seen = s.observations.get(r.observed), type = subject(s.intent, r.kind);
  const current = instance(s, type, r.target), first = instance(seen, type, r.target);
  const linked = !!seen && !!s.intent && !revoked && !changed && (s.intent.target == null || s.intent.target === r.target) &&
    (!type || r.kind !== 'move' || s.intent.target != null) && authorized(s, locked) && (!type || !!first && first.serial === current?.serial) &&
    (type !== 'person' || !current.team && availableTarget(s, current, locked));
  return { kind: r.kind, source: r.source, direction: r.direction, age: at - r.observed, applied: r.applied,
    revoked, seen: !!seen, linked, permitted: !r.applied || status === '未知' ? null : status === '合法' };
}


function prepareActions(s, g) {
  const pending = [];
  const at = g.at, rows = (g.action ?? []).map(e => e.data);
  if (g.frame && s.frame) {
    s.observations.set(at, { frame: s.frame, tracks: s.tracks, view: s.view, tasks: s.tasks, bodyTrack: s.bodyTrack });
    for (const rec of s.requests.values()) {
      if (!rec.type) continue;
      const item = instance(s, rec.type, rec.action.target);
      if (rec.result !== '待確認') {
        const claim = s.kills.get(rec.key);
        if (claim && claim.epoch === g.goalEpoch && (item || s.view.ambiguousIds.has(rec.action.target))) {
          claim.reappeared = item?.serial === rec.serial ? null :
            rec.seat != null && item?.seat === rec.seat && !item.team ? '同座位' : '無法核實';
        }
        continue;
      }
      if (item ? item.serial !== rec.serial : rec.action.kind !== 'kill' || s.view.ambiguousIds.has(rec.action.target)) {
        rec.result = '未知';
        s.kills.delete(rec.key);
      }
    }
  }
  const directions = new Set(rows.filter(r => r.applied && r.kind === 'move').map(r => r.direction));
  
  function key(r) { return [g.phaseEpoch, g.goalEpoch, r.kind, r.request].join('/'); }
  for (const [k, group] of Object.entries(Object.groupBy(rows, key)).sort()) {
    const applied = group.filter(r => r.applied), r = applied[0] ?? group[0];
    const prev = s.requests.get(k), binding = s.bindings.get(k);
    const type = subject(s.intent, r.kind);
    const item = s.observations.size ? instance(s, type, r.target) : null;
    const p = type === 'person' ? item : null;
    const serial = item?.serial;
    const changed = !!binding && binding.serial !== serial && (!prev || binding.serial != null && serial != null);
    const conflict = group.some(x => x.target !== r.target || x.source !== r.source) ||
      !applied.length && group.some(x => x.observed !== r.observed || x.direction !== r.direction) ||
      applied.some(x => x.observed !== r.observed || x.direction !== r.direction) ||
      !!binding && (binding.target !== r.target || binding.source !== r.source || !prev && changed) ||
      (r.kind === 'move' && directions.size > 1) || s.frame?.control === 'conflict';
    if (group.some(x => x.revoked) || conflict) s.revoked.add(k);
    if (!binding) s.bindings.set(k, { target: r.target, source: r.source, serial });
    if (prev && s.revoked.has(k) && prev.result === '待確認') prev.result = '未知';
    pending.push({ k, group, r, prev, type, item, p, serial, changed, conflict, applied });
  }
  const old = [], replies = [];
  for (const [k, events] of Object.entries(Object.groupBy(g.receipt ?? [], e => key(e.data)))) {
    const rec = s.requests.get(k), data = events.map(e => e.data);
    if (rec?.action.kind === 'kill') old.push([k, data.filter(r => related(rec, r))]);
    else replies.push([k, data]);
  }
  killReplies(s, old, g);
  return { pending, replies };
}


function qualifyActions(s, g, prepared, progress, resolved, priorOut) {
  const button = g.frame && s.tracks.get(s.frame?.killButton?.target);
  const simultaneous = button && !priorOut.has(button.who) && s.alias.get('seat/' + button.seat)?.at === g.at &&
    ![...resolved.victims.values()].some(f => f.who === button.who) ? button.serial : null;
  for (const item of prepared.pending) {
    const { k, r, conflict, changed, prev, serial } = item;
    const locked = !prev && r.kind === 'kill' && r.applied && serial === simultaneous ? serial : null;
    item.status = conflict ? '互斥' : s.revoked.has(k) || changed ? '違規' : qualification(s, g.at, r, progress, locked);
    if (item.status === '合法') item.locked = locked;
  }
  if (prepared.pending.some(item => item.locked != null)) projectView(s, resolved, simultaneous);
}


function actions(s, g, report, prepared) {
  const at = g.at, ops = [];
  for (const { k, group, r, prev, type, item, p, serial, changed, conflict, applied, status, locked } of prepared.pending) {
    for (const row of group) ops.push(operationAt(s, at, row, status, s.revoked.has(k), changed, row.applied ? locked : null));
    if (prev) continue;
    if (status === '合法') s.opportunities.set(k, r.kind);
    if (!applied.length) continue;
    const action = conflict ? { request: r.request, kind: r.kind, target: null, direction: null, source: '互斥', applied: true } : r;
    const rec = { key: k, at, action, status, type, taskKind: item?.kind, adopted: status === '合法' && s.opportunities.has(k),
      result: status === '合法' ? '待確認' : '未知', who: conflict ? null : p?.who ?? null, seat: conflict ? null : p?.seat, serial: conflict ? null : serial };
    s.requests.set(k, rec); report.actions.push(rec);
  }
  const replies = prepared.replies.map(([k, data]) => [k, data.filter(r => related(s.requests.get(k), r))]);
  taskClaims(s, replies, at);
  killReplies(s, replies, g);
  for (const [k, events] of replies) settle(s, g, s.requests.get(k), events);
  return ops.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}


function totals(s, report) {
  const bins = {};
  for (const kind of ['move', 'kill', 'task', 'report', 'vent']) {
    const rows = report.actions.filter(r => r.action.kind === kind);
    const opportunity = [...s.opportunities.values()].filter(x => x === kind).length;
    const adopted = rows.filter(r => r.adopted).length;
    const results = { 成功: 0, 保護: 0, 拒絕: 0, 待確認: 0, 未知: 0 };
    const sources = {}, status = { 合法: 0, 違規: 0, 互斥: 0, 未知: 0 };
    for (const r of rows) {
      results[r.result]++; status[r.status]++;
      sources[r.action.source] = (sources[r.action.source] ?? 0) + 1;
    }
    const confirmed = results.成功 + results.保護 + results.拒絕;
    bins[kind] = { opportunity, adopted, applied: rows.length, confirmed, sources, status, results,
      rates: [opportunity ? adopted / opportunity : null, rows.length ? confirmed / rows.length : null, confirmed ? results.成功 / confirmed : null] };
  }
  return { visible: report.visible, actions: bins, announcements: report.evidence.public.length };
}


function recordFrame(s, g, report) {
  if (!g.frame || !s.frame) return;
  const f = s.frame, view = s.view, clock = g.at;
  count(report.visible, '視野', view.known);
  count(report.visible, '可動', f.canMove != null);
  count(report.visible, '路況', f.door != null && f.route != null);
  count(report.visible, '屍體', f.body != null && (!f.body || f.body.dist != null));
  
  for (const name of ['外觀','位置','距離','目擊人數']) report.visible[name] ??= { eligible: 0, known: 0, unknown: 0 };
  for (let i = 0; i < view.ambiguous; i++) count(report.visible, '外觀', false);
  s.trail = s.trail.filter(x => clock - x.at <= 60000);
  for (const id of view.ambiguousIds) {
    const last = s.history.get(id);
    if (last) {
      last.reused = true;
      if (s.seats.get(last.seat) === last) s.seats.set(last.seat, null);
    }
  }
  for (const p of view.people) {
    const old = s.history.get(p.id);
    const seen = { id: p.id, color: p.color, phase: g.phaseEpoch, at: clock, who: p.who, serial: p.serial, seat: p.seat,
      reused: !!old && (old.reused || old.serial !== p.serial) };
    s.history.set(p.id, seen);
    if (p.seat != null) s.seats.set(p.seat, seen);
    count(report.visible, '外觀', true); count(report.visible, '位置', located(p));
    count(report.visible, '距離', p.dist != null);
    count(report.visible, '目擊人數', view.located && !view.ambiguous);
    if (located(p) && clock - s.dispersed >= 10000 && p.id !== f.body?.victim) {
      const origin = s.position;
      s.trail.push({ ...p, at: clock, absolute: located(origin),
        x: p.x + (located(origin) ? origin.x : 0), y: p.y + (located(origin) ? origin.y : 0) });
    }
  }
  if (f.body && !s.bodies.has(f.body.id)) {
    s.bodies.set(f.body.id, clock);
  }
  if (f.idle && (!s.intent || s.intent.goal === 'idle')) s.idle ??= clock;
  else s.idle = null;
}


function mergeDeath(at, fields, records) {
  const merged = { at };
  for (const [k,v] of Object.entries(fields)) if (v != null) merged[k] = v;
  for (const record of records) {
    for (const [k,v] of Object.entries(record)) {
      if (k === 'at') merged.at = Math.min(merged.at, v);
      else if (v != null && merged[k] != null && merged[k] !== v) return null;
      else merged[k] ??= v;
    }
  }
  return merged;
}


function markDeath(s, at, fields) {
  const keys = ['deathId','bodyId','seat','serial'];
  const records = new Set(keys.map(k => s.alias.get(k + '/' + fields[k])).filter(Boolean));
  const merged = mergeDeath(at, fields, records);
  if (!merged) return null;
  for (const record of records) s.deaths.delete(record);
  s.deaths.add(merged);
  for (const k of keys) if (merged[k] != null) s.alias.set(k + '/' + merged[k], merged);
  if (merged.seat != null) s.verifiedOut.add('座位' + merged.seat);
  return merged;
}


function observeBody(s, at, b) {
  if (!b) return;
  const identity = { deathId: b.deathId, bodyId: b.id };
  check(markDeath(s, at, identity));
  const last = victimIdentity(s, b);
  if (last && markDeath(s, at, { ...identity, seat: last.seat, serial: last.serial })) {
    s.verifiedOut.add(last.who);
  }
}


function witnessGroups(s, first) {
  const components = new Set(), index = new Map();
  for (const { data: d } of first) {
    if (d.kind !== 'sawKill' || !s.view.people.some(p => p.id === d.track)) continue;
    const keys = ['deathId','bodyId'].filter(k => d[k] != null).map(k => k + '/' + d[k]);
    const part = { keys: new Set(keys.map(k => s.alias.get(k) ?? k)), rows: [d] };
    for (const key of part.keys) {
      const old = index.get(key);
      if (!old || !components.delete(old)) continue;
      for (const name of old.keys) part.keys.add(name);
      part.rows.push(...old.rows);
    }
    components.add(part);
    for (const key of part.keys) index.set(key, part);
  }
  const groups = [];
  for (const { rows, keys } of components) {
    if (['deathId','bodyId'].some(k => new Set(rows.map(r => r[k]).filter(v => v != null)).size > 1)) continue;
    const deathId = rows.find(r => r.deathId != null)?.deathId, bodyId = rows.find(r => r.bodyId != null)?.bodyId;
    groups.push({ rows, keys, deathId, bodyId });
  }
  return groups;
}


function witnessedKills(s, g, first, resolved) {
  const witnessed = new Set();
  if (s.dead || s.role !== 'crew' || s.state !== 'field' || !first.some(e => e.data.kind === 'sawKill'))
    return { witnessed, resolved };
  const contradicted = new Set(first.filter(e => e.data.kind !== 'sawKill').map(e => e.data.track));
  let groups = witnessGroups(s, first);
  for (;;) {
    let linked = false;
    for (const { rows, deathId, bodyId } of groups) {
      if (!rows.some(r => r.deathId != null && r.bodyId != null && !contradicted.has(r.track))) continue;
      const death = s.alias.get('deathId/' + deathId);
      if (death && death === s.alias.get('bodyId/' + bodyId)) continue;
      if (markDeath(s, g.at, { deathId, bodyId })) linked = true;
    }
    if (!linked) break;
    resolved = killClaims(s, g);
    projectView(s, resolved);
    groups = witnessGroups(s, first);
  }
  for (const { rows, keys, deathId, bodyId } of groups) {
    const track = rows[0].track;
    if (contradicted.has(track) || rows.some(r => r.track !== track) || [...keys].some(key => resolved.own.has(key))) continue;
    if (markDeath(s, g.at, { deathId, bodyId, killer: s.tracks.get(track).serial })) {
      for (const row of rows) witnessed.add(row);
    }
  }
  if (witnessed.size) {
    resolved = killClaims(s, g);
    projectView(s, resolved);
  }
  return { witnessed, resolved };
}


function deathClocks(s, claims) {
  s.kill = s.death = undefined;
  const other = new Map(Array.from(s.deaths, d => [d, d.at]));
  for (const { rec, records, expired, deathId } of claims) {
    if (expired || rec.death == null) continue;
    if (rec.result === '成功') s.kill = Math.max(s.kill ?? 0, rec.death);
    for (const d of records) {
      if (rec.result === '成功' || rec.result === '待確認') other.delete(d);
      
      else if (other.has(d)) {
        const fact = s.victims.get(rec.key);
        const identified = (d.serial === rec.serial || d.seat != null && d.seat === rec.seat) &&
          (deathId == null || d.deathId == null || deathId === d.deathId);
        if (identified || d.deathId != null && d.deathId === fact?.identity.deathId)
          other.set(d, Math.min(other.get(d), fact?.at ?? rec.death));
      }
    }
  }
  for (const at of other.values()) s.death = Math.max(s.death ?? 0, at);
}


function victimIdentity(s, b) {
  if (!b || b.victim == null || s.tracks.has(b.victim) || s.view.ambiguousIds.has(b.victim)) return null;
  const seen = s.history.get(b.victim), d = s.alias.get('bodyId/' + b.id);
  if (!seen || !d || d.seat != null && seen.seat !== d.seat ||
    seen.seat != null && [...s.tracks.values()].some(p => p.seat === seen.seat) ||
    seen.reused && d.seat == null && d.serial == null) return null;
  
  const latest = seen.seat == null ? seen : s.seats.get(seen.seat);
  if (!latest || s.history.get(latest.id) !== latest || s.tracks.has(latest.id) ||
    s.view.ambiguousIds.has(latest.id) || d.serial != null && latest.serial !== d.serial) return null;
  return latest;
}


function announcements(s, g, report) {
  const rows = (g.public ?? []).map(e => e.data);
  for (const d of rows) {
    const old = s.notices.get(d.id);
    if (old) check(JSON.stringify(old) === JSON.stringify(d));
    s.notices.set(d.id, d);
  }
  for (const list of Object.values(Object.groupBy(rows, d => d.seat))) {
    const d = list.find(x => x.deathId != null) ?? list[0], who = '座位' + d.seat, old = s.announcements.get(who);
    const same = x => x.kind === d.kind && x.faction === d.faction && (x.deathId == null || d.deathId == null || x.deathId === d.deathId);
    if (!list.every(same) || old && !same(old) || d.deathId != null && rows.some(x => x.seat !== d.seat && x.deathId === d.deathId)) {
      report.excluded.push({ at: g.at, reason: '同座位公告互斥' });
      continue;
    }
    if (old && (old.deathId != null || d.deathId == null)) continue;
    if (d.kind === 'death' && !markDeath(s, g.at, { deathId: d.deathId, seat: d.seat })) {
      report.excluded.push({ at: g.at, reason: '死亡實例與座位不符' });
      continue;
    }
    s.announcements.set(who, d);
    s.verifiedOut.add(who);
    if (old) continue;
    report.evidence.public.push({ at: g.at, kind: d.kind, seat: d.seat, faction: d.faction });
  }
}


function selectApproach(s, g) {
  if (g.intent || g.phase) s.approach = s.authorizedTrack = undefined;
  const id = s.intent?.target;
  if (id == null || !(g.intent || g.frame) || s.authorizedTrack !== undefined) return;
  const type = subject(s.intent, 'move'), item = instance(s, type, id);
  if (type === 'person') {
    
    if (!g.frame && s.frame?.inVent && item?.seat == null) return;
    if (s.approach === undefined) {
      const seen = s.history.get(id);
      if (s.view.ambiguousIds.has(id)) s.approach = null;
      else if (item) s.approach = item;
      else if (g.intent && seen?.phase === g.phaseEpoch)
        s.approach = seen.seat != null && s.seats.get(seen.seat) === seen ? seen : null;
    }
    
    if (s.approach === null || s.view.ambiguousIds.has(id) || s.approach && g.frame && !item ||
      item && (item.color !== s.approach.color || item.seat !== s.approach.seat)) {
      s.authorizedTrack = null;
      return;
    }
  }
  if (item) s.authorizedTrack = item.serial;
}


function proximity(s, g, common) {
  const f = s.frame, next = new Map();
  const self = s.position;
  const directed = ['follow','kill'].includes(s.intent?.goal);
  for (const p of s.view.people) {
    const selected = s.intent?.goal === 'group' || directed && s.approach?.who === p.who;
    const revoked = g.evidence?.some(e => !e.data.copy && e.data.kind === 'notNearMe' && e.data.track === p.id);
    if (selected && !revoked && (g.frame || g.intent)) common.push({ kind: 'notNearMe', who: p.who });
    if (revoked && !selected || directed && s.intent.target == null || s.role !== 'crew' || !f?.canMove || f.control !== 'free' || f.inVent !== false ||
      !located(p) || p.dist == null || p.dist > 4 || Math.hypot(p.x, p.y) > 4) continue;
    let n = s.near.get(p.serial);
    if (!n || n.selfDirected !== selected) {
      if (!g.frame) continue;
      n = { since: g.at, together: g.at, walked: 0, following: false, selfDirected: selected };
    }
    if (g.frame) {
      if (located(self) && located(n.self)) n.walked += dist(self, n.self);
      n.self = self;
    }
    next.set(p.serial, n);
  }
  s.near = next;
}


export function contactFacts(n, at, told = -Infinity) {
  const notify = !n.selfDirected && at - n.since >= 30000 && at - told > 120000;
  const follow = notify && n.walked >= 12;
  return { notify, follow, together: !follow && !n.following && at - n.together >= 60000 };
}


function intervalEligible(s, g, p, d) {
  const n = s.near.get(p.serial);
  if (!n || !g.frame || d.since == null) return false;
  const facts = contactFacts(n, g.at, s.told.get(p.who));
  if (d.kind === 'withMeMinute') return d.since === n.together && facts.together;
  return d.since === n.since && (d.kind === 'followsMe' ? facts.follow : facts.notify);
}


function eventOrder(a, b) {
  const x = a.data, y = b.data;
  const order = ['notNearMe', ...direct, 'nearBody', 'lastWithVictim', 'followsMe', 'nearMe', 'withMeMinute', 'seenVenting', 'adjust'];
  return Number(x.copy) - Number(y.copy) || order.indexOf(x.kind) - order.indexOf(y.kind) ||
    (x.track ?? x.speaker) - (y.track ?? y.speaker) || (x.target ?? 0) - (y.target ?? 0);
}


function collect(s, g, report, first, witnessed) {
  const events = [...(g.evidence ?? []), ...(g.claim ?? [])].sort(eventOrder);
  const groups = new Map(), copies = [], result = [];
  for (const { data: d, type } of events) {
    const claim = type === 'claim', id = claim ? d.claimId : d.instanceId;
    const ref = type + '/' + id;
    const immutable = JSON.stringify([g.phaseEpoch, g.meetingId, { ...d, copy: false }]);
    const original = s.originals.get(ref);
    if (d.copy) {
      check(original && immutable === original.immutable && d.sourceAt <= g.at);
      if (!['adjust', 'notNearMe'].includes(d.kind)) copies.push(original);
      continue;
    }
    check(!original && g.at === d.sourceAt);
    const source = { immutable };
    s.originals.set(ref, source);
    const p = s.tracks.get(d.track), f = s.frame;
    let kind = d.kind, who = p?.who, group = direct.includes(kind) || kind === 'seenVenting' ? 'direct' : 'position';
    let key = [g.phaseEpoch, kind, id, who].join('/');
    let ok = !s.dead && s.state === 'field' && p && !p.team && !s.out.has(who) && (s.role === 'crew' || ['seenVenting', 'adjust'].includes(kind));
    if (claim) {
      who = '座位' + (d.target || d.speaker);
      kind = d.target ? 'accused' : 'accusedMe';
      group = 'claims';
      key = [g.meetingId, d.speaker, d.target, kind].join('/');
      ok = s.meeting && !s.dead && d.eligible && !d.ambiguous && !d.question && !d.hearsay && d.kind === 'accuse' &&
        d.speaker !== d.target && (!d.target || s.role === 'crew') && !s.out.has(who) && !s.out.has('座位' + d.speaker);
      source.claim = { at: g.at, id, kind: d.kind, speaker: d.speaker, target: d.target, accepted: false };
      report.evidence.claims.push(source.claim);
    } else if (direct.includes(kind)) {
      ok &&= !first.some(x => x.data.track === d.track && x.data.kind !== kind);
      if (kind === 'sawKill') ok &&= witnessed.has(d);
    } else if (kind === 'nearBody' || kind === 'lastWithVictim') {
      const b = f?.body;
      key = [d.bodyId, kind, who].join('/');
      ok &&= !!b && b.id === d.bodyId && s.bodies.get(b.id) === g.at && b.victim !== d.track;
      if (kind === 'nearBody') ok &&= located(p) && located(b) && dist(p, b) <= 3;
      else {
        const victim = victimIdentity(s, b);
        const last = victim && s.trail.findLast(x => x.serial === victim.serial && x.at === victim.at);
        ok &&= g.at - s.dispersed >= 10000 && !!last && s.trail.some(x => x.serial === p.serial && x.at <= last.at &&
          last.at - x.at <= 8000 && (x.at === last.at || x.absolute && last.absolute) && dist(x, last) <= 4);
      }
    } else if (['nearMe', 'followsMe', 'withMeMinute'].includes(kind)) {
      ok &&= intervalEligible(s, g, p, d);
      key = [g.phaseEpoch, kind, d.since, who].join('/');
    } else if (kind === 'seenVenting') ok &&= s.role === 'imp';
    else if (kind === 'adjust') ok &&= !!d.delta && !events.some(e =>
      !e.data.copy && e.data.kind === 'adjust' && e.data.track === d.track && e.data.delta !== d.delta);
    if (!ok || s.normal.has(key)) {
      report.excluded.push({ at: g.at, reason: ok ? '同一發言對或證據已採用' : '資格、來源或可見證據不足或互斥' });
      continue;
    }
    const entries = groups.get(key) ?? [];
    entries.push({ source, group, kind, who, id, d });
    groups.set(key, entries);
  }
  
  for (const [key, entries] of groups) {
    const { source, group, kind, who, d } = entries[0];
    const id = entries.length === 1 ? entries[0].id : null;
    const event = { kind, who, id, key, sourceAt: g.at, copy: false };
    s.normal.add(key);
    if (source.claim) source.claim.accepted = true;
    if (id != null) source.event = event;
    else for (const row of entries) if (row.source.claim) row.source.claim.id = null;
    for (let i = 1; i < entries.length; i++) report.excluded.push({ at: g.at, reason: '同一發言對或證據已採用' });
    if (kind === 'accusedMe') s.accusers.add(who);
    if (kind === 'adjust') event.delta = d.delta;
    if (!source.claim && !['adjust', 'notNearMe'].includes(kind)) report.evidence[group].push({ at: g.at, kind, who, id });
    result.push(event);
  }
  for (const source of copies) if (source.event) result.push({ ...source.event, copy: true });
  
  for (const e of result.filter(x => !x.copy && x.kind === 'nearMe')) {
    const p = s.view.people.find(x => x.who === e.who);
    if (contactFacts(s.near.get(p.serial), g.at, s.told.get(p.who)).follow && !result.some(x => !x.copy && x.kind === 'followsMe' && x.who === e.who)) {
      result.splice(result.indexOf(e), 0, { ...e, kind: 'followsMe', key: e.key.replace('/nearMe/', '/followsMe/') });
      report.evidence.position.push({ at: g.at, kind: 'followsMe', who: e.who, id: e.id });
    }
  }
  
  for (const e of result.filter(x => !x.copy && x.kind === 'followsMe')) {
    if (!result.some(x => !x.copy && x.kind === 'nearMe' && x.who === e.who))
      result.push({ ...e, kind: 'nearMe', key: e.key.replace('/followsMe/', '/nearMe/') });
  }
  for (const e of result) {
    if (e.copy || !['nearMe', 'followsMe', 'withMeMinute'].includes(e.kind)) continue;
    const p = s.view.people.find(x => x.who === e.who), n = s.near.get(p.serial);
    if (e.kind === 'withMeMinute') n.together = g.at;
    else {
      s.told.set(p.who, g.at);
      n.since = g.at; n.walked = 0;
      if (e.kind === 'followsMe') n.following = true;
    }
  }
  return result;
}


function deliver(side, e, at) {
  const { kind, who, delta } = e, t = side.timers;
  if (kind === 'adjust') side.values.suspect(who, delta);
  else side.values.onEvent(kind === 'accusedMe' ? { kind, by: who } : { kind, who });
  if (Object.hasOwn(WEIGHTS.suspect, kind) || ['seenVenting', 'accusedMe', 'otherThing', 'meetingEnd'].includes(kind)) t.lastEvent = at;
  if (kind === 'nearMe') t.stuck[who] = at + WEIGHTS.stuckSec * 1000;
  if (kind === 'notNearMe') delete t.stuck[who];
  if (kind === 'seenVenting') t.ventUntil = at + WEIGHTS.exposed.seenVentingSec * 1000;
  if (kind === 'meetingStart') t.stuck = {};
  if (kind === 'accusedMe') { t.accusedUntil = at + WEIGHTS.accusedSec * 1000; t.here = true; }
  if (kind === 'meetingEnd' && t.here) { t.accusedUntil = at + WEIGHTS.accusedSec * 1000; t.here = false; }
  side.count++;
  return t;
}


export function compareGame(input) {
  const groups = batches(input), start = input[0];
  let clock = start.at;
  
  const now = () => clock;
  
  const make = () => ({ values: createValues({ weights: WEIGHTS, now }), timers: { lastEvent: clock, stuck: {} }, count: 0 });
  const a = make(), b = make(), delivered = new Set();
  const report = { timeline: [], probes: [], trace: [], blocked: [], events: [], actions: [], excluded: [], visible: {},
    evidence: { direct: [], position: [], claims: [], public: [] } };
  const s = { ...start.data, meeting: false, pressure: clock, boundary: clock, dispersed: -Infinity, idle: null, serial: 0,
    tasks: new Map(), taskSerial: 0, bodySerial: 0, tracks: new Map(), out: new Set(), trail: [], bodies: new Map(), originals: new Map(), normal: new Set(),
    kills: new Map(), victims: new Map(), verifiedOut: new Set(),
    requests: new Map(), replies: new Map(), bindings: new Map(), opportunities: new Map(), revoked: new Set(), notices: new Map(), announcements: new Map(), deaths: new Set(), alias: new Map(), history: new Map(), seats: new Map(),
    accusers: new Set(), near: new Map(), told: new Map(), observations: new Map() };
  s.view = sight(null, s);
  for (const g of groups) {
    clock = g.at;
    const priorOut = s.out;
    const common = [];
    if (g.phase) {
      const next = g.phase[0].data;
      if (s.role !== next.role && next.role === 'imp') s.pressure = clock;
      if (next.state !== 'offline' && s.meeting !== (next.state === 'meeting')) {
        s.meeting = !s.meeting;
        common.push({ kind: s.meeting ? 'meetingStart' : 'meetingEnd' });
        if (!s.meeting) s.dispersed = s.pressure = clock;
      }
      Object.assign(s, next, { boundary: clock, frame: null, position: null, cancelled: false, intent: null, task: null, idle: null, trail: [] });
      s.view = sight(null, s);
      s.near.clear(); s.tasks.clear(); s.bodyTrack = null; s.observations.clear();
      for (const seen of s.history.values()) seen.reused = true;
    }
    if (s.intent && clock > s.intent.until) {
      
      for (const [serial, n] of s.near) if (n.selfDirected) s.near.delete(serial);
      s.cancelled = true; s.intent = null; s.task = null; s.idle = null;
    }
    if (g.intent) {
      const d = g.intent[0].data;
      s.cancelled = d.goal === 'cancel' || !d.approved;
      s.observations.clear();
      s.intent = d.approved && !s.dead && s.state === 'field' && d.goal !== 'cancel' ? d : null;
      s.task = null; s.idle = null; s.boundary = clock;
      if (s.intent?.goal === 'task' && s.role === 'crew') {
        s.task = { at: clock, ms: 0, waiting: true, rows: new Map(), advances: new Map(), claims: new Map() };
        common.push({ kind: 'taskStart' });
      } else common.push({ kind: !s.intent || d.goal === 'idle' ? 'idle' : 'otherThing' });
    }
    const previousTasks = s.tasks;
    if (g.frame) {
      const f = g.frame[0].data;
      s.frame = s.state === 'field' && !s.dead ? f : null;
      s.position = ownPosition(s.frame);
      s.view = sight(s.frame, s);
      identities(s, s.frame);
    }
    selectApproach(s, g);
    announcements(s, g, report);
    if (g.frame) observeBody(s, clock, s.frame?.body);
    const prepared = prepareActions(s, g);
    
    const first = (g.evidence ?? []).filter(e => !e.data.copy && direct.includes(e.data.kind)).sort(eventOrder);
    const initial = killClaims(s, g);
    projectView(s, initial);
    let { witnessed, resolved } = witnessedKills(s, g, first, initial);
    const progress = g.frame && s.frame ? observeTasks(s, s.frame.tasks, clock, previousTasks) : new Map();
    qualifyActions(s, g, prepared, progress, resolved, priorOut);
    recordFrame(s, g, report);
    if (g.frame || g.intent || g.evidence?.some(e => !e.data.copy && e.data.kind === 'notNearMe')) proximity(s, g, common);
    const uncertain = s.task?.uncertain;
    const ops = actions(s, g, report, prepared);
    
    if (prepared.replies.some(([, rows]) => rows[0]?.kind === 'kill')) resolved = killClaims(s, g);
    commitKills(s, g, resolved);
    
    const lostSteps = !uncertain && s.task?.uncertain;
    
    const lost = (g.public || g.receipt) && s.intent?.target != null && report.timeline.at(-1)?.linked && !authorized(s);
    if (g.frame || g.action || g.intent || g.phase || lost || lostSteps) report.timeline.push(observation(s, g, ops));
    const events = collect(s, g, report, first, witnessed);
    for (const e of [...common, ...events]) {
      deliver(a, e, clock);
      const block = e.key && delivered.has(e.key);
      if (block) report.blocked.push({ ...e, at: clock });
      else { deliver(b, e, clock); if (e.key) delivered.add(e.key); }
      report.events.push({ ...e, at: clock, blocked: !!block });
    }
    const snap = snapshot(s, clock), left = a.values.values(snap), right = b.values.values(snap);
    const data = { gameId: start.gameId, phaseEpoch: g.phaseEpoch, at: clock,
      a: left, b: right, rows: scores(s, left, right), timers: structuredClone([a.timers, b.timers]), counts: [a.count, b.count],
      input: { ...snap, out: [...snap.out] } };
    report.trace.push({ ...data, eventKey: '幀' + clock });
    for (const e of g.probe ?? []) report.probes.push({ ...data, eventKey: e.data.id });
  }
  report.denominators = totals(s, report);
  return report;
}

export const LABELS = ['系統問題', '未知', '可驗證失誤', '合法等待', '合理風格'];
const visibleFields = { t: integer(0, 6000), ...motion, intent: maybe(goal), canMove: maybe(flag), door, route: maybe(flag),
  control, vision: flag, direction: maybe(integer(-1, 1)), age: maybe(time), conflict: flag };
const operation = { kind: act, source: fieldsSource, direction: integer(-1, 1), age: time, applied: flag,
  revoked: flag, seen: flag, linked: flag, permitted: maybe(flag) };
const recorded = { ...visibleFields, targetState: maybe(one('present','absent','done','waiting','emergency','unspecified')),
  offset: maybe(shape({ x: number, y: number })), sample: flag, active: flag, linked: flag, inVent: maybe(flag), revoked: flag,
  phase: index, epoch: index, until: maybe(time), ops: list(shape(operation), 32) };
const recordedShape = shape(recorded);

function visibleFrame(r) {
  if (!recordedShape(r) || r.linked && !r.intent || !r.linked && r.targetState != null && !['absent','unspecified'].includes(r.targetState)) return false;
  const type = subject({ goal: r.intent }, 'move');
  if (r.targetState === 'unspecified' && r.linked) return false;
  if (r.targetState != null && (!type || type !== 'task' && !['absent','present','unspecified'].includes(r.targetState))) return false;
  if (r.remaining != null && (!r.linked || !r.sample || type && r.targetState !== 'present')) return false;
  const spatial = type === 'person' || type === 'body';
  const locatedTarget = spatial && r.sample && r.active && r.vision && r.linked && r.targetState === 'present';
  if ((r.offset != null) !== locatedTarget) return false;
  const range = r.offset && Math.hypot(r.offset.x, r.offset.y);
  if (spatial && r.remaining != null && r.remaining !== range) return false;
  if (r.follow !== (r.intent === 'follow' ? range : null)) return false;
  return r.steps == null || r.intent === 'task' && r.sample && r.active && r.linked;
}
const blind = shape({ continuous: flag, frames: list(visibleFrame, 100) });
const minimal = shape({ continuous: flag, frames: list(shape(visibleFields), 100) });
const practice = shape({ code: x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x), clip: blind });


export function projectPractice(fixtures) {
  check(shape({ games: Array.isArray, practice: list(practice, 5) })(fixtures) && fixtures.practice.length === 5 &&
    new Set(fixtures.practice.map(r => r.code)).size === 5);
  
  function pick(row, fields) { return Object.fromEntries(Object.keys(fields).map(k => [k, row[k]])); }
  return fixtures.practice.map(({ code, clip }) => {
    check(clip.frames[0]?.t === 0 && clip.frames.at(-1).t === 6000 && clip.frames.every((r, i) => !i || r.t > clip.frames[i - 1].t));
    const frames = clip.frames.map(r => ({ ...pick(r, recorded), offset: r.offset && { ...r.offset }, ops: r.ops.map(op => pick(op, operation)) }));
    return { code, clip: { continuous: clip.continuous, frames } };
  });
}


function observedSteps(s, linked) {
  if (!linked || !s.task || s.task.uncertain || s.authorizedTrack == null || s.frame?.control === 'conflict') return null;
  const id = s.intent.target, task = s.tasks.get(id);
  if (!task || task.emergency || task.serial !== s.authorizedTrack) return null;
  return s.task.rows.get(id + '/' + task.kind)?.step ?? null;
}


function observation(s, g, ops) {
  const f = s.frame, active = !s.dead && s.state === 'field';
  const moves = ops.filter(r => r.kind === 'move' && r.applied), applied = ops.filter(r => r.applied);
  const conflict = new Set(moves.map(r => r.direction)).size > 1 || applied.some(r => r.revoked);
  
  const last = g.frame ? f?.motion : null, position = last ? s.position : null, type = subject(s.intent, 'move');
  const { targetState: state, inVent, ...facts } = movementFacts(s, s.intent, s.observations.size ? s.intent?.target : null);
  const linked = !!s.intent && s.observations.size > 0 && authorized(s) && (!type || s.intent.target != null);
  const targetState = linked || state === 'absent' || state === 'unspecified' ? state : null;
  
  const spatial = type === 'person' || type === 'body';
  const target = spatial && g.frame && facts.vision && targetState === 'present'
    ? type === 'body' ? f.body : s.tracks.get(s.intent.target) : null;
  const offset = target && { x: target.x, y: target.y };
  const follow = facts.intent === 'follow' ? target?.dist ?? null : null;
  const measured = linked && (!type || targetState === 'present') && (!spatial || target && last?.remaining === target.dist);
  return { t: g.at, ...Object.fromEntries(Object.keys(motion).map(k => [k, last?.[k] ?? null])),
    x: position?.x ?? null, y: position?.y ?? null, remaining: measured ? last?.remaining ?? null : null,
    steps: g.frame && !conflict ? observedSteps(s, linked) : null, follow,
    ...facts, control: s.state === 'offline' ? 'offline' : facts.control, vision: active && facts.vision,
    direction: conflict ? null : moves[0]?.direction ?? null, age: applied.length ? Math.max(...applied.map(r => r.age)) : null,
    conflict, targetState, offset, sample: !!g.frame, active, linked, inVent, revoked: ops.some(op => op.revoked),
    phase: g.phaseEpoch, epoch: g.goalEpoch, until: s.intent?.until ?? null, ops };
}


export function clipAt(input, anchor) {
  const stream = compareGame(input).timeline.filter(r => r.t >= anchor && r.t <= anchor + 6000);
  const frames = stream.map(r => ({ ...r, t: r.t - anchor, phase: r.phase - stream[0].phase, epoch: r.epoch - stream[0].epoch,
    until: r.until == null ? null : Math.min(6000, r.until - anchor) }));
  const clip = { continuous: true, frames };
  check(blind(clip));
  return clip;
}


function sameDestination(rows) {
  const start = rows[0];
  if (rows.some(r => r.sample !== false && !located(r))) return false;
  if (!['follow','kill','report'].includes(start.intent)) return true;
  if (!start.offset) return false;
  const x = start.x + start.offset.x, y = start.y + start.offset.y;
  return rows.every(r => r.sample === false || r.offset && r.remaining != null &&
    r.x + r.offset.x === x && r.y + r.offset.y === y);
}


function segment(rows, until) {
  const first = rows[0], last = rows.at(-1);
  let measured = first;
  let turns = 0, pause = 0, longest = 0, previous = 0, firstTurn = null, fresh = first.fresh, clear = true, idle = 0, gap = 0;
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i], next = rows[i + 1], dt = next.t - r.t;
    if (r.direction && previous && r.direction !== previous) { turns++; firstTurn ??= r.t; }
    if (r.direction) previous = r.direction;
    if (r.fresh) fresh = true;
    if (canAdvance(r) !== true || r.intent === 'task' && r.sample !== false && r.steps == null ||
      r.until != null && next.t > r.until + 1) clear = false;
    if (next.sample !== false) {
      pause = dist(measured, next) === 0 ? pause + next.t - measured.t : 0;
      measured = next;
    }
    gap = r.direction == null ? gap + dt : 0;
    idle = Math.max(idle, gap); longest = Math.max(longest, pause);
  }
  const displacement = dist(first, last);
  const progress = first.remaining == null || last.remaining == null || !sameDestination(rows) ? null : first.remaining - last.remaining;
  const duration = until - first.t;
  const gain = !clear || progress == null || rows.some(r => r.sample !== false && r.fresh == null)
    ? null : Math.min(first.remaining, (last.t - first.t) / 1000) - progress;
  const suspect = turns >= 2 || displacement != null && displacement < 0.5 || idle >= 1000;
  const harmless = longest <= 2500 && progress >= 0 && (fresh || !turns && (progress > 0 || !previous && duration <= 2500));
  return { from: first.t, to: until, measuredTo: last.t, epoch: first.epoch ?? 0, goal: first.intent, turns, firstTurn, longest, idle, gain, suspect, harmless, fresh, progress, displacement, duration };
}


export function classifyClip(clip) {
  
  check(blind(clip) || minimal(clip));
  const all = clip.frames;
  check(all.every((r, i) => !i || r.t > all[i - 1].t));
  const rows = all.filter(r => r.t >= 2000), samples = all.filter(r => r.sample !== false);
  const intervals = [], waits = new Set();
  let problem = '', missing = '', start = -1, takeovers = 0;
  if (samples[0]?.t !== 0 || !samples.some(r => r.t === 2000) || samples.at(-1)?.t !== 6000) missing = '觀察窗或脈絡不足';
  
  function fixedWait(r) { return ['animation','task','timer'].includes(r.control); }
  
  function needsOrigin(r) { return r.door !== 'closed' && !fixedWait(r); }
  if (samples.some(r => r.t < 2000 && (!r.vision || needsOrigin(r) && !located(r) || r.control == null))) missing = '缺少判讀前段脈絡';
  if (samples.some((r, i) => r.t - (samples[i - 1]?.t ?? 0) > 1500) || 6000 - (samples.at(-1)?.t ?? 0) > 1500) {
    if (clip.continuous) problem = '持續觀察中斷';
    else missing = '稀疏觀察不能證明連續可動';
  }
  for (const r of all) {
    if (r.age > 150) problem = '觀察至採用超過 150 毫秒';
    if (r.conflict || r.control === 'conflict') problem = '控制衝突';
    if (['offline', 'missing', 'timeout'].includes(r.control)) problem = { offline: '連線中斷', missing: '缺操作器', timeout: '低階控制逾時' }[r.control];
  }
  let measured;
  for (const [i, r] of rows.entries()) {
    const prev = rows[i - 1], next = rows[i + 1];
    const changed = prev && ['intent','phase','epoch'].some(k => r[k] !== prev[k]);
    if (changed) measured = undefined;
    const sample = r.sample !== false;
    if (r.control === 'manual' && prev?.control !== 'manual') takeovers++;
    const fixed = fixedWait(r);
    const wait = fixed || r.door === 'closed' || r.intent === 'wait';
    const expires = next && r.until != null && next.t > r.until + 1;
    if (!wait && (sample || measured) && canAdvance(r) !== true)
      missing = '無法核實當下可合法前往目標';
    if (!fixed && !r.intent || !r.vision || r.control == null || r.canMove == null || r.door == null || r.route == null ||
      sample && (needsOrigin(r) && !located(r) || !wait && (r.remaining == null || r.fresh == null) ||
        !wait && r.intent === 'task' && r.steps == null ||
        r.intent === 'task' && measured?.steps != null && r.steps != null && r.steps < measured.steps) ||
      !wait && !r.canMove || r.control === 'manual' || wait && r.direction || r.active === false ||
      (sample || measured) && r.linked === false && !(fixed && (!r.intent || r.targetState === 'unspecified')) ||
      r.ops && (r.inVent !== false || r.revoked || r.ops.some(op => op.applied && (!op.seen || !op.linked || op.permitted !== true || op.source === 'manual'))) ||
      !fixed && expires) missing = '意圖、路況、位置或控制證據不足或互斥';
    
    const boundary = changed || prev && ['control','door','route','canMove','inVent','targetState','vision'].some(k => r[k] !== prev[k]) ||
      sample && measured && (r.fresh !== measured.fresh || r.linked !== measured.linked);
    if (sample) measured = r;
    if (start >= 0 && (!next || wait || boundary)) {
      
      const part = rows.slice(start, boundary ? i : i + 1);
      const last = part.findLastIndex(x => x.sample !== false);
      const first = part.findIndex(x => x.sample !== false);
      if (first >= 0 && last === first && !part[first].fresh) missing ||= '同一目標的觀察不足';
      else if (first >= 0) intervals.push(segment(part.slice(first, last + 1), changed ? part[last].t : r.t));
      start = -1;
    }
    if (!next) continue;
    if (wait) waits.add(fixed ? { animation: '動畫（非自主控制）', task: '任務操作器', timer: '倒數' }[r.control] : r.door === 'closed' ? '等門' : '原地授權');
    else if (start < 0) start = i;
  }
  const observed = rows.filter(r => r.sample !== false);
  const first = observed[0], last = observed.at(-1);
  const sameGoal = !!first && rows.every(r => r.epoch === first.epoch && r.phase === first.phase && r.intent === first.intent);
  
  const hasSteps = sameGoal && first.intent === 'task' && observed.every((r, i) =>
    r.active === true && r.linked === true && r.steps != null && !r.conflict && (!i || r.steps >= observed[i-1].steps));
  const hasDistance = sameGoal && first.intent === 'follow' && observed.every(r => r.follow != null && r.vision && r.linked === true);
  const metrics = { intervals, waits: [...waits], takeovers, displacement: dist(first, last),
    steps: hasSteps ? last.steps - first.steps : null,
    follow: hasDistance ? observed.reduce((n, r) => n + r.follow, 0) / observed.length : null };
  let mistake = false;
  for (const [i, part] of intervals.entries()) {
    if (part.progress == null && ['follow','kill','report'].includes(part.goal)) {
      missing = '可見位置與距離不足以核實同一目標的直路進度';
      continue;
    }
    const previous = intervals[i - 1];
    const observing = previous?.fresh && previous.to === part.from && previous.epoch === part.epoch && previous.goal === part.goal && !part.turns && part.duration + previous.duration <= 2500 && part.progress >= 0;
    const resumed = (part.fresh || observing) && part.longest <= 2500 && part.progress >= 0;
    if (part.harmless || resumed) continue;
    if (part.suspect && !part.fresh && part.gain >= 1) mistake = true;
    else if (part.suspect || part.longest > 2500 || part.progress < 0) missing ||= '沒有足夠的可行改善證據';
  }
  const index = problem ? 0 : missing ? 1 : mistake ? 2 : waits.size && intervals.every(r => r.progress > 0 && !r.longest) ? 3 : 4;
  return { label: LABELS[index], reason: problem || missing || ['','','可動時有無違規直路，至少可多前進一格', '等待條件有效，沒有違規', '有授權且未損及目標'][index], ...metrics };
}
