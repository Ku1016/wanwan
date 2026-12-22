import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../dsh-bridge/desktop-mac/server.py', import.meta.url));


function rpc(msgs) {
  const r = spawnSync(process.env.PYTHON || 'python', [SERVER], { input: msgs.map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n', encoding: 'utf8', timeout: 20_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((m) => [m.id, m]));
}


test('FR-28：桌面控制 Windows 版：MCP 握手、工具清單（沒有真人軌跡點擊）、系統截圖鍵和不認得的鍵不按、壞參數說得出原因、權限說明是 Windows 的', { skip: process.platform !== 'win32' && 'Windows 版只在 Windows 測' }, () => {
  const out = rpc([
    { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'desktop_press', arguments: { keys: 'win+shift+s' } } },
    { id: 4, method: 'tools/call', params: { name: 'desktop_press', arguments: { keys: ['ctrl', 'hyper'] } } },
    { id: 5, method: 'tools/call', params: { name: 'desktop_click', arguments: { x: 10 } } },
    { id: 6, method: 'tools/call', params: { name: 'desktop_click_human', arguments: {} } },
    { id: 7, method: 'nope' },
    { id: 8, method: 'tools/call', params: { name: 'desktop_press', arguments: { keys: 'printscreen' } } },
    { id: 9, method: 'tools/call', params: { name: 'desktop_permissions', arguments: {} } },
  ]);
  assert.equal(out[1].result.protocolVersion, '2024-11-05');
  const names = out[2].result.tools.map((t) => t.name);
  assert.ok(names.includes('desktop_screenshot') && names.includes('desktop_click') && names.includes('desktop_permissions'));
  assert.ok(!names.includes('desktop_click_human'), '騙風控的真人軌跡不移植');
  assert.match(out[2].result.tools.find((t) => t.name === 'desktop_focus_window').description, /工作列/);
  assert.equal(out[3].result.isError, true);
  assert.match(out[3].result.content[0].text, /截圖鍵不按/);
  assert.match(out[4].result.content[0].text, /不認得的鍵：'hyper'/);
  assert.match(out[5].result.content[0].text, /要給 x 和 y/);
  assert.equal(out[6].result.isError, true);
  assert.equal(out[7].error.code, -32601);
  assert.match(out[8].result.content[0].text, /截圖鍵不按/);
  assert.match(out[9].result.content[0].text, /Windows 不用另外開[\s\S]*螢幕大小：\d+×\d+/);
});

test('FR-28：繁中 Windows 桌面控制的字元編碼', { skip: process.platform !== 'win32' && 'Windows 版只在 Windows 測' }, () => {
  const env = { ...process.env };
  delete env.PYTHONIOENCODING; delete env.PYTHONUTF8; 
  const r = spawnSync(process.env.PYTHON || 'python', [SERVER], { input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: '嗶哩哔哩', arguments: {} } })}\n`, encoding: 'utf8', timeout: 20_000, env });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split('\n').find(Boolean);
  assert.ok(/^[\x00-\x7f]*$/.test(line), '整行都是 ASCII，不受系統編碼影響');
  assert.equal(JSON.parse(line).result.content[0].text, '沒有這個工具：嗶哩哔哩');
});
