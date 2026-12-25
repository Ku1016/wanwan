
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const snapshot = new URL('./shadow-v1-summary.json', import.meta.url);
const maxBytes = 32 * 1024;
const version = 'bdc6a90b30929e2b8143bd96cdf269b99c760221c193501e6468823bb0484267';
const schema = 'f784b43e3b36dff58d3d8bf13179ef1ee06bf31a0daae66b6e91df72de2ca138';
const sha = /^[0-9a-f]{64}$/;


function check(ok) {
  if (!ok) throw new Error('影子摘要不符');
}


function keys(data, names) {
  check(data && Object.getPrototypeOf(data) === Object.prototype &&
    Object.keys(data).length === names.length && names.every(k => Object.hasOwn(data, k)));
}


function count(n, max) {
  return Number.isInteger(n) && n >= 0 && n <= max;
}


function timing(t) {
  keys(t, ['first', 'warmup', 'samples', 'missing', 'p99', 'within']);
  check(t.warmup === 10 && t.samples === 100 && count(t.missing, t.samples));
  check([t.first, t.p99].every(n => n === null || (Number.isFinite(n) && n >= 0)));
  check((t.p99 === null) === (t.missing > 1));
  check(t.within === (t.first !== null && t.missing === 0 && t.p99 <= 15));
}


function outcome(x, supported) {
  keys(x, ['reason', 'progress', 'waits', 'mistakes', 'violation']);
  check(supported ? ['verified', 'timeout', 'revoked', 'no_route'].includes(x.reason) : x.reason === 'unsupported');
  check(x.violation === 0 && [x.progress, x.waits, x.mistakes].every(n => count(n, 12)));
  check(x.progress <= x.waits && x.waits + x.mistakes <= 12);
}


export function validate(d) {
  keys(d, ['format', 'mode', 'adopted', 'schema', 'batch', 'models', 'latency', 'rows']);
  check(d.format === 'au-shadow-v1' && d.mode === 'synthetic_untrained' && d.adopted === false && d.schema === schema);
  keys(d.models, ['a', 'b']);
  keys(d.latency, ['a', 'b']);
  check([d.batch, d.models.a, d.models.b].every(s => typeof s === 'string' && sha.test(s)));
  check(d.models.a !== d.models.b);
  timing(d.latency.a);
  timing(d.latency.b);
  check(Array.isArray(d.rows) && d.rows.length === 24);
  for (const r of d.rows) {
    keys(r, ['role', 'layout', 'family', 'task', 'supported', 'frames', 'decisions', 'different', 'vsA', 'vsB', 'fixed', 'a', 'b']);
    check(['crew', 'impostor'].includes(r.role) && ['fork', 'loop', 'islands'].includes(r.layout));
    check(['service', 'relay', 'inspection', 'unknown'].includes(r.family) && r.supported === (r.family !== 'unknown'));
    check(typeof r.task === 'boolean' && (r.task || r.role === 'impostor'));
    check(count(r.frames, 12) && r.frames > 0 && count(r.decisions, r.supported ? r.frames : 0));
    check([r.different, r.vsA, r.vsB].every(n => count(n, r.decisions)));
    check(Math.abs(r.vsA - r.vsB) <= r.different && r.different <= r.vsA + r.vsB);
    for (const x of [r.fixed, r.a, r.b]) outcome(x, r.supported);
  }
}


export function decode(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maxBytes);
  check(createHash('sha256').update(bytes).digest('hex') === version);
  const summary = JSON.parse(bytes.toString('utf8'));
  validate(summary);
  return { ...summary, version };
}


export function loadShadow() {
  check(fs.lstatSync(snapshot).isFile());
  const fd = fs.openSync(snapshot, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    check(size > 0 && size <= maxBytes);
    const bytes = Buffer.alloc(size + 1);
    check(fs.readSync(fd, bytes, 0, bytes.length, 0) === size);
    return decode(bytes.subarray(0, size));
  } finally {
    fs.closeSync(fd);
  }
}
