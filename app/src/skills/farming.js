
import pf from 'mineflayer-pathfinder';
import { checkAbort, Interrupted } from '../control/runner.js';
import { isWaterBlock } from '../body/water.js';
import { inventoryDelta, isUnderground, FOOD_ANIMALS } from '../world/perception.js';
import { Vec3 } from 'vec3';
import { findItem, invCount, normalizeName, obj, skillHelpers, sleep, underCover } from './common.js';
import { onSurface, gotoGoal, goNear } from './movement.js';
import { collectDrops } from './storage.js';

const { goals } = pf;


export function farmingSkills(bot, skills) {
  const { snapshot } = skillHelpers(bot);
  return {
    find_animals: {
      timeoutMs: 240_000,
      description: '找動物（牛、豬、羊、雞…）：在地底會先回到地面，然後只在地面上往外一圈一圈找（不會進洞穴），看到就走到牠旁邊。要找吃的、要畜牧前用這個，比 explore 亂走有效。',
      input_schema: obj({ animal: { type: 'string', description: '要找哪一種（cow、pig、sheep、chicken…），不填就是任何可以吃的動物' } }, []),
      run: async ({ animal }, signal) => {
        const want = animal ? normalizeName(animal) : null;
        
        const inCave = (e) => underCover(bot, e.position);
        const seen = () => Object.values(bot.entities)
          .filter((e) => e !== bot.entity && e.position && (want ? e.name === want : FOOD_ANIMALS.has(e.name))
            && bot.entity.position.distanceTo(e.position) <= 48 && !inCave(e))
          .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position));
        const report = (e) => {
          const all = seen();
          const kinds = [...new Set(all.map((x) => x.name))].map((n) => `${n}×${all.filter((x) => x.name === n).length}`).join('、');
          return `找到 ${e.name}，在 (${Math.floor(e.position.x)}, ${Math.floor(e.position.y)}, ${Math.floor(e.position.z)})。附近有：${kinds}。要肉就 attack ${e.name}，想養就 breed_animals（留 2 隻以上繼續生）`;
        };
        const reach = async (e) => {
          const p = e.position;
          
          await onSurface(() => gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 4), signal, 30_000)).catch((err) => { if (err instanceof Interrupted) throw err; });
          return report(e);
        };
        if (isUnderground(bot)) await onSurface(() => skills.go_to_surface.run({}, signal)); 
        if (seen()[0]) return reach(seen()[0]);
        
        const dirs = ['north', 'east', 'south', 'west'];
        let k = Math.floor(Math.random() * 4);
        for (let leg = 0; leg < 8; leg++) {
          checkAbort(signal);
          const ctl = new AbortController();
          const onAbort = () => ctl.abort(signal.reason);
          signal?.addEventListener('abort', onAbort, { once: true });
          const watch = setInterval(() => { if (seen().length) ctl.abort('看到動物了'); }, 500);
          try {
            await onSurface(() => skills.explore.run({ direction: dirs[k % 4], distance: Math.min(120, 24 + leg * 12) }, ctl.signal));
          } catch (e) {
            if (signal?.aborted) throw e;
            if (!(e instanceof Interrupted) && !seen().length) k += 1; 
          } finally {
            clearInterval(watch);
            signal?.removeEventListener('abort', onAbort);
          }
          if (seen()[0]) return reach(seen()[0]);
          k += 1;
        }
        throw new Error(`在地面上繞了一大圈都沒看到${want ?? '可以吃的動物'}。這一帶可能沒有：換個方向走遠一點（explore distance 100），或先種田（farm）、吃別的東西`);
      },
    },

    breed_animals: {
      timeoutMs: 90_000,
      description: '畜牧：餵兩隻同種的成年動物牠們愛吃的東西，讓牠們生小動物。牛、羊用 wheat；豬用 carrot、potato 或 beetroot；雞用 wheat_seeds；兔子用 carrot。同一隻 5 分鐘只能生一次，小動物約 20 分鐘長大。留 2 隻以上繼續生，多的再打來吃。',
      input_schema: obj({ animal: { type: 'string', description: 'cow、sheep、pig、chicken、rabbit…，不填就挑附近能餵的' } }, []),
      run: async ({ animal }, signal) => {
        const FOOD = {
          cow: ['wheat'], mooshroom: ['wheat'], sheep: ['wheat'], goat: ['wheat'],
          pig: ['carrot', 'potato', 'beetroot'], chicken: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds'],
          rabbit: ['carrot', 'golden_carrot', 'dandelion'], horse: ['golden_carrot', 'golden_apple'], donkey: ['golden_carrot', 'golden_apple'],
          wolf: ['beef', 'cooked_beef', 'porkchop', 'cooked_porkchop', 'chicken', 'cooked_chicken', 'mutton', 'cooked_mutton'],
        };
        const isBaby = (e) => e.metadata?.[16] === true; 
        bot.bredAt ??= new Map();
        const adults = (type) => Object.values(bot.entities)
          .filter((e) => e.name === type && e.position && !isBaby(e) && Date.now() - (bot.bredAt.get(e.id) ?? 0) > 300_000
            && bot.entity.position.distanceTo(e.position) <= 24)
          .sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position));
        const foodFor = (type) => (FOOD[type] ?? []).find((f) => invCount(bot, f) > 0);
        const types = animal ? [normalizeName(animal)] : Object.keys(FOOD);
        const type = types.find((t) => foodFor(t) && adults(t).length >= 2);
        if (!type) {
          const near = [...new Set(Object.values(bot.entities).filter((e) => FOOD[e.name] && e.position && bot.entity.position.distanceTo(e.position) <= 24).map((e) => e.name))];
          const t = types.length === 1 ? types[0] : near[0];
          if (t && !FOOD[t]) throw new Error(`${t} 不能用 breed_animals 繁殖`);
          if (t && !foodFor(t)) throw new Error(`要餵 ${t} 的食物：${FOOD[t].join(' 或 ')}，背包裡沒有${FOOD[t][0] === 'wheat' ? '（小麥：farm 種田收成，或撿村莊農田的）' : FOOD[t][0] === 'wheat_seeds' ? '（小麥種子：打掉草 short_grass 會掉，或 farm）' : ''}`);
          if (t) throw new Error(`24 格內成年又可以生的 ${t} 不到 2 隻（剛生過的要等 5 分鐘）。用 find_animals ${t} 找更多`);
          throw new Error(`24 格內沒有可以繁殖的動物。先 find_animals 找動物`);
        }
        const food = foodFor(type);
        const babies = () => Object.values(bot.entities).filter((e) => e.name === type && isBaby(e) && e.position && bot.entity.position.distanceTo(e.position) <= 24).length;
        const before = babies();
        let fed = 0;
        for (const e of adults(type).slice(0, 2)) {
          checkAbort(signal);
          for (let tries = 0; tries < 3 && bot.entity.position.distanceTo(e.position) > 3; tries++) {
            const p = e.position;
            await gotoGoal(bot, new goals.GoalNear(p.x, p.y, p.z, 2), signal, 15_000).catch((err) => { if (err instanceof Interrupted) throw err; });
          }
          if (bot.entity.position.distanceTo(e.position) > 4) continue;
          const item = findItem(bot, (i) => i.name === food);
          if (!item) break;
          await bot.equip(item, 'hand');
          await bot.lookAt(e.position.offset(0, (e.height ?? 1) * 0.6, 0), true);
          await bot.activateEntity(e);
          bot.bredAt.set(e.id, Date.now());
          fed += 1;
          await sleep(300);
        }
        if (fed < 2) throw new Error(`只餵到 ${fed} 隻 ${type}（另一隻走不過去）。把牠們圍在一起比較好餵`);
        for (let i = 0; i < 30 && babies() <= before; i++) { checkAbort(signal); await sleep(500); } 
        const born = babies() - before;
        return born > 0
          ? `餵了 2 隻 ${type}（${food}），生了 ${born} 隻小 ${type}！約 20 分鐘長大；這 2 隻 5 分鐘後才能再生`
          : `餵了 2 隻 ${type}（${food}），牠們會靠近生小孩（可能還要幾秒）；這 2 隻 5 分鐘後才能再生`;
      },
    },

    farm: {
      timeoutMs: 240_000,
      description: '種田：收成附近成熟的作物（小麥 wheat、胡蘿蔔、馬鈴薯、甜菜根）並補種；有種子就在水邊用鋤頭翻土種下去（沒鋤頭會自動做，沒種子會先拔草找小麥種子）。小麥約 20 分鐘成熟，3 個小麥 craft_item bread。',
      input_schema: obj({ plots: { type: 'integer', minimum: 1, maximum: 32, description: '最多新種幾格，預設 9' } }, []),
      run: async ({ plots = 9 }, signal) => {
        const before = snapshot();
        const CROPS = { wheat: ['wheat_seeds', 7], carrots: ['carrot', 7], potatoes: ['potato', 7], beetroots: ['beetroot_seeds', 3] };
        const SEEDS = ['wheat_seeds', 'carrot', 'potato', 'beetroot_seeds'];
        const age = (b) => Number(b.getProperties?.().age ?? 0);
        const seedItem = () => SEEDS.map((n) => findItem(bot, (i) => i.name === n)).find(Boolean);
        const passableAt = (p) => bot.blockAt(p)?.boundingBox === 'empty' && !isWaterBlock(bot.blockAt(p));
        let harvested = 0;
        let planted = 0;
        let tilled = 0;
        let dry = false;
        const plant = async (farmland) => {
          const seed = seedItem();
          if (!seed || farmland.name !== 'farmland' || !passableAt(farmland.position.offset(0, 1, 0))) return false;
          await goNear(bot, farmland.position, 3, signal, 15_000).catch((e) => { if (e instanceof Interrupted) throw e; });
          await bot.equip(seed, 'hand');
          await bot.placeBlock(farmland, new Vec3(0, 1, 0)).catch(() => {});
          await sleep(150);
          const ok = !!CROPS[bot.blockAt(farmland.position.offset(0, 1, 0))?.name];
          if (ok) planted += 1;
          return ok;
        };
        
        const ripe = bot.findBlocks({ matching: (b) => CROPS[b.name] && age(b) >= CROPS[b.name][1], useExtraInfo: true, maxDistance: 16, count: 64 });
        for (const pos of ripe) {
          checkAbort(signal);
          const b = bot.blockAt(pos);
          if (!b || !CROPS[b.name]) continue;
          await goNear(bot, pos, 3, signal, 15_000).catch((e) => { if (e instanceof Interrupted) throw e; });
          await bot.dig(b).then(() => { harvested += 1; }, () => {});
          await plant(bot.blockAt(pos.offset(0, -1, 0)));
        }
        if (harvested) await collectDrops(bot, signal, 10);
        
        for (const pos of bot.findBlocks({ matching: bot.registry.blocksByName.farmland.id, maxDistance: 16, count: 64 })) {
          if (!seedItem() || planted >= plots + harvested) break;
          checkAbort(signal);
          await plant(bot.blockAt(pos)).catch((e) => { if (e instanceof Interrupted) throw e; });
        }
        
        if (!seedItem() && !harvested) {
          const grass = bot.findBlocks({ matching: ['short_grass', 'tall_grass', 'fern'].map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined), maxDistance: 24, count: 24 });
          if (!grass.length) throw new Error('附近沒有成熟作物、背包沒有種子，24 格內也沒有草可以拔。小麥種子 wheat_seeds 打掉草 short_grass 會掉，去草地再試');
          for (const pos of grass) {
            if (seedItem() && invCount(bot, 'wheat_seeds') >= plots) break;
            checkAbort(signal);
            const b = bot.blockAt(pos);
            if (!b || !/grass|fern/.test(b.name)) continue;
            await goNear(bot, pos, 3, signal, 10_000).catch((e) => { if (e instanceof Interrupted) throw e; });
            await bot.dig(b).catch(() => {});
          }
          await collectDrops(bot, signal, 12);
          if (!seedItem()) throw new Error(`拔了 ${grass.length} 叢草都沒掉種子（機率約 1/8），換一片草地再試`);
        }
        let newPlots = 0;
        if (seedItem() && planted < plots) {
          let hoe = findItem(bot, (i) => i.name.endsWith('_hoe'));
          if (!hoe) {
            const kind = invCount(bot, 'cobblestone') >= 2 ? 'stone_hoe' : 'wooden_hoe';
            await skills.craft_item.run({ item: kind, count: 1 }, signal);
            hoe = findItem(bot, (i) => i.name.endsWith('_hoe'));
            if (!hoe) throw new Error('做不出鋤頭（stone_hoe = 2 圓石 + 2 木棍，要工作台）');
          }
          
          const waters = bot.findBlocks({ matching: (b) => b.name === 'water', maxDistance: 24, count: 40 })
            .filter((p) => passableAt(p.offset(0, 1, 0)) || bot.blockAt(p.offset(0, 1, 0))?.name === 'air');
          const spots = [];
          const seen = new Set();
          for (const w of waters) {
            for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
              const p = w.offset(dx, 0, dz);
              const key = `${p.x},${p.y},${p.z}`;
              if (seen.has(key)) continue;
              seen.add(key);
              const b = bot.blockAt(p);
              if (b && ['dirt', 'grass_block'].includes(b.name) && bot.blockAt(p.offset(0, 1, 0))?.name === 'air') spots.push(p);
            }
          }
          dry = !spots.length;
          if (dry) {
            
            for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
              const p = bot.entity.position.floored().offset(dx, -1, dz);
              const b = bot.blockAt(p);
              if (b && ['dirt', 'grass_block'].includes(b.name) && bot.blockAt(p.offset(0, 1, 0))?.name === 'air' && (dx || dz)) spots.push(p);
            }
          }
          spots.sort((a, b) => bot.entity.position.distanceTo(a) - bot.entity.position.distanceTo(b));
          for (const p of spots) {
            if (newPlots >= plots || !seedItem()) break;
            checkAbort(signal);
            await goNear(bot, p, 3, signal, 15_000).catch((e) => { if (e instanceof Interrupted) throw e; });
            if (bot.entity.position.floored().offset(0, -1, 0).equals(p)) continue; 
            await bot.equip(hoe, 'hand');
            await bot.activateBlock(bot.blockAt(p)).catch(() => {});
            await sleep(200);
            const b = bot.blockAt(p);
            if (b?.name !== 'farmland') continue;
            tilled += 1;
            if (await plant(b)) newPlots += 1;
          }
        }
        if (!harvested && !planted) throw new Error('沒有收成也沒種到東西（附近沒有可以翻的泥土、草地？）。到平坦的草地、最好是水邊再試');
        const delta = inventoryDelta(before, snapshot());
        const wheat = invCount(bot, 'wheat');
        return `收成 ${harvested} 格、種了 ${planted} 格（新翻土 ${tilled} 格）。${dry && newPlots ? '附近沒有水，作物會長得比較慢；下次在水邊種。' : ''}作物約 20 分鐘成熟，記得用 mark_place 記成「農田」，之後回來 farm 收成。${wheat >= 3 ? `有 ${wheat} 個小麥，可以 craft_item bread（3 個做 1 個麵包）。` : ''}背包變化：${delta || '沒有'}`;
      },
    },
  };
}
