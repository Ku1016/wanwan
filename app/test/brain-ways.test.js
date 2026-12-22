

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { differs, GEMINI_FIRST, isOn, PER_BRAIN, readOff, setSwitch, SWITCHES, waysOf } from '../dsh-bridge/lib/settings.js';
import { makeCtx } from '../workbench/server.js';
import togglesMod from '../workbench/modules/toggles.js';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ways-')), 'switches.json');
const saved = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));












test('FR-28：說話那幾個機制每個腦各記一份：大腦換成 Gemini 就看 Gemini 那一份（一開始關著的是被逗被嗆、明講叫她罵、表達習慣、先查好的帳戶、群組說不說照分析、群組沒人找她的插話不另開一輪、她回過的那則先不送這七顆），換回 DeepSeek 就看原本那份', () => {
  const file = tmpFile();
  for (const k of PER_BRAIN) assert.equal(SWITCHES[k]?.group, k === 'mech:prebybit' ? '架構' : '她的機制', `${k} 在哪一組`);
  assert.deepEqual(GEMINI_FIRST, { off: ['mech:bold', 'mech:curse', 'mech:habits', 'mech:prebybit', 'mech:groupsay', 'mech:groupleft', 'mech:replyagain'], on: [] });
  assert.ok(!PER_BRAIN.includes('mech:free') && !PER_BRAIN.includes('mech:quiz') && !PER_BRAIN.some((k) => k.startsWith('tool:')), '自己玩、記不記糾正、工具跟模型無關，只有一份');
  assert.deepEqual([waysOf(file), isOn('mech:bold', file), isOn('mech:curse', file)], ['DeepSeek', true, true], 'DeepSeek 照舊都開著');
  assert.deepEqual([isOn('mech:habits', file), isOn('mech:prebybit', file)], [true, true], 'DeepSeek 的表達習慣、先查好的帳戶照舊開著');
  assert.equal(isOn('mech:groupsay', file), true, 'DeepSeek 群組寫回覆那層照舊每次都寫一句');
  assert.equal(isOn('mech:groupleft', file), true, 'DeepSeek 群組插進來的話照舊每次都另開一輪');
  assert.equal(isOn('mech:replyagain', file), true, 'DeepSeek 再回一次她回過的那則照舊照送');
  setSwitch('brain:deepseek', false, file);
  assert.deepEqual([waysOf(file), isOn('mech:bold', file), isOn('mech:curse', file), isOn('mech:habits', file), isOn('mech:prebybit', file), isOn('mech:nocopy', file), isOn('mech:follow', file)], ['Gemini', false, false, false, false, true, true], '換成 Gemini：那四顆關著，其他照原本那份');
  assert.equal(isOn('mech:groupsay', file), false, 'Gemini：群組寫回覆那層說不說照她那段分析（v2.708）');
  assert.equal(isOn('mech:groupleft', file), false, 'Gemini：群組插進來沒人找她的不另開一輪（v2.709）');
  assert.equal(isOn('mech:replyagain', file), false, 'Gemini：她要回的那則她已經回過，先不送、交回事實再選一次（v2.711）');
  assert.equal(saved(file).gemini, undefined, '沒改過 Gemini 那一份就不記（照預設）');
  assert.deepEqual([...readOff(file)], ['brain:deepseek'], '原本那份沒有被動到');
  setSwitch('brain:deepseek', true, file);
  assert.deepEqual([isOn('mech:bold', file), isOn('mech:curse', file), isOn('mech:habits', file), isOn('mech:prebybit', file)], [true, true, true, true], '換回 DeepSeek 又開著，不用一顆一顆按');
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('FR-28：大腦是 Gemini 時按這幾顆改的是 Gemini 那一份（只記跟原本那份不一樣的）；別的開關、大腦是 DeepSeek 時按的都改原本那份，Gemini 沒另外記的跟著原本那份', () => {
  const file = tmpFile();
  setSwitch('brain:deepseek', false, file);
  
  assert.match(setSwitch('mech:curse', true, file).note, /^打開了（Gemini 那一份）：你明講叫她罵/);
  assert.match(setSwitch('mech:habits', false, file).note, /^關掉了（Gemini 那一份）：表達習慣/);
  
  const SEEN = ['mech:bold', 'mech:curse', 'mech:groupleft', 'mech:groupsay', 'mech:habits', 'mech:prebybit', 'mech:replyagain'];
  assert.deepEqual(saved(file).gemini, { off: ['mech:bold', 'mech:groupleft', 'mech:groupsay', 'mech:habits', 'mech:prebybit', 'mech:replyagain'], on: [], seen: SEEN });
  assert.deepEqual([isOn('mech:curse', file), isOn('mech:habits', file), differs('mech:habits', file), differs('mech:curse', file)], [true, false, true, false]);
  
  assert.match(setSwitch('mech:follow', false, file).note, /^關掉了：話口/);
  setSwitch('brain:deepseek', true, file);
  assert.deepEqual([isOn('mech:habits', file), isOn('mech:bold', file), isOn('mech:follow', file)], [true, true, false], 'DeepSeek 那份的表達習慣沒被動到；話口兩邊都關著');
  
  setSwitch('mech:voice', false, file);
  assert.deepEqual(saved(file).gemini, { off: ['mech:bold', 'mech:groupleft', 'mech:groupsay', 'mech:habits', 'mech:prebybit', 'mech:replyagain'], on: [], seen: SEEN }, '改原本那份時 Gemini 那一份原樣留著');
  setSwitch('brain:deepseek', false, file);
  assert.equal(isOn('mech:voice', file), false, 'Gemini 沒另外記的跟著原本那份');
  setSwitch('mech:voice', true, file);
  assert.deepEqual([isOn('mech:voice', file), differs('mech:voice', file), saved(file).gemini.on], [true, true, ['mech:voice']]);
  setSwitch('brain:deepseek', true, file);
  assert.equal(isOn('mech:voice', file), false, 'DeepSeek 那份還是關著');
  assert.equal(isOn('mech:之後才加的', file), true, '不認得的照舊算開著');
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('FR-28：檔裡記過 Gemini 那一份以後才加進預設的那幾顆也套得上（v2.704 存的檔沒有 seen）；他自己再打開的不會被蓋回去', () => {
  const file = tmpFile();
  
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ off: ['brain:deepseek'], gemini: { off: ['mech:bold', 'mech:curse', 'mech:habits'], on: [] } }));
  assert.deepEqual([isOn('mech:habits', file), isOn('mech:prebybit', file), isOn('mech:bold', file), isOn('mech:nocopy', file)], [false, false, false, true], 'v2.705 新加的「不擺先查好的帳戶」照樣套上');
  assert.equal(differs('mech:prebybit', file), true);
  
  fs.writeFileSync(file, JSON.stringify({ off: ['brain:deepseek'], gemini: { off: ['mech:curse'], on: [] } }));
  assert.deepEqual([isOn('mech:bold', file), isOn('mech:curse', file), isOn('mech:habits', file), isOn('mech:prebybit', file)], [true, false, false, false], '那一版就有的預設照檔裡的；後來才加的兩顆套上');
  assert.equal(isOn('mech:groupsay', file), false, 'v2.708 再加的那顆也套上');
  assert.equal(isOn('mech:groupleft', file), false, 'v2.709 再加的那顆也套上');
  assert.equal(isOn('mech:replyagain', file), false, 'v2.711 再加的那顆也套上');
  
  assert.match(setSwitch('mech:prebybit', true, file).note, /^打開了（Gemini 那一份）：先查好 Bybit 帳戶/);
  assert.deepEqual(saved(file).gemini, { off: ['mech:curse', 'mech:groupleft', 'mech:groupsay', 'mech:habits', 'mech:replyagain'], on: [], seen: ['mech:bold', 'mech:curse', 'mech:groupleft', 'mech:groupsay', 'mech:habits', 'mech:prebybit', 'mech:replyagain'] });
  assert.deepEqual([isOn('mech:prebybit', file), isOn('mech:habits', file), isOn('mech:bold', file)], [true, false, true]);
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('FR-28：工作台「開關」頁：每個腦各記一份的那幾顆標出現在是哪一份、另一份不一樣的寫出來；只在 Gemini 那一份關著的不算「關掉的」，最上面那條另外寫幾個不一樣', async () => {
  const file = tmpFile();
  const ctx = makeCtx({ switchesFile: file });
  const item = (d, word) => d.blocks.flatMap((b) => b.items).find((i) => i.name.startsWith(word));
  let d = await togglesMod.data(ctx);
  assert.equal(item(d, '被逗、被嗆、被激時').note, '每個腦各記一份・現在是 DeepSeek 那一份（Gemini 那一份關著）');
  assert.equal(item(d, '表達習慣').note, '每個腦各記一份・現在是 DeepSeek 那一份（Gemini 那一份關著）');
  assert.equal(item(d, '先查好 Bybit 帳戶').note, '每個腦各記一份・現在是 DeepSeek 那一份（Gemini 那一份關著）', '「架構」那組的那一顆也標');
  assert.equal(item(d, '照抄就重寫').note, '每個腦各記一份・現在是 DeepSeek 那一份', '兩份一樣的不寫括號那段');
  assert.equal(item(d, '話口：').note, undefined, '跟模型無關的不標');
  assert.equal(d.summary.some((s) => s.label === '每個腦各記一份的'), false, 'DeepSeek 時最上面那條照舊');
  setSwitch('brain:deepseek', false, file);
  d = await togglesMod.data(ctx);
  const bold = item(d, '被逗、被嗆、被激時');
  assert.deepEqual([bold.on, bold.note, bold.button.label], [false, '每個腦各記一份・現在是 Gemini 那一份（DeepSeek 那一份開著）', '打開']);
  assert.deepEqual(d.summary.find((s) => s.label === '每個腦各記一份的'), { label: '每個腦各記一份的', value: 'Gemini 那一份（7 個跟 DeepSeek 不一樣）', tone: 'warn' });
  assert.equal(d.summary.some((s) => s.label === '關掉的'), false, '那個腦自己的那一套不算關掉的');
  assert.equal((await togglesMod.actions.find((a) => a.id === 'set').run(ctx, bold.button.args)).ok, true);
  assert.equal(isOn('mech:bold', file), true, '在這一頁按，改的是 Gemini 那一份');
  assert.match(SWITCHES['brain:deepseek'].label, /標著「每個腦各記一份」的）也跟著換成那個腦自己的那一份$/);
  fs.rmSync(path.dirname(file), { recursive: true });
});
