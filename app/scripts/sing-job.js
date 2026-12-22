



import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const SING_DIR = process.env.SING_DIR || path.resolve(HERE, '..', '..', 'sing');
export function singPaths(root = SING_DIR) {
  return {
    root, songs: path.join(root, 'songs'), jobs: path.join(root, 'jobs'), models: path.join(root, 'models', 'rvc'), sep: path.join(root, 'models', 'sep'),
    py: path.join(root, 'venv', 'Scripts', 'python.exe'), pySep: path.join(root, 'venv_sep', 'Scripts', 'python.exe'), applio: path.join(root, 'Applio'),
    
    sovits: path.join(root, 'models', 'sovits'), diff: path.join(root, 'models', 'diff'), pySv: path.join(root, 'venv_sv', 'Scripts', 'python.exe'),
    sovitsDir: path.join(root, 'so-vits-svc'), ddsp: path.join(root, 'DDSP-SVC'),
    
    ytdlp: process.env.YTDLP_DIR || 'D:\\voice-data\\tools\\yt-dlp',
    
    pySpk: process.env.SPK_PY || 'D:\\samplevoice-rvc\\venvs\\voxrvc\\Scripts\\python.exe',
  };
}



async function duetOf(dir, phrases, { run, paths }) {
  fs.writeFileSync(path.join(dir, 'phrases.json'), JSON.stringify(phrases));
  try {
    const out = await run(paths.pySpk, [path.join(HERE, 'sing_duet.py'), path.join(dir, 'dry.wav'), path.join(dir, 'phrases.json')]);
    return JSON.parse(out.trim().split('\n').pop());
  } catch (err) {
    return { duet: false, note: `沒辦法用聲紋確認是不是男女對唱（${String(err?.message ?? err).slice(0, 120)}），照一個調` };
  }
}


export function runCmd(cmd, args, { cwd, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 200_000) out = out.slice(-100_000); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 200_000) err = err.slice(-100_000); });
    p.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? `找不到 ${cmd}` : String(e.message))));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} 結束碼 ${code}：${err.trim().split('\n').filter((l) => !/%\|/.test(l)).slice(-3).join(' ').slice(0, 300)}`))));
  });
}



export const APPLIO_SING_CONFIG = path.join(HERE, 'applio-sing.json');

const readJob = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
const writeJob = (dir, job) => fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(job, null, 1));





export const RECIPE = 'sl';

export const SL = { volumeEnvelope: 0.25, tables: 'hoarse-tables.json', fallback: 'wanwan6_700e_54600s' };


export const sepVersion = (recipe = '') => createHash('sha1').update([recipe === RECIPE ? 'sing_sep_sl.py' : 'sing_sep.py', 'sing_solo.py'].map((n) => fs.readFileSync(path.join(HERE, n))).join('\0')).digest('hex').slice(0, 12);

const manualKey = (key) => Math.max(-12, Math.min(12, Math.round(Number(key) || 0)));



export function sepDone(source, ver, jobsDir, self = '') {
  let ids = [];
  try { ids = fs.readdirSync(jobsDir).filter((id) => id !== self).sort().reverse(); } catch { return null; }
  for (const id of ids) {
    const dir = path.join(jobsDir, id);
    let j;
    try { j = readJob(dir); } catch { continue; }
    const files = Array.isArray(j.sepFiles) ? j.sepFiles : [];
    if (j.source === source && j.sepVer === ver && files.length && files.every((n) => fs.existsSync(path.join(dir, n)))) return { dir, id, files };
  }
  return null;
}




export async function runJob(dir, { run = runCmd, paths = singPaths(), now = () => Date.now(), pid = process.pid } = {}) {
  const prev = readJob(dir);
  let job = { ...prev, status: 'running', pid, startedAt: prev.startedAt ?? now(), steps: prev.steps ?? [], error: '' };
  writeJob(dir, job);
  const f = (n) => path.join(dir, n);
  const sl = job.recipe === RECIPE && job.kind !== 'sovits';
  const step = async (name, fn) => {
    if (job.steps.some((s) => s.name === name)) return; 
    const t = now();
    job = { ...job, step: name, stepAt: t }; 
    writeJob(dir, job);
    await fn();
    job = { ...job, steps: [...job.steps, { name, sec: Math.round((now() - t) / 100) / 10 }] };
    writeJob(dir, job);
  };
  try {
    await step('轉格式', () => run('ffmpeg', ['-v', 'error', '-y', '-i', job.source, '-ar', '44100', '-ac', '2', f('src.wav')]));
    await step('拆人聲、去混響', async () => {
      
      const ver = sepVersion(sl ? RECIPE : '');
      const old = sepDone(job.source, ver, paths.jobs, path.basename(dir));
      if (old) {
        for (const n of old.files) fs.copyFileSync(path.join(old.dir, n), f(n));
        job = { ...job, sepVer: ver, sepFiles: old.files, sepFrom: old.id };
        return;
      }
      await run(paths.pySep, [path.join(HERE, sl ? 'sing_sep_sl.py' : 'sing_sep.py'), f('src.wav'), dir, paths.sep]);
      
      
      await run(paths.py, [path.join(HERE, 'sing_solo.py'), dir], { cwd: paths.applio });
      
      job = { ...job, sepVer: ver, sepFiles: fs.readdirSync(dir).filter((n) => n !== 'job.json' && n !== 'src.wav'), sepFrom: '' };
    });
    if (sl) {
      
      await step('修音高', async () => {
        try {
          const out = await run(paths.py, [path.join(HERE, 'sing_pitch.py'), '--dry', f('dry.wav'), '--vocals', f('vocals.wav'), '--back', f('backing.wav'),
            '--out', f('plan.npy'), '--raw-out', f('raw.npy')], { cwd: paths.applio });
          job = { ...job, pitchFix: JSON.parse(out.trim().split('\n').pop()) };
        } catch (err) {
          fs.rmSync(f('plan.npy'), { force: true });
          job = { ...job, pitchFix: { error: String(err?.message ?? err).slice(0, 300) } };
        }
      });
      
      await step('算轉調', async () => {
        const info = JSON.parse((await run(paths.py, [path.join(HERE, 'sing_key_sl.py'), dir, job.model, path.join(paths.models, SL.tables), SL.fallback], { cwd: paths.applio })).trim().split('\n').pop());
        job = { ...job, keyInfo: info };
        if (info.broken) throw new Error(`學不成：${info.broken}`);
      });
      job = { ...job, semitones: job.key === 'auto' ? Number(job.keyInfo?.k) || 0 : manualKey(job.key) };
    } else if (job.key === 'auto') {
      await step('算轉調', async () => {
        const out = await run(paths.py, [path.join(HERE, 'sing_key.py'), f('dry.wav')], { cwd: paths.applio });
        const { phrases, ...info } = JSON.parse(out.trim().split('\n').pop());
        
        if (phrases) info.duet = await duetOf(dir, phrases, { run, paths });
        job = { ...job, keyInfo: info, semitones: info.duet?.duet ? Number(info.duet.k) || 0 : Number(info.k) || 0 };
      });
    } else job = { ...job, semitones: manualKey(job.key) };
    if (job.until === 'key') {
      job = { ...job, status: 'checked', step: '', finishedAt: now() };
      writeJob(dir, job);
      return job;
    }
    const infer = (inp, out, k) => run(paths.py, [path.join(paths.applio, 'core.py'), 'infer', '--input-path', inp, '--output-path', out,
      '--pth-path', job.model, '--index-path', job.index ?? '', '--pitch', String(k), '--index-rate', String(job.indexRate ?? 0),
      '--protect', String(job.protect ?? 0.5), '--f0-method', 'rmvpe', '--export-format', 'WAV'], { cwd: paths.applio, env: { APPLIO_CONFIG_FILE: APPLIO_SING_CONFIG } });
    
    const parts = job.key === 'auto' && job.keyInfo?.duet?.duet ? job.keyInfo.duet.parts : null;
    await step('轉聲', async () => {
      if (job.kind === 'sovits') return run(paths.pySv, [path.join(HERE, 'sing_sovits.py'), job.model, job.config, f('dry.wav'), f('voice.wav'), String(job.semitones)], { cwd: paths.sovitsDir });
      
      if (sl) return run(paths.py, [path.join(HERE, 'sing_rvc.py'), fs.existsSync(f('plan.npy')) ? f('plan.npy') : '-', '--input-path', f('dry.wav'), '--output-path', f('voice.wav'),
        '--pth-path', job.model, '--index-path', job.index ?? '', '--pitch', String(job.semitones), '--index-rate', String(job.indexRate ?? 0), '--protect', String(job.protect ?? 0.33),
        '--volume-envelope', String(SL.volumeEnvelope), '--f0-method', 'rmvpe', '--export-format', 'WAV'], { cwd: paths.applio, env: { APPLIO_CONFIG_FILE: APPLIO_SING_CONFIG } });
      
      await run(paths.py, [path.join(HERE, 'sing_level.py'), f('dry.wav'), f('dry_lv.wav')], { cwd: paths.applio }); 
      if (!parts) return infer(f('dry_lv.wav'), f('voice.wav'), job.semitones);
      fs.writeFileSync(f('duet.json'), JSON.stringify(parts));
      const ks = [...new Set(parts.map((p) => p[2]))];
      await run(paths.py, [path.join(HERE, 'sing_split.py'), 'split', f('dry_lv.wav'), f('duet.json'), f('dry_lv')]);
      for (const k of ks) await infer(f(`dry_lv_k${k}.wav`), f(`voice_k${k}.wav`), k);
      await run(paths.py, [path.join(HERE, 'sing_split.py'), 'join', f('voice.wav'), ...ks.map((k) => f(`voice_k${k}.wav`))]);
    });
    
    const voice = job.diffSteps > 0 ? f('voice_diff.wav') : f('voice.wav');
    if (job.diffSteps > 0) await step('擴散', () => run(paths.pySv, ['main_diff.py', '-diff', job.diffModel, '-i', f('voice.wav'), '-o', voice,
      '-k', '0', '-id', '1', '-kstep', String(job.diffSteps), '-pe', 'rmvpe'], { cwd: paths.ddsp }));
    await step('混音', async () => {
      if (sl) await run(paths.py, [path.join(HERE, 'sing_mix_sl.py'), voice, f('inst.wav'), f('backing.wav'), String(job.semitones), f('mix.wav')]);
      else await run(paths.py, [path.join(HERE, 'sing_mix.py'), f('dry.wav'), voice, f('inst.wav'), String(job.semitones), f('mix.wav')], { cwd: paths.applio }); 
      await run('ffmpeg', ['-v', 'error', '-y', '-i', f('mix.wav'), '-c:a', 'libmp3lame', '-q:a', '2', f('song.mp3')]);
    });
    job = { ...job, status: 'done', step: '', out: 'song.mp3', finishedAt: now() };
  } catch (err) {
    job = { ...job, status: 'failed', error: `${job.step}：${String(err?.message ?? err).slice(0, 400)}`, finishedAt: now() };
  }
  writeJob(dir, job);
  return job;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runJob(path.resolve(process.argv[2])).then((j) => console.log(j.status, j.error || j.out)).catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
