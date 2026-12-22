

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


export const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);


export const short = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);


export const CAMERA_NAME = 'TingWanCam';

const KNOWN_BOTS = new Set(['TingWan', CAMERA_NAME, 'ClaudeBot', 'QwenBot', 'SkillTester', 'E2EBot', 'NoKeyBot', 'Buddy']);
export const isBotName = (name) => KNOWN_BOTS.has(name) || /(Tester|Bot|Cam)$/.test(String(name));
