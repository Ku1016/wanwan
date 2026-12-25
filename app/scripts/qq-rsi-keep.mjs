



import { BRIDGE_DIR } from '../dsh-bridge/lib/paths.js';
import { twReady, toTw } from '../dsh-bridge/lib/tw.js';
import { keepResults } from '../workbench/modules/learn.js';

try {
  await twReady; 
  if (toTw('号') !== '號') throw new Error('繁簡轉換表未就緒，這次不存。');
  console.log(`存了 ${keepResults({ bridgeDir: BRIDGE_DIR })} 批`);
} catch (err) {
  console.error(String(err?.message ?? err));
  process.exitCode = 1;
}
