
import pf from 'mineflayer-pathfinder';
import { checkAbort, Interrupted } from '../control/runner.js';
import { inventoryDelta } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { placeAt } from './building.js';
import { sleep, invCount, findItem, isSolid, isEmpty, anyBuildingBlock, obj, skillHelpers } from './common.js';
import { gotoGoal } from './movement.js';
import { collectDrops } from './storage.js';

const { goals } = pf;


async function buildNetherPortal(bot, signal) {
  const obsidian = invCount(bot, 'obsidian');
  if (obsidian < 10) throw new Error(`黑曜石不夠：要 10 個，現在只有 ${obsidian} 個（要鑽石鎬才挖得動，或拿水倒在岩漿上做）`);
  if (!invCount(bot, 'flint_and_steel')) throw new Error('沒有打火石 flint_and_steel：用 craft_item 做（1 鐵錠＋1 燧石 flint，燧石挖礫石 gravel 會掉）');
  
  const cornerBlock = () => anyBuildingBlock(bot) ?? (invCount(bot, 'obsidian') > 10 ? 'obsidian' : null);
  if (!cornerBlock()) throw new Error('四個角需要 4 個普通方塊（圓石、泥土、木板都行），或多 4 個黑曜石');
  const me = bot.entity.position.floored();
  
  let site = null;
  
  const tryBase = (o, fx, fz) => {
    const sx = fz !== 0 ? 1 : 0;
    const sz = fx !== 0 ? 1 : 0;
    
    const cell = (i, j) => new Vec3(o.x + fx * 2 + sx * (i - 1), o.y + j, o.z + fz * 2 + sz * (i - 1));
    for (let i = 0; i < 4; i++) {
      if (!isSolid(bot.blockAt(cell(i, -1)))) return null;
      for (let j = 0; j < 5; j++) if (!isEmpty(bot.blockAt(cell(i, j)))) return null;
    }
    
    if (!isSolid(bot.blockAt(o.offset(0, -1, 0))) || !isEmpty(bot.blockAt(o)) || !isEmpty(bot.blockAt(o.offset(0, 1, 0)))) return null;
    return { stand: o, cell };
  };
  const spots = [];
  for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) for (let dy = -2; dy <= 2; dy++) spots.push(me.offset(dx, dy, dz));
  spots.sort((p1, p2) => p1.distanceTo(me) - p2.distanceTo(me));
  for (const o of spots) {
    for (const [fx, fz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      site = tryBase(o, fx, fz);
      if (site) break;
    }
    if (site) break;
  }
  if (!site) throw new Error('附近 6 格內找不到 4 寬 × 5 高的空地（底下要是實心地面）：走到平坦、上面沒東西的地方再試');
  const { cell, stand } = site;
  if (!stand.equals(me)) await gotoGoal(bot, new goals.GoalBlock(stand.x, stand.y, stand.z), signal, 15_000).catch((e) => { if (e instanceof Interrupted) throw e; });
  
  const isCorner = (i, j) => (i === 0 || i === 3) && (j === 0 || j === 4);
  
  const order = [];
  for (let i = 0; i < 4; i++) order.push([i, 0]);
  for (let j = 1; j <= 3; j++) order.push([0, j], [3, j]);
  for (let i = 0; i < 4; i++) order.push([i, 4]);
  for (const [i, j] of order) {
    checkAbort(signal);
    const pos = cell(i, j);
    if (isSolid(bot.blockAt(pos))) continue;
    const name = isCorner(i, j) ? cornerBlock() : 'obsidian';
    if (!name || !(await placeAt(bot, pos, name).catch(() => false))) throw new Error(`框放不上去（${i}, ${j}）：可能太遠或被擋住`);
    await sleep(150);
  }
  
  await bot.equip(findItem(bot, (i) => i.name === 'flint_and_steel'), 'hand');
  const floor = bot.blockAt(cell(1, 0));
  await bot.activateBlock(floor, new Vec3(0, 1, 0)).catch(() => {});
  await sleep(1000);
  const lit = bot.blockAt(cell(1, 1))?.name === 'nether_portal';
  const at = cell(1, 1);
  bot.memory?.setPlace?.('地獄門', at);
  return lit
    ? `地獄門蓋好、點燃了，在 (${at.x}, ${at.y}, ${at.z})，已經記成地點「地獄門」。走進紫色的傳送門就會到地獄（進去前先跟玩家說、穿一件金裝備）`
    : `地獄門的框蓋好了 (${at.x}, ${at.y}, ${at.z})，但沒點燃：再拿 flint_and_steel 對框裡面的底部按右鍵（或再呼叫一次 build_nether_portal）`;
}




export function netherSkills(bot, skills) {
  const { snapshot } = skillHelpers(bot);
  return {
    barter_with_piglin: {
      timeoutMs: 120_000,
      description: '在地獄用金錠 gold_ingot 跟附近的豬布林 piglin 以物易物：丟金錠給它，它看一下就丟出隨機物品（終界珍珠、黑曜石、抗火藥水…），自動撿回來。身上沒穿金裝備會先做金靴子穿上（不然它會打你）。',
      input_schema: obj({ count: { type: 'integer', minimum: 1, maximum: 64, description: '要丟幾個金錠，預設 8' } }, []),
      run: async ({ count = 8 }, signal) => {
        const gold = () => invCount(bot, 'gold_ingot');
        if (!gold()) throw new Error('背包沒有 gold_ingot：挖 nether_gold_ore 拿金粒 gold_nugget（9 個 craft_item gold_ingot），或燒 raw_gold');
        
        const piglins = () => Object.values(bot.entities)
          .filter((e) => e.name === 'piglin' && e.position && (e.height ?? 2) > 1.5 && bot.entity.position.distanceTo(e.position) <= 24)
          .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position));
        if (!piglins().length) throw new Error('24 格內沒有豬布林 piglin（在地獄的緋紅森林、下界荒地、堡壘遺跡附近）。殭屍化豬布林 zombified_piglin 不會交易，也絕對不要打它');
        
        const SLOT = { helmet: 'head', chestplate: 'torso', leggings: 'legs', boots: 'feet' };
        if (![5, 6, 7, 8].some((s) => bot.inventory.slots[s]?.name.startsWith('golden_'))) {
          const findArmor = () => bot.inventory.items().find((i) => /^golden_(helmet|chestplate|leggings|boots)$/.test(i.name));
          if (!findArmor() && gold() >= 5) await skills.craft_item.run({ item: 'golden_boots', count: 1 }, signal);
          const armor = findArmor();
          if (!armor) throw new Error(`沒穿金裝備豬布林會打你，金錠又不夠做金靴子（要 4 個、交易至少還要 1 個，現在 ${gold()} 個）。先多拿金錠`);
          await bot.equip(armor, SLOT[armor.name.split('_')[1]]);
        }
        const give = Math.min(count, gold());
        if (!give) throw new Error('金錠都拿去做金靴子了，沒有剩下可以交易的金錠');
        const before = snapshot();
        const target = piglins()[0];
        if (!target) throw new Error('豬布林走掉了');
        if (bot.entity.position.distanceTo(target.position) > 4) {
          const p = target.position;
          await gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 3), signal, 30_000);
        }
        
        bot.tossedNames ??= new Map();
        bot.tossedNames.set('gold_ingot', Date.now() + 90_000);
        if (bot.companion) bot.companion.noPickupUntil = Date.now() + 120_000;
        await bot.lookAt(target.position.offset(0, 0.5, 0), true);
        await bot.toss(bot.registry.itemsByName.gold_ingot.id, null, give);
        const dropAt = bot.entity.position.clone();
        
        const away = bot.entity.position.minus(target.position).normalize().scaled(2.5).plus(bot.entity.position);
        await gotoGoal(bot, new goals.GoalNear(away.x, away.y, away.z, 1), signal, 4000).catch((e) => { if (e instanceof Interrupted) throw e; });
        
        const goldOnGround = () => Object.values(bot.entities).some((e) => {
          if (e.name !== 'item' || !e.position || e.position.distanceTo(dropAt) > 12) return false;
          try { return e.getDroppedItem?.()?.name === 'gold_ingot'; } catch { return false; }
        });
        const deadline = Date.now() + Math.min(90_000, give * 7000 + 10_000);
        let emptySince = null;
        while (Date.now() < deadline) {
          checkAbort(signal);
          if (process.env.DEBUG_BARTER) {
            const items = Object.values(bot.entities).filter((e) => e.name === 'item' && e.position.distanceTo(dropAt) < 16).map((e) => { let n; try { n = e.getDroppedItem()?.name; } catch {} return `${n}@${e.position.distanceTo(dropAt).toFixed(1)}`; });
            console.log(`  [交易] 豬布林 ${piglins().map((e) => `${e.position.distanceTo(dropAt).toFixed(1)}格 手:${e.heldItem?.name ?? '-'}`).join('、') || '無'}｜地上 ${items.join(' ') || '無'}`);
          }
          if (!piglins().length) break;
          
          if (goldOnGround() || piglins().some((e) => e.equipment?.[1]?.name === 'gold_ingot')) emptySince = null;
          else if (Date.now() - (emptySince ??= Date.now()) > 8000) break;
          await sleep(1000);
        }
        
        if (bot.companion) bot.companion.noPickupUntil = 0;
        const leftover = goldOnGround();
        bot.tossedNames.delete('gold_ingot');
        await collectDrops(bot, signal, 12, dropAt);
        const left = leftover ? '豬布林走開了，沒被拿走的金錠撿回來了。' : '';
        const delta = inventoryDelta(before, snapshot());
        return `丟了 ${give} 個金錠給豬布林。背包變化：${delta || '沒換到東西'}。${left}`;
      },
    },

    build_nether_portal: {
      timeoutMs: 90_000,
      description: '在面前蓋地獄門並點燃：需要 10 個黑曜石 obsidian、1 個打火石 flint_and_steel、4 個普通方塊當角（或多 4 個黑曜石）。面前要有 4 寬 × 5 高的空地。蓋好會記成地點「地獄門」。',
      input_schema: obj({}),
      run: async (_, signal) => buildNetherPortal(bot, signal),
    },
  };
}
