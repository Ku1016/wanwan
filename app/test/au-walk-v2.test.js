
import test from 'node:test';
import assert from 'node:assert/strict';
import { continuation, measure, packet, walkOrder } from '../src/au/walk-v2.js';


function sample() {
  const scope = { connection: 1, round: 2, phase: 3, goal: 4, request: 7, target: 8 };
  const spec = { ...scope, next: 5, then: 'none', destination: 0 };
  const proof = { press: { ...scope, at: 400, own: true }, death: { ...scope, at: 500, confirmed: true },
    done: { ...scope, at: 510, complete: true } };
  const frame = { ...scope, now: 560, ready: 535, observed: 550, alive: true, impostor: true, movable: true,
    vent: false, manual: false, meeting: false, protected: false, cancelled: false, disconnected: false,
    pending: false, planning: false, standby: false, reserved: false, replaced: false };
  return { spec, proof, frame };
}

test('FR-32：慢思考與剛出管不阻塞接續，每份回執只能核准一次', () => {
  const { spec, proof, frame } = sample();
  for (const slow of [0, 5000, 15000, null]) {
    const gate = continuation(spec);
    const permit = gate(proof, { ...frame, slow, oldInVent: true, exitedAt: 100 });
    assert.deepEqual(permit, [2, 1, 1, 2, 3, 5, 1, 4, 7, 1, 0]);
    assert.equal(gate(proof, frame), null);
    const bytes = packet(permit);
    assert.equal(bytes.readInt32BE(), permit.length * 4);
    assert.equal(bytes.readInt32BE(4), 2);
  }
  assert.throws(() => packet([1.1]));
  assert.throws(() => packet(Array(64).fill(1)));
});

test('FR-32、D-13：缺證、過期、停止、換局和舊慢回覆均不許猜測', () => {
  const { spec, proof, frame } = sample();
  for (const key of Object.keys(frame)) {
    const incomplete = { ...frame };
    delete incomplete[key];
    assert.equal(continuation(spec)(proof, incomplete), null, key);
    if (typeof frame[key] === 'boolean') assert.equal(continuation(spec)(proof, { ...frame, [key]: !frame[key] }), null, key);
  }
  for (const key of ['press','death','done']) {
    for (const col of Object.keys(proof[key])) {
      const bad = structuredClone(proof);
      delete bad[key][col];
      assert.equal(continuation(spec)(bad, frame), null, col);
    }
  }
  for (const col of ['connection','round','phase','goal','request','target']) {
    const { death } = proof;
    assert.equal(continuation(spec)({ ...proof, death: { ...death, [col]: 99 } }, frame), null);
    assert.equal(continuation(spec)(proof, { ...frame, [col]: 99 }), null);
  }
  for (const bad of [{ now: 701 }, { now: 2500, observed: 2499 }, { ready: 555 }, { now: 1.5 }])
    assert.equal(continuation(spec)(proof, { ...frame, ...bad }), null);
  assert.equal(continuation(spec)({ ...proof, press: { ...proof.press, at: -1 } }, frame), null);
  const later = { ...proof, death: { ...proof.death, at: 901 }, done: { ...proof.done, at: 905 } };
  assert.equal(continuation(spec)(later, { ...frame, ready: 910, observed: 920, now: 930 }), null);
  const stop = continuation(spec);
  assert.equal(stop(proof, { ...frame, pending: true, cancelled: true }), null);
  assert.equal(stop(proof, frame), null);
});

test('FR-32：在途指令明示遭拒才解鎖，指定房間與進管不可被自動走離取代', () => {
  const { spec, proof, frame } = sample();
  const gate = continuation({ ...spec, then: 'go', destination: 9 });
  assert.equal(gate(proof, { ...frame, pending: true, pendingRequest: 7 }), null);
  assert.equal(gate(proof, frame), null);
  assert.equal(gate(proof, { ...frame, rejected: 6 }), null);
  assert.deepEqual(gate(proof, { ...frame, rejected: 7 }).slice(-2), [2,9]);
  for (const then of ['vent', 'go', 'kill', null]) assert.equal(continuation({ ...spec, then })(proof, frame), null);
});

test('FR-32：導航抵達不能掩蓋未返回的模型，按情境及全體檢查', () => {
  const tick = { eligible: true, first: 80, policy: 90, total: 110, moved: 120, fallback: 1, frames: 20, warm: false };
  assert.ok(measure([tick]).pass);
  const delayed = measure([{ ...tick, policy: 500 }]);
  assert.equal(delayed.first95, 80);
  assert.equal(delayed.pass, false);
  assert.equal(measure([{ ...tick, policy: null }]).policy95, null);
  assert.equal(measure([{ ...tick, first: null }]).first95, null);
  assert.equal(measure([ ...Array(99).fill(tick), { ...tick, policy: null } ]).pass, false);
  assert.equal(measure([{ ...tick, frames: 19 }]).pass, false);
  assert.equal(measure([{ eligible: false, reason: 'manual' }]).pass, false);
  assert.throws(() => measure([{ ...tick, first: -1 }]));
});

test('D-13：一般走位僅依當代明示的已核准路點，舊的慢回覆不可重建目標', () => {
  const { frame } = sample();
  const request = { ...frame, next:5, destination:12, requestedAt:540, approved:true };
  assert.deepEqual(walkOrder(request,frame,1),[2,1,1,2,3,5,1,4,7,3,12]);
  for (const change of [{goal:8},{phase:2},{request:6},{now:700},{cancelled:true},{meeting:true},{replaced:true}])
    assert.equal(walkOrder(request,{...frame,...change},1),null);
  assert.equal(walkOrder({...request,approved:false},frame,1),null);
});

test('FR-32：等回執時不能倒播舊快照，也不能為了統計排除中途停止', () => {
  const {spec,proof,frame}=sample();
  const gate=continuation(spec);
  assert.equal(gate(proof,{...frame,now:600,observed:590,pending:true,pendingRequest:7}),null);
  assert.equal(gate(proof,{...frame,rejected:7}),null);
  const report=measure([{eligible:false,reason:'noRoute'}, {eligible:false,reason:'meeting'},
    {eligible:true,first:25,policy:null,total:160,moved:null,frames:2,fallback:0,warm:true,ended:'cancel'}]);
  assert.deepEqual(report.excluded,{noRoute:1,meeting:1});
  assert.deepEqual(report.interrupted,{cancel:1});
  assert.equal(report.events,1);
  assert.equal(report.noPolicy,1);
  assert.equal(report.pass,false);
});

test('FR-32：衝突指令 8 只有自己的拒絕回執能解鎖，終止後不能用舊回執復活', () => {
  const {spec,proof,frame}=sample();
  const pending={...frame,pending:true,pendingRequest:8};
  const gate=continuation(spec);
  assert.equal(gate(proof,pending),null);
  assert.equal(gate(proof,{...frame,rejected:7}),null);
  assert.equal(gate(proof,{...frame,rejected:8})[9],1);
  for (const stop of [{accepted:8},{timedOut:8},{aborted:8},{pending:true,pendingRequest:9},
    {pending:true},{accepted:8,rejected:8},{replaced:true}]) {
    const locked=continuation(spec);
    assert.equal(locked(proof,pending),null);
    assert.equal(locked(proof,{...frame,...stop}),null);
    assert.equal(locked(proof,{...frame,rejected:8}),null);
  }
  const missing=continuation(spec);
  assert.equal(missing(proof,{...frame,pending:true}),null);
  assert.equal(missing(proof,{...frame,rejected:7}),null);
});

test('FR-32、D-13：待命與屍體預約只擋自動走離，指定路點仍須完整證據', () => {
  const {spec,proof,frame}=sample();
  const go={...spec,then:'go',destination:9};
  for (const flags of [{standby:true},{reserved:true},{standby:true,reserved:true}]) {
    const f={...frame,...flags};
    assert.equal(continuation(spec)(proof,f),null);
    assert.deepEqual(continuation(go)(proof,f),[2,1,1,2,3,5,1,4,7,2,9]);
    for (const extra of [{planning:true},{manual:true},{pending:true,pendingRequest:8},
      {standby:undefined},{reserved:undefined},{cancelled:true}])
      assert.equal(continuation(go)(proof,{...f,...extra}),null);
    assert.equal(continuation({...go,then:'vent'})(proof,f),null);
  }
});
