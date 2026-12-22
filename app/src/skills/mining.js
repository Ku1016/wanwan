

import pf from 'mineflayer-pathfinder';
import { checkAbort, digFraction, Interrupted, setProgress } from '../control/runner.js';
import { canHarvest, digInReach, isMyFloor, REACH, safeLanding, tunnelTo } from '../body/mining.js';
import { toolTypeFor } from '../world/registry-fix.js';
import { headInWater, isWaterBlock } from '../body/water.js';
import { makeRoom } from '../body/items.js';
import { inventoryDelta, isUnderground } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { autoTorch } from './building.js';
import { countWhere, findItem, invCount, normalizeName, obj, resolveBlockNames, skillHelpers, sleep } from './common.js';
import { materials, affordable, nextUpgrade, upgradeEquipment, usesLeft, bestPickaxe, hasSparePickaxe, makeStonePickaxe } from './equipment.js';
import { onSurface, gotoGoal, goNear } from './movement.js';
import { collectDrops } from './storage.js';

const { goals } = pf;


export function miningSkills(bot, skills) {
  const { allBlockNames, snapshot, hasPickaxe } = skillHelpers(bot);
  return {
    collect_block: {
      timeoutMs: 180_000, 
      description: '尋路到最近的指定方塊並挖掘（自動換最適合的工具），掉落物自動撿起。例如 log（任何原木）、stone（會掉 cobblestone，需要鎬）、coal_ore、iron_ore（需要石鎬以上）、dirt、sand。',
      input_schema: obj({
        block: { type: 'string', description: '方塊名稱，例如 log、stone、coal_ore、iron_ore、dirt' },
        count: { type: 'integer', minimum: 1, maximum: 64, description: '要挖幾個方塊' },
      }),
      
      run: async ({ block, count, _maxDistance = 64 }, signal) => {
        const names = resolveBlockNames(allBlockNames(), block);
        const n0 = normalizeName(block);
        if (!names.length && bot.registry.itemsByName[n0]) throw new Error(`${n0} 是物品不是方塊，不能挖：要用 craft_item 做（不確定配方就先 get_recipe）`);
        if (!names.length && ['item', 'items', 'drop', 'drops', 'dropped_item'].includes(n0)) throw new Error('撿地上的掉落物要用 pickup_items，不是 collect_block');
        if (!names.length && bot.registry.entitiesByName?.[n0]) throw new Error(`${n0} 是生物不是方塊：要用 attack 打`);
        if (!names.length) throw new Error(`找不到叫「${block}」的方塊。請用英文 ID，例如 log、oak_log、stone、coal_ore、iron_ore、dirt`);
        if (headInWater(bot)) throw new Error('你現在在水下：水下不要挖東西（會溺水），先浮上去、上岸再挖（游上岸會自動做）');
        
        if (names.every((n) => /copper_ore/.test(n)) && !/銅|copper/.test(bot.memory?.data?.priorityTask ?? '')) {
          throw new Error('銅礦對目前目標沒用（工具、盔甲要鐵和鑽石），不要浪費時間。挖 iron_ore，或用 mine_down 下去挖鑽石');
        }
        
        const surfaceThing = names.every((n) => /_log$|_wood$|_leaves$|^sand$|^dirt$|^grass_block$|pumpkin|melon|sugar_cane/.test(n));
        if (surfaceThing && isUnderground(bot) && /_log$/.test(names[0])) await onSurface(() => skills.go_to_surface.run({}, signal));
        const ids = names.map((n) => bot.registry.blocksByName[n].id);
        const isLog = names.every((n) => n.endsWith('_log') || n.endsWith('_wood'));
        
        const groundY = (p) => {
          for (let dy = 1; dy <= 12; dy++) {
            const b = bot.blockAt(p.offset(0, -dy, 0));
            if (b && b.boundingBox === 'block' && !b.name.endsWith('_log') && !b.name.endsWith('_leaves')) return p.y - dy + 1;
          }
          return p.y;
        };
        
        const material = bot.registry.blocksByName[names[0]].material ?? '';
        const toolType = toolTypeFor(material);
        const upgrade = toolType && nextUpgrade(bot);
        if (upgrade && upgrade.endsWith(`_${toolType}`)) await upgradeEquipment(bot, skills, signal).catch((e) => { if (e instanceof Interrupted) throw e; });
        const before = snapshot();
        let dug = 0;
        setProgress(bot, () => ({ done: dug + digFraction(bot), total: count })); 
        let torches = 0;
        let lastError = null;
        const skipped = new Set();
        let failStreak = 0; 
        while (dug < count && skipped.size < 6 && failStreak < 3) {
          checkAbort(signal);
          
          const wet = (p) => [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]
            .some(([x, y, z]) => bot.blockAt(p.offset(x, y, z))?.name === 'water');
          const me = bot.entity.position;
          if (headInWater(bot)) { lastError = '挖到一半泡進水裡了，先上岸'; break; }
          
          const pk = bestPickaxe(bot);
          if (pk && usesLeft(bot, pk) < 10 && bot.inventory.items().filter((i) => i.name.endsWith('_pickaxe')).length < 2) {
            await makeStonePickaxe(bot, skills, signal).catch((e) => { if (e instanceof Interrupted) throw e; });
          }
          
          if (bot.inventory.emptySlotCount() === 0 && !(await makeRoom(bot, 2)) && bot.inventory.emptySlotCount() === 0) {
            lastError = '背包滿了，又沒有可以自動丟的東西：先用 store_items 把用不到的放進箱子（沒有箱子會自己做），或 drop_items 丟掉沒用的（例如 bone、lapis_lazuli）';
            break;
          }
          const positions = bot.findBlocks({ matching: ids, maxDistance: _maxDistance, count: 64 })
            .filter((p) => !skipped.has(p.toString()))
            
            .filter((p) => !isWaterBlock(bot.blockAt(p.offset(0, 1, 0))))
            
            .map((p) => ({ p, cost: me.distanceTo(p) + (wet(p) ? 40 : 0) + (isLog ? Math.max(0, p.y - groundY(p) - 3) * 12 : 0) }))
            .sort((a, b) => a.cost - b.cost)
            .map((x) => x.p);
          if (!positions.length) break;
          const target = bot.blockAt(positions[0]);
          if (target.harvestTools && !bot.inventory.items().some((i) => target.harvestTools[i.type])) {
            const tools = Object.keys(target.harvestTools).map((id) => bot.registry.items[id].name);
            
            const wanted = ['wooden', 'stone', 'iron', 'diamond'].map((t) => `${t}_pickaxe`).filter((n) => tools.includes(n));
            for (const name of wanted) {
              const tier = name.split('_')[0];
              if (!affordable(materials(bot), tier, 'pickaxe')) continue;
              const log = findItem(bot, (i) => i.name.endsWith('_log'));
              if (invCount(bot, 'stick') < 2) {
                const planks = countWhere(bot, (n) => n.endsWith('_planks'));
                if (planks < 2 && log) await skills.craft_item.run({ item: log.name.replace(/_log$/, '_planks'), count: 4 }, signal).catch(() => {});
                await skills.craft_item.run({ item: 'stick', count: 4 }, signal).catch(() => {});
              }
              if (await skills.craft_item.run({ item: name, count: 1 }, signal).then(() => true, (e) => { if (e instanceof Interrupted) throw e; return false; })) break;
            }
          }
          if (target.harvestTools && !bot.inventory.items().some((i) => target.harvestTools[i.type])) {
            const tools = Object.keys(target.harvestTools).map((id) => bot.registry.items[id].name);
            const m = materials(bot);
            const anyPickaxe = bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'));
            const next = !anyPickaxe ? '你身上沒有任何鎬子：先 collect_block log 砍樹 → craft_item 木板（例如 oak_planks）→ crafting_table → stick → wooden_pickaxe，再來挖。'
              : tools.includes('stone_pickaxe') && !tools.includes('wooden_pickaxe')
                ? (m.stone >= 3 ? `你有 ${m.stone} 個圓石，缺的是木棍（stick）／木板：先 collect_block log 砍樹，就會自動做 stone_pickaxe。` : '要先用木鎬挖 stone 拿圓石，做 stone_pickaxe。')
              : tools.includes('iron_pickaxe') && !tools.includes('stone_pickaxe') ? '要先挖鐵礦、用熔爐燒成鐵錠，做 iron_pickaxe。' : '';
            throw new Error(`挖 ${target.name} 需要以下其中一種工具：${tools.join(', ')}。${next}${dug ? `已經挖了 ${dug} 個。` : ''}`);
          }
          try {
            
            const eyeDist = bot.entity.position.offset(0, 1.62, 0).distanceTo(target.position.offset(0.5, 0.5, 0.5));
            let done = false;
            const t0 = Date.now();
            const dbg = (m) => process.env.DEBUG_MINING && console.log(`[mining] ${m} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
            if (eyeDist <= REACH) { done = await digInReach(bot, target, signal); dbg(`手邊直接挖 ${done}`); }
            else if (eyeDist <= 12 && hasPickaxe()) {
              const near = await tunnelTo(bot, target.position, signal);
              dbg(`挖通道 ${near}`);
              if (near) { done = await digInReach(bot, target, signal); dbg(`通道後挖 ${done}`); }
            }
            if (!done) {
              dbg('改用尋路');
              await gotoGoal(bot, new goals.GoalLookAtBlock(target.position, bot.world, { reach: 3 }), signal, 12_000);
              const fresh = bot.blockAt(target.position);
              if (!fresh || !ids.includes(fresh.type)) continue; 
              done = await digInReach(bot, fresh, signal);
              if (!done) {
                await bot.tool.equipForBlock(fresh, { requireHarvest: true });
                await bot.dig(fresh);
              }
            }
            dug += 1;
            failStreak = 0;
            checkAbort(signal);
            
            if (await autoTorch(bot)) torches += 1; 
          } catch (e) {
            if (e instanceof Interrupted || signal?.aborted) throw new Interrupted(String(signal?.reason ?? e.message));
            
            const now = bot.blockAt(target.position);
            if (now && !ids.includes(now.type) && now.boundingBox === 'empty') { dug += 1; failStreak = 0; continue; }
            lastError = e.message;
            failStreak += 1;
            skipped.add(target.position.toString());
          }
        }
        if (dug) {
          await sleep(400); 
          await collectDrops(bot, signal, 10); 
        }
        const delta = inventoryDelta(before, snapshot());
        const deepOre = names.some((n) => /diamond|redstone|lapis|gold|deepslate/.test(n)) && bot.entity.position.y > 0;
        if (dug === 0) throw new Error(`${_maxDistance} 格內沒有挖到 ${names.length > 3 ? block : names.join('/')}${lastError ? `（${lastError}）` : deepOre ? `。你現在在 y=${Math.floor(bot.entity.position.y)}，${block} 在很深的地底：先用 mine_down（鑽石是 y=-58）挖樓梯下去再挖` : '，可能附近沒有，試試 explore 到別處找'}`);
        return `挖了 ${dug}/${count} 個 ${block}${torches ? `，沿路插了 ${torches} 支火把` : ''}。背包變化：${delta}`;
      },
    },

    mine_down: {
      timeoutMs: 900_000, 
      description: '挖樓梯往下到指定高度（預設 y=-58，鑽石最多的地方；鐵礦在 y 16 左右）。一階一階往下，不會直直往下挖；遇到岩漿、水、洞穴會換方向，沿路插火把。要挖鑽石、深層礦物前先用這個下去，到了再 collect_block。需要鎬子。',
      input_schema: obj({ y: { type: 'integer', minimum: -60, maximum: 60, description: '要挖到的高度，鑽石填 -58' } }, []),
      run: async ({ y = -58 }, signal) => {
        if (!bot.inventory.items().some((i) => i.name.endsWith('_pickaxe'))) throw new Error('沒有鎬子挖不了樓梯：先做鎬子（木鎬就能挖石頭，挖鑽石要鐵鎬）');
        
        if (!hasSparePickaxe(bot)) {
          const m = materials(bot);
          throw new Error(`往下挖之前先準備備用鎬子（挖到一半鎬子壞掉會被困在地底）：要有第 2 把鎬子，或「3 個圓石＋木頭（做木棍${invCount(bot, 'crafting_table') ? '' : '和工作台'}）」。現在圓石 ${m.stone}、木頭（木板算）${m.wood}。先 collect_block log 砍 2 個原木`);
        }
        if (headInWater(bot)) throw new Error('在水裡不要往下挖，先上岸');
        const startY = Math.floor(bot.entity.position.y);
        setProgress(bot, () => ({ done: startY - bot.entity.position.y, total: Math.max(1, startY - y) })); 
        if (startY <= y) return `已經在 y=${startY}，不用再往下（目標 y=${y}）。直接 collect_block 挖附近的礦`;
        const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
        let dir = Math.floor(Math.random() * 4);
        let turns = 0;
        let torches = 0;
        let lastTorchY = bot.entity.position.y;
        while (bot.entity.position.y > y + 0.5) {
          checkAbort(signal);
          if (bot.health <= 8) return `挖到 y=${Math.floor(bot.entity.position.y)} 時生命只剩 ${Math.round(bot.health)}，先停下來保命（吃東西、躲好再繼續）`;
          if (bot.inventory.emptySlotCount() === 0) await makeRoom(bot, 2); 
          
          if (!bestPickaxe(bot, 10)) {
            const made = await makeStonePickaxe(bot, skills, signal);
            if (!made && !bestPickaxe(bot)) {
              
              await gotoGoal(bot, new goals.GoalY(startY), signal, 60_000).catch((e) => { if (e instanceof Interrupted) throw e; });
              return `鎬子壞了又沒材料做新的（要 3 個圓石＋木棍＋工作台），沿著樓梯走回 y=${Math.floor(bot.entity.position.y)}。先去補材料再下來`;
            }
          }
          const o = bot.entity.position.floored();
          const [dx, dz] = dirs[dir];
          const before = o.y;
          
          const drop = Math.max(3, o.y - y + 2); 
          await tunnelTo(bot, new Vec3(o.x + dx * drop, y, o.z + dz * drop), signal, Math.min(60, drop + 2));
          
          if (lastTorchY - bot.entity.position.y >= 6) {
            lastTorchY = bot.entity.position.y;
            if (await autoTorch(bot).catch(() => false)) torches += 1;
          }
          if (bot.entity.position.y < before - 0.5) { turns = 0; continue; }
          
          dir = (dir + 1) % 4;
          turns += 1;
          if (turns >= 4) {
            
            const y0 = bot.entity.position.y;
            await gotoGoal(bot, new goals.GoalY(Math.max(y, Math.floor(y0) - 10)), signal, 40_000).catch((e) => { if (e instanceof Interrupted) throw e; });
            if (bot.entity.position.y < y0 - 1.5) { turns = 0; continue; }
            if (turns >= 8) break;
          }
        }
        const now = Math.floor(bot.entity.position.y);
        const got = now <= y + 1;
        return got
          ? `挖樓梯從 y=${startY} 下到 y=${now}${torches ? `，插了 ${torches} 支火把` : ''}。這裡是挖${y <= -50 ? '鑽石' : '礦'}的高度，接著用 collect_block 挖附近的礦（例如 diamond_ore）`
          : `從 y=${startY} 往下挖到 y=${now} 就下不去了（四個方向都被岩漿、水或洞穴擋住）。換個地方再試，或從附近的洞穴走下去`;
      },
    },

    dig_block: {
      description: '挖掉指定座標的單一方塊（例如挖開避難所出口、清掉擋路的方塊）。',
      input_schema: obj({ x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' } }),
      run: async ({ x, y, z }, signal) => {
        const block = bot.blockAt(new Vec3(x, y, z));
        if (!block || block.boundingBox === 'empty') return `(${x}, ${y}, ${z}) 已經是空的（${block?.name ?? '未載入'}）`;
        if (headInWater(bot)) throw new Error('你在水下：水下不要挖東西，先上岸（只有快溺水時反射層會為了逃生挖開頭上的方塊）');
        if (isMyFloor(bot, block.position) && !(safeLanding(bot, block.position) && safeLanding(bot, bot.entity.position.floored().offset(0, -1, 0)))) {
          throw new Error(`(${x}, ${y}, ${z}) 是你腳下踩著的方塊，下面是深洞：挖了會摔下去。先走開再挖，要往下就用 mine_down 挖樓梯`);
        }
        if (!canHarvest(bot, block)) {
          const tools = Object.keys(block.harvestTools).map((id) => bot.registry.items[id]?.name).filter(Boolean);
          throw new Error(`${block.name} 要用 ${tools.slice(0, 3).join(' 或 ')} 才挖得掉，空手挖很慢又不會掉東西。先做工具，或換條路走`);
        }
        setProgress(bot, () => ({ done: digFraction(bot), total: 1 }));
        await goNear(bot, block.position, 3, signal);
        if (bot.tool) await bot.tool.equipForBlock(block, {});
        if (!bot.canDigBlock(block)) throw new Error(`挖不到 ${block.name}（太遠或無法破壞）`);
        await bot.dig(block);
        return `挖掉了 ${block.name}`;
      },
    },
  };
}
