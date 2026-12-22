
const API = 'https://public.api.bsky.app/xrpc';
const DISCOVER = 'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot';


const webUrl = (p) => `https://bsky.app/profile/${p.author?.handle}/post/${String(p.uri).split('/').pop()}`;


export function createBluesky({ fetchImpl = fetch } = {}) {
  return {
    async scroll(cursor = '', limit = 15) {
      const q = new URLSearchParams({ feed: DISCOVER, limit: String(limit) });
      if (cursor) q.set('cursor', cursor);
      const res = await fetchImpl(`${API}/app.bsky.feed.getFeed?${q}`, { headers: { 'user-agent': 'survival-ai-reader/0.1' }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`Bluesky 回 HTTP ${res.status}`);
      const j = await res.json();
      const posts = (j.feed ?? []).map((x) => x.post).filter((p) => String(p?.record?.text ?? '').trim() && !(p.labels?.length) && !(p.author?.labels?.length))
        .map((p) => ({ author: p.author?.displayName || p.author?.handle || '', text: p.record.text.trim(), url: webUrl(p), likes: p.likeCount ?? 0 }));
      return { posts, cursor: j.cursor ?? '' };
    },
  };
}
