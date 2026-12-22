
import { countItems, inventoryDelta } from '../world/perception.js';


export class Interrupted extends Error {}




export function haltPathfinder(bot) {
  try { bot.pathfinder?.setGoal(null); } catch {}
}


export function checkAbort(signal) {
  if (signal?.aborted) throw new Interrupted(String(signal.reason ?? '被中斷'));
}


export class ActionRunner {
  
  constructor(bot) {
    this.bot = bot;
    
    if (typeof bot.dig === 'function' && !bot.dig.tracked) {
      const dig = bot.dig.bind(bot);
      bot.dig = (block, ...args) => {
        bot.digStartedAt = Date.now();
        try { bot.digTotal = bot.digTime(block); } catch { bot.digTotal = 0; }
        return dig(block, ...args);
      };
      bot.dig.tracked = true;
    }
    this.current = null; 
    this.reflexBusy = null; 
    this.background = null; 
    this.onForeground = null; 
  }

  get idle() {
    return !this.current && !this.reflexBusy;
  }

  
  stopAll() {
    const bot = this.bot;
    haltPathfinder(bot);
    try { bot.stopDigging?.(); } catch {}
    try { bot.clearControlStates?.(); } catch {}
  }

  
  
  startBackground(name, fn, { finishMs = 0 } = {}) {
    if (!this.idle || this.background) return false;
    const ac = new AbortController();
    const entry = { name, ac, finishMs };
    entry.promise = Promise.resolve()
      .then(() => fn(ac.signal))
      .catch(() => {})
      .finally(() => { if (this.background === entry) this.background = null; });
    this.background = entry;
    return true;
  }

  
  async finishDig(maxMs = 6000) {
    const bot = this.bot;
    if (!bot.targetDigBlock) return;
    const total = bot.digTotal || (() => { try { return bot.digTime(bot.targetDigBlock); } catch { return 0; } })();
    const left = total - (Date.now() - (bot.digStartedAt ?? Date.now()));
    if (left > maxMs) return; 
    await new Promise((resolve) => {
      const done = () => { clearTimeout(t); bot.off('diggingCompleted', done); bot.off('diggingAborted', done); resolve(); };
      const t = setTimeout(done, Math.max(0, left) + 150);
      bot.once('diggingCompleted', done);
      bot.once('diggingAborted', done);
    });
  }

  
  async stopBackground(reason = '有新的指令') {
    const b = this.background;
    if (!b) return;
    if (b.finishMs) await Promise.race([b.promise, new Promise((r) => setTimeout(r, b.finishMs))]);
    await this.finishDig();
    if (this.background !== b) return; 
    b.ac.abort(reason);
    
    try { this.bot.pvp?.forceStop(); } catch {}
    if (this.bot.targetDigBlock) try { this.bot.stopDigging(); } catch {}
    await Promise.race([b.promise, new Promise((r) => setTimeout(r, 400))]);
    if (this.background === b) this.background = null;
  }

  
  interrupt(reason) {
    if (this.current) this.current.ac.abort(reason);
    this.stopAll();
  }

  
  async interruptGently(reason) {
    await this.finishDig();
    this.interrupt(reason);
  }

  
  async takeover(reason, fn) {
    if (this.reflexBusy) return;
    let done;
    this.reflexBusy = new Promise((r) => { done = r; }); 
    this.onTakeover?.(reason); 
    this.interrupt(reason);
    
    if (this.background) { this.background.ac.abort(reason); this.background = null; }
    try {
      await fn();
    } finally {
      this.reflexBusy = null;
      done();
    }
  }

  
  inventory() {
    return this.bot.inventory ? countItems(this.bot.inventory.items()) : null;
  }

  
  async run(name, fn, timeoutMs) {
    await this.stopBackground();
    this.onForeground?.();
    if (this.reflexBusy) await this.reflexBusy;
    const before = this.inventory();
    const result = await this.#run(name, fn, timeoutMs);
    if (!result.ok && before) {
      const delta = inventoryDelta(before, this.inventory());
      if (delta !== '背包沒有變化') result.text += `（期間背包變化：${delta}）`;
    }
    return result;
  }

  async #run(name, fn, timeoutMs) {
    const ac = new AbortController();
    this.current = { name, ac, startedAt: Date.now() };
    this.bot.skillProgress = null; 
    let timer;
    const aborted = new Promise((resolve) => {
      ac.signal.addEventListener('abort', () =>
        resolve({ ok: false, text: `技能「${name}」被中斷：${ac.signal.reason}` }));
    });
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        ac.abort(`超過 ${Math.round(timeoutMs / 1000)} 秒時間上限`);
        this.stopAll();
      }, timeoutMs);
    });
    try {
      const work = Promise.resolve()
        .then(() => fn(ac.signal))
        .then(
          (text) => ({ ok: true, text: String(text ?? '完成') }),
          (err) => ({ ok: false, text: err instanceof Interrupted ? `技能「${name}」被中斷：${err.message}` : `失敗：${err?.message ?? err}` }),
        );
      const result = await Promise.race([work, aborted, timeout]);
      this.lastFinished = { name, ok: result.ok, at: Date.now() }; 
      return result;
    } finally {
      clearTimeout(timer);
      this.current = null;
      this.bot.skillProgress = null;
    }
  }
}


export function setProgress(bot, fn) {
  bot.skillProgress = fn;
}


export function digFraction(bot) {
  if (!bot.targetDigBlock || !bot.digTotal) return 0;
  return Math.min(1, (Date.now() - (bot.digStartedAt ?? Date.now())) / bot.digTotal);
}




export function pathGoto(bot, goal) {
  return new Promise((resolve, reject) => {
    
    const fail = (name, message) => Object.assign(new Error(message), { name });
    
    const cleanup = (err) => {
      bot.off('goal_reached', onReached);
      bot.off('path_update', onPath);
      bot.off('goal_updated', onGoal);
      bot.off('path_stop', onStop);
      setTimeout(() => (err ? reject(err) : resolve()), 0); 
    };
    const onReached = () => cleanup();
    
    const onPath = (r) => {
      if (r.status === 'noPath' && (r.path.length > 0 || !goal.isEnd(bot.entity.position.floored()))) cleanup(fail('NoPath', 'No path to the goal!'));
      else if (r.status === 'timeout' && r.path.length === 0) cleanup(fail('Timeout', 'Took to long to decide path to goal!'));
      else if (r.path.length === 0 && r.status === 'success') cleanup(); 
      
    };
    
    const onGoal = (g) => { if (g !== goal) cleanup(fail('GoalChanged', 'The goal was changed before it could be completed!')); };
    
    const onStop = () => cleanup(fail('PathStopped', 'Path was stopped before it could be completed! Thus, the desired goal was not reached.'));
    bot.on('goal_reached', onReached);
    bot.on('path_update', onPath);
    bot.on('goal_updated', onGoal);
    bot.on('path_stop', onStop);
    bot.pathfinder.setGoal(goal);
  });
}
