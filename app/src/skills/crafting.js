
import { checkAbort, setProgress } from '../control/runner.js';
import { inventoryDelta } from '../world/perception.js';
import { findOrPlace } from './building.js';
import { findItem, invCount, obj, skillHelpers, sleep, withTimeout } from './common.js';
import { ARMOR_SLOTS } from './equipment.js';
import { goNear } from './movement.js';
import { collectDrops } from './storage.js';




export async function resetCraftingGrid(bot) {
  try { bot.closeWindow(bot.inventory); } catch {}
  await sleep(800);
}


export function inventoryById(bot) {
  const byId = {};
  for (const i of bot.inventory.items()) byId[i.type] = (byId[i.type] ?? 0) + i.count;
  return byId;
}


export function missingIngredients(recipe, inventoryById, idToName) {
  const need = {};
  for (const d of recipe.delta) {
    if (d.count < 0) need[d.id] = (need[d.id] ?? 0) - d.count;
  }
  const missing = [];
  for (const [id, n] of Object.entries(need)) {
    const have = inventoryById[id] ?? 0;
    if (have < n) missing.push(`${idToName(Number(id))} 缺 ${n - have}`);
  }
  return missing;
}


const COMMON_INGREDIENTS = new Set(['cobblestone', 'oak_planks', 'oak_log', 'stick', 'iron_ingot', 'white_wool', 'coal']);

const woodType = (name) => name.match(/^(\w+?)_(log|planks|wood)$/)?.[1];

function commonScore(bot, recipe) {
  const ownedWood = new Set(bot.inventory.items().map((i) => woodType(i.name)).filter(Boolean));
  let score = 0;
  for (const d of recipe.delta.filter((x) => x.count < 0)) {
    const name = bot.registry.items[d.id]?.name ?? '';
    if (ownedWood.has(woodType(name))) score += 10; 
    else if (COMMON_INGREDIENTS.has(name)) score += 1;
  }
  return score;
}


function describeRecipe(bot, recipe) {
  const need = {};
  for (const d of recipe.delta) {
    if (d.count < 0) {
      const name = bot.registry.items[d.id]?.name ?? d.id;
      need[name] = (need[name] ?? 0) - d.count;
    }
  }
  const ing = Object.entries(need).map(([n, c]) => `${n}×${c}`).join(' + ');
  return `${ing} → ${recipe.result.count} 個${recipe.requiresTable ? '（需要工作台）' : '（背包 2×2 即可）'}`;
}




const SMELTABLE = {
  raw_iron: 'iron_ingot', raw_gold: 'gold_ingot', raw_copper: 'copper_ingot', iron_ore: 'iron_ingot', gold_ore: 'gold_ingot',
  beef: 'cooked_beef', porkchop: 'cooked_porkchop', chicken: 'cooked_chicken', mutton: 'cooked_mutton',
  rabbit: 'cooked_rabbit', cod: 'cooked_cod', salmon: 'cooked_salmon', potato: 'baked_potato',
  sand: 'glass', cobblestone: 'stone', clay_ball: 'brick', kelp: 'dried_kelp',
};

export function smeltResult(name) {
  if (SMELTABLE[name]) return SMELTABLE[name];
  if (name.endsWith('_log') || name.endsWith('_wood')) return 'charcoal';
  return null;
}


const FUELS = [['coal', 8], ['charcoal', 8], ['coal_block', 80], ['_planks', 1.5], ['_log', 1.5], ['stick', 0.5]];


export async function takeFromFurnace(bot, job, signal) {
  const block = bot.blockAt(job.pos);
  if (!block || block.name !== 'furnace') {
    bot.furnaceJobs = (bot.furnaceJobs ?? []).filter((j) => j !== job);
    return 0;
  }
  if (bot.entity.position.offset(0, 1.62, 0).distanceTo(job.pos.offset(0.5, 0.5, 0.5)) > 4.5) await goNear(bot, job.pos, 3, signal, 20_000);
  const furnace = await withTimeout(bot.openFurnace(block), 6000, '打不開熔爐');
  let got = 0;
  try {
    if (furnace.outputItem()) got = (await furnace.takeOutput().catch(() => null))?.count ?? 0;
    const stillCooking = !!furnace.inputItem();
    if (!stillCooking) bot.furnaceJobs = (bot.furnaceJobs ?? []).filter((j) => j !== job);
    else job.readyAt = Date.now() + furnace.inputItem().count * 10_000;
  } finally {
    furnace.close();
  }
  return got;
}




export function craftingSkills(bot, skills) {
  const { snapshot, itemByName } = skillHelpers(bot);
  return {
    craft_item: {
      description: '合成物品。需要工作台的配方會自動找附近工作台，沒有的話會把背包裡的 crafting_table 放下來用。材料不夠會告訴你缺什麼。',
      input_schema: obj({
        item: { type: 'string', description: '物品英文 ID，例如 oak_planks、stick、crafting_table、wooden_pickaxe、stone_sword、furnace' },
        count: { type: 'integer', minimum: 1, maximum: 64, description: '想要得到的數量' },
      }),
      run: async ({ item, count }, signal) => {
        const info = itemByName(item);
        
        const piece = info.name.match(/_(helmet|chestplate|leggings|boots)$/)?.[1];
        if (piece) {
          const worn = bot.inventory.slots[ARMOR_SLOTS[piece]]?.name;
          if (worn === info.name || invCount(bot, info.name)) throw new Error(`已經有 ${info.name} 了（${worn === info.name ? '穿在身上' : '在背包裡'}），不用再做`);
        }
        
        if ([1, 2, 3, 4].some((i) => bot.inventory.slots[i]) || bot.inventory.selectedItem) await resetCraftingGrid(bot);
        const before = snapshot();
        let recipe = bot.recipesFor(info.id, null, 1, null)[0];
        let table = null;
        const all = bot.recipesAll(info.id, null, true);
        const invById = inventoryById(bot);
        const idToName = (id) => bot.registry.items[id]?.name ?? id;
        
        if (!recipe && all.some((r) => r.requiresTable && !missingIngredients(r, invById, idToName).length)) {
          ({ block: table } = await findOrPlace(bot, 'crafting_table', 'crafting_table', signal));
          if (table) recipe = bot.recipesFor(info.id, null, 1, table)[0];
        }
        if (!recipe) {
          const smeltFrom = Object.entries(SMELTABLE).filter(([, out]) => out === info.name).map(([src]) => src);
          const cooking = (bot.furnaceJobs ?? []).filter((j) => j.output === info.name);
          const hint = cooking.length ? `熔爐裡還有 ${cooking.reduce((n, j) => n + j.count, 0)} 個 ${info.name} 在燒（約 ${Math.max(0, Math.round((Math.max(...cooking.map((j) => j.readyAt)) - Date.now()) / 1000))} 秒後好，可以先做別的或 collect_smelted）。`
            : smeltFrom.length ? `${info.name} 要用熔爐燒 ${smeltFrom.join(' 或 ')} 得到（smelt）。` : '';
          if (!all.length || (smeltFrom.length && hint)) {
            if (hint) throw new Error(hint);
            throw new Error(`${info.name} 無法用合成取得（可能要熔煉、挖掘或打怪）`);
          }
          
          const [best, missing] = all
            .map((r) => [r, missingIngredients(r, invById, idToName)])
            .sort((a, b) => a[1].length - b[1].length || commonScore(bot, b[0]) - commonScore(bot, a[0]))[0];
          const hasTable = table || invCount(bot, 'crafting_table')
            || bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 32 });
          const tableNote = best.requiresTable && !hasTable ? '另外需要工作台（附近沒有，背包也沒有 crafting_table）。' : '';
          const missingCooking = missing.map((m) => m.split(' ')[0]).flatMap((name) => (bot.furnaceJobs ?? []).filter((j) => j.output === name).map((j) => `${name} 正在熔爐裡燒（約 ${Math.max(0, Math.round((j.readyAt - Date.now()) / 1000))} 秒後好）`));
          throw new Error(`材料不足，無法合成 ${info.name}。配方：${describeRecipe(bot, best)}。${missing.length ? `缺：${missing.join('、')}。` : ''}${tableNote}${missingCooking.join('；')}`);
        }
        const times = Math.ceil(count / recipe.result.count);
        let made = 0;
        setProgress(bot, () => ({ done: made, total: times }));
        for (let k = 0; k < times; k++) {
          checkAbort(signal);
          const r = bot.recipesFor(info.id, null, 1, table)[0];
          if (!r) break;
          try {
            await bot.craft(r, 1, table ?? undefined);
          } catch (e) {
            if (!/did not fire within timeout/.test(e.message)) throw e;
            
            
            await resetCraftingGrid(bot);
            const retry = bot.recipesFor(info.id, null, 1, table)[0];
            if (!retry) break;
            await bot.craft(retry, 1, table ?? undefined);
          }
          made += 1;
        }
        
        if (bot.slowClicks && made) {
          const want = (before[info.name] ?? 0) + made * recipe.result.count;
          for (let i = 0; i < 30 && invCount(bot, info.name) < want; i++) await sleep(100);
          if (invCount(bot, info.name) < want) await collectDrops(bot, signal, 4).catch(() => {}); 
        }
        return `合成 ${made} 次 ${info.name}。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },

    get_recipe: {
      description: '查詢某個物品的合成配方（材料、是否需要工作台），或可以熔煉得到的來源。合成前不確定材料時使用。',
      input_schema: obj({ item: { type: 'string', description: '物品英文 ID' } }),
      run: async ({ item }) => {
        const info = itemByName(item);
        const recipes = bot.recipesAll(info.id, null, true)
          .sort((a, b) => commonScore(bot, b) - commonScore(bot, a)).slice(0, 3);
        const smeltFrom = Object.entries(SMELTABLE).filter(([, out]) => out === info.name).map(([src]) => src);
        const lines = recipes.map((r, i) => `配方 ${i + 1}：${describeRecipe(bot, r)}`);
        if (smeltFrom.length) lines.push(`熔煉取得：用熔爐燒 ${smeltFrom.join(' 或 ')}`);
        return lines.length ? lines.join('\n') : `${info.name} 沒有合成配方，需要挖掘、打怪或交易取得`;
      },
    },

    smelt: {
      description: '把東西放進熔爐燒（例如 raw_iron→iron_ingot、beef→cooked_beef），放好就可以去做別的事，每個約 10 秒，燒好會自動回來拿。自動找附近熔爐或放下背包裡的 furnace，自動選燃料。',
      input_schema: obj({
        item: { type: 'string', description: '要放進去燒的物品，例如 raw_iron、beef、porkchop、sand' },
        count: { type: 'integer', minimum: 1, maximum: 64 },
      }),
      run: async ({ item, count }, signal) => {
        const input = itemByName(item);
        const output = smeltResult(input.name);
        if (['raw_copper', 'copper_ore'].includes(input.name) && !/銅|copper/.test(bot.memory?.data?.priorityTask ?? '')) {
          throw new Error('銅錠對做裝備和打終界龍都沒有用（工具、盔甲要鐵和鑽石），不要浪費燃料和時間。熔爐留給 raw_iron 和生肉');
        }
        if (input.name === 'cobblestone' && !/smooth|stone_brick|平滑|石磚/.test(bot.memory?.data?.priorityTask ?? '')) {
          throw new Error('cobblestone 燒成 stone 對目前目標沒幫助，浪費燃料和時間。圓石留著做工具、熔爐、蓋東西；熔爐應該燒 raw_iron、生肉。');
        }
        if (!output) {
          const options = [...new Set(bot.inventory.items().map((i) => i.name).filter(smeltResult))];
          throw new Error(`${input.name} 不能熔煉。${options.length ? `背包裡可以熔煉的有：${options.join(', ')}` : '背包裡沒有可以熔煉的東西（raw_iron、生肉、原木、sand…）'}`);
        }
        const have = invCount(bot, input.name);
        if (!have) throw new Error(`背包裡沒有 ${input.name}`);
        count = Math.min(count, have);
        const before = snapshot();
        let { block } = await findOrPlace(bot, 'furnace', 'furnace', signal);
        
        const stone = invCount(bot, 'cobblestone') + invCount(bot, 'cobbled_deepslate') + invCount(bot, 'blackstone');
        if (!block && stone >= 8) {
          await skills.craft_item.run({ item: 'furnace', count: 1 }, signal);
          ({ block } = await findOrPlace(bot, 'furnace', 'furnace', signal));
        }
        if (!block) throw new Error(`附近沒有熔爐，背包也沒有 furnace${stone < 8 ? `，圓石也不夠（${stone}/8）：先挖 stone` : ''}`);
        const furnace = await withTimeout(bot.openFurnace(block), 6000, '打不開熔爐（可能太遠或被擋住）');
        await sleep(500); 
        try {
          
          if (furnace.outputItem()) await furnace.takeOutput().catch(() => {});
          if (furnace.inputItem() && furnace.inputItem().type !== input.id) await furnace.takeInput().catch(() => {});
          
          const current = furnace.fuelItem();
          if (!current || current.count < Math.ceil(count / 8)) {
            let fuelDone = !!current;
            for (const [frag, per] of FUELS) {
              const fuel = findItem(bot, (i) => (frag.startsWith('_') ? i.name.endsWith(frag) : i.name === frag) && i.name !== input.name);
              if (!fuel || (current && current.type !== fuel.type)) continue;
              const n = Math.min(fuel.count, Math.ceil(count / per));
              const ok = await furnace.putFuel(fuel.type, null, n).then(() => true, () => false);
              if (ok) { fuelDone = true; break; }
            }
            if (!fuelDone) throw new Error('沒有燃料（coal、木板、原木或木棍）');
          }
          count = Math.min(count, invCount(bot, input.name)); 
          if (!count) throw new Error(`背包裡已經沒有 ${input.name} 了`);
          await furnace.putInput(input.id, null, count);
          await sleep(700);
        } finally {
          furnace.close();
        }
        
        const readyAt = Date.now() + count * 10_000 + 1500;
        bot.furnaceJobs = (bot.furnaceJobs ?? []).filter((j) => !j.pos.equals(block.position));
        bot.furnaceJobs.push({ pos: block.position.clone(), output, count, readyAt });
        return `把 ${count} 個 ${input.name} 放進熔爐 (${block.position.x}, ${block.position.y}, ${block.position.z}) 了，約 ${Math.round((readyAt - Date.now()) / 1000)} 秒後燒成 ${output}，先去做別的事（燒好會自動回來拿，也可以 collect_smelted）。背包變化：${inventoryDelta(before, snapshot())}`;
      },
    },

    collect_smelted: {
      description: '回到熔爐拿燒好的東西（通常背景會自動拿，急著用時再呼叫）。',
      input_schema: obj({}),
      run: async (_, signal) => {
        const jobs = bot.furnaceJobs ?? [];
        if (!jobs.length) throw new Error('沒有正在燒的東西');
        const before = snapshot();
        const notes = [];
        for (const job of [...jobs]) {
          if (Date.now() < job.readyAt - 3000) { notes.push(`${job.output} 還要 ${Math.round((job.readyAt - Date.now()) / 1000)} 秒`); continue; }
          
          const far = bot.entity.position.distanceTo(job.pos);
          const climb = Math.abs(bot.entity.position.y - job.pos.y);
          if (far > 40 || (climb > 20 && far > 24)) {
            notes.push(`${job.output} 在 ${Math.round(far)} 格外的熔爐 (${job.pos.x}, ${job.pos.y}, ${job.pos.z})，太遠先不拿（回到附近時背景會自動拿；急著用就在身邊放一個新熔爐燒）`);
            continue;
          }
          await takeFromFurnace(bot, job, signal);
        }
        if (notes.length && inventoryDelta(before, snapshot()) === '背包沒有變化') throw new Error(notes.join('；'));
        return `${inventoryDelta(before, snapshot())}${notes.length ? `；${notes.join('、')}` : ''}`;
      },
    },
  };
}
