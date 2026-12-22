
import pf from 'mineflayer-pathfinder';
import { checkAbort, Interrupted } from '../control/runner.js';
import { lowerShield } from '../body/combat.js';
import { inventoryDelta, isEnclosed, isNight } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { placeAt, findOrPlace } from './building.js';
import { anyBuildingBlock, buildingBlockCount, countWhere, findItem, hasWeapon, isSolid, normalizeName, obj, skillHelpers, sleep } from './common.js';
import { gotoGoal, goNear } from './movement.js';
import { collectDrops } from './storage.js';

const { goals } = pf;




const BAD_FOODS = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chorus_fruit', 'suspicious_stew']);


export const RAW_FOODS = new Set(['beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'cod', 'salmon', 'potato']);


export function canCook(bot) {
  const n = (match) => countWhere(bot, match);
  const fuel = n((x) => ['coal', 'charcoal'].includes(x) || x.endsWith('_planks') || x.endsWith('_log'));
  if (!fuel) return false;
  const furnace = n((x) => x === 'furnace') > 0 || n((x) => x === 'cobblestone' || x === 'cobbled_deepslate') >= 8
    || !!bot.findBlock?.({ matching: bot.registry.blocksByName.furnace.id, maxDistance: 32 });
  return furnace;
}


export function rawOk(bot) {
  return bot.food <= 6 || bot.health <= 8 || !canCook(bot);
}


export function pickFood(bot, allowBad = false, allowRaw = true) {
  const foods = bot.registry.foodsByName ?? {};
  const candidates = bot.inventory.items()
    .filter((i) => foods[i.name] && (allowBad || !BAD_FOODS.has(i.name)) && (allowRaw || !RAW_FOODS.has(i.name)))
    .sort((a, b) => (foods[b.name].foodPoints ?? 0) - (foods[a.name].foodPoints ?? 0));
  return candidates[0] ?? null;
}


export async function eatFood(bot, name) {
  const allowRaw = rawOk(bot);
  
  const item = name ? findItem(bot, (i) => i.name === normalizeName(name))
    : (pickFood(bot, false, false) ?? (allowRaw ? pickFood(bot) ?? pickFood(bot, true) : null));
  if (!item && !name && pickFood(bot)) throw new Error('身上只有生肉，現在不會餓死，先 smelt 放進熔爐烤熟再吃（熟的回復多一倍以上）');
  if (item && RAW_FOODS.has(item.name) && !allowRaw && pickFood(bot, false, false)) {
    throw new Error(`${item.name} 是生的，背包裡有熟食，先吃熟的（eat 不指定 food 會自動挑）`);
  }
  if (item && RAW_FOODS.has(item.name) && !allowRaw) throw new Error(`${item.name} 是生的，現在還不算很餓，先 smelt 烤熟再吃`);
  if (!item) throw new Error(name ? `背包裡沒有 ${name}` : '背包裡沒有食物。去打動物（cow、pig、sheep、chicken）拿肉，或撿蘋果');
  if (!bot.registry.foodsByName?.[item.name]) throw new Error(`${item.name} 不能吃。可以吃的是肉、麵包、蘋果、馬鈴薯、紅蘿蔔這些`);
  if (bot.food >= 20) return `現在飽食度已滿（20/20），不需要吃`;
  lowerShield(bot); 
  try { bot.deactivateItem(); } catch {}
  await bot.equip(item, 'hand');
  let onHealth;
  const updated = new Promise((r) => { onHealth = r; bot.once('health', onHealth); }); 
  try {
    await bot.consume();
    await Promise.race([updated, sleep(1000)]);
  } finally {
    bot.off('health', onHealth); 
  }
  return `吃了 ${item.name}，飢餓值 ${bot.food}/20`;
}




const HAND_DIGGABLE = new Set(['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'rooted_dirt', 'mycelium', 'sand', 'red_sand', 'gravel', 'clay', 'mud', 'snow_block', 'moss_block', 'farmland', 'dirt_path']);


export async function digBurrow(bot, signal) {
  const o = bot.entity.position.floored();
  const col = [1, 2, 3].map((d) => bot.blockAt(o.offset(0, -d, 0)));
  const floor = bot.blockAt(o.offset(0, -4, 0));
  if (col.some((b) => !b || !HAND_DIGGABLE.has(b.name))) throw new Error(`腳下不是泥土或沙（${col.map((b) => b?.name ?? '?').join('、')}）`);
  if (!floor || floor.boundingBox !== 'block' || ['lava', 'water', 'magma_block'].includes(floor.name)) throw new Error('下面不是實心地面');
  
  for (const d of [1, 2, 3]) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const n = bot.blockAt(o.offset(dx, -d, dz));
    if (!n || ['water', 'lava'].includes(n.name)) throw new Error('旁邊有水或岩漿');
  }
  for (const b of col) {
    checkAbort(signal);
    await bot.tool?.equipForBlock(b).catch(() => {});
    await bot.dig(bot.blockAt(b.position));
    await sleep(450); 
  }
  await sleep(500);
  
  const top = o.offset(0, -1, 0);
  const name = anyBuildingBlock(bot);
  if (!name) return '挖了洞但沒有方塊可以封頂（掉落物沒撿到）';
  const ok = await placeAt(bot, top, name).catch(() => false);
  return ok && isEnclosed(bot)
    ? `躲進地洞了：往下挖 3 格、頭上封好 (${o.x}, ${o.y - 3}, ${o.z})。怪物進不來，在裡面等天亮或等血回來，之後挖開頭頂那格出去`
    : `躲進地洞了，但頭頂還沒封好 (${o.x}, ${o.y - 3}, ${o.z})`;
}




export function survivalSkills(bot, skills) {
  const { snapshot } = skillHelpers(bot);
  return {
    eat: {
      description: '吃東西恢復飢餓值。不指定 food 就自動挑最好的食物（熟食優先）。生肉要先 smelt 烤熟再吃，只有快餓死或沒辦法烤時才生吃。（反射層也會在飢餓時自動吃）',
      input_schema: obj({ food: { type: 'string', description: '可省略' } }, []),
      run: async ({ food }) => eatFood(bot, food),
    },

    sleep_in_bed: {
      description: '晚上睡覺跳過夜晚（也會設定重生點）。自動找 32 格內的床，沒有的話放下背包裡的床。附近有怪物時不能睡。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const now = bot.time.timeOfDay;
        if (!isNight(now) && !bot.thunderState) {
          throw new Error(`現在是白天（時間 ${now}），晚上（12542 之後）才能睡。現在先做別的事`);
        }
        const { block } = await findOrPlace(bot, '_bed', '_bed', signal);
        if (!block) throw new Error('附近沒有床，背包也沒有床（3 個 wool + 3 個 planks 在工作台合成）');
        await goNear(bot, block.position, 2, signal);
        await sleep(500);
        const bed = bot.blockAt(block.position); 
        const woke = new Promise((resolve) => bot.once('wake', resolve));
        try {
          await bot.sleep(bed);
        } catch (e) {
          throw new Error(`睡不著：${e.message}`);
        }
        const abortP = new Promise((resolve) => signal?.addEventListener('abort', resolve));
        await Promise.race([woke, sleep(20_000), abortP]);
        if (bot.isSleeping) await bot.wake().catch(() => {});
        await sleep(1500); 
        const t = bot.time.timeOfDay;
        const where = `(${bed.position.x}, ${bed.position.y}, ${bed.position.z})`;
        if (isNight(t)) return `躺上床 ${where} 但沒能跳過夜晚（現在時間 ${t}），重生點已設定。可以改用 build_shelter 過夜`;
        return `睡了一覺，天亮了（時間 ${t}），重生點已設在床邊 ${where}`;
      },
    },

    build_shelter: {
      description: '緊急避難：用背包裡的方塊（dirt、cobblestone、木板…，需要 10 個）把自己四面和頭頂圍起來。方塊不夠時會往下挖 3 格躲進地洞、頭上封一塊（空手也能做）。安全了會自動出去。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const armed = hasWeapon(bot);
        if (bot.health > 10 && armed && !bot.entity.isInWater) {
          throw new Error(`你現在夠強（生命 ${Math.round(bot.health)}、有武器），不用把自己關起來乾等。晚上可以下礦坑挖礦（地底本來就暗，插好火把就好）、hunt_monsters 打怪，或繼續手上的工作`);
        }
        if (buildingBlockCount(bot) < 10) {
          
          const burrow = await digBurrow(bot, signal).catch((e) => { if (e instanceof Interrupted) throw e; return `挖不了：${e.message}`; });
          if (/^躲進/.test(burrow)) return burrow;
          
          await skills.collect_block.run({ block: 'dirt', count: 10 - buildingBlockCount(bot), _maxDistance: 12 }, signal)
            .catch((e) => { if (e instanceof Interrupted) throw e; });
          if (buildingBlockCount(bot) < 10) {
            throw new Error(`需要 10 個建材（dirt、cobblestone、木板…可以混用），現在只有 ${buildingBlockCount(bot)} 個；附近也挖不到泥土，也沒辦法往下挖洞躲（${burrow}）。先離開怪物，找草地再試`);
          }
        }
        const blockName = anyBuildingBlock(bot);
        
        const c = bot.entity.position.floored();
        await gotoGoal(bot, new goals.GoalBlock(c.x, c.y, c.z), signal, 5000).catch((e) => { if (e instanceof Interrupted) throw e; });
        const o = bot.entity.position.floored();
        const spots = [];
        for (const dy of [0, 1]) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) spots.push(o.offset(dx, dy, dz));
        spots.push(o.offset(1, 2, 0), o.offset(0, 2, 0)); 
        let placed = 0;
        for (const pos of spots) {
          checkAbort(signal);
          const b = bot.blockAt(pos);
          if (isSolid(b)) continue;
          
          const name = anyBuildingBlock(bot);
          if (!name) break;
          if (!isSolid(bot.blockAt(pos.offset(0, -1, 0))) && pos.y === o.y) await placeAt(bot, pos.offset(0, -1, 0), name).catch(() => {});
          if (await placeAt(bot, pos, anyBuildingBlock(bot) ?? name).catch(() => false)) placed += 1;
        }
        const open = spots.filter((p) => !isSolid(bot.blockAt(p)) && !(p.x === o.x + 1 && p.y === o.y + 2));
        return `用 ${blockName} 等建材放了 ${placed} 個方塊。${open.length ? `還有 ${open.length} 個缺口沒補上` : '四面和頭頂都封好了，安全'}。位置 (${o.x}, ${o.y}, ${o.z})`;
      },
    },

    recover_items: {
      timeoutMs: 120_000,
      description: '死掉後回到死亡地點撿回掉落的物品（掉落物 5 分鐘後會消失，要快）。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const d = bot.memory?.recoverableDeath();
        if (!d) throw new Error('沒有還來得及撿的死亡掉落物（超過 5 分鐘就消失了）');
        const armed = hasWeapon(bot);
        const here = bot.entity.position;
        const deepBelow = d.y < here.y - 15 && !bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'));
        const day = (bot.time?.timeOfDay ?? 0) < 12000;
        const maxDist = day && d.y >= 55 ? 96 : 48; 
        if (here.distanceTo(new Vec3(d.x, d.y, d.z)) > maxDist || deepBelow) {
          bot.memory.clearLastDeath();
          throw new Error(`死亡地點 (${d.x}, ${d.y}, ${d.z}) 太遠或在很深的地底，回去不划算也危險，放棄那些東西，重新開始收集`);
        }
        if (bot.health <= 10 || (isNight(bot.time.timeOfDay) && !armed)) {
          throw new Error(`現在回去太危險（生命 ${Math.round(bot.health)}${armed ? '' : '、沒有武器'}${isNight(bot.time.timeOfDay) ? '、晚上' : ''}），東西掉了就算了，先顧好自己：找安全的地方、補血、做工具`);
        }
        const target = new Vec3(d.x, d.y, d.z);
        await goNear(bot, target, 2, signal, 90_000);
        const before = snapshot();
        await collectDrops(bot, signal, 10, target);
        bot.memory.clearLastDeath();
        return `回到死亡地點 (${d.x}, ${d.y}, ${d.z}) 撿東西。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },
  };
}
