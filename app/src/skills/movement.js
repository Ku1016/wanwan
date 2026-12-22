
import pf from 'mineflayer-pathfinder';
import { checkAbort, haltPathfinder, Interrupted, pathGoto, setProgress } from '../control/runner.js';
import { escapeStuck } from '../body/unstuck.js';
import { inWater, swimToShore } from '../body/water.js';
import { isEnclosed, isNight, isUnderground, nearestHostile, skyOpen } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { obj, sleep } from './common.js';

const { goals } = pf;


export async function onSurface(fn) {
  const prev = onSurface.depth ?? 0;
  onSurface.depth = prev + 1;
  try { return await fn(); } finally { onSurface.depth = prev; }
}

export const surfaceModeOn = () => (onSurface.depth ?? 0) > 0;



export async function gotoGoal(bot, goal, signal, timeoutMs = 30_000) {
  checkAbort(signal);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`尋路超過 ${timeoutMs / 1000} 秒，目標可能到不了`)), timeoutMs);
  });
  
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(new Interrupted(String(signal.reason)));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  
  const go = async (g) => {
    for (let tries = 0; ; tries++) {
      try {
        return await Promise.race([pathGoto(bot, g), timeout, aborted]);
      } catch (e) {
        if (signal?.aborted || tries >= 2 || !/goal was changed|GoalChanged/i.test(`${e.name} ${e.message}`)) throw e;
        await sleep(150);
      }
    }
  };
  try {
    try {
      await go(goal);
    } catch (e) {
      
      const loose = !signal?.aborted && /no ?path/i.test(`${e.name} ${e.message}`) && looseGoal(goal);
      if (!loose) throw e;
      await go(loose);
    }
  } catch (e) {
    if (signal?.aborted) throw new Interrupted(String(signal.reason));
    haltPathfinder(bot);
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  checkAbort(signal);
}


function looseGoal(goal) {
  if (goal.x === undefined || goal.z === undefined) return null;
  if (goal.rangeSq !== undefined && goal.rangeSq >= 16) return null;
  return goal.y === undefined ? new goals.GoalNearXZ(goal.x, goal.z, 4) : new goals.GoalNear(goal.x, goal.y, goal.z, 4);
}


export async function goNear(bot, pos, range, signal, timeoutMs) {
  if (bot.entity.position.distanceTo(pos) <= range + 0.5) return;
  await gotoGoal(bot, new goals.GoalNear(pos.x, pos.y, pos.z, range), signal, timeoutMs);
}




export function movementSkills(bot, skills) {
  return {
    go_to: {
      description: '走到指定座標附近（自動尋路，必要時會挖路或搭方塊）。路程很遠時可能要分段走。',
      input_schema: obj({ x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }),
      run: async ({ x, y, z }, signal) => {
        const target = new Vec3(x, y, z);
        const d0 = Math.max(1, bot.entity.position.distanceTo(target));
        setProgress(bot, () => ({ done: d0 - bot.entity.position.distanceTo(target), total: d0 })); 
        const fmt = (p) => `(${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)})`;
        try {
          await goNear(bot, target, 1, signal, 80_000);
        } catch (e) {
          if (e instanceof Interrupted) throw e;
          const p = bot.entity.position;
          
          if (target.y < p.y - 6) throw new Error(`沒走到：目標在地底 ${Math.round(p.y - target.y)} 格深的地方，不能垂直往下挖。真的要下去就用 mine_down（y=${Math.floor(target.y)}）挖樓梯；只是要用工作台或箱子的話，在地面上重做一個比較快`);
          throw new Error(`沒走到（${e.message}）。目前在 ${fmt(p)}，離目標還有 ${p.distanceTo(target).toFixed(0)} 格。可以試試先走到中途的點，或挖出一條路`);
        }
        return `到達 ${fmt(bot.entity.position)}`;
      },
    },

    explore: {
      description: '往某個方向走一段距離（走地表），用來找樹、動物、村莊、新的地形。要挖礦用 collect_block，不用 explore。',
      input_schema: obj({
        direction: { type: 'string', enum: ['north', 'south', 'east', 'west', 'random'] },
        distance: { type: 'integer', minimum: 8, maximum: 120 },
      }),
      run: async ({ direction, distance }, signal) => {
        const dirs = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
        const [dx, dz] = direction === 'random' ? Object.values(dirs)[Math.floor(Math.random() * 4)] : dirs[direction];
        const p = bot.entity.position;
        const goal = new goals.GoalXZ(Math.floor(p.x + dx * distance), Math.floor(p.z + dz * distance));
        setProgress(bot, () => ({ done: Math.hypot(bot.entity.position.x - p.x, bot.entity.position.z - p.z), total: distance }));
        try {
          
          if (!isUnderground(bot)) await onSurface(() => gotoGoal(bot, goal, signal, 30_000));
          else await gotoGoal(bot, goal, signal, 30_000);
        } catch (e) {
          if (e instanceof Interrupted) throw e;
          const q = bot.entity.position;
          return `沒辦法完全走到（${e.message}），停在 (${Math.floor(q.x)}, ${Math.floor(q.y)}, ${Math.floor(q.z)})，移動了 ${p.distanceTo(q).toFixed(0)} 格`;
        }
        const q = bot.entity.position;
        return `往 ${direction} 走到 (${Math.floor(q.x)}, ${Math.floor(q.y)}, ${Math.floor(q.z)})。用 look_around 看看周圍有什麼。`;
      },
    },

    go_to_surface: {
      timeoutMs: 120_000,
      description: '從地底回到地面（看得到天空的地方）。空手在地底、找不到樹、迷路時用：先找現成的路走上去，走不通就挖階梯往上。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const start = bot.entity.position.clone();
        
        const overworld = /overworld/.test(String(bot.game?.dimension ?? 'overworld'));
        const open = (pos) => (!overworld || pos.y >= 40) && skyOpen(bot, pos);
        
        if (inWater(bot)) return swimToShore(bot, { signal });
        if (!isUnderground(bot)) return '已經在地面上了（頭上就是天空）';
        
        const goal = new goals.GoalCompositeAny([]);
        goal.isEnd = (node) => open(new Vec3(node.x, node.y, node.z));
        goal.heuristic = (node) => Math.max(0, 70 - node.y);
        const dbg = (r) => { const end = r.path.at(-1); console.log(`  [回地面] ${r.status} ${r.path.length} 步，終點 ${end ? `(${end.x}, ${end.y}, ${end.z}) open=${open(new Vec3(end.x, end.y, end.z))}` : '無'}`); };
        if (process.env.DEBUG_SURFACE) bot.on('path_update', dbg);
        await gotoGoal(bot, goal, signal, 60_000).catch((e) => { if (e instanceof Interrupted) throw e; if (process.env.DEBUG_SURFACE) console.log('  [回地面] 尋路失敗：', e.message); });
        bot.off('path_update', dbg);
        if (process.env.DEBUG_SURFACE) { const q = bot.entity.position.floored(); console.log(`  [回地面] 停在 (${q.x}, ${q.y}, ${q.z}) open=${open(q)}`); }
        
        if (!open(bot.entity.position.floored())) await escapeStuck(bot, signal);
        const p = bot.entity.position.floored();
        return open(p) ? `回到地面了 (${p.x}, ${p.y}, ${p.z})，往上走了 ${Math.round(p.y - start.y)} 格` : `還在地底 (${p.x}, ${p.y}, ${p.z})，可以再試一次 go_to_surface`;
      },
    },

    get_unstuck: {
      timeoutMs: 60_000,
      description: '卡住時使用（尋路一直失敗、被困在坑裡或地底）：觀察四周，有路就走出去；在坑底就墊方塊往上爬；被包住就挖階梯往上到地表。',
      input_schema: obj({}),
      run: async (_, signal) => {
        if (inWater(bot)) return swimToShore(bot, { signal }); 
        const night = isNight(bot.time?.timeOfDay ?? 0);
        if (isEnclosed(bot) && bot.health <= 10 && (night || nearestHostile(bot, 16))) {
          throw new Error(`你不是卡住，是躲在避難所裡回血（生命 ${Math.round(bot.health)}）。外面${night ? '是晚上' : '有怪'}，現在出去會死。在裡面吃東西，等生命 14 以上再出去`);
        }
        return escapeStuck(bot, signal);
      },
    },
  };
}
