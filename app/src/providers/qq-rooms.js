
import { roomSnapshot } from './bridges.js';


export function createQQRooms({ bot, updated, now = Date.now }) {
  let account = '', serial = 0, snapshot;
  const leaving = new Set();
  
  function login(id) {
    serial++;
    account = id;
    snapshot = undefined;
    leaving.clear();
  }
  
  async function refresh() {
    if (!account || !bot.ready()) return false;
    const n = ++serial;
    try {
      const list = await bot.call('get_group_list', { no_cache: true });
      if (n !== serial || !bot.ready() || !Array.isArray(list) || list.some(g => !/^[1-9]\d*$/.test(g?.group_id))) return false;
      const rooms = list.map(g => ({ id: String(g.group_id), name: String(g.group_name || g.group_id) }));
      if (new Set(rooms.map(r => r.id)).size !== rooms.length) return false;
      snapshot = roomSnapshot(snapshot, account, rooms, now(), [...leaving]);
      
      for (const id of snapshot.confirmed) leaving.delete(id);
      updated(rooms);
      return true;
    } catch { return false; }
  }
  
  function notice(ev) {
    if (ev.post_type !== 'notice' || !account || String(ev.user_id) !== account || !ev.group_id ||
        !['group_decrease', 'group_increase'].includes(ev.notice_type)) return false;
    const id = String(ev.group_id);
    if (ev.notice_type === 'group_decrease') leaving.add(id);
    else leaving.delete(id);
    void refresh();
    return true;
  }
  return { login, refresh, notice, status: () => snapshot ?? { rooms: [], roomsAt: 0 } };
}
