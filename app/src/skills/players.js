
import pf from 'mineflayer-pathfinder';
import { Interrupted, haltPathfinder } from '../control/runner.js';
import { invCount, normalizeName, obj } from './common.js';
import { gotoGoal } from './movement.js';
import { isBotName } from '../util.js';

const { goals } = pf;





export function humanPlayers(bot) {
  const me = bot.entity.position;
  return Object.values(bot.players)
    .filter((p) => p.username !== bot.username && !isBotName(p.username) && p.entity)
    .map((p) => ({ name: p.username, entity: p.entity, dist: me.distanceTo(p.entity.position), gamemode: p.gamemode }))
    .sort((a, b) => a.dist - b.dist);
}


export function findPlayer(bot, name) {
  const humans = humanPlayers(bot).filter((h) => h.gamemode !== 3); 
  if (!name) return humans[0] ?? null;
  return humans.find((h) => h.name.toLowerCase() === String(name).toLowerCase()) ?? null;
}


function missingPlayer(bot, name) {
  const players = Object.values(bot.players).filter(p => p.username !== bot.username && !isBotName(p.username));
  const player = name && players.find(p => p.username.toLowerCase() === String(name).toLowerCase());
  if (name && !player) return `玩家 ${name} 不在線上或不是可跟隨的玩家`;
  if (player?.gamemode === 3) return `${name} 是旁觀者，不能跟隨`;
  if (player || players.some(p => p.gamemode !== 3)) return `${name || '有玩家'} 在線上，但目前看不到實體，沒有座標（可能太遠或在其他世界）`;
  return '沒有可見的一般玩家在線上';
}


export function followStep(bot, runner, move = gotoGoal) {
  const name = bot.companion?.follow;
  const player = name && findPlayer(bot, name);
  if (runner.current?.name === 'follow_player' && bot.companion.followTarget && bot.companion.followTarget !== player?.entity) {
    runner.interrupt('已看不到跟隨對象');
    return false;
  }
  const bg = runner.background;
  if (bg?.name === 'follow_player' && bg.target !== player?.entity) bg.ac.abort('已看不到跟隨對象');
  if (!player || player.dist <= 6 || !runner.idle || bg || bot.health <= 0) return false;
  const ok = runner.startBackground('follow_player', async signal => {
    if (signal.aborted) return;
    const stop = () => haltPathfinder(bot);
    signal.addEventListener('abort', stop, { once:true });
    try { await move(bot, new goals.GoalFollow(player.entity, 3), signal, 15_000); }
    finally { signal.removeEventListener('abort', stop); }
  });
  if (ok) runner.background.target = player.entity;
  return ok;
}




export function playerSkills(bot) {
  return {
    follow_player: {
      description: '開始跟著玩家（之後你沒事做時會自動跟在玩家身邊，直到 stop_following）。player 不填就跟最近的玩家。',
      input_schema: obj({ player: { type: 'string', description: '玩家名稱，可省略' } }, []),
      run: async ({ player }, signal) => {
        const p = findPlayer(bot, player);
        if (!p) throw new Error(missingPlayer(bot, player));
        bot.companion.follow = p.name;
        if (p.dist > 4) {
          bot.companion.followTarget = p.entity;
          try { await gotoGoal(bot, new goals.GoalFollow(p.entity, 3), signal, 30_000); }
          catch (e) { if (e instanceof Interrupted) throw e; }
          finally { bot.companion.followTarget = null; }
        }
        return `開始跟著 ${p.name}（距離 ${bot.entity.position.distanceTo(p.entity.position).toFixed(0)} 格）`;
      },
    },

    stop_following: {
      description: '停止跟著玩家（玩家說在這裡等、你要去做自己的事時）。',
      input_schema: obj({}),
      run: async () => {
        const was = bot.companion.follow;
        bot.companion.follow = null;
        return was ? `不再跟著 ${was}` : '本來就沒有在跟著誰';
      },
    },

    come_to_player: {
      description: '走到玩家身邊。player 不填就是最近的玩家。',
      input_schema: obj({ player: { type: 'string', description: '玩家名稱，可省略' } }, []),
      run: async ({ player }, signal) => {
        const p = findPlayer(bot, player);
        if (!p) throw new Error(missingPlayer(bot, player));
        await gotoGoal(bot, new goals.GoalNear(p.entity.position.x, p.entity.position.y, p.entity.position.z, 2), signal, 80_000);
        return `到了 ${p.name} 身邊`;
      },
    },

    give_item: {
      description: '把背包裡的東西丟給玩家（會先走到玩家旁邊）。',
      input_schema: obj({
        item: { type: 'string' },
        count: { type: 'integer', minimum: 1, maximum: 64 },
        player: { type: 'string', description: '玩家名稱，可省略' },
      }, ['item', 'count']),
      run: async ({ item, count, player }, signal) => {
        const n = normalizeName(item);
        const have = invCount(bot, n);
        if (!have) throw new Error(`背包裡沒有 ${n}`);
        const p = findPlayer(bot, player);
        if (!p) throw new Error(missingPlayer(bot, player));
        if (p.dist > 3) await gotoGoal(bot, new goals.GoalNear(p.entity.position.x, p.entity.position.y, p.entity.position.z, 2.5), signal, 60_000);
        await bot.lookAt(p.entity.position.offset(0, 1.6, 0), true);
        const give = Math.min(count, have);
        bot.companion.noPickupUntil = Date.now() + 10_000; 
        await bot.toss(bot.registry.itemsByName[n].id, null, give);
        return `丟了 ${give} 個 ${n} 給 ${p.name}`;
      },
    },
  };
}
