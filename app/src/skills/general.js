
import { checkAbort, setProgress } from '../control/runner.js';
import { isEnclosed, observe } from '../world/perception.js';
import { sleep, obj } from './common.js';


export function generalSkills(bot) {
  return {
    look_around: {
      description: '仔細觀察目前狀態：生命、飢餓、背包、周圍方塊與生物。狀態不明時使用。',
      input_schema: obj({}),
      run: async () => observe(bot),
    },

    chat: {
      description: '在遊戲聊天室跟玩家說話：只用來回答玩家、問玩家問題、求救、回報玩家交代的事。不要用來報告自己在做什麼、在想什麼（玩家看 HUD 就知道）。',
      input_schema: obj({ message: { type: 'string' } }),
      run: async ({ message }) => {
        bot.chat(String(message).replace(/[{}\[\]]+/g, '').trim().slice(0, 200));
        return '已送出';
      },
    },

    wait: {
      description: '原地等幾秒（只在躲在避難所裡回血時有用）。其他時候不要等——永遠有事可做：砍樹、挖礦、合成、打怪。',
      input_schema: obj({ seconds: { type: 'integer', minimum: 1, maximum: 30 } }),
      run: async ({ seconds }, signal) => {
        const healing = isEnclosed(bot) && bot.health < 16;
        if (!healing) seconds = Math.min(seconds, 3); 
        const end = Date.now() + seconds * 1000;
        setProgress(bot, () => ({ done: seconds - (end - Date.now()) / 1000, total: seconds }));
        while (Date.now() < end) {
          checkAbort(signal);
          await sleep(500);
        }
        return `等了 ${seconds} 秒，現在時間 ${bot.time.timeOfDay}`;
      },
    },
  };
}
