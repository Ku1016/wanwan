
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { receive, replay, scenarios, demo } from '../src/au/replay.js';
import panel from '../workbench/modules/au.js';

const session = { connection: 1, round: 1, phase: 1, goal: 1 };

function trial(edit, name = 'kill') {
  const rows = structuredClone(scenarios[name]);
  edit(rows, type => rows.find(e => e.type === type));
  rows.sort((a, b) => a.at - b.at).forEach((e, i) => { e.seq = i + 1; });
  return replay(rows);
}

function event(e, type, at = e.at, data = {}) {
  if (type === 'pending' || type === 'rejected') data = { request: 1, ...data };
  return { ...e, type, at, data };
}

test('FR-32：合成回放從模組按鍵到實際位移，核可往返算進第一步，新目標推論分開', () => {
  const r = replay(scenarios.kill);
  assert.equal(r.approvals, 1);
  assert.deepEqual(r.timing, { press: 20, death: 100, ready: 140, grant: 160, first: 200, policy: 240, moved: 260 });
  assert.deepEqual([r.stepMs, r.policyMs, r.totalMs, r.displacementMs], [60, 80, 100, 160]);
  assert.deepEqual([r.approved, r.outcome], ['depart', 'away']);
  assert.ok(r.frames.some(f => f.proposal && !f.sent));
  assert.ok(r.frames.some(f => f.sent && f.control_source === 'navigation' && f.action_mask === 0));
  for (const wait of [0, 5000, 15000, Infinity]) {
    const delayed = trial((rows, get) => {
      if (wait === Infinity) rows.splice(rows.indexOf(get('thought')), 1);
      else get('thought').at = wait;
    });
    assert.deepEqual(delayed.timing, r.timing);
    assert.equal(delayed.thoughtAt, Number.isFinite(wait) ? wait : null);
  }
  assert.equal(r.thoughtAt, 15000);
  const slow = trial((rows, get) => { get('policy').at = 660; get('policy').data.observed = 600; });
  assert.deepEqual([slow.stepMs, slow.policyMs], [60, 500]);
  const expired = trial((rows, get) => { get('policy').at = 660; });
  assert.deepEqual([expired.stepMs, expired.policyMs], [60, Infinity]);
  const stalled = trial((rows, get) => { get('apply').at = 340; get('apply').data.observed = 320; });
  assert.equal(stalled.stepMs, 200);
  const lost = trial(rows => rows.splice(0, rows.length, ...rows.filter(e => !['apply','policy'].includes(e.type))));
  assert.deepEqual([lost.stepMs, lost.policyMs, lost.displacementMs], [Infinity, Infinity, Infinity]);
  assert.equal(lost.outcome, 'missing');
});

test('FR-32：串流分包、黏包、重送和重啟只重建一次，有缺口、異版、超限或跨代就不拼接', () => {
  const rows = scenarios.kill, wire = rows.map(e => JSON.stringify(e) + '\n'), all = wire.join('');
  const expected = replay(rows);
  assert.deepEqual(receive([all.slice(0, 12), all.slice(12), all], session), expected);
  assert.deepEqual(receive(wire.flatMap(s => [s, s]), session), expected);
  assert.deepEqual(receive([all], session), expected);
  const invalid = chunks => assert.throws(() => receive(chunks, session), /回放/);
  invalid(wire.slice(2));
  invalid([...wire.slice(0, 2), ...wire.slice(3)]);
  invalid([wire[1], wire[0], ...wire.slice(2)]);
  invalid([all.slice(0, -1)]);
  invalid(wire.slice(0, -1));
  invalid(['x'.repeat(4097)]);
  invalid([all.repeat(1000)]);
  for (const field of ['connection', 'round', 'phase', 'goal']) {
    assert.throws(() => receive([all], { ...session, [field]: 2 }), /回放/);
    const bad = structuredClone(rows);
    bad[2][field]++;
    assert.throws(() => replay(bad), /回放/);
  }
  for (const patch of [{ v: 2 }, { at: -2 }, { type: 'chat' }, { data: { hidden: 2 } }, { round: '1' }]) {
    invalid([JSON.stringify({ ...rows[0], ...patch }) + '\n', all]);
  }
  invalid([wire[0], JSON.stringify({ ...rows[0], at: 1 }) + '\n', all]);
  const backwards = structuredClone(rows);
  backwards[4].at = 0;
  assert.throws(() => replay(backwards), /回放/);
});

test('FR-32、D-13：同批停止與切場優先，缺證明、手動、保護、在管或同代預約皆不代走', () => {
  for (const type of ['stop','meeting','endMeeting','dead','disconnect','replace','roundEnd','manual']) {
    const r = trial((rows, get) => { rows.push(event(get('grant'), type)); });
    assert.deepEqual([r.approvals, r.stepMs, r.outcome], [0, null, type]);
    const late = trial((rows, get) => { rows.push(event(get('apply'), type)); });
    assert.equal(late.timing.first, null);
  }
  for (const type of ['press','death','done','intent']) {
    const r = trial((rows, get) => rows.splice(rows.indexOf(get(type)), 1));
    assert.equal(r.approvals, 0);
    assert.equal(r.outcome, 'unknown');
  }
  for (const [type, patch] of [
    ['press', { byGoal: false }], ['death', { confirmed: false }], ['done', { target: 9 }],
    ['death', { impostor: false }], ['death', { alive: false }], ['death', { vent: true }],
    ['death', { meeting: true }], ['death', { target: 4 }], ['done', { success: false }],
    ['grant', { branch: 'go' }], ['grant', { from: 7 }], ['grant', { route: 0 }],
    ['grant', { vent: true }], ['grant', { alive: false }], ['grant', { canMove: false }],
  ]) assert.equal(trial((_, get) => Object.assign(get(type).data, patch)).approvals, 0, type + JSON.stringify(patch));
  for (const k of ['alive','vent','canMove','meeting','impostor']) {
    assert.throws(() => trial((_, get) => { delete get('death').data[k]; }), /回放/);
  }
  for (const reason of ['planning','idle','body','pending']) {
    assert.equal(trial((rows, get) => rows.push(event(get('done'), reason, 110))).approvals, 0);
  }
  const refused = trial((rows, get) => rows.push(event(get('done'), 'pending', 110), event(get('done'), 'rejected', 150)));
  assert.equal(refused.approvals, 1);
  const stale = trial((rows, get) => rows.push({ ...event(get('done'), 'planning', 110), phase: 0 }));
  assert.equal(stale.approvals, 1);
  assert.equal(trial((_, get) => { get('intent').data.then = 'go'; }).approvals, 0);
  const explicit = trial((_, get) => {
    get('intent').data.then = get('grant').data.branch = 'go';
    get('intent').data.room = get('grant').data.room = 2;
  });
  assert.equal(explicit.approved, 'go');
  assert.notEqual(explicit.outcome, 'away');
  const duplicate = trial((rows, get) => rows.push(structuredClone(get('grant')), structuredClone(get('done'))));
  assert.equal(duplicate.approvals, 1);
  assert.equal(trial((_, get) => { get('death').at = 521; get('done').at = 522; }).approvals, 0);
});

test('FR-32：不算舊方向或過期建議，不靠新目標重設年齡，動畫與離場硬上限各自計時', () => {
  for (const patch of [{ dir: -1 }, { dir: 0 }, { observed: 1 }, { observed: 201 }]) {
    const r = trial((_, get) => Object.assign(get('apply').data, patch));
    assert.equal(r.stepMs, Infinity);
  }
  const warm = trial((rows, get) => {
    rows.push(event(get('press'), 'warm', 50, { dir: 1, branch: 'depart' }));
    Object.assign(get('apply').data, { source: 'warm', observed: 50 });
  });
  assert.equal(warm.stepMs, 60);
  for (const [observed, branch] of [[49, 'depart'], [50, 'go']]) {
    assert.equal(trial((rows, get) => {
      rows.push(event(get('press'), 'warm', observed, { dir: 1, branch }));
      Object.assign(get('apply').data, { source: 'warm', observed });
    }).stepMs, Infinity);
  }
  for (const observed of [140, 241]) assert.equal(trial((_, get) => { get('policy').data.observed = observed; }).policyMs, Infinity);
  for (const ms of [1999, 2000, 2001]) {
    const r = trial(rows => {
      for (const e of rows) if (e.at >= 140 && e.type !== 'end') {
        e.at += ms - 60;
        if (e.data.observed !== undefined) e.data.observed += ms - 60;
      }
    });
    assert.equal(r.approvals, ms < 2000 ? 1 : 0);
    assert.equal(r.timing.first, ms < 2000 ? 200 + ms - 60 : null);
    if (ms >= 2000) assert.equal(r.reason, 'expired');
  }
  for (const [dist, result] of [[2.9, 'short'], [3, 'away']]) {
    const r = trial((rows, get) => {
      const last = rows.findLast(e => e.type === 'move');
      last.at = get('grant').at + 6000;
      last.data.dist = dist;
    });
    assert.equal(r.outcome, result);
  }
});

test('FR-32：等門三秒零側移，任務沿用操作器與步數，關閉畫面不算完成', () => {
  const door = replay(scenarios.door), task = replay(scenarios.task);
  assert.equal(door.stepMs, 40);
  const waiting = door.frames.filter(f => f.control_source === 'door');
  assert.equal(waiting.at(-1).at - waiting[0].at, 3000);
  assert.ok(waiting.every(f => !f.sent && !f.action_mask && !f.escape));
  assert.ok(task.frames.some(f => f.delta > 0 && f.minigame_open && f.control_source === 'operator'));
  assert.ok(task.frames.every(f => !f.ui_active && !f.gestures && !f.sent && !f.action_mask));
  assert.deepEqual([task.outcome, task.stepMs], ['progress', null]);
  assert.equal(trial(rows => rows.forEach(e => { if (e.type === 'task') e.data.step = 0; }), 'task').outcome, 'unknown');
  const blind = trial(rows => rows.forEach(e => { if (e.type === 'door') e.data.open = null; }), 'door');
  assert.equal(blind.stepMs, null);
  for (const [name, type] of [['door','door'], ['task','task']]) {
    const held = trial((rows, get) => rows.push(event(get(type), 'apply', 1500, { source: 'navigation', observed: 1490, dir: 1 })), name);
    assert.ok(held.frames.filter(f => f.at === 1500).every(f => !f.sent));
  }
});

test('FR-32：工作台只收三欄合成時間線，離線選擇、重播、換場不被舊計時覆蓋', () => {
  const data = panel.data({ bridgeDir: '', readTail: () => [] }).blocks[0].synthetic;
  assert.deepEqual(data, demo);
  assert.deepEqual(Object.keys(data), ['kill','door','task']);
  for (const frames of Object.values(data)) {
    assert.ok(frames.length > 1);
    for (const row of frames) assert.deepEqual(Object.keys(row), ['control','approved','step']);
  }
  const source = fs.readFileSync(new URL('../workbench/page.html', import.meta.url), 'utf8');
  const html = source.slice(source.indexOf('function auReplay('), source.indexOf('const VIEWS ='));
  const timers = new Map();
  let pick, click, n = 0;
  const $ = (tag, attrs = {}, kids = []) => ({ tag, attrs, textContent: attrs.text, kids: [kids].flat(), isConnected: true });
  const view = vm.runInNewContext(html + '\nauView', { $, plain: () => [],
    segEl: (_, entries, cur, fn) => { pick = fn; return $('div'); },
    btnOf: (_, name, fn) => { click = fn; return $('button', { text: name }); },
    setTimeout: fn => { timers.set(++n, fn); return n; }, clearTimeout: key => timers.delete(key) });
  const items = view({}, { items: [{ b: { emptyGame: true, synthetic: data } }] });
  const el = items.find(it => it.k === 'au|replay').make();
  const content = e => [e.textContent, ...e.kids.map(content)].join(' ');
  const finish = () => { for (const [k, fn] of timers) { timers.delete(k); fn(); assert.ok(n < 80); } };
  assert.match(content(el), /合成示範/);
  click();
  const first = content(el);
  finish();
  assert.notEqual(content(el), first);
  assert.match(content(el), /60 毫秒/);
  click(); pick('door'); finish();
  assert.match(content(el), /40 毫秒/);
  pick('task'); finish();
  assert.match(content(el), /任務/);
  assert.doesNotMatch(content(el), /毫秒/);
});

test('FR-32：合成重播穿插在原動作兩份回執中，命令、次序與通知完全相同', async () => {
  const { createAuBody, LIVE } = await import('../src/au.js');
  
  async function collect(withReplay, then) {
    const sent = [], told = [], stamp = { round: 'test', mtg: '' };
    const state = { ...stamp, ok: true, scene: 'game', freeplay: true, map: 'Polus', players: [], tasks: [], bodies: [],
      me: { name: '合成', pos: [1, 2], room: 'Specimens', impostor: true, dead: false, role: 'Phantom' },
      rooms: ['Electrical','Specimens'], impostor: { inVent: false } };
    const mod = { connected: () => true, async ask(req) {
      if (req.do === 'state') return state;
      sent.push(req);
      return { ok: true, ...stamp, goalId: 'g' + sent.length, note: '已接受' };
    } };
    const body = createAuBody({ ...LIVE, mod, learned: null, now: () => 10000, later: () => {}, tell: async e => told.push(e) });
    body.feed(state);
    assert.ok((await body.act('kill', { player: '假人 2', then })).ok);
    body.onModEvent({ ...stamp, event: 'killed', victim: '假人 2', byGoal: true, sourceGoal: 'g1' });
    if (withReplay) for (const rows of Object.values(scenarios)) replay(rows);
    body.onModEvent({ ...stamp, event: 'goal', goal: 'kill', goalId: 'g1', status: 'done', note: '已確認擊殺' });
    await new Promise(resolve => setImmediate(resolve));
    return { sent, told, hud: body.hudOf() };
  }
  for (const [then, goal] of [['','depart'], ['Electrical','go'], ['vent','vent']]) {
    const base = await collect(false, then);
    assert.deepEqual(base.sent.map(r => r.goal), ['kill', goal]);
    assert.deepEqual(await collect(true, then), base);
  }
});

test('FR-32：核可漏回與合法不動各列原因，剛出管按即時證據，未核准方向不當成首步', () => {
  const missed = trial((rows, get) => rows.splice(rows.indexOf(get('grant')), 1));
  assert.deepEqual([missed.stepMs, missed.outcome], [Infinity, 'missing']);
  const unavailable = trial((_, get) => { get('grant').data.route = 0; });
  assert.deepEqual([unavailable.stepMs, unavailable.reason], [null, 'noRoute']);
  const blocked = trial((rows, get) => rows.push(event(get('done'), 'pending', 110), event(get('done'), 'stop', 500)));
  assert.deepEqual([blocked.approvals, blocked.outcome], [0, 'stop']);
  const vent = trial((_, get) => { get('intent').data.then = get('grant').data.branch = 'vent'; });
  assert.equal(vent.approved, 'vent');
  assert.equal(vent.stepMs, null);
  const fresh = trial((rows, get) => {
    for (const e of rows) {
      e.at += 300;
      if (e.data.observed !== undefined) e.data.observed += 300;
    }
    rows.push(event(get('press'), 'snapshot', 0, { vent: true }));
  });
  assert.equal(fresh.stepMs, 60);
  const invalid = trial((rows, get) => rows.push(event(get('apply'), 'ready', 190, { canMove: false, route: 0 })));
  assert.equal(invalid.timing.first, null);
  assert.ok(replay(scenarios.kill).frames.some(f => f.sight?.actors.length && !f.sight.door));
});

test('FR-32：合法等門、動畫、倒數與主動等待都能檢出殘留側移，零位移不推論進度', () => {
  for (const reason of ['animation','countdown','hold','door']) {
    const r = trial((rows, get) => {
      
      rows.push(event(get('door'), 'ready', 3020, { canMove:true, route:1 }));
      rows.push(event(get('door'), 'hold', 700, { reason }));
      rows.push(event(get('door'), 'apply', 900, { source: 'escape', dir: -1, observed: 890 }));
    }, 'door');
    const f = r.frames.find(f => f.at === 900);
    assert.deepEqual([f.control_source, f.escape, f.applied, f.sent, f.action_mask], [reason, true, -1, 0, 0]);
    assert.equal(r.violations, 1);
    assert.equal(r.stepMs, 40);
  }
});

test('FR-32：身分一旦看丟不續追，核對期限包含第 500 毫秒，按鍵之後不補猜誰死亡', () => {
  const lost = trial((rows, get) => rows.push(event(get('intent'), 'sight', 10, { actors: [], door: null })));
  assert.equal(lost.approvals, 0);
  for (const delay of [500,501]) {
    const r = trial(rows => {
      for (const e of rows) if (e.at >= 100) {
        e.at += delay - 80;
        if (e.data.observed !== undefined) e.data.observed += delay - 80;
      }
    });
    assert.equal(r.approvals, Number(delay === 500));
  }
  const truncated = trial((rows, get) => {
    rows.push(event(get('grant'), 'disconnect', 170));
  });
  assert.equal(truncated.frames.at(-1).control_source, 'idle');
  assert.equal(truncated.timing.first, null);
});

test('FR-32：不同要求的拒絕不能解鎖待確認停止，重複拒絕也不抵消另一張單', () => {
  for (const ids of [[2], [1,1], [1,2]]) {
    const r = trial((rows, get) => {
      for (const request of [1,2]) rows.push(event(get('done'), 'pending', 110, { request }));
      for (const request of ids) rows.push(event(get('done'), 'rejected', 150, { request }));
    });
    assert.equal(r.approvals, Number(new Set(ids).size === 2));
  }
});

test('FR-32：來源有正式紀錄時示範與折線、摘要及檔案隔離，只換示範不會換人或換局', () => {
  const original = [{ at: 12345, game: 'synthetic-control', phase: '行動', fear: 17, impulse: 29, bored: 8, sus: {} }];
  const before = structuredClone(original);
  const blocks = panel.data({ bridgeDir: '', readTail: () => original, now: () => 12346, esc: String }).blocks;
  assert.deepEqual(blocks[0].synthetic, demo);
  assert.deepEqual(blocks[0].au.at, [12345]);
  assert.deepEqual(blocks[1].au.data.map(line => line.points), [[17],[29],[8]]);
  assert.deepEqual(original, before);
  assert.equal(JSON.stringify(blocks.slice(1)).includes('合成示範'), false);
});


function permutations(edit) {
  return [false,true].map(reverse => trial((rows,get) => {
    edit(rows, get);
    if (reverse) rows.reverse();
  }));
}

test('FR-32：新路況與同幀控制先核對，失去控制時撤銷方向、暖路及策略', () => {
  for (const [type,data] of [
    ['ready',{ canMove:true, route:0 }], ['ready',{ canMove:true, route:-1 }],
    ['ready',{ canMove:false, route:1 }], ['hold',{ reason:'animation' }],
  ]) {
    for (const at of [190,200]) for (const r of permutations((rows,get) =>
      rows.push(event(get('apply'), type, at, data)))) {
      const frame = r.frames.find(f => f.at === 200);
      assert.deepEqual([frame.applied, frame.sent, r.timing.first, r.violations], [1,0,null,1]);
      assert.notEqual(r.outcome, 'away');
      assert.equal(r.timing.policy, null);
    }
  }
  for (const [observed,first] of [[170,null],[190,200]]) {
    for (const r of permutations((rows,get) => {
      rows.push(event(get('apply'), 'ready', 170, { canMove:false, route:0 }),
        event(get('apply'), 'ready', 190, { canMove:true, route:1 }));
      get('apply').data.observed = observed;
    })) {
      assert.equal(r.timing.first, first);
      assert.equal(r.violations, first ? 0 : 1);
      assert.equal(r.timing.policy, null, '180 毫秒的觀察在恢復可動以前');
      if (first) assert.equal(r.stepMs, 10);
    }
  }
  const turned = trial((rows,get) => {
    rows.push(event(get('apply'), 'ready', 190, { canMove:true, route:-1 }));
    Object.assign(get('apply').data, { observed:190, dir:-1 });
  });
  assert.deepEqual([turned.timing.first, turned.violations], [200,0]);
});

test('FR-32：同幀新代待決不可遺漏，兩代要求、拒絕與預約互不抵消', () => {
  for (const ms of [160,161]) for (const r of permutations((rows,get) => {
    rows.push(event(get('grant'), 'pending', ms), event(get('done'), 'rejected', 180));
  })) {
    assert.equal(r.timing.first, null);
    assert.equal(r.violations, 1);
    assert.notEqual(r.outcome, 'away');
  }
  for (const r of permutations((rows,get) => {
    rows.push(event(get('grant'), 'pending', 160), event(get('grant'), 'rejected', 190));
    get('apply').data.observed = 190;
  })) assert.deepEqual([r.timing.first, r.violations], [200,0]);
  const duplicate = trial((rows,get) => rows.push(event(get('done'), 'pending', 110),
    event(get('done'), 'rejected', 120), event(get('done'), 'pending', 150)));
  assert.equal(duplicate.approvals, 1, '同張舊單重送不再待決');
  const prior = trial((rows,get) => rows.push(event(get('done'), 'pending', 170), event(get('done'), 'planning', 190)));
  assert.equal(prior.timing.first, 200);
});

test('FR-32、D-13：指定房間逐一比對，只有自動離場受待命或屍體預約限制', () => {
  for (const then of ['go','vent']) for (const flag of ['idle','body','planning','pending']) {
    const r = trial((rows,get) => {
      get('intent').data.then = get('grant').data.branch = then;
      if (then === 'go') get('intent').data.room = get('grant').data.room = 3;
      rows.push(event(get('done'), flag, 110));
    });
    assert.equal(r.approvals, Number(['idle','body'].includes(flag)));
    if (r.approvals) assert.equal(r.approved, then);
    assert.notEqual(r.outcome, 'away');
  }
  for (const [wanted,offered] of [[5,3], [5,null], [null,5], [null,null]]) {
    const r = trial((_,get) => {
      get('intent').data.then = get('grant').data.branch = 'go';
      if (wanted) get('intent').data.room = wanted;
      if (offered) get('grant').data.room = offered;
    });
    assert.equal(r.approvals, 0);
    assert.equal(r.timing.first, null);
  }
  const warm = trial((rows,get) => {
    get('intent').data.then = get('grant').data.branch = 'go';
    get('intent').data.room = get('grant').data.room = 3;
    rows.push(event(get('press'), 'warm', 60, { branch:'go', room:5, dir:1 }));
    Object.assign(get('apply').data,{ source:'warm', observed:60 });
  });
  assert.equal(warm.timing.first, null);
  assert.equal(warm.violations, 1);
});

test('FR-32：錯來源、錯分支、早到或重送的核可都不吞正確機會，漏接分母依證據判定', () => {
  for (const patch of [{ from:7 }, { branch:'go' }]) {
    for (const ms of [150,160]) for (const r of permutations((rows,get) => {
      rows.push(event(get('grant'), 'grant', ms, { ...get('grant').data, ...patch }));
    })) assert.deepEqual([r.approvals,r.stepMs,r.reason], [1,60,null]);
    const onlyBad = trial((_,get) => Object.assign(get('grant').data, patch));
    assert.deepEqual([onlyBad.approvals,onlyBad.stepMs,onlyBad.outcome], [0,Infinity,'missing']);
  }
  const early = trial((rows,get) => rows.push({ ...get('grant'), at:80 }, { ...get('grant'), at:161 }));
  assert.deepEqual([early.approvals,early.timing.grant], [1,160]);
  for (const delay of [1999,2000,2001]) {
    const r = trial((rows,get) => {
      get('ready').at = get('death').at + delay;
      rows.splice(0, rows.length, ...rows.filter(e => e.goal === 1));
    });
    assert.deepEqual([r.stepMs,r.reason], delay < 2000 ? [Infinity,null] : [null,'expired']);
  }
  const noRoute = trial((rows,get) => {
    get('ready').data.route = 0;
    rows.splice(0, rows.length, ...rows.filter(e => e.goal === 1));
  });
  assert.deepEqual([noRoute.stepMs,noRoute.reason], [null,'noRoute']);
});

test('FR-32：滿六秒先停採用，再以當下距離結算，零距離與逾期到達不能拿舊位置補', () => {
  for (const [dist,outcome] of [[0,'short'],[2.99,'short'],[3,'away']]) {
    for (const r of permutations((rows,get) => {
      rows.findLast(e => e.type === 'move').data.dist = 3.5;
      rows.push(event(get('move'),'move',6160,{dist}), event(get('move'),'move',6161,{dist:4}));
    })) {
      assert.equal(r.outcome, outcome);
      assert.equal(r.timing.moved, 260);
    }
  }
  for (const ms of [5999,6000,6001]) for (const r of permutations((rows,get) => {
    
    rows.findLast(e => e.type === 'move').data.dist = 3.5;
    get('apply').at = get('grant').at + ms;
    get('apply').data.observed = get('apply').at;
    rows.push(event(get('move'),'move',6160,{dist:3}));
  })) {
    assert.equal(r.timing.first, ms < 6000 ? 6159 : null);
    assert.equal(r.violations, ms < 6000 ? 0 : 1);
  }
  const stale = trial(rows => { rows.findLast(e => e.type === 'move').data.dist = 3.5; });
  assert.notEqual(stale.outcome, 'away');
});

test('FR-32：同目標互斥回執不核可，同文重送只核一次，不相干目標不污染結果', () => {
  for (const [type,key] of [['press','byGoal'],['death','confirmed'],['done','success']]) {
    for (const offset of [-5,0,5]) for (const r of permutations((rows,get) => {
      const e = get(type);
      rows.push(event(e,type,e.at+offset,{ ...e.data,[key]:false }));
    })) {
      assert.deepEqual([r.approvals,r.timing.first], [0,null]);
      assert.notEqual(r.outcome, 'away');
    }
    const repeated = trial((rows,get) => rows.push({ ...get(type),at:get(type).at + 1 }));
    assert.deepEqual([repeated.approvals,repeated.timing.first], [1,200]);
    const unrelated = trial((rows,get) => {
      const e = get(type);
      rows.push(event(e,type,e.at,{ ...e.data, target:1,[key]:false }));
    });
    assert.deepEqual([unrelated.approvals,unrelated.reason], [1,null]);
  }
});

test('FR-32：保留實採、過期、反向、撤銷與互斥證據，同幀互斥不給合法首步', () => {
  for (const patch of [{ dir:-1 }, { observed:1 }, { observed:191 }, { source:'policy' }, { source:'warm' }]) {
    const r = trial((rows,get) => rows.push(event(get('apply'),'apply',190,{ ...get('apply').data,...patch })));
    const frame = r.frames.find(f=>f.at===190);
    assert.deepEqual([frame.applied,frame.sent,r.timing.first,r.violations], [patch.dir ?? 1,0,200,1]);
  }
  for (const r of permutations((rows,get) => rows.push(event(get('apply'),'stop')))) {
    const frame = r.frames.find(f=>f.at===200);
    assert.deepEqual([frame.applied,frame.sent,r.timing.first,r.violations], [1,0,null,1]);
  }
  for (const r of permutations((rows,get) => rows.push(event(get('apply'),'apply',200,{ ...get('apply').data,dir:-1 })))) {
    const frame = r.frames.find(f=>f.at===200);
    assert.equal(frame.sent, 0);
    assert.deepEqual(frame.applications.map(a=>a.dir).sort(), [-1,1]);
    assert.equal(r.timing.first, null);
    assert.ok(r.violations > 0);
  }
  const stale = trial((rows,get) => rows.push(event(get('press'),'apply',190,{ ...get('apply').data })));
  assert.deepEqual([stale.violations,stale.timing.first], [1,200]);
});

test('FR-32：有起步資格但核可晚到仍計漏接，核可前已鎖住與長動畫分開', () => {
  for (const delay of [2000,2001]) {
    const r = trial((_,get) => { get('grant').at = get('death').at + delay; });
    assert.deepEqual([r.approvals,r.stepMs,r.outcome,r.reason], [0,Infinity,'missing','expired']);
  }
  const paused = trial((rows,get) => rows.push(event(get('done'), 'hold', 150, { reason:'animation' })));
  assert.deepEqual([paused.approvals,paused.stepMs,paused.reason], [0,null,'animation']);
  const direct = trial((_,get) => {
    Object.assign(get('intent').data, { then:'go', room:5 });
    Object.assign(get('grant').data, { branch:'go', room:5 });
    get('grant').at = 2100;
    get('apply').at = get('apply').data.observed = 2110;
  });
  assert.deepEqual([direct.approved,direct.timing.first], ['go',2110]);
});

test('FR-32：同幀失控優先，恢復時不沿用舊策略或預算，歷史實採與授權分開', () => {
  for (const r of permutations((rows,get) => {
    rows.push(event(get('apply'), 'ready', 200, { canMove:true, route:1 }),
      event(get('apply'), 'ready', 200, { canMove:false, route:0 }));
  })) assert.deepEqual([r.timing.first,r.violations], [null,1]);
  const locked = trial((rows,get) => {
    rows.push(event(get('apply'),'hold',210,{ reason:'animation' }));
  });
  assert.equal(locked.frames.find(f => f.at === 210).previous_action, 1);
  assert.equal(locked.timing.policy, null);
  const interrupted = trial((rows,get) => {
    rows.push(event(get('press'),'warm',60,{ branch:'depart',dir:1 }),
      event(get('apply'),'hold',170,{ reason:'animation' }),
      event(get('apply'),'ready',190,{ canMove:true,route:1 }));
    Object.assign(get('apply').data, { source:'warm',observed:60 });
  });
  assert.deepEqual([interrupted.timing.first,interrupted.violations], [null,1]);
});

test('FR-32：同分支互斥即時狀態不選有利的一筆，後到矛盾不能留下離場成功', () => {
  for (const r of permutations((rows,get) => rows.push(event(get('grant'), 'grant',160,{ ...get('grant').data,vent:true })))) {
    assert.deepEqual([r.approvals,r.timing.first], [0,null]);
  }
  for (const at of [170,210,2300]) {
    const r = trial((rows,get) => rows.push(event(get('done'),'done',at,{ ...get('done').data,success:false })));
    assert.equal(r.reason, 'contradiction');
    assert.equal(r.approvals, 0);
    assert.notEqual(r.outcome, 'away');
    assert.equal(r.frames.find(f=>f.at===200).applied, 1);
  }
});

test('FR-32：先到的不明拒絕不能抵消未來要求，同幀已知拒絕按編號處理', () => {
  const unknown = trial((rows,get) => rows.push(event(get('done'),'rejected',110),event(get('done'),'pending',150)));
  assert.equal(unknown.approvals, 0);
  for (const r of permutations((rows,get) => rows.push(event(get('done'),'rejected',150),event(get('done'),'pending',150)))) {
    assert.equal(r.approvals, 1);
  }
});

test('FR-32：開門與可動是兩件事，關門當幀不能用可動證明覆蓋阻擋', () => {
  for (const order of [false,true]) {
    const r = trial((rows,get) => {
      rows.push(event(get('door'),'ready',1500,{canMove:true,route:1}),
        event(get('door'),'apply',1500,{source:'navigation',dir:1,observed:1500}));
      if (order) rows.reverse();
    }, 'door');
    assert.deepEqual([r.violations,r.timing.first,r.stepMs], [1,3060,40]);
  }
});


function combinations(name, edit) {
  return ['forward','reverse','repeat'].map(order => trial((rows,get) => {
    edit(rows,get);
    if (order === 'reverse') rows.reverse();
    if (order === 'repeat') rows.push(...structuredClone(rows.filter(e => !['intent','end'].includes(e.type))));
    
    rows.push(...rows.splice(rows.indexOf(get('end')),1));
  },name));
}


function through(rows, at) {
  rows.splice(0, rows.length, ...rows.filter(e => e.at <= at || e.type === 'end'));
}


function specify(get) {
  Object.assign(get('intent').data, { then:'go',room:3 });
  Object.assign(get('grant').data, { branch:'go',room:3 });
}

test('FR-32：開門不恢復角色或操作器，兩個限制都解除才重算第一步與觀察時效', () => {
  for (const [kind,lock,unlock] of [
    ['ready',{canMove:false,route:0},'ready'], ['hold',{reason:'animation'},'ready'],
    ['hold',{reason:'countdown'},'ready'], ['hold',{reason:'hold'},'ready'],
    ['task',{open:true,step:0},'task'],
  ]) for (const release of [null,3015,3020,3050]) for (const observed of [3020,3050]) {
    for (const r of combinations('door',(rows,get) => {
      const e = get('door');
      rows.push(event(e,kind,3010,lock));
      if (release) rows.push(event(e,unlock,release,unlock === 'ready' ? {canMove:true,route:1} : {open:false,step:0}));
      get('apply').data.observed = observed;
    })) {
      const start = release && Math.max(3020,release), valid = !!release && observed >= start;
      assert.deepEqual([r.timing.first,r.stepMs,r.violations],[valid ? 3060 : null,valid ? 3060-start : release ? Infinity : null,Number(!valid)]);
      assert.equal(r.frames.find(f=>f.at===3060).sent,Number(valid));
    }
  }
});

test('FR-32：門前原地等候遇到殘留側移，只有門本身的等待可由開門直接解除', () => {
  for (const reason of ['animation','countdown','hold','door']) for (const r of combinations('door',(rows,get) => {
    rows.push(event(get('door'),'hold',700,{reason}),event(get('door'),'apply',900,{source:'escape',dir:-1,observed:890}));
  })) {
    assert.equal(r.stepMs,reason === 'door' ? 40 : null);
    assert.equal(r.violations,reason === 'door' ? 1 : 2);
  }
});

test('FR-32：指定接續和自動離場都檢查當代的門、可動、接管及同幀矛盾', () => {
  for (const explicit of [true,false]) for (const at of [160,190,200]) for (const [kind,data,other] of [
    ['door',{open:false,route:0},{open:true,route:1}],
    ['task',{open:true,step:0},{open:false,step:0}],
    ['ready',{canMove:false,route:0},{canMove:true,route:1}],
    ['hold',{reason:'animation'}],
  ]) for (const clash of [false,true]) for (const r of combinations('kill',(rows,get) => {
    if (explicit) specify(get);
    rows.push(event(get('grant'),kind,at,data));
    if (clash) rows.push(event(get('grant'),other ? kind : 'ready',at,other ?? {canMove:true,route:1}));
  })) {
    const f = r.frames.find(f=>f.at===200);
    assert.deepEqual([f.sent,r.timing.first,r.violations,r.timing.policy],[0,null,1,null]);
    if (kind === 'task') assert.deepEqual([f.minigame_open,f.control_source],[true,'operator']);
  }
});

test('FR-32：同幀死亡不可動與可動、完成、核可及採用衝突，死亡回執重送不當作再次失控', () => {
  for (const canMove of [false,true]) for (const r of combinations('kill',(_,get) => {
    get('death').data.canMove = canMove;
    for (const type of ['ready','done','grant','apply']) get(type).at = 100;
    get('apply').data.observed = 100;
  })) {
    assert.deepEqual([r.approvals,r.timing.first,r.violations],[Number(canMove),canMove ? 100 : null,Number(!canMove)]);
  }
  const repeat = trial((rows,get) => rows.push({...get('death'),at:160}));
  assert.equal(repeat.stepMs,60);
});

test('FR-32：交接時重新計算待決，兩代同號拒絕不可混用，可動、開門及交還都不能偷解鎖', () => {
  for (const prior of [true,false]) for (const resume of ['none','ready','task','door']) for (const unlock of [false,true]) {
    for (const r of combinations('kill',(rows,get) => {
      through(rows,160);
      const old = get('done'), next = get('grant');
      if (prior) rows.push(event(old,'pending',120,{request:4}),event(old,'rejected',160,{request:4}));
      rows.push(event(next,'pending',160,{request:42}),event(old,'rejected',180,{request:42}));
      if (resume !== 'none') {
        const [lock,free] = { ready:[{canMove:false,route:0},{canMove:true,route:1}],
          task:[{open:true,step:0},{open:false,step:1}],door:[{open:false,route:0},{open:true,route:1}] }[resume];
        rows.push(event(next,resume,170,lock),event(next,resume,190,free));
      }
      if (unlock) rows.push(event(next,'rejected',195,{request:42}));
    })) {
      assert.deepEqual([r.approvals,r.stepMs,r.reason,r.policyMs],[1,unlock ? Infinity : null,unlock ? null : 'conflict',unlock ? Infinity : null]);
    }
  }
});

test('FR-32：三種限制交錯解除，首步與可採用觀察都從最後解除算，舊代鎖不干擾新代', () => {
  const pairs = [
    ['ready',{canMove:false,route:0},{canMove:true,route:1}],
    ['door',{open:false,route:0},{open:true,route:1}],
    ['task',{open:true,step:0},{open:false,step:1}],
  ];
  for (const first of pairs) for (const last of pairs.filter(p=>p!==first)) for (const observed of [189,190]) {
    for (const r of combinations('kill',(rows,get) => {
      const e = get('grant'), middle = pairs.find(p=>p!==first && p!==last);
      for (const [i,[type,lock,free]] of [first,middle,last].entries()) {
        rows.push(event(e,type,165,lock),event(e,type,170+10*i,free),event(get('done'),type,195,lock));
      }
      get('apply').data.observed = observed;
    })) {
      assert.deepEqual([r.stepMs,r.timing.first,r.violations,r.policyMs],observed===190 ? [10,200,0,Infinity] : [Infinity,null,1,Infinity]);
    }
  }
});


function metrics(r) {
  return [r.approvals,r.approved,r.outcome,r.reason,r.timing,r.stepMs,r.policyMs,r.totalMs,r.displacementMs];
}

test('FR-32：兩秒、六秒與四單位先結算，之後無關事件不能刪掉漏接或改寫已走開', () => {
  for (const [cut,endAt,step,policy,outcome] of [
    [140,2100,Infinity,null,'missing'],[160,6160,Infinity,Infinity,'missing'],[2260,2260,60,Infinity,'away'],
  ]) {
    const base = rows => { through(rows,cut); rows.splice(0,rows.length,...rows.filter(e=>e.type!=='policy')); };
    const expected = trial(base);
    assert.deepEqual([expected.stepMs,expected.policyMs,expected.outcome],[step,policy,outcome]);
    for (const [kind,data] of [['stop',{}],['pending',{request:42}],['ready',{canMove:true,route:0}],
      ['hold',{reason:'animation'}],['task',{open:true,step:0}],['door',{open:false,route:0}]]) {
      for (const at of [endAt+1,cut===140 ? 3000 : 7000]) for (const r of combinations('kill',(rows,get) => {
        base(rows);
        rows.push(event(get(cut===140 ? 'ready':'grant'),kind,at,data));
      })) assert.deepEqual(metrics(r),metrics(expected),kind+' '+at);
    }
  }
});

test('FR-32：有無合法首步都在四單位終止，終點同幀及之後的方向和策略只能留證', () => {
  for (const original of [1,-1,0]) for (const at of [2259,2260,2261,2300,6159,6160,6161]) {
    for (const r of combinations('kill',(rows,get) => {
      get('apply').data.dir = original;
      const e = get('policy');
      e.at = at;
      e.data.observed = at-10;
      rows.push(event(e,'apply',at,{...get('apply').data,dir:1,observed:at-10}));
    })) {
      const legal = at < 2260, first = original === 1 ? 200 : legal ? at : null;
      const frame = r.frames.find(f=>f.at===at);
      assert.deepEqual([frame.applied,frame.sent,r.timing.first,r.timing.policy,r.violations],
        [1,Number(legal),first,legal ? at : null,Number(original===-1)+Number(!legal)]);
      if (first === null) assert.deepEqual([r.stepMs,r.displacementMs,r.outcome],[Infinity,Infinity,'missing']);
    }
  }
});

test('FR-32：到期前取消排除，剛到期及之後不再改分母，策略與位移各自檢查期限', () => {
  for (const cut of [140,160]) for (const delta of [-1,0,1]) for (const r of combinations('kill',(rows,get) => {
    through(rows,cut);
    rows.push(event(get(cut===140 ? 'ready':'grant'),'stop',(cut===140 ? 2100 : 6160)+delta));
  })) assert.deepEqual([r.stepMs,r.outcome],delta<0 ? [null,'stop'] : [Infinity,'missing']);
  for (const delta of [-1,0,1]) for (const r of combinations('kill',(rows,get) => {
    through(rows,200);
    const at = 6160+delta, e=get('grant');
    rows.push(event(e,'policy',at,{observed:at,dir:1}),event(e,'move',at,{dist:3}));
  })) {
    assert.deepEqual([r.policyMs,r.displacementMs,r.outcome],[delta<0 ? 5999 : Infinity,delta<=0 ? 6060+delta : Infinity,delta===0 ? 'away':'unknown']);
  }
});

test('FR-32、D-13：沒有意圖時只記實採，獨立可證的撤銷、互斥及過期仍算違規', () => {
  for (const name of ['door','kill']) for (const hazard of ['none','stop','conflict','expired','future','task','door','hold']) {
    for (const r of combinations(name,(rows,get) => {
      rows.splice(rows.indexOf(get('intent')),1);
      const e=get('apply');
      if (hazard==='stop') rows.push(event(e,'stop'));
      if (hazard==='conflict') rows.push(event(e,'apply',e.at,{...e.data,dir:-1}));
      if (hazard==='expired') e.data.observed = e.at-151;
      if (hazard==='future') e.data.observed = e.at+1;
      if (hazard==='task') rows.push(event(e,'task',e.at,{open:true,step:0}));
      if (hazard==='door') rows.push(event(e,'door',e.at,{open:false,route:0}));
      if (hazard==='hold') rows.push(event(e,'hold',e.at,{reason:'animation'}));
    })) {
      const f=r.frames.find(f=>f.applications.length);
      assert.deepEqual([f.sent,r.stepMs,r.policyMs,r.timing.first,r.violations],[0,null,null,null,Number(hazard!=='none')]);
      if (hazard==='none') assert.deepEqual([r.outcome,f.applied],['unknown',1]);
    }
  }
});

test('FR-32：結算後停止仍要保留互斥回執反證，不能抹掉已記錄的方向', () => {
  for (const r of combinations('kill',(rows,get) => {
    rows.push(event(get('grant'),'stop',2400),event(get('done'),'done',2450,{...get('done').data,success:false}));
  })) {
    assert.deepEqual([r.approvals,r.reason,r.timing.first,r.frames.find(f=>f.at===200).applied],[0,'contradiction',null,1]);
  }
});


test('FR-32：保留四單位證據，六秒前一毫秒也不能讓已結束的離場重新起步', () => {
  for (const ms of [5999,6000,6001]) for (const r of combinations('kill',(rows,get) => {
    get('apply').at = get('grant').at + ms;
    get('apply').data.observed = get('apply').at;
    rows.push(event(get('move'),'move',6160,{dist:3}));
  })) {
    assert.deepEqual([r.timing.first,r.stepMs,r.violations,r.outcome],[null,Infinity,1,'missing']);
    assert.equal(r.frames.find(f=>f.at===2260).distance,4);
  }
});

test('FR-32：合法首步仍計入等候完成回執的時差，死亡與完成不同幀也不把起點往後推', () => {
  for (const at of [140,150,160]) for (const r of combinations('kill',(_,get) => {
    get('done').at = at;
  })) assert.deepEqual([r.timing.ready,r.stepMs,r.totalMs],[140,60,100]);
});

test('FR-32：一般擊殺動畫允許首步暖路，額外暫停、封路、待決或接管後必須重觀察', () => {
  for (const [type,lock,release,data] of [
    ['ready',{canMove:false,route:0},'ready',{canMove:true,route:1}],
    ['hold',{reason:'animation'},'ready',{canMove:true,route:1}],
    ['task',{open:true,step:0},'task',{open:false,step:0}],
    ['door',{open:false,route:0},'door',{open:true,route:1}],
    ['pending',{},'rejected',{}],
  ]) for (const at of [null,145,165]) for (const observed of [49,50,51]) {
    for (const r of combinations('kill',(rows,get) => {
      rows.push(event(get('press'),'warm',observed,{dir:1,branch:'depart'}));
      Object.assign(get('apply').data,{source:'warm',observed});
      if (at) {
        const e = get(at<160 ? 'done':'grant');
        rows.push(event(e,type,at,lock),event(e,release,at+5,data));
      }
    })) {
      const valid = !at && observed>=50;
      assert.deepEqual([r.timing.first,r.violations],[valid ? 200:null,Number(!valid)]);
    }
  }
});

test('FR-32：普通目標的同幀限制依各自的解除證明恢復，門不能解除操作器或反向路況', () => {
  for (const [type,lock] of [['ready',{canMove:true,route:-1}],['task',{open:true,step:1}],['hold',{reason:'countdown'}]]) {
    for (const r of combinations('door',(rows,get) => {
      rows.push(event(get('door'),type,3020,lock));
    })) assert.deepEqual([r.timing.first,r.policyMs,r.violations],[null,null,1]);
  }
});

test('FR-32：核可同幀新代暫停後恢復，先前的暖路、策略和導航不因換代續用', () => {
  for (const type of ['pending','task','door']) for (const stale of [true,false]) {
    for (const r of combinations('kill',(rows,get) => {
      const [lock,release,data] = {pending:[{},'rejected',{}],task:[{open:true,step:1},'task',{open:false,step:1}],
        door:[{open:false,route:0},'door',{open:true,route:1}]}[type];
      rows.push(event(get('grant'),type,160,lock),event(get('grant'),release,190,data));
      get('apply').data.observed = stale ? 189:190;
      get('policy').data.observed = stale ? 189:190;
    })) assert.deepEqual([r.stepMs,r.policyMs,r.violations],stale ? [Infinity,Infinity,1] : [10,80,0]);
  }
});

test('FR-32：承接時新代的路線和核可證明矛盾，不可擇一採用，換向須等新幀', () => {
  for (const type of ['ready','door']) for (const dir of [1,-1]) for (const r of combinations('kill',(rows,get) => {
    rows.push(event(get('grant'),type,160,type === 'door' ? {open:true,route:-1} : {canMove:true,route:-1}));
    get('apply').data.dir = dir;
  })) assert.deepEqual([r.timing.first,r.violations,r.timing.policy],[null,1,null]);
});

test('FR-32：即使核可和抵達同幀也先封住終點，清除後續方向，保留首次實際距離', () => {
  for (const at of [160,161]) for (const r of combinations('kill',(rows,get) => {
    rows.push(event(get('grant'),'move',at,{dist:4}));
    get('apply').at = get('apply').data.observed = at;
  })) {
    assert.deepEqual([r.timing.first,r.stepMs,r.policyMs,r.violations],[null,Infinity,Infinity,1]);
    assert.equal(r.frames.find(f=>f.at===at).distance,4);
  }
});

test('FR-32：同一組互斥回執順序不左右可交付的時間證據', () => {
  for (const [kind,key] of [['press','byGoal'],['death','confirmed'],['done','success']]) {
    const results = combinations('kill',(rows,get) => {
      const e = get(kind);
      rows.push(event(e,kind,e.at,{...e.data,[key]:false}));
    });
    for (const r of results) {
      assert.equal(r.reason,'contradiction');
      assert.deepEqual(metrics(r),metrics(results[0]));
    }
  }
});

test('FR-32：持續沒有通路時仍更新等待來源，停止時立即交還小遊戲控制', () => {
  const r = trial((rows,get) => {
    rows.push(event(get('apply'),'ready',175,{canMove:true,route:0}),event(get('apply'),'door',190,{open:false,route:0}));
  });
  assert.equal(r.frames.find(f=>f.at===190).control_source,'door');
  const cancelled = trial((rows,get) => rows.push(event(get('task'),'stop',1100)),'task');
  assert.ok(cancelled.frames.filter(f=>f.at>=1100).every(f=>!f.minigame_open && f.control_source==='idle'));
});

test('FR-32：封包結束只結算時間，不在最後一幀覆蓋原本的操作來源', () => {
  assert.equal(demo.door.at(-1).control,'既有導航');
  for (const r of combinations('door',(rows,get) => {
    through(rows,3060);
    get('end').at = get('apply').at;
  })) {
    const last = r.frames.at(-1);
    assert.deepEqual([last.sent,last.control_source,last.first,r.stepMs],[1,'navigation',3060,40]);
  }
});

test('FR-32：先收到結束記號後才有同幀採用，仍拒絕整題', () => {
  assert.throws(() => trial((rows,get) => {
    rows.push(event(get('apply'),'apply',get('end').at,{...get('apply').data}));
  },'door'),/回放/);
});


test('FR-32：核可回執的不可動、角色及路線限制獨立，開門或操作器交還不能代替證明', () => {
  for (const explicit of [false,true]) for (const refusal of [
    {canMove:false},{alive:false},{vent:true},{meeting:true},{impostor:false},{route:0},{canMove:false,route:0,alive:false},
  ]) for (const release of ['door','task','ready','grant']) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      through(rows,160);
      const next = get('grant'), valid = {...next.data};
      Object.assign(next.data,refusal);
      if (release==='grant') rows.push(event(next,'grant',180,valid));
      else rows.push(event(get('ready'),release,180,{
        door:{open:true,route:1},task:{open:false,step:0},ready:{canMove:true,route:1},
      }[release]));
    })) {
      const restored = release==='grant' || release==='ready' && Object.keys(refusal).every(k=>['canMove','route'].includes(k));
      assert.deepEqual([r.approvals,r.timing.ready,r.stepMs,r.outcome],
        [Number(release==='grant'),restored ? 180 : null,restored ? Infinity : null,restored ? 'missing':'unknown']);
      
      if (!restored) assert.equal(r.reason,refusal.route===0 && release!=='ready' ? 'noRoute':'unavailable');
    }
  }
});

test('FR-32：核可的多個拒絕即使重疊在接管或待決中也不能遺忘，只有對應證明能解鎖', () => {
  for (const explicit of [false,true]) for (const block of ['task','pending','door','hold']) for (const again of [false,true]) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      const prev = get('ready'), next = get('grant');
      const [lock,release,released] = {
        task:[{open:true,step:0},'task',{open:false,step:1}],pending:[{},'rejected',{}],
        door:[{open:false,route:0},'door',{open:true,route:1}],
        hold:[{reason:'animation'},'ready',{canMove:true,route:1}],
      }[block];
      rows.push(event(prev,block,150,lock),event(prev,release,175,released));
      const proof = {...next.data};
      next.data.canMove = false;
      rows.push(event(next,'grant',160,{...proof,vent:true}),event(next,'grant',160,{...proof,route:0}));
      rows.push(event(prev,'ready',180,{canMove:true,route:1}));
      if (again) rows.push(event(next,'grant',190,proof));
      get('apply').data.observed = 190;
    })) assert.deepEqual([r.approvals,r.timing.first,r.stepMs,r.violations],again ? [1,200,10,0] : [0,null,null,1]);
  }
});

test('FR-32：可動證明與核可拒絕同幀時拒絕優先，後來的合法證明仍能重新核可', () => {
  for (const explicit of [false,true]) for (const recovery of [null,170,190]) for (const r of combinations('kill',(rows,get) => {
    if (explicit) specify(get);
    const prev=get('ready'), next=get('grant');
    rows.push(event(prev,'ready',160,{canMove:true,route:1}),event(next,'grant',160,{...next.data,canMove:false}));
    rows.push(event(prev,'task',165,{open:false,step:0}),event(prev,'door',165,{open:true,route:1}));
    if (recovery) rows.push(event(prev,'ready',recovery,{canMove:true,route:1}),event(next,'grant',190,{...next.data}));
    get('apply').data.observed = 190;
  })) assert.deepEqual([r.approvals,r.stepMs,r.timing.ready],[Number(!!recovery),recovery ? 200-recovery:null,recovery]);
});


const interruptions = [
  ['pending',{request:42},'rejected',{request:42}],
  ['hold',{reason:'hold'},'ready',{canMove:true,route:1}],
  ['hold',{reason:'animation'},'ready',{canMove:true,route:1}],
  ['hold',{reason:'countdown'},'ready',{canMove:true,route:1}],
  ['hold',{reason:'door'},'door',{open:true,route:1}],
  ['ready',{canMove:false,route:0},'ready',{canMove:true,route:1}],
  ['ready',{canMove:true,route:0},'ready',{canMove:true,route:1}],
  ['ready',{canMove:true,route:-1},'ready',{canMove:true,route:1}],
  ['door',{open:false,route:0},'door',{open:true,route:1}],
  ['door',{open:true,route:-1},'door',{open:true,route:1}],
  ['task',{open:true,step:0},'task',{open:false,step:1}],
];


function prepareWarm(rows,get,explicit,at = 50) {
  if (explicit) specify(get);
  const data = explicit ? {branch:'go',room:3,dir:1} : {branch:'depart',dir:1};
  rows.push(event(get('press'),'warm',at,data));
  Object.assign(get('apply').data,{source:'warm',observed:at});
}

test('FR-32：暖路自建立起每幀都重查，死亡前、首次動畫內與核可前後的每種額外限制均撤銷舊路', () => {
  for (const explicit of [false,true]) for (const [start,finish] of [[50,70],[80,90],[100,130],[120,130],[145,150],[160,180],[170,190]]) {
    for (const [type,lock,release,data] of interruptions) for (const r of combinations('kill',(rows,get) => {
      prepareWarm(rows,get,explicit);
      const base = get(start>=160 ? 'grant':'press');
      rows.push(event(base,type,start,lock),event(base,release,finish,data));
    })) {
      const first = r.frames.find(f=>f.at===200);
      assert.deepEqual([r.approvals,first.applied,first.sent,r.stepMs,r.violations],[1,1,0,Infinity,1],
        [explicit,start,type,JSON.stringify(lock)].join(' '));
    }
  }
});

test('FR-32：初次擊殺動畫單獨出現或重送不撤暖路，額外限制解除後可以改用新觀察', () => {
  for (const explicit of [false,true]) for (const observed of [49,50,51,95]) {
    for (const r of combinations('kill',(rows,get) => {
      prepareWarm(rows,get,explicit,observed);
      rows.push({...get('death'),at:120});
      if (observed===95) rows.push(event(get('press'),'hold',80,{reason:'hold'}),
        event(get('press'),'ready',90,{canMove:true,route:1}));
    })) assert.deepEqual([r.stepMs,r.violations],observed<50 ? [Infinity,1] : [60,0]);
  }
  for (const [type,lock,release,data] of interruptions) for (const r of combinations('kill',(rows,get) => {
    prepareWarm(rows,get,false);
    rows.push(event(get('press'),type,120,lock),event(get('press'),release,130,data),
      event(get('grant'),'apply',210,{source:'navigation',dir:1,observed:205}));
  })) {
    
    
    const ready = type==='ready' && lock.canMove && lock.route ? 120 : release==='ready' ? 130 : 140;
    assert.deepEqual([r.approvals,r.timing.ready,r.timing.first,r.stepMs,r.violations],[1,ready,210,210-ready,1]);
  }
});

test('FR-32：初次動畫中無關的正面更新不撤暖路，待決被拒後同號重送不重開限制', () => {
  for (const r of combinations('kill',(rows,get) => {
    prepareWarm(rows,get,false);
    const old=get('press');
    rows.push(event(old,'pending',21),event(old,'rejected',30),event(old,'pending',120),
      event(old,'task',121,{open:false,step:0}),event(old,'door',122,{open:true,route:1}));
  })) assert.deepEqual([r.approvals,r.stepMs,r.violations],[1,60,0]);
});


function unknownSegment(result, violations) {
  const {approved,approvals,stepMs,policyMs,totalMs,displacementMs,outcome,timing} = result;
  assert.deepEqual([approved,approvals,stepMs,policyMs,totalMs,displacementMs,outcome,result.violations],
    [null,0,null,null,null,null,'unknown',violations]);
  assert.ok(Object.values(timing).every(t=>t===null));
  assert.ok(result.frames.every(f=>!f.sent && !f.action_mask && !f.authorized));
}

test('FR-32、D-13：漏意圖時同幀死亡或核可仍有可動及角色證明，不從證據推回意圖', () => {
  for (const kind of ['death','grant']) for (const refusal of [{},{canMove:false},{impostor:false},{alive:false},{vent:true},{meeting:true}]) {
    for (const r of combinations('kill',(rows,get) => {
      rows.splice(rows.indexOf(get('intent')),1);
      const proof=get(kind), apply=get('apply');
      Object.assign(proof.data,{canMove:true},refusal);
      apply.at = apply.data.observed = proof.at;
      apply.goal = proof.goal;
    })) {
      
      unknownSegment(r,Number(Object.keys(refusal).length > 0 && refusal.impostor !== false));
      assert.equal(r.frames.find(f=>f.applications.length).applied,1);
    }
  }
});

test('FR-32、D-13：缺意圖的兩代都保有控制中斷界線，解除前的觀察不能復活，另一代不受影響', () => {
  for (const goal of [1,2]) for (const [type,lock,release,data] of interruptions) {
    for (const observed of [3020,3049,3050]) for (const r of combinations('door',(rows,get) => {
      rows.splice(rows.indexOf(get('intent')),1);
      const base={...get('door'),goal};
      rows.push(event(base,type,3030,lock),event(base,release,3050,data),
        event({...base,goal:3-goal},'hold',3055,{reason:'hold'}));
      get('apply').goal = goal;
      get('apply').data.observed = observed;
    })) unknownSegment(r,Number(observed<3050));
  }
});

test('FR-32、D-13：沒有意圖仍逐幀留下任務操作器與步數，不把關閉畫面當成目標完成', () => {
  for (const goal of [1,2]) for (const r of combinations('task',(rows,get) => {
    rows.splice(rows.indexOf(get('intent')),1);
    for(const e of rows) if(e.type==='task') e.goal=goal;
  })) {
    unknownSegment(r,0);
    const open=r.frames.filter(f=>f.minigame_open);
    assert.deepEqual(open.map(f=>f.task_step),[0,0,0,0,0,1]);
    assert.ok(open.every(f=>f.control_source==='operator'));
    assert.equal(r.frames.find(f=>f.at===2700).control_source,'idle');
  }
});

test('FR-32：錯向回執或拒絕期間不能保留暖路，後到的正確核可仍可採用新導航', () => {
  for (const refusal of [{route:-1},{route:0},{canMove:false},{alive:false},{vent:true}]) {
    for (const explicit of [false,true]) for (const r of combinations('kill',(rows,get) => {
      prepareWarm(rows,get,explicit);
      const e=get('grant');
      rows.push(event(e,'grant',150,{...e.data,...refusal}),
        event(e,'apply',205,{dir:1,source:'navigation',observed:200}));
    })) {
      assert.deepEqual([r.approvals,r.timing.first,r.violations],[1,205,1],JSON.stringify(refusal));
      assert.equal(r.frames.find(f=>f.at===200).applied,1);
    }
  }
});

test('FR-32：沒有意圖時可動、同向或未接管的正面訊息不使原觀察失效，明確改向才重取', () => {
  for (const [type,data,invalid] of [
    ['ready',{canMove:true,route:1},0], ['door',{open:true,route:1},0], ['task',{open:false,step:0},0],
    ['grant',{route:-1},1], ['ready',{canMove:true,route:-1},1], ['door',{open:true,route:-1},1],
  ]) for (const r of combinations('kill',(rows,get) => {
    rows.splice(rows.indexOf(get('intent')),1);
    const e=get('grant');
    rows.push(event(e,type,190,type==='grant' ? {...e.data,...data}:data));
  })) unknownSegment(r,invalid);
});

test('FR-32：兩代操作器僅各自交還，缺意圖不能把另一代仍開著的小遊戲隱藏', () => {
  for (const goal of [1,2]) for (const r of combinations('task',(rows,get) => {
    rows.splice(rows.indexOf(get('intent')),1);
    for(const e of rows) if(e.type==='task') e.goal=goal;
    rows.push(event({...get('task'),goal:3-goal},'task',2000,{open:false,step:9}));
  })) {
    unknownSegment(r,0);
    const f=r.frames.find(f=>f.at===2000);
    assert.deepEqual([f.minigame_open,f.control_source,f.task_step],[true,'operator',0]);
  }
});

test('FR-32：無意圖的不可動回執依代次維持，解除後不得採用限制前的觀察，也不牽連另一代', () => {
  for (const kind of ['death','grant']) for (const [delta,other,expected] of [[null,false,1],[-1,false,1],[0,false,0],[1,false,0],[null,true,0]]) {
    for (const r of combinations('kill',(rows,get) => {
      rows.splice(rows.indexOf(get('intent')),1);
      const e=get(kind), apply=get('apply');
      e.data.canMove=false;
      apply.goal=other ? 3-e.goal : e.goal;
      apply.at=e.at+15;
      apply.data.observed=e.at+10+(delta ?? -1);
      rows.push(event(e,'door',e.at+5,{open:true,route:1}),event(e,'task',e.at+6,{open:false,step:0}));
      if (delta!==null) rows.push(event(e,'ready',e.at+10,{canMove:true,route:1}));
    })) unknownSegment(r,expected);
  }
});

test('FR-32：拒絕期間的開門不會刷新兩秒窗口，只有期限內真正恢復才算漏接', () => {
  for (const at of [2099,2100,2101]) for (const r of combinations('kill',(rows,get) => {
    through(rows,160);
    get('grant').data.canMove=false;
    rows.push(event(get('ready'),'door',180,{open:true,route:1}),event(get('ready'),'ready',at,{canMove:true,route:1}),
      event(get('ready'),'task',3000,{open:true,step:0}),event(get('ready'),'stop',5000));
  })) assert.deepEqual([r.stepMs,r.outcome,r.timing.ready],at<2100 ? [Infinity,'missing',at] : [null,'unknown',null]);
});

test('FR-32：額外證據不得回改已結算的六秒或四單位結果，晚到實採仍可核對', () => {
  for (const cut of [160,2260]) {
    const expected=trial(rows=>through(rows,cut));
    for (const r of combinations('kill',(rows,get) => {
      through(rows,cut);
      const e=get('grant');
      rows.push(event(e,'grant',7000,{...e.data,canMove:false,route:0}),event(e,'pending',7000),
        event(e,'task',7000,{open:true,step:0}),event(e,'apply',7010,{dir:1,source:'navigation',observed:7000}));
    })) {
      assert.deepEqual(metrics(r),metrics(expected));
      assert.equal(r.violations,1);
    }
  }
});

test('FR-32：角色、動作與路線的拒絕逐幀分開解除，同幀重送不會部分放行', () => {
  for (const explicit of [false,true]) for (const first of ['role','motion','path']) for (const valid of [false,true]) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      const e=get('grant'), positive={...e.data};
      Object.assign(e.data,{vent:true,canMove:false,route:0});
      const issue={role:{meeting:true},motion:{canMove:false},path:{route:0}}[first];
      rows.push(event(e,'grant',170,{...positive,...issue}),
        event(get('ready'),'task',172,{open:false,step:1}),event(get('ready'),'door',175,{open:true,route:1}));
      if (valid) rows.push(event(e,'grant',190,positive));
      get('apply').data.observed = 190;
    })) {
      assert.deepEqual([r.approvals,r.timing.ready,r.stepMs,r.violations],valid ? [1,190,10,0] : [0,null,null,1]);
      if (!valid) assert.equal(r.reason,first==='path' ? 'noRoute':'unavailable');
    }
  }
});

test('FR-32：交接後舊代暫停不撤新代暖路，交接前同幀短暫待決仍需改用新觀察', () => {
  for (const phase of ['before','after','new']) for (const r of combinations('kill',(rows,get) => {
    prepareWarm(rows,get,false);
    const at=phase==='before' ? 120:180, e=get(phase==='new' ? 'grant':'done');
    rows.push(event(e,'pending',at,{request:9}),event(e,'rejected',at,{request:9}));
  })) assert.deepEqual([r.approvals,r.stepMs,r.violations],phase==='after' ? [1,60,0] : [1,Infinity,1]);
});

test('FR-32、D-13：缺意圖的同幀正負證明採保守結果，不跨代撤銷其他觀察', () => {
  for (const kind of ['death','grant']) for (const move of [false,true]) for (const same of [false,true]) {
    for (const r of combinations('kill',(rows,get) => {
      rows.splice(rows.indexOf(get('intent')),1);
      const e=get(kind), apply=get('apply');
      e.data.canMove=true;
      rows.push(event(e,kind,e.at,{...e.data,canMove:move}),event(e,'ready',e.at,{canMove:true,route:1}));
      apply.at=apply.data.observed=e.at;
      apply.goal=same ? e.goal:3-e.goal;
    })) unknownSegment(r,Number(same && !move));
  }
});


function statusAt(get, at, patch) {
  const offer = get('grant');
  return event(offer,'grant',at,{...offer.data,...patch});
}

const denials = [{canMove:false},{impostor:false},{alive:false},{vent:true},{meeting:true},{route:0},{route:-1}];

test('FR-32：一次核可後仍逐幀檢查接續回執，不能在禁行時採用導航、暖路或策略', () => {
  for (const explicit of [false,true]) for (const source of ['navigation','warm','policy']) {
    for (const denial of denials) for (const at of [190,200]) for (const r of combinations('kill',(rows,get) => {
      if (source==='warm') prepareWarm(rows,get,explicit);
      else if (explicit) specify(get);
      if (source==='policy') {
        get('policy').at=180;
        Object.assign(get('apply').data,{source,observed:180});
      }
      rows.push(statusAt(get,at,denial));
    })) {
      const f=r.frames.find(f=>f.at===200);
      assert.deepEqual([r.approvals,r.timing.grant,r.timing.first,r.stepMs,f.applied,f.sent,f.violation,f.action_mask,r.violations],
        [1,160,null,null,1,0,true,0,1],JSON.stringify({explicit,source,denial,at}));
      assert.equal(r.timing.policy,source==='policy' ? 180:null);
      assert.notEqual(r.outcome,'away');
      assert.equal(f.applications[0].source,source);
    }
  }
});

test('FR-32：同代正反證據拒絕優先，方向矛盾時兩個方向都不能當合法首步', () => {
  for (const explicit of [false,true]) for (const denial of denials) for (const dir of [-1,1]) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      rows.push(statusAt(get,200,denial),statusAt(get,200,{}),
        event(get('grant'),'ready',200,{canMove:true,route:1}));
      Object.assign(get('apply').data,{dir,observed:200});
    })) {
      assert.deepEqual([r.approvals,r.timing.grant,r.timing.first,r.violations],[1,160,null,1]);
      assert.equal(r.frames.find(f=>f.at===200).sent,0);
    }
  }
});

test('FR-32：同文重送與不相干來源、代次、分支或房間不能動到原核可或已備妥的策略', () => {
  for (const explicit of [false,true]) for (const mode of ['same','from','goal','branch',...(explicit?['room','missing']:[])]) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      get('policy').at=180;
      Object.assign(get('apply').data,{source:'policy',observed:180});
      const later=statusAt(get,190,mode==='same' ? {} : {canMove:false,alive:false,route:-1});
      if (mode==='from') later.data.from=99;
      if (mode==='goal') later.goal=1;
      if (mode==='branch') {
        later.data.branch=explicit ? 'depart':'go';
        if (explicit) delete later.data.room;
        else later.data.room=2;
      }
      if (mode==='room') later.data.room=2;
      if (mode==='missing') delete later.data.room;
      rows.push(later);
    })) {
      const f=r.frames.find(f=>f.at===200);
      assert.deepEqual([r.approvals,r.timing.grant,r.stepMs,r.policyMs,f.sent,f.action_mask,r.violations],[1,160,60,20,1,1,0]);
    }
  }
});

test('FR-32：新限制解除只用新觀察，核可、第一步、舊策略的時點各自保留', () => {
  for (const explicit of [false,true]) for (const denial of denials) for (const observed of [189,190]) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      rows.push(statusAt(get,175,denial),statusAt(get,190,{}));
      get('policy').at=195;
      get('policy').data.observed=observed;
      Object.assign(get('apply').data,{source:'policy',observed});
    })) {
      assert.deepEqual([r.approvals,r.timing.grant,r.timing.ready,r.stepMs,r.policyMs,r.violations],
        observed===190 ? [1,160,190,10,35,0] : [1,160,190,Infinity,Infinity,1]);
    }
  }
});

test('FR-32：正回執無法越過門禁、角色暫停、操作器、待決或明示無路，解除仍須重取觀察', () => {
  for (const [type,lock,release,data] of interruptions.filter(([,d])=>d.route!==-1)) {
    for (const recovered of [false,true]) for (const r of combinations('kill',(rows,get) => {
      const e=get('grant');
      rows.push(event(e,type,170,lock),statusAt(get,180,{canMove:false}),statusAt(get,190,{}));
      if (recovered) rows.push(event(e,release,195,data));
      get('apply').data.observed=195;
    })) assert.deepEqual([r.approvals,r.timing.grant,r.stepMs,r.violations],
      recovered ? [1,160,5,0] : [1,160,null,1]);
  }
});

test('FR-32：收到接續代次的新限制，不可回改已採用的第一步、策略或未扣動畫時間', () => {
  for (const explicit of [false,true]) for (const at of [201,250]) for (const r of combinations('kill',(rows,get) => {
    if (explicit) specify(get);
    rows.push(statusAt(get,at,{canMove:false}),event(get('apply'),'apply',at+5,{source:'navigation',dir:1,observed:at}));
  })) {
    const f=r.frames.find(f=>f.at===at+5);
    assert.deepEqual([r.timing.first,r.stepMs,r.totalMs,r.timing.grant,r.timing.policy,f.applied,f.sent,r.violations],
      [200,60,100,160,at===201 ? null:240,1,0,1]);
  }
});

test('FR-32：接續後已取得的暖路或策略經中斷後不可重用，後續可改用有效新方向', () => {
  for (const warm of [false,true]) for (const r of combinations('kill',(rows,get) => {
    if (warm) prepareWarm(rows,get,false);
    else {
      get('policy').at=175;
      get('policy').data.observed=170;
      Object.assign(get('apply').data,{source:'policy',observed:170});
    }
    rows.push(statusAt(get,180,{canMove:false}),event(get('grant'),'ready',190,{canMove:true,route:1}),
      event(get('apply'),'apply',210,{source:'navigation',dir:1,observed:195}));
  })) {
    assert.deepEqual([r.timing.first,r.timing.ready,r.timing.grant,r.stepMs,r.violations],[210,190,160,20,1]);
    assert.equal(r.frames.find(f=>f.at===200).sent,0);
  }
});


function withoutIntent(rows,get) {
  rows.splice(rows.indexOf(get('intent')),1);
}

test('FR-32、D-13：缺意圖時兩代的持續限制跨過建議、採用、策略、位移和無新控制事件的幀', () => {
  for (const goal of [1,2]) for (const [type,data,source] of [
    ['hold',{reason:'hold'},'hold'],['hold',{reason:'animation'},'animation'],['hold',{reason:'countdown'},'countdown'],
    ['ready',{canMove:false,route:0},'animation'],['door',{open:false,route:0},'door'],
    ['pending',{request:8},'waiting'],['task',{open:true,step:2},'operator'],
  ]) {
    for (const r of combinations('kill',(rows,get) => {
      withoutIntent(rows,get);
      for (const e of rows) if (['suggest','apply','policy','move'].includes(e.type)) e.goal=goal;
      rows.push(event({...get('grant'),goal},type,170,data));
    })) {
      unknownSegment(r,1);
      const frames=r.frames.filter(f=>f.at>=170 && f.at<=260);
      assert.deepEqual(frames.map(f=>f.at),[170,180,200,240,260]);
      assert.ok(frames.every(f=>f.control_source===source && f.minigame_open===(type==='task')));
      assert.equal(frames.at(-1).distance,0.1);
    }
  }
});

test('FR-32、D-13：缺意圖也核對同源新回執，禁移和恢復時序與有意圖的狀態一致', () => {
  for (const missing of [false,true]) for (const denial of denials.filter(d=>d.impostor!==false)) {
    for (const resume of [false,true]) for (const r of combinations('kill',(rows,get) => {
      if (missing) withoutIntent(rows,get);
      rows.push(statusAt(get,170,denial));
      if (resume) rows.push(statusAt(get,190,{}));
      get('apply').data.observed=190;
    })) {
      const f=r.frames.find(f=>f.at===200);
      if (missing) unknownSegment(r,Number(!resume));
      assert.deepEqual([f.applied,f.sent,r.violations],[1,Number(!missing && resume),Number(!resume)]);
      if (!resume) {
        const held=r.frames.filter(f=>[170,180,200,240,260].includes(f.at));
        assert.ok(held.every(f=>f.control_source==='waiting'));
      }
    }
  }
});

test('FR-32、D-13：兩代暫停交錯時按當幀代次顯示，實採優先，解除不跨代', () => {
  for (const goal of [1,2]) for (const r of combinations('kill',(rows,get) => {
    withoutIntent(rows,get);
    const a={...get('apply'),goal}, b={...a,goal:3-goal};
    rows.push(event(a,'hold',170,{reason:'countdown'}),event(b,'hold',171,{reason:'hold'}));
    get('suggest').goal=goal;
    get('apply').goal=b.goal;
    rows.push(event(a,'suggest',200,{...get('suggest').data}),event(a,'ready',210,{canMove:true,route:1}));
    get('policy').goal=goal;
    get('move').goal=b.goal;
  })) {
    unknownSegment(r,1);
    const controls=r.frames.filter(f=>[170,171,180,200,210,240,260].includes(f.at)).map(f=>f.control_source);
    assert.deepEqual(controls,['countdown','hold','countdown','hold','idle','idle','hold']);
  }
});

test('FR-32、D-13：兩代各自交還操作器時，另一代仍開著就不能退成暫停或無人操作', () => {
  for (const goal of [1,2]) for (const r of combinations('kill',(rows,get) => {
    withoutIntent(rows,get);
    const a={...get('grant'),goal},b={...a,goal:3-goal};
    rows.push(event(a,'task',165,{open:true,step:2}),event(b,'task',175,{open:true,step:5}),
      event(b,'task',195,{open:false,step:6}),event(a,'task',220,{open:false,step:3}),
      event(get('grant'),'hold',170,{reason:'countdown'}));
  })) {
    unknownSegment(r,1);
    const f=at=>r.frames.find(row=>row.at===at);
    assert.ok(r.frames.filter(row=>row.at>=165 && row.at<220).every(row=>row.minigame_open && row.control_source==='operator'));
    assert.equal(f(200).task_step,2);
    assert.deepEqual([f(240).control_source,f(260).control_source],['countdown','countdown']);
  }
});

test('FR-32：有效核可後舊正回執不會取消另一次已證明的換向或把策略觀察變舊', () => {
  for (const missing of [false,true]) for (const r of combinations('kill',(rows,get) => {
    if (missing) withoutIntent(rows,get);
    rows.push(event(get('grant'),'ready',170,{canMove:true,route:-1}),statusAt(get,190,{}));
    Object.assign(get('policy'),{at:180,data:{dir:-1,observed:175}});
    Object.assign(get('apply').data,{dir:-1,observed:175,source:'policy'});
  })) {
    if (missing) unknownSegment(r,0);
    else assert.deepEqual([r.timing.grant,r.timing.policy,r.timing.first,r.violations],[160,180,200,0]);
  }
});

test('FR-32：兩個核可回執方向互斥不能選其中一筆，即使可動更新支持其中一邊', () => {
  for (const missing of [false,true]) for (const dir of [1,-1]) for (const r of combinations('kill',(rows,get) => {
    if (missing) withoutIntent(rows,get);
    rows.push(statusAt(get,200,{route:-1}),statusAt(get,200,{}),event(get('grant'),'ready',200,{canMove:true,route:dir}));
    Object.assign(get('apply').data,{dir,observed:200});
  })) {
    if (missing) unknownSegment(r,1);
    assert.deepEqual([r.timing.first,r.violations,r.frames.find(f=>f.at===200).sent],[null,1,0]);
  }
});

test('FR-32、D-13：缺意圖時第一次只看見拒絕，後來同來源提供可用路況，不能把無路當成指定方向', () => {
  for (const initial of [{route:0},{canMove:false},{vent:true},{alive:false,route:0}]) {
    for (const observed of [189,190]) for (const r of combinations('kill',(rows,get) => {
      withoutIntent(rows,get);
      rows.push(statusAt(get,190,{}));
      Object.assign(get('grant').data,initial);
      get('apply').data.observed=observed;
    })) unknownSegment(r,Number(observed<190));
  }
});

test('FR-32、D-13：缺意圖時別代、錯來源或不同房間的回執不會蓋掉持續限制，也不能切換顯示代次', () => {
  for (const fault of ['goal','from','branch','room']) for (const r of combinations('kill',(rows,get) => {
    specify(get);
    withoutIntent(rows,get);
    const grant=get('grant');
    const bad=statusAt(get,190,{canMove:false});
    if (fault==='from') bad.data.from=42;
    if (fault==='room') bad.data.room=4;
    if (fault==='branch') { bad.data.branch='depart'; delete bad.data.room; }
    if (fault==='goal') bad.goal=1;
    const focus=fault==='goal' ? grant:get('ready');
    rows.push(event(focus,'hold',185,{reason:'countdown'}),bad);
    get('apply').goal=3-focus.goal;
    get('apply').data.observed=195;
  })) {
    unknownSegment(r,0);
    assert.equal(r.frames.find(f=>f.at===190).control_source,'countdown');
  }
});

test('FR-32：兩秒後的接續回執仍可禁止移動，六秒與四單位後不改寫量測', () => {
  for (const at of [2100,2259,2260,2261,6159,6160,6161]) for (const early of [false,true]) {
    const base=rows=>{
      rows.splice(0,rows.length,...rows.filter(e=>e.type!=='policy'));
      if (!early) rows.findLast(e=>e.type==='move').data.dist=2;
    };
    const expected=trial(base);
    for (const r of combinations('kill',(rows,get) => {
      base(rows);
      rows.push(statusAt(get,at,{canMove:false}),event(get('grant'),'apply',at,{source:'navigation',dir:1,observed:at}));
    })) {
      assert.deepEqual(metrics(r),metrics(expected));
      assert.equal(r.violations,1);
      assert.equal(r.frames.find(f=>f.at===at).sent,0);
    }
  }
});

test('FR-32：同幀新回執不能清除尚在的其他限制，解除後仍須證明最新方向和角色', () => {
  for (const explicit of [false,true]) for (const unlock of ['none','partial','full']) {
    for (const r of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      const e=get('grant');
      rows.push(statusAt(get,170,{canMove:false,vent:true,route:0}),
        event(e,'door',170,{open:false,route:0}),event(e,'task',170,{open:true,step:1}),
        event(e,'pending',170),event(e,'ready',175,{canMove:true,route:1}),
        event(e,'door',180,{open:true,route:1}),event(e,'task',180,{open:false,step:1}));
      if (unlock!=='none') rows.push(statusAt(get,185,{}));
      if (unlock==='full') rows.push(event(e,'rejected',190));
      get('apply').data.observed=190;
    })) assert.deepEqual([r.timing.grant,r.stepMs,r.violations],unlock==='full' ? [160,10,0] : [160,null,1]);
  }
});

test('FR-32：傳輸重送舊序號的核可不能清新限制，重送舊限制也不能再鎖住已恢復的新觀察', () => {
  for (const explicit of [false,true]) for (const recover of [false,true]) {
    const rows=structuredClone(scenarios.kill), get=type=>rows.find(e=>e.type===type);
    if (explicit) specify(get);
    const old=get('grant'), deny=statusAt(get,175,{canMove:false});
    rows.push(deny);
    if (recover) rows.push(event(old,'ready',190,{canMove:true,route:1}));
    get('apply').data.observed=190;
    rows.sort((a,b)=>a.at-b.at).forEach((e,i)=>{e.seq=i+1;});
    const send = e=>JSON.stringify(e)+'\n';
    const wire = rows.flatMap(e=>e.type==='apply' ? [send(old),send(deny),send(e)] : [send(e)]);
    const result=receive(wire);
    assert.deepEqual(result,replay(rows));
    assert.deepEqual([result.approvals,result.timing.grant,result.stepMs,result.violations],
      recover ? [1,160,10,0] : [1,160,null,1]);
  }
});

test('FR-32：限制只在同來源、分支及房間恢復，其他回執不得替它解鎖或重算第一步', () => {
  for (const missing of [false,true]) for (const valid of [false,true]) for (const r of combinations('kill',(rows,get) => {
    specify(get);
    if (missing) withoutIntent(rows,get);
    const alternate=statusAt(get,180,{branch:'depart'});
    delete alternate.data.room;
    rows.push(statusAt(get,170,{alive:false}),alternate,statusAt(get,181,{room:8}),
      statusAt(get,182,{from:0}),{...statusAt(get,183,{}),goal:1},
      event(get('grant'),'ready',185,{canMove:true,route:1}));
    if (valid) rows.push(statusAt(get,190,{}));
    get('apply').data.observed=190;
  })) {
    if (missing) unknownSegment(r,Number(!valid));
    else assert.deepEqual([r.approvals,r.timing.grant,r.stepMs,r.violations],valid ? [1,160,10,0]:[1,160,null,1]);
  }
});

test('FR-32：解除後的策略只認新觀察，兩代各自保留暫停，缺交代不假設接續已授權', () => {
  for (const missing of [true,false]) for (const observed of [179,180,181]) for (const r of combinations('kill',(rows,get) => {
    if (missing) withoutIntent(rows,get);
    const e=get('grant');
    rows.push(event(get('done'),'hold',165,{reason:'hold'}),statusAt(get,170,{canMove:false}),
      event(e,'ready',180,{canMove:true,route:1}));
    Object.assign(get('policy'),{at:190,data:{dir:1,observed}});
    Object.assign(get('apply').data,{source:'policy',observed});
  })) {
    const f=r.frames.find(f=>f.at===200);
    assert.equal(f.action_mask,Number(!missing && observed>=180));
    if (missing) unknownSegment(r,Number(observed<180));
    else assert.deepEqual([r.stepMs,r.policyMs,r.violations],observed<180 ? [Infinity,Infinity,1] : [20,30,0]);
  }
});


function continuations(edit, check) {
  for (const explicit of [false,true]) for (const missing of [false,true]) {
    for (const result of combinations('kill',(rows,get) => {
      if (explicit) specify(get);
      if (missing) withoutIntent(rows,get);
      get('apply').data.observed=190;
      edit(rows,get,explicit,missing);
    })) check(result,missing);
  }
}


function checkContinuation(r, missing, denied, dir = 1) {
  const f=r.frames.find(f=>f.at===200);
  if (missing) unknownSegment(r,Number(denied));
  else assert.deepEqual([r.approvals,r.timing.grant,r.timing.first],[1,160,denied ? null:200]);
  assert.deepEqual([f.applied,f.sent,f.violation,r.violations],[dir,missing || denied ? 0:dir,denied,Number(denied)]);
}

test('FR-32：關門前後反向回執重複、同幀衝突或首次到達，開門都不能解除方向限制', () => {
  for (const times of [[165],[165,175],[170],[175],[175,176,177],[165,190],[190],[165,175,200]]) {
    for (const pair of [false,true]) continuations((rows,get) => {
      const e=get('grant');
      rows.push(event(e,'door',170,{open:false,route:0}),event(e,'door',190,{open:true,route:1}));
      for (const at of times) {
        rows.push(statusAt(get,at,{route:-1}));
        if (pair) rows.push(statusAt(get,at,{}));
      }
    },(r,missing) => {
      checkContinuation(r,missing,true);
      assert.equal(r.frames.find(f=>f.at===200).control_source,'waiting');
      if (!missing) assert.deepEqual([r.reason,r.stepMs,r.timing.policy],['noRoute',null,null]);
    });
  }
});

test('FR-32：門禁和反向各自解除，真正恢復後只認最後一次解除以後的觀察', () => {
  for (const at of [175,190,195]) for (const stale of [true,false]) {
    const release=Math.max(190,at);
    continuations((rows,get) => {
      const e=get('grant');
      rows.push(statusAt(get,165,{route:-1}),event(e,'hold',170,{reason:'door'}),
        statusAt(get,172,{route:-1}),statusAt(get,at,{}),event(e,'door',190,{open:true,route:1}));
      get('apply').data.observed=release-Number(stale);
    },(r,missing) => {
      checkContinuation(r,missing,stale);
      if (!missing) assert.deepEqual([r.timing.ready,r.stepMs],[release,stale ? Infinity:200-release]);
    });
  }
});

test('FR-32、D-13：同幀狀態不同仍能核對接續身分，錯分支或房間的正回執不能解鎖', () => {
  for (const evidence of [
    [{canMove:false},{canMove:false,vent:true}],
    [{canMove:false},{alive:false},{}],
    [{route:0},{route:0,meeting:true}],
    [{route:0},{route:1},{}],
    [{route:-1},{route:1},{vent:true}],
  ]) for (const recovery of ['branch','room','from','same','stale']) {
    continuations((rows,get,explicit,missing) => {
      const next=statusAt(get,190,{});
      if (recovery==='branch') {
        next.data.branch=explicit ? 'depart':'go';
        if (explicit) delete next.data.room;
        else next.data.room=3;
      }
      if (recovery==='room') {
        next.data.branch='go';
        next.data.room=4;
      }
      if (recovery==='from') next.data.from=2;
      if (recovery==='stale') get('apply').data.observed=189;
      const batch=evidence.map(patch=>statusAt(get,missing ? 160:165,patch));
      if (missing) rows.splice(rows.indexOf(get('grant')),1);
      rows.push(...batch,next);
    },(r,missing) => {
      checkContinuation(r,missing,recovery!=='same');
      if (missing) assert.equal(r.frames.find(f=>f.at===200).control_source,
        ['same','stale'].includes(recovery) ? 'idle':'waiting');
    });
  }
});

test('FR-32、D-13：同幀狀態分歧時只記一致方向，零或互斥方向等下一份可核對的證據', () => {
  for (const routes of [[1,1],[0,0],[1,-1],[0,1]]) for (const dir of [1,-1]) {
    for (const r of combinations('kill',(rows,get) => {
      specify(get);
      withoutIntent(rows,get);
      const e=get('grant');
      rows.push(statusAt(get,160,{route:routes[1],vent:true}),statusAt(get,175,{room:4,route:-dir}),
        statusAt(get,190,{route:dir}));
      Object.assign(e.data,{route:routes[0],canMove:false});
      Object.assign(get('apply').data,{dir,observed:190});
    })) checkContinuation(r,true,routes.every(n=>n===1) && dir===-1,dir);
  }
});

test('FR-32：接續方向須有換向證據，門的通行方向不能改寫已知方向或替錯向回執解鎖', () => {
  for (const repeat of [false,true]) continuations((rows,get) => {
    const e=get('grant');
    rows.push(event(e,'door',170,{open:false,route:0}),event(e,'door',190,{open:true,route:-1}));
    if (repeat) rows.push(statusAt(get,190,{route:-1}));
    get('apply').data.dir=-1;
  },(r,missing) => checkContinuation(r,missing,true,-1));
});

test('FR-32：合法換向後遇到多重限制，原核可重送不改向，全部交還才接受新方向', () => {
  for (const lock of ['task','pending','hold']) for (const stale of [false,true]) {
    const [data,unlock,proof]={task:[{open:true,step:2},'task',{open:false,step:3}],
      pending:[{request:3},'rejected',{request:3}],hold:[{reason:'hold'},'ready',{canMove:true,route:-1}]}[lock];
    continuations((rows,get) => {
      const e=get('grant');
      rows.push(event(e,'ready',165,{canMove:true,route:-1}),event(e,lock,170,data),
        event(e,'door',175,{open:false,route:0}),statusAt(get,180,{}),
        event(e,'door',185,{open:true,route:-1}),event(e,unlock,190,proof));
      Object.assign(get('apply').data,{dir:-1,observed:stale ? 189:190});
    },(r,missing) => {
      checkContinuation(r,missing,stale,-1);
      if (!missing) assert.equal(r.stepMs,stale ? Infinity:10);
    });
  }
});

test('FR-32：重複錯向及門禁交錯不改寫已結算的四單位和六秒窗口', () => {
  for (const early of [false,true]) {
    const finish=early ? 2260:6160;
    const base=rows=>{if (!early) rows.findLast(e=>e.type==='move').data.dist=2;};
    const expected=trial(base);
    for (const r of combinations('kill',(rows,get) => {
      base(rows);
      const e=get('grant');
      rows.push(statusAt(get,finish,{route:-1}),event(e,'door',finish,{open:false,route:0}),
        statusAt(get,finish+1,{route:-1}),event(e,'door',finish+2,{open:true,route:1}),
        event(e,'apply',finish+3,{dir:1,source:'navigation',observed:finish+2}));
    })) {
      assert.deepEqual(metrics(r),metrics(expected));
      assert.equal(r.violations,1);
    }
  }
});

test('FR-32、D-13：缺意圖而先看見可動方向，矛盾的第一份回執不能日後冒充原方向重送', () => {
  for (const dir of [-1,1]) for (const recovery of [false,true]) {
    for (const r of combinations('kill',(rows,get) => {
      withoutIntent(rows,get);
      const e=get('grant');
      e.data.route=-dir;
      rows.push(event(e,'ready',155,{canMove:true,route:dir}),statusAt(get,170,{route:dir}),
        event(e,'hold',175,{reason:'door'}),statusAt(get,180,{}),
        event(e,'door',190,{open:true,route:dir}));
      if (recovery) rows.push(statusAt(get,190,{route:dir}));
      Object.assign(get('apply').data,{dir,observed:190});
    })) checkContinuation(r,true,!recovery,dir);
  }
});

test('FR-32：換向後收到矛盾回執，舊方向不能解除，新方向與門禁都恢復才能採用', () => {
  for (const recover of [false,true]) continuations((rows,get) => {
    const e=get('grant');
    rows.push(event(e,'ready',165,{canMove:true,route:-1}),event(e,'door',170,{open:false,route:0}),
      statusAt(get,175,{route:-1}),statusAt(get,175,{}),statusAt(get,180,{}),
      event(e,'door',190,{open:true,route:-1}));
    if (recover) rows.push(statusAt(get,190,{route:-1}));
    get('apply').data.dir=-1;
  },(r,missing) => checkContinuation(r,missing,!recover,-1));
});

test('FR-32、D-13：初見身分互斥時不挑有利的一份，未知意圖不產生授權', () => {
  for (const r of combinations('kill',(rows,get) => {
    specify(get);
    withoutIntent(rows,get);
    rows.push(statusAt(get,160,{room:4,canMove:false}),statusAt(get,160,{branch:'go',room:5,route:0}));
    get('apply').data.observed=200;
  })) checkContinuation(r,true,true);
});


function receiptOrders(batch, edit) {
  const orders=batch.length===2 ? [[0,1],[1,0]] : [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  let first;
  for (const order of orders) {
    const rows=structuredClone(scenarios.kill), get=type=>rows.find(e=>e.type===type);
    const e=get('grant');
    rows.splice(rows.indexOf(e),1,...order.map(i=>event(e,'grant',e.at,{...e.data,...batch[i]})));
    edit(rows,get,e);
    rows.sort((a,b)=>a.at-b.at).forEach((row,i)=>{row.seq=i+1;});
    const result=replay(rows);
    first ??= result;
    assert.deepEqual(result,first,JSON.stringify({batch,order}));
    const repeated=rows.flatMap(row=>row.type==='grant' ? [row,row]:[row]);
    assert.deepEqual(receive(repeated.map(row=>JSON.stringify(row)+'\n')),first);
    assert.deepEqual(replay(repeated.map((row,i)=>({...row,seq:i+1}))),first);
  }
  return first;
}

test('FR-32、D-13：四筆最小例和完整題的走路與進管互斥，回執順序不改變實採或違規', () => {
  for (const walk of [{branch:'depart'},{branch:'go',room:3}]) for (const route of [0,1,-1]) {
    for (const minimal of [true,false]) {
      const r=receiptOrders([walk,{branch:'vent',route}],(rows,get) => {
        withoutIntent(rows,get);
        if (minimal) {
          rows.splice(0,rows.length,...rows.filter(e=>['grant','apply','end'].includes(e.type)));
          assert.equal(rows.length,4);
        }
      });
      checkContinuation(r,true,true);
      assert.equal(r.frames.find(f=>f.at===200).control_source,'waiting');
    }
  }
});

test('FR-32、D-13：未有接續身分時分支、房間或方向互斥須先等候，一致的新證據才解除', () => {
  const a={branch:'go',room:3}, b={branch:'go',room:4}, vent={branch:'vent',route:0};
  for (const batch of [[a,b],[a,{}],[a,b,vent],[a,a,vent],[a,{...a,route:-1},a],[a,b,{...a,route:0}]]) {
    for (const observed of [null,189,190]) {
      const r=receiptOrders(batch,(rows,get,e) => {
        withoutIntent(rows,get);
        if (observed!==null) {
          rows.push(event(e,'grant',190,{...e.data,...a}));
          get('apply').data.observed=observed;
        }
      });
      checkContinuation(r,true,observed!==190);
      assert.equal(r.frames.find(f=>f.at===160).control_source,'waiting');
      assert.equal(r.frames.find(f=>f.at===200).control_source,observed===null ? 'waiting':'idle');
    }
  }
});

test('FR-32：先按已知接續過濾回執，無關的進管、走路、房間或來源不參與同幀矛盾', () => {
  for (const target of [{branch:'depart'},{branch:'go',room:3},{branch:'vent',route:0}]) {
    const other=target.branch==='vent' ? {branch:'depart'}:{branch:'vent',route:0};
    for (const missing of [false,true]) for (const bad of [{branch:'go',room:4},{...target,from:2}]) {
      const r=receiptOrders([target,{...other,canMove:false},{...bad,alive:false}],(rows,get,e) => {
        if (missing) {
          withoutIntent(rows,get);
          rows.push(event(e,'grant',150,{...e.data,...target}));
        } else if (target.branch==='go') Object.assign(get('intent').data,{then:'go',room:3});
        else if (target.branch==='vent') get('intent').data.then='vent';
      });
      if (missing) unknownSegment(r,0);
      else {
        assert.deepEqual([r.approved,r.approvals,r.timing.grant],[target.branch,1,160]);
        assert.deepEqual([r.stepMs,r.violations],target.branch==='vent' ? [null,1]:[60,0]);
      }
    }
  }
});

test('FR-32、D-13：進管的零值不代表走路無路，方向互斥不能選第一份進管回執核可', () => {
  const vent={branch:'vent',route:0};
  for (const routes of [[0,0],[1,1],[-1,-1],[0,1],[1,-1],[1,0,-1]]) {
    const conflict=new Set(routes).size>1;
    for (const missing of [true,false]) for (const recover of [false,true]) {
      const r=receiptOrders(routes.map(route=>({...vent,route})),(rows,get,e) => {
        if (missing) withoutIntent(rows,get);
        else get('intent').data.then='vent';
        if (recover) rows.push(event(e,'grant',190,{...e.data,...vent}));
        get('apply').data.observed=190;
      });
      if (missing) checkContinuation(r,true,conflict && !recover);
      else {
        const at=conflict ? recover ? 190:null : 160;
        assert.deepEqual([r.timing.grant,r.approvals,r.timing.first,r.violations],[at,Number(at!==null),null,1]);
      }
    }
  }
});

test('FR-32、D-13：單筆進管不要求走路方向，單筆走路無路或進管時明示禁移仍須保留', () => {
  for (const [branch,canMove,denied] of [['vent',true,false],['depart',true,true],['vent',false,true]]) {
    const r=trial((rows,get) => {
      withoutIntent(rows,get);
      Object.assign(get('grant').data,{branch,canMove,route:0});
    });
    checkContinuation(r,true,denied);
  }
  const r=trial((rows,get) => {
    get('intent').data.then='vent';
    Object.assign(get('grant').data,{branch:'vent',route:0});
  });
  assert.deepEqual([r.approved,r.approvals,r.timing.grant,r.stepMs],['vent',1,160,null]);
});
