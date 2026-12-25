
import fixtures from './replay-synthetic.json' with { type: 'json' };
import { isDeepStrictEqual } from 'node:util';

const session = { connection: 1, round: 1, phase: 1, goal: 1 };
const ended = ['stop', 'meeting', 'endMeeting', 'dead', 'disconnect', 'replace', 'roundEnd', 'manual'];
const flags = ['planning', 'idle', 'body', 'pending', 'rejected'];
const unsigned = n => Number.isSafeInteger(n) && n >= 0 && n <= 86400000;
const bool = b => typeof b === 'boolean';
const direction = n => [-1, 0, 1].includes(n);
const branch = b => ['go', 'vent', 'depart'].includes(b);
const proof = { impostor: bool, alive: bool, vent: bool, meeting: bool, canMove: bool };
const suggestion = { dir: direction, observed: unsigned, source: s => ['navigation', 'warm', 'policy', 'escape'].includes(s) };
const schema = {
  ...Object.fromEntries([...ended, ...flags, 'thinking', 'thought', 'end'].map(t => [t, {}])),
  pending: { request: unsigned }, rejected: { request: unsigned },
  intent: { kind: k => ['kill', 'go', 'task'].includes(k), then: k => ['none', 'go', 'vent'].includes(k), target: unsigned },
  press: { target: unsigned, byGoal: bool },
  death: { target: unsigned, confirmed: bool, ...proof },
  done: { target: unsigned, success: bool },
  snapshot: { vent: bool },
  ready: { canMove: bool, route: direction },
  hold: { reason: r => ['animation', 'countdown', 'hold', 'door'].includes(r) },
  warm: { dir: direction, branch },
  grant: { from: unsigned, branch, route: direction, ...proof },
  suggest: suggestion, apply: suggestion,
  policy: { dir: direction, observed: unsigned },
  move: { dist: n => Number.isFinite(n) && n >= 0 && n <= 100 },
  door: { open: b => b === null || bool(b), route: direction },
  task: { open: bool, step: unsigned },
  sight: {
    actors: a => Array.isArray(a) && a.length <= 15 && a.every(p => valid(p, { track: unsigned, color: unsigned, x: Number.isFinite })),
    door: d => d === null || valid(d, { open: bool, x: Number.isFinite }),
  },
};


function validData(type, value) {
  const fields = schema[type];
  if (value && Object.hasOwn(value, 'room') && ['intent','grant','warm'].includes(type)) {
    return (type === 'intent' ? value.then : value.branch) === 'go'
      && valid(value, { ...fields, room: n => unsigned(n) && n > 0 && n <= 32 });
  }
  return valid(value, fields);
}


function valid(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === Object.keys(fields).length
    && Object.entries(fields).every(([k, check]) => Object.hasOwn(value, k) && check(value[k]));
}


export function receive(chunks, expected = session) {
  const rows = [], seen = new Map();
  let tail = '', size = 0;
  const fail = () => { throw new Error('合成回放格式、長度、代次或順序不符'); };
  for (const chunk of chunks) {
    if (typeof chunk !== 'string' || (size += chunk.length) > 262144 || /[^\x20-\x7e\r\n]/.test(chunk)) fail();
    const parts = (tail + chunk).split('\n');
    tail = parts.pop();
    if (tail.length > 4096) fail();
    for (const line of parts) {
      if (line.length > 4096) fail();
      let e;
      try { e = JSON.parse(line); } catch { fail(); }
      if (!valid(e, { v: v => v === 1, connection: unsigned, round: unsigned, phase: unsigned, goal: unsigned,
        seq: unsigned, at: unsigned, type: t => typeof t === 'string' && Object.hasOwn(schema, t), data: d => validData(e.type, d) })) fail();
      if (seen.has(e.seq)) {
        if (seen.get(e.seq) !== line) fail();
        continue;
      }
      const prev = rows.at(-1);
      if (prev?.type === 'end' || e.seq !== seen.size + 1 || e.seq > 256 || e.at < (prev?.at ?? 0)
          || e.connection !== expected.connection || e.round !== expected.round) fail();
      seen.set(e.seq, line);
      
      if (e.type === 'planning' && (e.phase < expected.phase || e.phase === expected.phase && e.goal < expected.goal)) continue;
      if (e.phase !== expected.phase || (e.goal !== expected.goal && e.goal !== expected.goal + 1)) fail();
      rows.push(e);
    }
  }
  if (tail || rows.at(-1)?.type !== 'end') fail();
  return measure(rows, expected.goal);
}


export function replay(rows) {
  return receive(rows.map(e => JSON.stringify(e) + '\n'));
}


function eligible(d) {
  return d.impostor && d.alive && !d.vent && !d.meeting;
}


const original = new Set(['intent', 'sight', 'snapshot', 'thinking', 'thought', 'end', 'press', 'death', 'done', 'warm']);


function updateOrders(orders, events) {
  for (const { type, data } of events) {
    if (type === 'pending' && !orders.rejected.has(data.request)) orders.pending.add(data.request);
    if (type === 'planning') orders.planning = true;
    if (type === 'idle' || type === 'body') orders.reserved = true;
  }
  for (const { type, data } of events) {
    if (type === 'rejected' && orders.pending.delete(data.request)) orders.rejected.add(data.request);
  }
}


function control() {
  return { pending: new Set(), rejected: new Set(), planning: false, reserved: false,
    pause: null, animation: false, route: null, receiptRoute: null, door: null, open: false, step: null,
    roleDenied: false, motionDenied: false, pathDenied: false, lastDirection: null, since: 0 };
}


function access(state, automatic) {
  const { open, pause, animation, door, roleDenied, motionDenied, pathDenied } = state;
  const direction = state.route ?? state.receiptRoute ?? door ?? 0;
  const conflict = state.planning || state.pending.size > 0 || automatic && state.reserved;
  const noRoute = pathDenied || state.route === 0 || door === 0 || door !== null && door !== direction;
  const restricted = open || !!pause || conflict || noRoute || roleDenied || motionDenied;
  const blocked = animation || restricted;
  const source = open ? 'operator' : pause ?? (animation ? 'animation' : conflict ? 'waiting' :
    door === 0 ? 'door' : blocked ? 'waiting' : 'goal');
  const reason = open ? 'operator' : pause || animation ? 'animation' : conflict ? 'conflict' :
    noRoute ? 'noRoute' : roleDenied || motionDenied ? 'unavailable' : null;
  return { source, reason, blocked, route: blocked ? 0 : direction, restricted, direction };
}


function agreedGrant(grants) {
  if (!grants.length) return null;
  const {branch,room,route} = grants[0];
  if (!grants.every(d => d.branch === branch && d.room === room)) return null;
  return {branch,room,route:grants.every(d => d.route === route) ? route : null};
}


function observe(state, events, at, automatic, deaths, grants, known) {
  const before = access(state,automatic);
  const requested = events.some(e => e.type === 'pending' && !state.rejected.has(e.data.request));
  updateOrders(state,events);
  const data = type => events.filter(e => e.type === type).map(e => e.data);
  const holds = data('hold').map(d => d.reason);
  const ready = data('ready'), doors = data('door'), tasks = data('task');
  const pause = ['animation','countdown','hold'].find(h => holds.includes(h));
  if (pause || ready.some(d => !d.canMove)) state.pause = pause ?? 'animation';
  else if (ready.length) state.pause = null;
  if (ready.length) {
    state.route = ready.every(d => d.route === ready[0].route) ? ready[0].route : 0;
    state.motionDenied = state.pathDenied = false;
    state.animation = false;
  }
  if (deaths.some(d => !d.canMove)) state.animation = true;
  if (holds.includes('door')) state.door = 0;
  else if (doors.length) state.door = doors.every(d => d.open && d.route === doors[0].route) ? doors[0].route : 0;
  if (tasks.length) {
    state.open = tasks.some(d => d.open);
    if (tasks.every(d => d.step === tasks[0].step)) state.step = tasks[0].step;
  }
  
  
  const recovering = state.roleDenied || state.motionDenied || state.pathDenied;
  const changes = state.receiptRoute && !recovering ? grants.filter(d => d.route !== state.receiptRoute) : grants;
  const proofs = deaths.concat(grants);
  if (proofs.length) state.roleDenied = proofs.some(d => known ? !eligible(d) : !d.alive || d.vent || d.meeting);
  const receipt = agreedGrant(grants);
  if (grants.length) {
    state.motionDenied = grants.some(d => !d.canMove);
    
    const expected = known && !state.receiptRoute ? null : state.route || state.receiptRoute;
    
    state.pathDenied = !receipt || receipt.route === null || receipt.branch !== 'vent' &&
      (!receipt.route || !!expected && changes.length > 0 && receipt.route !== expected);
  }
  const after = access(state,automatic);
  
  const paths = ready.concat(doors,changes).map(d => d.route).filter(Boolean);
  const conflict = paths.some(d => d !== paths[0]);
  const turned = conflict || paths.some(d => state.lastDirection !== null && state.lastDirection !== d);
  if (paths.length) state.lastDirection = conflict ? null : paths[0];
  if (requested || before.blocked || after.blocked || turned) state.since = at;
  return { ...after, receipt, interrupted: requested || turned || after.restricted };
}


function matches(intent, d) {
  const requested = intent.then === 'none' ? 'depart' : intent.then;
  return d.branch === requested && (requested !== 'go' || !!intent.room && intent.room === d.room);
}


function adoption(batch, epoch, allowed, since, warm, policy, first, denied) {
  const at = batch[0].at;
  const applications = batch.filter(e => e.type === 'apply').map(e => ({ goal: e.goal, ...e.data }));
  const choice = applications[0];
  const conflict = applications.some(d => !isDeepStrictEqual(d, choice));
  const escape = applications.some(d => d.source === 'escape');
  const applied = conflict ? null : choice?.dir ?? 0;
  const stale = choice && (choice.observed > at || at - choice.observed > 150);
  let legal = !!allowed && choice?.goal === epoch && applied === allowed && !escape && !stale;
  if (legal && choice.source === 'warm') legal = first === null && warm?.at === choice.observed && warm.dir === allowed;
  else if (legal) legal = choice.observed >= since && (choice.source !== 'policy' || policy?.observed === choice.observed);
  const sent = legal ? applied : 0;
  return { applications, applied, escape, sent, violation: conflict || !!applied && !sent && (stale || denied) };
}


function displayEpoch(states, events, previous, receipts) {
  if (states[0].open !== states[1].open) return Number(states[1].open);
  const applied = events.map(group => group.some(e => e.type === 'apply'));
  if (applied[0] !== applied[1]) return Number(applied[1]);
  const active = events.map(group => group.some(e => !original.has(e.type) &&
    (e.type !== 'grant' || receipts.includes(e.data))));
  if (active[0] !== active[1]) return Number(active[1]);
  const blocked = states.map(s => access(s,false).blocked);
  if (active[0] && blocked[0] !== blocked[1]) return Number(blocked[1]);
  return previous;
}


function distance(events) {
  const moves = events.filter(e => e.type === 'move');
  return moves.length && moves.every(e => e.data.dist === moves[0].data.dist) ? moves[0].data.dist : null;
}


function measure(rows, goal) {
  const t = { press: null, death: null, ready: null, grant: null, first: null, policy: null, moved: null };
  const frames = [], evidence = new Map(), states = [control(), control()];
  let intent, targetVisible = false, done = false, thoughtAt = null, grant = null;
  const observedDeaths = new Set();
  let observedTarget = null, display = 0;
  let warm, policy, since = 0, route = 0, eligibleAt = null, policyAt = null;
  let source = 'idle', previous = 0, lastAction = 0, violations = 0;
  let outcome = 'unknown', reason = null, closed = null;

  
  function settle(kind, result, why) {
    closed = kind;
    if (kind !== 'end') source = 'idle';
    route = 0;
    if (kind === 'invalid') {
      grant = null;
      t.grant = t.first = t.policy = t.moved = null;
    }
    if (kind === 'cancel' || kind === 'invalid') {
      for (const state of states) state.open = false;
      if (t.first === null) eligibleAt = null;
      if (t.policy === null) policyAt = null;
    }
    reason = why;
    outcome = eligibleAt !== null && t.first === null ? 'missing' : result;
  }

  
  function receipt(type, events, at) {
    const proofs = events.map(e => e.data).filter(d => d.target === intent.target);
    const data = evidence.get(type) ?? proofs[0];
    if (proofs.some(d => !isDeepStrictEqual(d, data))) {
      settle('invalid','unknown','contradiction');
      return;
    }
    if (!data || evidence.has(type) || closed) return;
    evidence.set(type, data);
    if (type === 'press') {
      if (data.byGoal && targetVisible) t.press = at;
      else settle('invalid','unknown','unverified');
    } else if (type === 'death') {
      if (!data.confirmed) settle('invalid','unknown','protected');
      else if (t.press === null || at - t.press > 500 || !eligible(data)) settle('invalid','unknown','unverified');
      else {
        t.death = at;
        return data;
      }
    } else if (!data.success || t.death === null) settle('invalid','unknown','unverified');
    else done = true;
  }

  
  function checkDeparture(at, dist) {
    if (closed || grant?.branch !== 'depart') return;
    const deadline = t.grant + 6000;
    if (at < deadline && !(dist >= 4)) return;
    if (at <= deadline && dist > 0 && t.first !== null) t.moved ??= at;
    const verified = at <= deadline && dist !== null && t.first !== null;
    settle('finish',verified ? dist >= 3 ? 'away' : 'short' : 'unknown',reason);
  }

  
  function movement(gate, at, transferred, qualified = true) {
    const boundary = states[Number(!!grant)].since;
    if (transferred || gate.route !== route || boundary > since) {
      since = at;
      policy = null;
      source = gate.source;
    }
    if (gate.blocked) source = gate.source;
    route = gate.route;
    if (t.first === null) {
      reason = gate.reason;
      if (t.death !== null) t.ready = route ? t.ready ?? at : null;
      eligibleAt = qualified && route ? t.ready ?? eligibleAt ?? at : null;
    }
    if (grant && route) policyAt ??= t.grant;
  }

  for (let i = 0; i < rows.length;) {
    const start = i, at = rows[i].at;
    while (i < rows.length && rows[i].at === at) i++;
    const batch = rows.slice(start, i);
    if (batch.some(e => original.has(e.type) && e.goal !== goal)) throw new Error('合成回放目標代次不符');
    const ofType = type => batch.filter(e => e.type === type);
    const events = states.map((_,n) => batch.filter(e => e.goal === goal + n));
    const sight = ofType('sight')[0]?.data ?? null;
    if (ofType('thought').length) thoughtAt ??= at;
    for (const e of ofType('intent')) {
      if (intent || !e.data.target) throw new Error('合成回放目標不明');
      intent = e.data;
      if (!closed) source = 'goal';
      targetVisible = !!sight;
    }
    if (intent && t.press === null) {
      for (const { data } of ofType('sight')) targetVisible &&= data.actors.length === 1 && data.actors[0].track === intent.target;
    }
    const kill = intent?.kind === 'kill', automatic = kill && intent.then === 'none';
    
    const receipts = events[1].filter(e => e.type === 'grant' && e.data.from === goal).map(e => e.data)
      .filter(d => intent ? kill && matches(intent,d) : !observedTarget ||
        d.branch === observedTarget.branch && d.room === observedTarget.room);

    
    if (!closed && automatic && !grant && t.death !== null && at >= t.death + 2000) {
      const expired = states[0].animation && !access(states[0],automatic).restricted;
      settle('expired','unknown',expired || receipts.length ? 'expired' : reason);
    }
    const nextDistance = distance(events[1]);
    checkDeparture(at,nextDistance);
    const stop = ended.find(type => ofType(type).length);
    if (!closed && stop) settle('cancel',stop,stop);

    let death;
    if (kill) for (const type of ['press','death','done']) {
      death = receipt(type,ofType(type),at) ?? death;
    }
    const lastStep = states[0].step;
    if (!closed) {
      
      const proofs = !grant && done ? receipts : [];
      const deaths = death ? [death] : [];
      if (!intent) for (const {data} of ofType('death')) {
        const key = JSON.stringify([data.target,data.confirmed,data.impostor,data.alive,data.vent,data.meeting,data.canMove]);
        if (!observedDeaths.has(key)) deaths.push(data);
        observedDeaths.add(key);
      }
      const status = !intent || grant ? receipts : [];
      const current = observe(states[0],events[0],at,automatic,deaths,proofs,!!intent);
      const next = observe(states[1],events[1],at,automatic,[],status,!!intent);
      
      if (!intent && next.receipt) {
        const {branch,room,route} = next.receipt;
        observedTarget ??= {branch,room};
        if (route && !states[1].pathDenied) states[1].receiptRoute ??= route;
      }
      if (kill && t.death === null) {
        const hints = ofType('warm').filter(e => matches(intent, e.data));
        if (hints.length) warm = { at, dir: hints.every(e => e.data.dir === hints[0].data.dir) ? hints[0].data.dir : 0 };
      }
      
      if (warm && (grant ? [next] : [current,next]).some(g => g.interrupted || g.direction && g.direction !== warm.dir)) warm = null;
      let transferred = false;
      if (kill && !grant && t.death !== null) {
        const vent = intent.then === 'vent';
        if (!current.blocked && current.receipt && (vent || current.route && current.receipt.route === current.route)) {
          grant = current.receipt;
          t.grant = at;
          transferred = true;
          
          const state = states[1];
          state.receiptRoute = grant.route || null;
          if (state.route !== null && state.route !== grant.route) state.route = 0;
          if (state.door !== null && state.door !== grant.route) state.door = 0;
        } else {
          const possible = done && !vent && (automatic || !!intent.room);
          const why = current.reason ?? (!vent && !current.route ? 'noRoute' : null);
          movement({ ...current, source: current.blocked ? current.source : 'waiting', reason: why },at,false,possible);
        }
      }
      if (grant || intent?.kind === 'go') {
        const gate = access(states[Number(!!grant)],automatic);
        if (grant?.branch === 'vent') gate.route = 0;
        if (warm && gate.route !== warm.dir) warm = null;
        movement(gate,at,transferred);
        if (transferred) checkDeparture(at,nextDistance);
      }
      if (intent?.kind === 'task') {
        source = states[0].open ? 'operator' : 'idle';
        if (lastStep !== null && states[0].step > lastStep) outcome = 'progress';
      }
    }

    const index = Number(!!grant), epoch = goal + index;
    const allowed = closed || kill && !grant ? 0 : route;
    const matchesRoute = e => e.goal === epoch && allowed && e.data.dir === allowed && e.data.observed >= since
      && e.data.observed <= at && at - e.data.observed <= 150;
    const proposal = ofType('suggest').find(matchesRoute)?.data.dir ?? 0;
    if (grant) for (const e of ofType('policy').filter(matchesRoute)) {
      t.policy ??= at;
      if (!policy || policy.observed < e.data.observed) policy = e.data;
    }
    const deny = !!intent || !!closed || ofType('apply').some(e => {
      const state = states[e.goal-goal];
      return access(state,false).blocked || e.data.observed < state.since;
    });
    const action = adoption(batch,epoch,allowed,since,warm,policy,t.first,deny);
    if (action.violation) violations++;
    if (action.sent) {
      source = action.applications[0].source;
      t.first ??= at;
      warm = null;
    }
    
    display = intent ? index : displayEpoch(states,events,display,receipts);
    if (!intent && !closed) {
      const gate = access(states[display],false);
      source = gate.blocked ? gate.source : 'idle';
    }
    const dist = distance(events[display]);
    if (!closed && t.first !== null && dist > 0) t.moved ??= at;
    if (!closed && ofType('end').length) settle('end',outcome,reason);
    frames.push({ at, delta: at - previous, sight, authorized: grant?.branch ?? intent?.kind ?? null,
      proposal, ...action, previous_action: lastAction, distance: dist, control_source: source,
      minigame_open: states[display].open, task_step: states[display].step, action_mask: Number(source === 'policy' && !!action.sent),
      ui_active: 0, gestures: 0, first: t.first, outcome });
    previous = at;
    lastAction = action.applied;
  }
  
  const elapsed = (until, from) => from === null || closed === 'cancel' && until === null ? null : until === null ? Infinity : until - from;
  const origin = eligibleAt === null ? null : t.death;
  return { frames, approvals: Number(!!grant), approved: grant?.branch ?? intent?.kind ?? null, outcome, reason, violations,
    timing: t, thoughtAt, stepMs: elapsed(t.first,eligibleAt), policyMs: elapsed(t.policy,policyAt),
    totalMs: elapsed(t.first,origin), displacementMs: elapsed(t.moved,origin) };
}

const controls = { idle: '無人操作', goal: '目標執行器', animation: '擊殺動畫', waiting: '等待核可', operator: '任務操作器',
  door: '等門開啟', navigation: '既有導航', policy: '合成策略', warm: '預先路線' };
const labels = { kill: '擊殺', depart: '短暫離場', go: '前往指定位置', task: '執行任務' };


function timeline(rows) {
  const { frames, stepMs } = replay(rows);
  const result = [];
  for (const f of frames) {
    const control = controls[f.control_source], approved = labels[f.authorized] ?? '尚未核可';
    const step = f.first !== null ? stepMs + ' 毫秒' : f.authorized === 'task' ? '原地操作' : '尚未起步';
    const prev = result.at(-1);
    if (prev?.control !== control || prev.approved !== approved || prev.step !== step) result.push(Object.freeze({ control, approved, step }));
  }
  return Object.freeze(result);
}


function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}
export const scenarios = freeze(fixtures);
export const demo = Object.freeze(Object.fromEntries(Object.entries(scenarios).map(([name, rows]) => [name, timeline(rows)])));
