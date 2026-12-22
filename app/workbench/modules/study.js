

import fs from 'node:fs';
import path from 'node:path';
import { clockStamp } from '../../dsh-bridge/lib/home.js';
import { countUsage, QUIZ_FILE, readQuiz, readStudy, STUDY_FILE } from '../../dsh-bridge/lib/study.js';
import { quizNow } from '../../dsh-bridge/lib/quiz.js';
import { dropLesson, judgeQuiz, KINDS, LEARN, readLessons, USED as DONE } from '../../dsh-bridge/lib/lessons.js';

const USED = { yes: '用上了', variant: '換個說法用了', no: '沒用上' };

export const result = (q) => (!q.kind ? USED[q.used] ?? q.used : q.used === 'wait' || q.by === 'owner' ? DONE[q.used] ?? q.used : `${DONE[q.used] ?? q.used}（系統判的）`);

const judgeButtons = (q) => (q.kind ? [['yes', '做到了'], ['no', '沒做到'], ['na', '看不出來']].map(([used, label]) => ({ label, action: 'judge', args: { at: q.at, id: q.id, used } })) : undefined);
const rows = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; } };

export default {
  
  id: 'study', title: '學習：學了什麼、有沒有學進去', order: 8, wide: true, hidden: true,
  async data(ctx, { studyFile = STUDY_FILE, quizFile = QUIZ_FILE } = {}) {
    const items = readStudy(studyFile);
    const quiz = readQuiz(quizFile);
    const lessons = readLessons(path.join(ctx.bridgeDir, 'lessons.json'));
    const usage = countUsage(items, rows(path.join(ctx.bridgeDir, 'talk.jsonl')), rows(path.join(ctx.bridgeDir, 'group-log.jsonl')));
    const usedTotal = [...usage.values()].reduce((n, u) => n + u.count, 0);
    const waiting = quiz.filter((q) => q.used === 'wait'), mine = quiz.filter((q) => q.by === 'owner');
    const lastQuiz = (id) => quiz.findLast((q) => q.id === id);
    return {
      summary: items.length ? [{ label: '學了', value: `${items.length} 條` }] : [],
      blocks: [
        { type: 'cards', items: [
          { label: '學了幾條', value: `${items.length} 條`, note: '每一條的原文都對過她實際看到的內容' },
          { label: '真的對話用上', value: `${usedTotal} 次`, note: `${[...usage.values()].filter((u) => u.count).length} 條用過、${[...usage.values()].filter((u) => !u.count).length} 條還沒用過` },
          { label: '抽考', value: waiting.length ? `${waiting.length} 題等你判` : quiz.length ? '沒有要判的' : '還沒考過', note: `每天一次：考你糾正過的事、說話備忘、學梗、她其他筆記；題目是模擬情境或你以前說過的話。你判過 ${mine.length} 題：做到 ${mine.filter((q) => q.used === 'yes').length}、沒做到 ${mine.filter((q) => q.used === 'no').length}` },
        ] },
        
        { type: 'picker', title: '她從貼吧知乎學到的說法（選一條看；現在不拿來抽考了）', empty: '她還沒記下任何說法。', items: [...items].reverse().map((it) => {
          const u = usage.get(it.id), q = lastQuiz(it.id);
          return { key: it.id, title: `「${it.phrase}」`, meta: `${clockStamp(new Date(it.at)).slice(5, 16)}・對話用上 ${u.count} 次・抽考：${q ? USED[q.used] : '還沒考'}`,
            text: [`出處：${it.source}`, `原文：${it.quote}`, `她學到：${it.learned}`, `她造的句子：${it.mine}`, u.examples.length ? `真的對話裡用上的：\n${u.examples.map((e) => `- ${clockStamp(new Date(e.at)).slice(5, 16)} ${e.text}`).join('\n')}` : ''].filter(Boolean).join('\n') };
        }) },
        
        { type: 'picker', title: '抽考的考卷（選一題看她怎麼回，按下面的鈕判；等你判的在最前面）', empty: '還沒考過。', items: [...[...waiting].reverse(), ...[...quiz].reverse().filter((q) => q.used !== 'wait')].slice(0, 30).map((q) => ({ key: `${q.at}-${q.id}`, buttons: judgeButtons(q), title: `${q.kind ? `${KINDS[q.kind]}・` : ''}「${q.phrase}」→ ${result(q)}`, meta: clockStamp(new Date(Date.parse(q.at))).slice(5, 16), text: `考題（${q.src === 'talk' ? '你以前說過的話' : '她沒看過的情境'}）：${q.msg}\n她的回答：${q.reply}` })) },
        { type: 'services', items: [{ name: '現在抽考一次', note: `不管隔多久，馬上考最多 ${LEARN.batch} 條（你糾正過的事、說話備忘、學梗、她其他筆記）；題目一半是模擬情境、一半是你以前說過的話；她照私訊的樣子回、過出口檢查，考完在上面的考卷等你判，大概要半分鐘`, on: true, button: { label: '現在抽考', action: 'quiz' } }] },
        
        { type: 'picker', title: '你糾正過她的事（程式從你說的話記下來的；選一條看，記錯的可以刪）', items: lessons.length ? [...lessons].reverse().map((x) => ({ key: x.id, name: x.lesson, note: `${clockStamp(new Date(x.at)).slice(5, 16)} 你說：「${x.said}」`, on: true, button: { label: '刪掉', action: 'drop-lesson', args: { id: x.id }, tone: 'danger' } })) : [{ name: '還沒有記到', note: '你在私訊糾正她講話或做事的方式時，程式會記一條在這裡', on: false }] },
      ],
    };
  },
  actions: [{ id: 'quiz', label: '現在抽考', run: async (_ctx, _args) => { const r = await quizNow({ force: true }); return { ok: true, note: r.length ? `考了 ${r.length} 條，在考卷等你判：${r.map((x) => `「${String(x.phrase).slice(0, 20)}」`).join('、')}` : '沒有可以考的（等你判的那幾條先不再考）。' }; } },
    { id: 'judge', label: '判這題', run: async (ctx, args) => (judgeQuiz(String(args?.at ?? ''), args?.id, String(args?.used ?? ''), { quizFile: path.join(ctx.bridgeDir, 'study-quiz.jsonl') }) ? { ok: true, note: `記下了：${DONE[args.used]}。${args.used === 'no' ? '這條之後送出前會擺給她看。' : ''}` } : { ok: false, note: '找不到這一題。' }) },
    
    { id: 'drop-lesson', label: '刪掉這條', run: async (ctx, args) => { const trade = args?.list === 'trade'; return dropLesson(String(args?.id ?? ''), path.join(ctx.bridgeDir, trade ? 'bybit-lessons.json' : 'lessons.json')) ? { ok: true, note: trade ? '刪掉了，她看帳戶、下單時不會再看到這一條。' : '刪掉了，之後不會拿這條考她、送出前也不會擺給她看。' } : { ok: false, note: '找不到這一條。' }; } }],
};
