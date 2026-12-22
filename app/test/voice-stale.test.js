
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceChannel, staleVoiceChannels } from '../src/providers/discord-voice.js';


function fakeClient(inVoice = true) {
  const sent = [];
  const g1 = { id: 'g1', name: '範例語音園地', shard: { send: (p) => sent.push(p) }, voiceStates: { cache: new Map() } };
  const v1 = { id: 'v1', name: '一般', guild: g1 };
  if (inVoice) g1.voiceStates.cache.set('bot', { channel: v1 });
  const g2 = { id: 'g2', name: '別的', shard: { send: (p) => sent.push(p) }, voiceStates: { cache: new Map([['someone', { channel: { id: 'v2' } }]]) } };
  return { client: { user: { id: 'bot' }, guilds: { cache: new Map([['g1', g1], ['g2', g2]]) }, channels: { cache: new Map() } }, sent, v1 };
}

test('FR-28：Discord 還顯示她在的語音頻道（重開前留下的）找得到；別人的不算', () => {
  const { client, v1 } = fakeClient();
  assert.deepEqual(staleVoiceChannels(client), [v1]);
  assert.deepEqual(staleVoiceChannels(fakeClient(false).client), []);
  assert.deepEqual(staleVoiceChannels({}), []);
});

test('FR-28：這個程序沒連線、Discord 卻還顯示她在：離開時叫 Discord 把她移出來（不用等逾時），照實說清掉了；真的不在才說本來就不在', async () => {
  const { client, sent } = fakeClient();
  const vc = createVoiceChannel(client, 'owner', { log: () => {} });
  const r = await vc.handle('leave');
  assert.deepEqual(sent, [{ op: 4, d: { guild_id: 'g1', channel_id: null, self_mute: false, self_deaf: false } }]);
  assert.match(r.note, /離開了（Discord 重開前的連線還掛在 範例語音園地 的「一般」，清掉了）/);
  const none = fakeClient(false);
  assert.equal((await createVoiceChannel(none.client, 'owner', { log: () => {} }).handle('leave')).note, '你本來就不在語音頻道。');
  assert.deepEqual(none.sent, []);
});
