
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { clipAt, classifyClip, contactFacts } from '../src/au/score-v2.js';
import { protocol, random, independent, measure, paired, blindMetrics, demonstration } from '../src/au/score-v2-eval.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixturesFile = 'src/au/score-v2-fixtures.json', practiceFile = 'src/au/score-v2-practice-key.json';

function digest(x) { return crypto.createHash('sha256').update(Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex'); }

function token(rand) { return Array.from({ length: 4 }, () => Math.floor(rand() * 4294967296).toString(16).padStart(8, '0')).join(''); }

function shuffle(xs, rand) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}


const dev = [
  ['sawVent', 'door', 'look'], ['nearBody', 'wall', 'fog'], ['nearMe', 'task', 'stale'],
  ['seenVenting', 'turn', 'animation'], ['seenVenting', 'timeout', 'short'], ['seenVenting', 'blocked', 'loop'],
];
const sealed = [
  ['sawKill', 'stale', 'look'], ['sawVent', 'fog', 'door'], ['nearBody', 'wall', 'turn'],
  ['followsMe', 'animation', 'timeout'], ['nearMe', 'blocked', 'loop'], ['sawVisualTask', 'wait', 'short'],
  ['seenVenting', 'missing', 'fog', 'kill'], ['seenVenting', 'noGoal', 'mixed', 'body'], ['seenVenting', 'loop', 'task', 'crowd'],
  ['seenVenting', 'door', 'look', 'limited'], ['seenVenting', 'turn', 'offline', 'accused'], ['seenVenting', 'wall', 'blocked', 'secondVent'],
];


function scenario(name, rand) {
  const frames = [], route = [];
  const goal = 5 + Math.floor(rand() * 7), y = Math.floor(rand() * 12000) / 1000;
  
  rand();
  const planMs = [0, 5000, 15000, null][Math.floor(rand() * 4)];
  const fault = ['offline', 'missing', 'timeout', 'stale'].includes(name);
  const waiting = ['wait', 'task', 'animation', 'door'].includes(name);
  const hazard = ['wall', 'loop', 'mixed', 'blocked'].includes(name);
  
  const intent = name === 'noGoal' || name === 'task' ? null : name === 'wait' ? 'wait' : 'go';
  let x = 0, alternative = 0, freeMs = 0;
  for (let i = 0; i <= 12; i++) {
    const door = name === 'door' && i < 10 || name === 'mixed' && i < 8 ? 'closed' : 'open';
    const control = ['task', 'animation'].includes(name) || fault && name !== 'stale' && i === 7 ? name : 'free';
    const canMove = control === 'free', open = door === 'open' && canMove && intent !== 'wait';
    const pathOpen = name === 'fog' ? null : name !== 'blocked';
    const paused = (name === 'look' || name === 'short') && i >= 4 && i < (name === 'look' ? 7 : 9);
    const back = name === 'turn' && i === 6;
    const direction = !open || paused || i < 4 ? null : hazard ? (i % 2 ? -1 : 1) : back ? -1 : 1;
    frames.push({ t: i * 500, x, y, remaining: intent ? goal - x : null, follow: null, fresh: name === 'look' && i === 4 || back,
      steps: null, planMs, intent, canMove, door, route: pathOpen, control, vision: name !== 'fog',
      direction, age: direction == null ? null : name === 'stale' && i === 7 ? 151 : 0, conflict: false });
    if (i < 4 || i === 12) continue;
    
    if (open && pathOpen && intent === 'go') {
      freeMs += 500;
      for (let tick = 1; tick <= 5; tick++) alternative = Math.min(goal * 10, alternative + 1);
    }
    route.push({ end: i * 500 + 500, x: alternative / 10 });
    if (direction && (!hazard || name === 'loop')) x += direction * 0.5;
  }
  const delta = alternative / 10 - x;
  const unknown = !intent && !waiting || name === 'fog' || hazard && delta < 1;
  const index = fault ? 0 : unknown ? 1 : hazard && delta >= 1 ? 2 : waiting ? 3 : 4;
  const reason = ['控制或觀察時效異常', '缺授權、視野或已知可走的替代路', '已知直路可多推進至少一格，沒有新增違規',
    '等門、操作器、動畫或原地等待有效', '觀察、回頭或短停後繼續推進，未損及目標'][index];
  return { clip: { continuous: true, frames }, answer: { label: protocol.labels[index], reason, freeMs, route, delta } };
}


function addScene(clip, anchor, tracks, request, push, frame) {
  const goal = clip.frames[0].intent;
  push(anchor, 'intent', { goal: goal ?? 'cancel', approved: !!goal, until: anchor + 6000 });
  for (const r of clip.frames) {
    const { t, intent, canMove, door, route, control, vision, direction, age, conflict, ...motion } = r;
    frame(anchor + t, { canMove, door, route, control, visibleTracks: vision ? tracks : null, idle: false, motion });
    if (direction != null) push(anchor + t, 'action', { kind: 'move', request: ++request, target: 0, source: 'policy',
      observed: anchor + t - age, direction, applied: true, revoked: false });
  }
  return request;
}


function practiceClip(clip) {
  const events = [];
  
  function push(at, type, data) {
    return events.push({ v: 2, sourceKind: 'synthetic', gameId: 1, connection: 1, round: 1, phaseEpoch: 1, meetingId: 0,
      goalEpoch: type === 'start' ? 0 : 1, seq: events.length + 1, at, type, data });
  }
  
  function frame(at, data) {
    push(at, 'frame', { inVent: false, lightsOff: false, cooldownReady: true, body: false, tasks: [], ...data });
  }
  push(0, 'start', { role: 'crew', state: 'field', dead: false });
  const track = { id: 1, color: 4, x: 1, y: 0, dist: 1, camera: true, lit: true, clear: true, invisible: false,
    vent: false, ambiguous: false, team: false };
  addScene(clip, 0, [track], 0, push, frame);
  push(6000, 'end', {});
  return clipAt(events, 0);
}


function whole(row, i, n, rand) {
  const [kind, first, second, profile] = row, scenes = [first, second], role = i < n / 2 ? 'crew' : 'imp';
  const gameId = 1 + Math.floor(rand() * 2000000000), events = [], answers = [];
  let phaseEpoch = 1, goalEpoch = 0, meetingId = 0, probeId = 0, request = 0;
  
  function push(at, type, data) {
    if (type === 'phase') { phaseEpoch++; goalEpoch++; if (data.state === 'meeting') meetingId++; }
    if (type === 'intent') goalEpoch++;
    return events.push({ v: 2, sourceKind: 'synthetic', gameId, connection: 1, round: 1, phaseEpoch, meetingId, goalEpoch,
      seq: events.length + 1, at, type, data });
  }
  
  function track(id, x) {
    return { id, color: 4, x, y: 0, dist: Math.abs(x), camera: true, lit: true, clear: true, invisible: false, vent: false, ambiguous: false, team: false };
  }
  const tracks = [track(1, 1 + Math.floor(rand() * 3))];
  let close = null, told = -Infinity, evidenceId = 100;
  
  function contact(at, f) {
    const p = f.visibleTracks?.find(t => t.id === 1);
    if (role !== 'crew' || !p || p.dist > 4 || f.control !== 'free' || !f.canMove || f.inVent) {
      close = null;
      return;
    }
    const pos = f.self ?? f.motion;
    close ??= { since: at, together: at, walked: 0, following: false };
    if (pos && close.pos) close.walked += Math.hypot(pos.x - close.pos.x, pos.y - close.pos.y);
    close.pos = pos;
    
    function add(type, since) {
      if (type === kind && since === 0) return;
      push(at, 'evidence', { kind: type, instanceId: evidenceId++, track: 1, bodyId: null, since,
        moved: type === 'followsMe' ? close.walked : null, sourceAt: at, copy: false, delta: null });
    }
    const facts = contactFacts(close, at, told);
    if (facts.notify) {
      if (facts.follow) { add('followsMe', close.since); close.following = true; }
      add('nearMe', close.since);
      told = close.since = at; close.walked = 0;
    }
    if (facts.together) {
      add('withMeMinute', close.together); close.together = at;
    }
  }
  
  function frame(at, options = {}) {
    push(at, 'frame', { visibleTracks: tracks, inVent: false, lightsOff: false, canMove: true, cooldownReady: true, body: false,
      tasks: [], door: 'open', route: true, control: 'free', idle: true, motion: null, ...options });
    contact(at, events.at(-1).data);
  }
  
  function probe(at) { push(at, 'probe', { id: ++probeId }); }
  const phase = { role, state: 'field', dead: false };
  push(0, 'start', phase); frame(0, { self: { x: 0, y: 0 } }); probe(0);
  
  if (profile === 'accused') {
    push(1000, 'phase', { ...phase, state: 'meeting' });
    push(2000, 'claim', { claimId: 4, sourceAt: 2000, copy: false, speaker: 3, target: 0, kind: 'accuse',
      question: false, hearsay: false, ambiguous: false, eligible: true });
    push(8000, 'phase', phase); frame(8000); probe(8000);
  }
  if (profile === 'kill') {
    push(20000, 'intent', { goal: 'kill', target: 2, approved: true, until: 21000 });
    frame(20000, { killButton: { target: 2, awaiting: false }, visibleTracks: [...tracks, track(2, 1)] });
    push(20000, 'action', { kind: 'kill', request: ++request, target: 2, source: 'policy',
      observed: 20000, direction: 0, applied: true, revoked: false });
    for (const result of ['done', 'death']) push(20200, 'receipt', { kind: 'kill', request, target: 2, result, step: null, taskKind: null });
    probe(20200);
  }
  const start = 30000 + Math.floor(rand() * 4000), duplicate = start + 15000;
  const body = kind === 'nearBody' || profile === 'body' ? { id: 1, victim: null, x: 2, y: 1, dist: 2.24 } : false;
  const original = { kind, instanceId: 1, track: 1, bodyId: kind === 'nearBody' ? 1 : null, since: ['nearMe', 'followsMe'].includes(kind) ? 0 : null,
    moved: kind === 'followsMe' ? 13 : null, sourceAt: start, copy: false, delta: null };
  const environment = { visibleTracks: profile === 'crowd' ? [...tracks, track(2, 3), track(3, 4)] : tracks,
    body, cooldownReady: profile !== 'limited' };
  frame(start, { ...environment, self: { x: kind === 'followsMe' ? 13 : 0, y: 0 }, inVent: role === 'imp' }); push(start, 'evidence', original); probe(start);
  if (profile === 'secondVent') {
    frame(start + 8000, { inVent: true });
    push(start + 8000, 'evidence', { ...original, instanceId: 7, sourceAt: start + 8000 }); probe(start + 8000);
  }
  frame(duplicate, environment); push(duplicate, 'evidence', { ...original, copy: true }); probe(duplicate);
  for (const at of [start + 59999, start + 60000, duplicate + 60000, start + 120000, duplicate + 120000]) { frame(at); probe(at); }
  const next = 180000;
  frame(next, { lightsOff: i % 2 === 0, inVent: role === 'imp' });
  push(next, 'evidence', { ...original, kind: role === 'imp' ? 'seenVenting' : kind === 'sawVent' ? 'sawVent' : 'sawVisualTask',
    bodyId: null, since: null, moved: null, sourceAt: next, instanceId: 2 });
  probe(next);
  for (const [j, scene] of scenes.entries()) {
    const anchor = protocol.anchors[j], { clip, answer } = scenario(scene, rand);
    answers.push(answer);
    request = addScene(clip, anchor, tracks, request, push, frame);
    probe(anchor + 6000);
  }
  close = null;
  push(310000, 'phase', { ...phase, state: 'meeting' });
  push(311000, 'claim', { claimId: 3, sourceAt: 311000, copy: false, speaker: 1, target: role === 'crew' ? 2 : 0, kind: 'accuse',
    question: false, hearsay: false, ambiguous: false, eligible: true });
  probe(311000);
  push(320000, 'public', { id: 1, kind: 'exile', seat: 2, faction: i % 2 ? 'crew' : null }); probe(320000);
  push(330000, 'phase', phase); frame(330000, { visibleTracks: [] }); probe(330000);
  frame(360000, { visibleTracks: [track(3, 4), track(4, 5)] }); probe(360000); push(360000, 'end', {});
  const group = token(rand), source = token(rand), origin = gameId, template = digest([role, row]);
  const game = { group, source, origin, template, role, newId: 2, events };
  game.content = canonical(game);
  return { game, answers, winner: rand() < 0.5 };
}


function canonical(game) {
  return digest(game.events.map(({ type, data: d }) => [type, d.role, d.state, d.kind, d.copy, d.goal, d.control, d.door,
    d.route, d.visibleTracks?.length, d.direction, d.motion?.fresh, d.motion?.steps, d.motion && d.motion.x > 0]));
}

function question(clip, answer, group, rand) {
  const code = token(rand);
  return { blind: { code, clip }, key: { code, group, ...answer, fingerprint: digest(clip) } };
}

export function development() {
  const rand = random(32);
  const games = dev.map((row, i) => whole(row, i, dev.length, rand).game);
  assert(independent(games));
  const questions = shuffle(['look', 'mixed', 'task', 'noGoal', 'timeout'], rand).map((name, i) => {
    const { clip, answer } = scenario(name, rand);
    return question(practiceClip(clip), answer, i, rand);
  });
  return { fixtures: { games, practice: questions.map(q => q.blind) }, key: questions.map(q => q.key) };
}


function generate(seed) {
  const rand = random(seed), batch = sealed.map((row, i) => whole(row, i, sealed.length, rand));
  const games = batch.map(x => x.game);
  assert(independent([...development().fixtures.games, ...games]), '整局來源或模板重複，資料不足');
  const questions = batch.flatMap(({ game, answers }) => protocol.anchors.map((anchor, i) =>
    question(clipAt(game.events, anchor), answers[i], game.group, rand)));
  const visible = development().fixtures;
  const knownClips = new Set([...visible.practice.map(x => digest(x.clip)),
    ...visible.games.flatMap(g => protocol.anchors.map(anchor => digest(clipAt(g.events, anchor))))]);
  for (const { key } of questions) {
    assert(!knownClips.has(key.fingerprint), '片段重複，資料不足');
    knownClips.add(key.fingerprint);
  }
  const mapping = questions.map((q, i) => ({ code: q.key.code, group: q.key.group, anchor: protocol.anchors[i % 2] }));
  return { games, blind: shuffle(questions.map(q => q.blind), rand), key: questions.map(q => q.key), mapping,
    outcomes: batch.map(x => ({ group: x.game.group, winner: x.winner })) };
}


export function predict(blind) { return blind.map(({ code, clip }) => ({ code, label: classifyClip(clip).label })); }

export function verifyMapping(blind, key, output) {
  const hashes = new Map(blind.map(x => [x.code, digest(x.clip)]));
  assert.equal(hashes.size, blind.length); assert.equal(hashes.size, key.length);
  for (const k of key) assert.equal(hashes.get(k.code), k.fingerprint, '盲片與鍵錯配');
  return blindMetrics(key, output);
}

export function controls(blind, key, output) {
  const [, unknown, error, , style] = protocol.labels;
  const results = [];
  for (const [name, guess, index] of [['全猜失誤', () => error, 1], ['全猜未知', () => unknown, 2],
    ['交換合理風格與失誤', t => t === style ? error : t === error ? style : t, 1]]) {
    const m = verifyMapping(blind, key, key.map(({ code, label }) => ({ code, label: guess(label) })));
    assert.equal(m.rates[index].pass, false);
    results.push({ name, failed: true, rates: m.rates, matrix: m.matrix });
  }
  const wrong = key.map((x, i) => ({ ...x, code: key[(i + 1) % key.length].code }));
  assert.throws(() => verifyMapping(blind, wrong, output), /錯配/);
  results.push({ name: '錯配答案鍵', failed: true, reason: '盲片內容指紋不符' });
  return results;
}


function freeze() {
  const files = ['src/au/values.js', 'src/au/score-v2.js', 'src/au/score-v2-eval.js', 'scripts/check-au-score-v2.js',
    'test/au-score-v2.test.js', 'workbench/modules/au.js', 'workbench/page.html'];
  return { protocol, files: Object.fromEntries(files.map(file => [file, digest(fs.readFileSync(path.join(root, file)))])) };
}

function archive(mode) {
  const base = fs.realpathSync(process.env.AU_EVIDENCE);
  const relative = path.relative(fs.realpathSync(os.tmpdir()), base).split(path.sep);
  assert(relative.length >= 2 && relative[0] !== '..' && !path.isAbsolute(relative[0]) &&
    relative.at(-2) === 'handoff' && /^au-phase2(-r\d+)?$/.test(relative.at(-1)), '只允許隔離交接區');
  const dir = path.join(base, 'sealed');
  if (mode === 'freeze') fs.mkdirSync(dir);
  assert.equal(fs.realpathSync(dir), dir);
  return dir;
}

function evaluate(batch, output) {
  const { games, key, blind, mapping, outcomes } = batch;
  assert.equal(mapping.length, blind.length);
  assert.equal(new Set(mapping.map(x => x.code)).size, mapping.length);
  assert.equal(new Set(mapping.map(x => x.group + '/' + x.anchor)).size, mapping.length);
  for (const row of mapping) {
    const game = games.find(g => g.group === row.group);
    assert(game && protocol.anchors.includes(row.anchor) && game.content === canonical(game));
    assert.equal(key.find(k => k.code === row.code)?.group, row.group);
    assert.deepEqual(blind.find(x => x.code === row.code)?.clip, clipAt(game.events, row.anchor));
  }
  const blindResult = verifyMapping(blind, key, output);
  const controlsResult = controls(blind, key, output), groups = games.map(measure), main = paired(groups);
  const note = !blindResult.complete || main.point == null ? '資料不足，維持現行' :
    blindResult.pass && main.supported ? main.note : '差距不明，維持現行';
  return { note, main, groups, blind: blindResult, controls: controlsResult, wins: outcomes.filter(x => x.winner).length,
    limitation: '純合成對照，未使用真人樣本。函式交付口受控注入，沒有重現線上故障、評估真人勝率或更動遊戲。' };
}

function run(mode) {
  const dir = archive(mode);
  
  function read(name) {
    const file = path.join(dir, name + '.json');
    assert(fs.lstatSync(file).isFile());
    const raw = fs.readFileSync(file, 'utf8'), value = JSON.parse(raw);
    assert.equal(digest(Buffer.from(raw)), digest(value));
    return value;
  }
  
  function write(name, value) {
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(value), { flag: 'wx' });
    return digest(value);
  }
  if (mode === 'freeze') return { freeze: write('freeze', freeze()) };
  const frozen = read('freeze');
  assert.deepEqual(frozen, freeze(), '凍結後程式或協議異動');
  const base = digest(frozen);
  if (mode === 'generate') {
    const seed = crypto.randomBytes(4).readUInt32LE();
    const seedHash = write('seed', { seed, base });
    const batch = generate(seed);
    const files = Object.fromEntries(Object.entries(batch).map(([name, value]) => [name, write(name, value)]));
    return { generated: write('generated', { base, seedHash, files }), blind: files.blind };
  }
  const generated = read('generated'), blind = read('blind');
  assert.equal(generated.base, base); assert.equal(generated.files.blind, digest(blind));
  assert.equal(blind.length, protocol.clips);
  assert.equal(new Set(blind.map(x => x.code)).size, blind.length);
  const link = { base, generated: digest(generated), input: digest(blind) };
  if (mode === 'predict') {
    const output = write('predictions', predict(blind));
    return { ...link, output, lock: write('lock', { ...link, output }) };
  }
  assert(['reveal', 'verify'].includes(mode));
  const lock = read('lock'), output = read('predictions');
  assert.deepEqual(lock, { ...link, output: digest(output) });
  assert.deepEqual(output, predict(blind), '鎖定預測不符');
  const seedFile = read('seed');
  assert.equal(generated.seedHash, digest(seedFile)); assert.equal(seedFile.base, base);
  const batch = { blind, games: read('games'), key: read('key'), mapping: read('mapping'), outcomes: read('outcomes') };
  for (const [k, v] of Object.entries(batch)) assert.equal(generated.files[k], digest(v));
  assert.deepEqual(batch, generate(seedFile.seed), '種子重建不一致');
  const report = { lock: digest(lock), ...evaluate(batch, output) };
  if (mode === 'reveal') write('report', report);
  else assert.deepEqual(read('report'), report);
  const { main, groups, note, controls, limitation } = report;
  return { report: digest(report), lock: report.lock, note, groups: groups.length, valid: groups.filter(g => g.valid).length,
    drift: ['a', 'b'].map(k => groups.filter(g => g[k]).length), point: main.point, interval: main.interval,
    counts: report.blind.counts, rates: report.blind.rates, controls: controls.map(x => x.failed), limitation };
}

function checkDevelopment() {
  const { fixtures, key } = development();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, fixturesFile))), fixtures);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, practiceFile))), key);
  const groups = fixtures.games.map(measure);
  assert(groups.every(x => x.valid && !x.b && !x.faults.length));
  const output = predict(fixtures.practice);
  verifyMapping(fixtures.practice, key, output);
  const checks = controls(fixtures.practice, key, output);
  return { development: demonstration(fixtures).games.length, practice: output.length, controls: checks.length,
    fixtureHash: digest(fixtures), note: '限開發與練習，未讀取正式封存批' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  assert(process.argv.length <= 3 && (!mode || ['freeze', 'generate', 'predict', 'reveal', 'verify'].includes(mode)));
  console.log(JSON.stringify(mode ? run(mode) : checkDevelopment(), null, 2));
}
