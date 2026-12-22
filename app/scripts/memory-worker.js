

import { Worker, parentPort, workerData } from 'node:worker_threads';

if (workerData?.role === 'collect') {
  const M = await import('./memory-view.js');
  const { data, full } = M.slim(M.collect());
  parentPort.postMessage({ data, full });
  await M.filling(); 
  process.exit(0);
}

const { answer, buildLib, hashOf, overview, signals } = await import('./memory-lib.js');
const { readRooms } = await import('../dsh-bridge/lib/room-index.js');
const { BRIDGE_DIR } = await import('../dsh-bridge/lib/paths.js');
const { pulses } = await import('./memory-view.js');
const { biliNow } = await import('./her-view.js');
const { memoryStore } = await import('../desktop/routes.js');

function index(d, directory, at) {
  const lib = buildLib(d, directory), o = overview(lib);
  return { lib, json: JSON.stringify(o), hash: hashOf(o), at };
}

const collect = () => new Promise((resolve, reject) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { role: 'collect' } });
  w.once('message', d => {
    try {
      
      for (const n of d.data.nodes) delete n.text;
      resolve({ source: d, ...index(d, readRooms(BRIDGE_DIR), Date.now()) });
    } catch (err) { reject(err); }
  });
  w.once('error', reject);
  w.once('exit', () => reject(new Error('整理到一半結束了'))); 
});

const store = memoryStore(collect, { freshMs: 5 * 60_000 });
parentPort.on('message', async ({ id, path, q }) => {
  try {
    if (path === 'again') { await store.again(); return parentPort.postMessage({ id, body: true }); }
    const c = await store.fresh();
    if (path === 'head' || path === 'data') {
      const directory = readRooms(BRIDGE_DIR);
      if (directory.version !== c.lib.directory.version) Object.assign(c, index(c.source, directory, c.at));
    }
    const body = path === 'head' ? { json: c.json, hash: c.hash, bili: JSON.stringify({ now: biliNow() }), at: c.at } : path === 'pulse' ? signals(c.lib, pulses(Number(q?.since) || 0)) : answer(c.lib, path, q);
    parentPort.postMessage({ id, body });
  } catch (err) { parentPort.postMessage({ id, error: String(err?.message ?? err).slice(0, 300) }); }
});
