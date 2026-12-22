

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isOn, setSwitch } from '../dsh-bridge/lib/settings.js';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-own-')), 'switches.json');
const saved = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const use = (file, w) => { setSwitch('brain:deepseek', w === 'DeepSeek', file); setSwitch('brain:gemini', w !== 'Claude', file); };
const at = (file, w, key) => { use(file, w); return isOn(key, file); };

test('FR-28：改 DeepSeek 那份每個腦各記一份的開關時，Claude 那份還沒自己記的先記下原本的樣子，不跟著變（上一版跟著變）；Gemini 那份照舊跟著原本那份', () => {
  const file = tmpFile();
  use(file, 'DeepSeek');
  assert.match(setSwitch('mech:groupleft', false, file).note, /^關掉了：群組裡她寫回覆時/);
  assert.equal(isOn('mech:groupleft', file), false, 'DeepSeek 那份關了');
  assert.deepEqual(saved(file).claude, { off: [], on: ['mech:groupleft'] }, 'Claude 那份記下它原本是開的');
  assert.equal(at(file, 'Claude', 'mech:groupleft'), true, 'Claude 那份還是開的（上一版跟著關）');
  assert.equal(at(file, 'Gemini', 'mech:groupleft'), false, 'Gemini 那份照它自己的預設（關）');
  
  use(file, 'DeepSeek');
  setSwitch('mech:voice', false, file);
  assert.equal(at(file, 'Gemini', 'mech:voice'), false, 'Gemini 沒另外記的跟著原本那份（照舊）');
  assert.equal(at(file, 'Claude', 'mech:voice'), true, 'Claude 那份記住原本的（開）');
  assert.deepEqual(saved(file).claude, { off: [], on: ['mech:groupleft', 'mech:voice'] });
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('FR-28：Claude 那份已經自己記了的不會被蓋掉；值沒變不記；跟模型無關的開關照舊只有一份；在 Claude 改回跟 DeepSeek 一樣就不記，之後 DeepSeek 再改又記住', () => {
  const file = tmpFile();
  use(file, 'Claude');
  setSwitch('mech:habits', false, file); 
  assert.deepEqual(saved(file).claude, { off: ['mech:habits'], on: [] });
  use(file, 'DeepSeek');
  setSwitch('mech:habits', false, file); 
  assert.deepEqual(saved(file).claude, { off: ['mech:habits'], on: [] }, 'DeepSeek 改了，Claude 自己記的那筆照舊');
  assert.equal(at(file, 'Claude', 'mech:habits'), false);
  use(file, 'DeepSeek');
  setSwitch('mech:habits', true, file); 
  assert.equal(at(file, 'Claude', 'mech:habits'), false, 'Claude 那份照它自己記的（關）');
  assert.deepEqual(saved(file).claude, { off: ['mech:habits'], on: [] }, '沒被蓋掉');
  
  use(file, 'DeepSeek');
  setSwitch('mech:bold', true, file);
  assert.deepEqual(saved(file).claude, { off: ['mech:habits'], on: [] }, '沒變就不記');
  
  setSwitch('mech:follow', false, file);
  assert.equal(at(file, 'Claude', 'mech:follow'), false, '只有一份的照舊跟著');
  assert.deepEqual(saved(file).claude, { off: ['mech:habits'], on: [] }, '不記進 Claude 那份');
  
  use(file, 'Claude');
  setSwitch('mech:habits', true, file);
  assert.equal(saved(file).claude, undefined, '改回跟原本那份一樣就不記');
  use(file, 'DeepSeek');
  setSwitch('mech:habits', false, file);
  assert.equal(at(file, 'Claude', 'mech:habits'), true, 'Claude 記住當時是開的');
  assert.equal(at(file, 'DeepSeek', 'mech:habits'), false);
  fs.rmSync(path.dirname(file), { recursive: true });
});
