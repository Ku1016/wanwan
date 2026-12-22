
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBluesky } from '../src/providers/bluesky.js';

test('FR-27：Bluesky 只讀公開動態牆：接著上次的位置，跳過被標記和沒文字的；貼文網址對得上；失敗丟出原因', async () => {
  const urls = [];
  const post = (rkey, text, extra = {}) => ({ post: { uri: `at://did/app.bsky.feed.post/${rkey}`, author: { handle: 'a.bsky.social', displayName: 'A' }, record: { text }, likeCount: 3, ...extra } });
  const bs = createBluesky({ fetchImpl: async (u) => { urls.push(String(u)); return { ok: true, json: async () => ({ cursor: 'next', feed: [post('1', '你好'), post('2', '   '), post('3', '標記的', { labels: [{ val: 'porn' }] }), post('4', '帳號被標記', { author: { handle: 'b', labels: [{ val: 'x' }] } })] }) }; } });
  const r = await bs.scroll('old');
  assert.deepEqual(r.posts, [{ author: 'A', text: '你好', url: 'https://bsky.app/profile/a.bsky.social/post/1', likes: 3 }]);
  assert.equal(r.cursor, 'next');
  assert.match(urls[0], /cursor=old/);
  await assert.rejects(createBluesky({ fetchImpl: async () => ({ ok: false, status: 503 }) }).scroll(), /503/);
});
