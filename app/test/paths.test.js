
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dirsFor } from '../dsh-bridge/lib/paths.js';

test('FR-28：app 旁邊有 home、runtime 就用它（搬到 D:\\wanwan 之後）；沒有就照舊用使用者資料夾底下的 xiaxi-home、.xiaxi-bridge（還沒搬、退回舊資料夾）；XIAXI_HOME 照舊優先', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wanwan-'));
  const app = path.join(root, 'app');
  fs.mkdirSync(app);
  const user = path.join(root, 'user');
  assert.deepEqual(dirsFor(app, { env: {}, userHome: user }), { home: path.join(user, 'xiaxi-home'), bridge: path.join(user, '.xiaxi-bridge') }, '還沒搬');
  fs.mkdirSync(path.join(root, 'home'));
  fs.mkdirSync(path.join(root, 'runtime'));
  assert.deepEqual(dirsFor(app, { env: {}, userHome: user }), { home: path.join(root, 'home'), bridge: path.join(root, 'runtime') }, '搬了');
  assert.equal(dirsFor(app, { env: { XIAXI_HOME: '/別的' }, userHome: user }).home, '/別的');
  fs.rmSync(root, { recursive: true, force: true });
});
