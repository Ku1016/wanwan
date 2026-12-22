

const env = process.env;


export function channelsOf(v) {
  const channelIds = String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return { channelIds, channelId: channelIds[0] ?? '' };
}

export const config = {
  mc: {
    host: env.MC_HOST ?? '127.0.0.1',
    port: Number(env.MC_PORT ?? 25565),
    username: env.MC_USERNAME ?? 'TingWan', 
    version: env.MC_VERSION === 'auto' ? false : (env.MC_VERSION ?? '1.21.4'), 
    auth: env.MC_AUTH ?? 'offline', 
  },
  
  persona: { displayName: env.BOT_DISPLAY_NAME ?? '汀晚', owner: env.OWNER_MC ?? 'PlayerExample' },
  serverConsole: env.SERVER_CONSOLE ?? 'server/console.in',
  
  skillTimeoutMs: Number(env.SKILL_TIMEOUT_MS ?? 90_000),
  
  scanRadius: Number(env.SCAN_RADIUS ?? 32),
  
  viewer: { mode: env.VIEWER ?? 'third', port: Number(env.VIEWER_PORT ?? 3007) },
  
  mirror: { enabled: env.MIRROR !== '0', port: Number(env.MIRROR_PORT ?? 25570) },
  
  panel: { enabled: env.PANEL !== '0', port: Number(env.PANEL_PORT ?? 3010) },
  
  discord: { token: env.DISCORD_TOKEN ?? null, ownerId: env.DISCORD_OWNER_ID ?? '', ...channelsOf(env.DISCORD_CHANNEL_ID ?? '') },
  dataDir: env.DATA_DIR ?? 'data',
};
