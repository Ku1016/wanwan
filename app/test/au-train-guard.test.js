
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOTS, compare, snapshot } from '../scripts/au-train-manifest.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/au-train-manifest.mjs', import.meta.url));
const AI = fileURLToPath(new URL('../amongus-mod/AI/', import.meta.url));


function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wan-au-manifest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; }
const key = p => p.replaceAll('\\', '/');

test('FR-32：基準清單——被改、被刪、新增各自列得出來；影片本體可以只比大小和時間；Python 的位元碼快取不算', t => {
  const dir = tmp(t), models = path.join(dir, 'models');
  const pt = put(path.join(models, 'walk-v1.pt'), '權重'), log = put(path.join(models, 'train.log'), '紀錄');
  const video = put(path.join(dir, 'videos', 'a.webm'), '影片'), single = put(path.join(dir, 'rooms.json'), '房間名');
  put(path.join(models, '__pycache__', 'x.pyc'), '位元碼');
  const base = snapshot([models, path.join(dir, 'videos'), single, path.join(dir, '沒有這個資料夾')], [], { full: false });
  assert.deepEqual(Object.keys(base).sort(), [pt, log, video, single].map(key).sort());
  assert.equal(base[key(pt)].sha256.length, 64);
  assert.equal(base[key(video)].sha256, undefined, '不算影片本體的雜湊');
  assert.equal(snapshot([path.join(dir, 'videos')], [])[key(video)].sha256.length, 64, '預設（拍基準）連影片本體都算');
  assert.deepEqual(compare(base, snapshot([models, path.join(dir, 'videos'), single], [], { full: false })), { changed: [], removed: [], added: [] });
  fs.writeFileSync(pt, '被蓋掉的權重');
  fs.rmSync(log);
  const extra = put(path.join(models, 'runs', 'walk-v1-1', 'walk-v1.pt'), '新的一輪');
  fs.writeFileSync(video, '換過的影片本體');
  assert.deepEqual(compare(base, snapshot([models, path.join(dir, 'videos'), single], [], { full: false })),
    { changed: [key(pt), key(video)], removed: [key(log)], added: [key(extra)] });
});

test('FR-32：基準清單——Python 套件只記裝了哪些（名字含版本），多裝、換版本都看得出來', t => {
  const dir = tmp(t), site = path.join(dir, 'site-packages');
  put(path.join(site, 'torch-2.5.1.dist-info', 'METADATA'), '');
  put(path.join(site, 'torch', '__init__.py'), '');
  const base = snapshot([], [site]);
  assert.deepEqual(Object.keys(base), [key(site) + '/（套件清單）']);
  assert.equal(base[key(site) + '/（套件清單）'].size, 1, '只數有版本的那個資料夾');
  fs.renameSync(path.join(site, 'torch-2.5.1.dist-info'), path.join(site, 'torch-2.6.0.dist-info'));
  assert.deepEqual(compare(base, snapshot([], [site])).changed, [key(site) + '/（套件清單）']);
});

test('FR-32：基準清單——遇到連結不當成比完了', { skip: process.platform !== 'win32' }, t => {
  const dir = tmp(t);
  put(path.join(dir, 'real', 'a.txt'), 'x');
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'models'), 'junction');
  assert.throws(() => snapshot([path.join(dir, 'models')], []), /沒辦法比/);
});

test('FR-32：基準清單的命令列——一致回 0；多一個快取檔也算不一致（回 1）；申報過的不算；基準壞了回 2；不覆蓋已有的基準', t => {
  const dir = tmp(t), cache = path.join(dir, 'train-cache'), file = path.join(dir, 'base.json');
  put(path.join(cache, 'a.npz'), '一局');
  fs.writeFileSync(file, JSON.stringify({ made: '2026-12-22T00:00:00.000Z', roots: [cache], names: [], files: snapshot([cache], []) }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  assert.equal(run('check', file).status, 0);
  put(path.join(cache, 'b.npz'), '多出來的一局');
  const extra = run('check', file);
  assert.equal(extra.status, 1);
  assert.match(extra.stdout, /新增（沒申報） 1 個：[\s\S]*b\.npz[\s\S]*不一致：1 個檔/);
  const allowed = run('check', file, '--allow', 'train-cache/b.npz');
  assert.equal(allowed.status, 0);
  assert.match(allowed.stdout, /已申報的變動 1 個/);
  fs.writeFileSync(path.join(cache, 'a.npz'), '被重轉的一局');
  assert.match(run('check', file, '--allow', 'b.npz').stdout, /被改（沒申報） 1 個：\n  .*a\.npz（[0-9a-f]{12} → [0-9a-f]{12}）/);
  assert.equal(run('check', path.join(cache, 'a.npz')).status, 2, '不是基準清單');
  assert.equal(run('check', file, '--oops').status, 2);
  for (const empty of [[], [''], ['b.npz', ' ']]) assert.equal(run('check', file, '--allow', ...empty).status, 2, '--allow 後面沒寫或是空的：不能把所有變動都當成申報過');
  assert.equal(run('snapshot', file).status, 2, '基準已經有了就不覆蓋');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).made, '2026-12-22T00:00:00.000Z');
});

test('FR-32：基準清單的命令列——--full 寫在 --allow 前面後面都一樣：影片本體換過、大小和時間沒變也查得出來', t => {
  const dir = tmp(t), videos = path.join(dir, 'videos'), file = path.join(dir, 'base.json');
  const video = put(path.join(videos, 'a.webm'), '影片甲'), at = new Date('2026-12-22T00:00:00Z');
  fs.utimesSync(video, at, at);
  fs.writeFileSync(file, JSON.stringify({ made: '2026-12-22T00:00:00.000Z', roots: [videos], names: [], files: snapshot([videos], []) }));
  fs.writeFileSync(video, '影片乙');
  fs.utimesSync(video, at, at);
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, 'check', file, ...args], { encoding: 'utf8' });
  assert.equal(run().status, 0, '平常影片本體只比大小和時間');
  for (const args of [['--full'], ['--full', '--allow', 'x.npz'], ['--allow', 'x.npz', '--full']]) {
    const out = run(...args);
    assert.equal(out.status, 1, args.join(' '));
    assert.match(out.stdout, /影片本體也重算了雜湊。[\s\S]*被改（沒申報） 1 個：[\s\S]*a\.webm/, args.join(' '));
  }
});

test('FR-32：基準清單的範圍——模型、快取、影片、錄影、地圖、Python 環境、訓練程式都在裡面；訓練腳本讀寫的每個位置也都蓋得到', () => {
  const roots = ROOTS.map(key);
  for (const dir of ['models', 'train-cache', 'walk-human', 'walk-human-v1', 'videos', 'recordings-bad', 'maps', 'builds', 'build-staging', 'game/BepInEx/plugins', 'venv', 'tools', 'tmp/explore']) {
    assert.ok(roots.includes('D:/wanwan/amongus/' + dir), dir);
  }
  for (const own of ['amongus-mod/AI', 'src/au', 'src/au.js']) assert.ok(roots.some(r => r.endsWith('/' + own)), own);
  const used = ['safe_write.py', 'train_wanwan.py', 'video_walk.py', 'train_values.py', 'video_where.py'].flatMap(name =>
    [...fs.readFileSync(path.join(AI, name), 'utf8').matchAll(/^([A-Z_]+) = r'(D:\\[^']+)'/gm)].map(([, constant, at]) => [name + ' ' + constant, key(at)]));
  assert.deepEqual(used.map(([name]) => name), ['safe_write.py RUNS', 'train_wanwan.py REC', 'train_wanwan.py CACHE', 'train_wanwan.py LIVE',
    'video_walk.py VIDEOS', 'video_walk.py CACHE', 'video_walk.py INIT', 'video_walk.py LIVE', 'train_values.py LIVE', 'video_where.py MAPS_DIR']);
  for (const [name, at] of used) assert.ok(roots.some(r => at === r || at.startsWith(r + '/')), `${name}：${at} 不在基準清單的範圍裡`);
});

test('FR-32：訓練腳本不寫線上在用的模型和權重——輸出一律進新開的一輪資料夾', () => {
  for (const name of ['train_wanwan.py', 'video_walk.py', 'train_values.py']) {
    const src = fs.readFileSync(path.join(AI, name), 'utf8');
    assert.match(src, /^LIVE = r'D:\\wanwan\\amongus\\models\\[\w-]+\.(pt|json)'/m, name + '：線上的檔叫 LIVE');
    assert.doesNotMatch(src, /^OUT\s*=/m, name + '：不再有指向線上檔的 OUT（專案外的舊腳本靠它覆寫過線上權重）');
    assert.match(src, /= new_run\('(walk-v1|walk-human-v2|values-v1)'\)/, name);
    assert.match(src, /finish\((run|folder), kind=/, name + '：跑完要寫 run.json');
    const uses = src.split('\n').filter(l => /\bLIVE\b/.test(l) && !/^LIVE = /.test(l));
    assert.ok(uses.length > 0 && uses.every(l => /os\.path\.basename\(LIVE\)|print\(/.test(l) || /^\s*(f'|#)/.test(l)), name + '：LIVE 只拿來取檔名和印訊息\n' + uses.join('\n'));
    assert.doesNotMatch(src, /(torch\.save|open|np\.savez\w*|json\.dump)\([^\n]*\bLIVE\b/, name);
  }
  
  const code = fs.readFileSync(path.join(AI, 'video_walk.py'), 'utf8').split('\n').map(l => l.replace(/(^|\s)#.*/, '')).filter(l => /\bINIT\b/.test(l));
  assert.equal(code.length, 5, code.join('\n'));
  assert.match(code[0], /^INIT = r'D:\\wanwan\\amongus\\models\\walk-v1\.pt'/);
  assert.equal(code[1].trim(), "with open(INIT, 'rb') as f:");
  assert.match(code[3], /^    finish\(run, [^\n]*\binit=INIT, /);
  for (const line of [code[2], code[4]]) assert.ok(/^    print\(f'/.test(line) && line.split('{INIT}').length === 2 && line.split('INIT').length === 2, line);
  
  assert.match(fs.readFileSync(path.join(AI, 'train_wanwan.py'), 'utf8'), /\n        train\(int\(sys\.argv\[2\]\) if len\(sys\.argv\) > 2 else 30\)\n/);
  assert.match(fs.readFileSync(path.join(AI, 'video_walk.py'), 'utf8'), /\n        train\(int\(sys\.argv\[2\]\) if len\(sys\.argv\) > 2 else 10\)\n/);
});

test('FR-32：轉錄影、算走路輸入預設只列出不寫；影片處理腳本不直接覆寫既有的訓練資料', () => {
  const read = name => fs.readFileSync(path.join(AI, name), 'utf8');
  assert.match(read('train_wanwan.py'), /prep\(sys\.argv\[2:3\] == \['--add'\]\)/);
  assert.match(read('video_walk.py'), /inputs\(sys\.argv\[2:3\] == \['--add'\]\)/);
  const walk = read('video_walk.py');
  assert.match(walk, /def inputs\(add=False\):\n    if not add:[\s\S]*?return\n    if body_running\(\):\n        raise SystemExit/);
  assert.ok(walk.indexOf('if body_running():') < walk.indexOf('socket.create_connection('), '先確定她的身體沒開著才連');
  assert.match(walk, /capture_output=True, timeout=60\)\n        if r\.returncode == 0 and not r\.stderr\.strip\(\):\n            return \{b'BODY-ON': 'on', b'BODY-OFF': 'off'\}\.get\(r\.stdout\.strip\(\), 'unknown'\)/, '用位元組收，只認兩個固定的字');
  assert.match(walk, /def body_running\(\):\n    return body_state\(\) != 'off'/, '查不出來就當成開著');
  assert.match(walk, /^BODY_QUERY = "@\(Get-CimInstance Win32_Process -Filter \\"Name='node\.exe'\\"\)"/m, '查的是 node 行程，寫錯就永遠是沒開');
  assert.match(walk, /init_sha256 = hashlib\.sha256\(init\)\.hexdigest\(\)[^\n]*\n    model\.load_state_dict\(torch\.load\(io\.BytesIO\(init\)/, '起點的雜湊記的是載進來的那一份');
  for (const name of ['video_scan.py', 'video_meetings.py', 'video_chat.py', 'video_where.py', 'video_motion.py', 'video_sight.py', 'video_rooms.py']) {
    const src = read(name);
    assert.doesNotMatch(src, /open\([^)\n]*'[wx]'/, name + '：寫檔只能用 new_file（寫完才交付、不覆蓋）或 rewriting（佔位、先留備份）');
    assert.match(src, /from safe_write import [\w, ]*\bfresh\b/, name);
    assert.match(src, /with new_file\(/, name);
  }
  assert.doesNotMatch(read('video_rooms.py'), /cv2\.imwrite\(/, '分群的圖也要經過 new_file');
  for (const name of ['video_chat.py', 'video_rooms.py']) assert.match(read(name), /with rewriting\(\w+\) as \(f, \w+\):\n\s+with open\(\w+, encoding='utf-8'\) as src:/, name + '：佔位之後才讀原檔');
  
  for (const name of ['video_scan.py', 'video_motion.py', 'video_where.py']) assert.match(read(name), /\n +off = max\(off, time_gap\(cap, t\)\)\n/, name + '：存的時間要跟影片自己的時間核對');
  for (const name of ['video_scan.py', 'video_motion.py', 'video_where.py']) assert.match(read(name), /\n    src = frame_rate\(cap, video\)/, name + '：檔頭沒寫每秒幾幀就停');
  for (const name of ['video_scan.py', 'video_motion.py']) assert.match(read(name), /\n        whole\(video, i, src, cap\.get\(cv2\.CAP_PROP_FRAME_COUNT\), off\)/, name);
  assert.match(read('video_where.py'), /if len\(rows\) < len\(alive\) or off > TIME_SLACK:[^\n]*\n        raise SystemExit/);
  assert.match(read('video_where.py'), /\n        if k >= len\(alive\):\n            k \+= 1[^\n]*\n            break\n[\s\S]*\n    if k > len\(alive\):\n        raise SystemExit\(/, '影片還有畫面、主掃描卻沒有下一列了：它沒掃完');
  for (const name of ['video_scan.py', 'video_motion.py']) assert.match(read(name), /\n        whole\([^\n]*\n        if rows < 2:[^\n]*\n            raise SystemExit\(/, name + '：只取到第一幀時沒有別的時間可以比');
  
  for (const [name, call] of [['video_where.py', "evenly(base + '.csv', [float(r['t']) for r in scanned], fps)"], ['video_meetings.py', 'evenly(path, t, HZ)'],
    ['video_sight.py', "evenly(base + '.csv', t, HZ)"], ['train_values.py', "evenly(path, s['t'], HZ)"]]) assert.ok(read(name).includes('\n    ' + call + '\n'), name);
  for (const name of ['video_meetings.py', 'video_chat.py']) {
    assert.match(read(name), /\n +nxt, frames?, skip, last, t = start, 0, 0\.0, start, None\n +while True:\n +ok = cap\.grab\(\)\n +t = moment\(cap, video, t\) if ok else last\n +skip = max\(skip, t - last\)\n +if not ok or t > end[^\n]*\n +break\n +last = t\n/,
      name + '：每一幀的時間先確認是數字、比上一幀晚，中間跳過多久先記再離開迴圈');
  }
  assert.match(read('video_meetings.py'), /\n        unread\(video, start, end, frames, skip, last, ok\)\n        rows\.append\(/);
  assert.match(read('video_meetings.py'), /def unread\(video, start, end, frames, skip, last, ok\):\n    if frames and skip <= TIME_SLACK and \(ok or last >= end - TIME_SLACK\):\n        return False\n    raise SystemExit\(/);
  assert.match(read('video_chat.py'), /vm\.unread\(video, start, end, frame, skip, last, ok\)/);
  assert.match(read('video_sight.py'), /\n            now = moment\(cap, video, now\)\n            if now \+ 0\.02 < t\[order\[k\]\]:\n                continue\n/, '每一幀的時間都要確認，不是只看要裁圖的那幾幀');
  assert.match(read('video_sight.py'), /\n            if time_gap\(cap, t\[i\]\) > TIME_SLACK:[^\n]*\n                raise SystemExit\(/);
  assert.match(read('video_sight.py'), /\n        if k < len\(order\):[^\n]*\n            raise SystemExit/);
  for (const name of ['train_wanwan.py', 'video_walk.py']) assert.match(read(name), /with new_file\(out, binary=True\) as f:[^\n]*\n\s+np\.savez_compressed\(f,/, name + '：快取不蓋別的程序先寫好的');
  const helper = read('safe_write.py');
  assert.match(helper, /os\.mkdir\(path\)/, '新的一輪用排他建立');
  assert.match(helper, /def new_file\([^\n]*\n    fd, tmp = tempfile\.mkstemp\([^\n]*\n    born = None\n    try:\n        with \(os\.fdopen\([^\n]* as f:\n            born = _identity\(tmp\)\n            yield f\n        _ours\(tmp, born\)\n        deliver\(tmp, path\)\n    except BaseException:\n        _drop\(tmp, born\)\n        raise\n/, '新檔先寫到專用的暫存檔，寫完才交付');
  assert.match(helper, /def deliver\(tmp, path\):\n    if os\.name == 'nt':\n        os\.rename\(tmp, path\)[^\n]*\n    else:\n        mine = _identity\(tmp\)\n        os\.link\(tmp, path\)[^\n]*\n        _drop\(tmp, mine\)\n/, '交付時不蓋已經有的檔');
  assert.match(helper, /def swap\(tmp, out, mine=None\):\n    name, ext = os\.path\.splitext\(out\)\n    places = \[out, \*\(f'\{name\}\.spare\{n\}\{ext\}' for n in range\(1, SPARES \+ 1\)\)\]\n    mine = mine or _identity\(tmp\)\n\n    def move\(src, own, keep=None\):[^\n]*\n        for path in places:\n            _ours\(src, own, keep\)\n            with contextlib\.suppress\(PermissionError\):\n                os\.replace\(src, path\)\n                return path\n\n    path = move\(tmp, mine\)\n    if not path:\n        copy, made = _copy\(tmp, mine\)\n        path = move\(copy, made, tmp\)\n        if not path:\n            _drop\(copy, made\)\n            raise PermissionError\([^\n]*\n        _drop\(tmp, mine\)\n    for spare in places\[1:\]:\n/,
    '存更好的一版只用整個檔改名（正式的檔名、九個備用檔名）；每試一個檔名之前都先核對來源還是自己那個檔（核對不能放進會吞掉錯誤的那一段裡）；暫存檔自己改不了名才抄一份再換；每個檔名都換不上去才往外丟；只有換上去的是抄出來的那一份時才清原本的暫存檔，而且照交付之前記下的身分');
  const swapBody = helper.slice(helper.indexOf('def swap(tmp, out, mine=None):'), helper.indexOf('\ndef _copy('));
  assert.ok(swapBody.length > 500, '找得到 swap 那一段');
  assert.doesNotMatch(swapBody, /copyfile|open\(|\.write\(/, '絕不直接往已經有的檔裡寫：抄到一半失敗會把前一個最好的版本弄壞');
  assert.equal(swapBody.split('_drop(tmp').length, 2, '直接改名換上去的不清原本的暫存路徑（那裡要是又有檔，是別人的）');
  assert.doesNotMatch(swapBody, /os\.remove\((?!spare\))/, 'swap 自己不直接刪暫存檔，一律經過會核對身分的 _drop');
  assert.match(helper, /def _identity\(path\):\n    try:\n        s = os\.stat\(path\)\n    except OSError:\n        return None\n    return \(s\.st_dev, s\.st_ino, s\.st_size, s\.st_mtime_ns\) if s\.st_ino else None\n/,
    '身分要有檔案編號；問不到或沒有編號就當成不知道（不知道就不清）');
  assert.match(helper, /def _ours\(path, mine, keep=None\):\n    if not mine:\n        return\n    now = _identity\(path\)\n    if not now or now\[:2\] != mine\[:2\]:\n        raise OSError\(/,
    '路徑上不是自己那個檔就往外丟（一般的 OSError，不是「被開著」那一種），後面的步驟不能再做');
  assert.match(helper, /def _drop\(tmp, mine\):\n    now = _identity\(tmp\)\n    if not mine or not now or now\[:2\] != mine\[:2\]:\n        return\n    try:\n        os\.remove\(tmp\)\n    except OSError:\n        _left\[tmp\] = now\n/,
    '清暫存檔之前先核對路徑上還是不是自己的那個檔，不是就不碰；刪不掉時記的是剛核對過的身分');
  assert.match(helper, /def _copy\(tmp, mine\):\n    fd, new = tempfile\.mkstemp\([^\n]*\n    born = None\n    try:\n        with os\.fdopen\(fd, 'wb'\) as dst:\n            born = _identity\(new\)\n            _ours\(tmp, mine\)\n            with open\(tmp, 'rb'\) as src:\n                initial = os\.fstat\(src\.fileno\(\)\)\.st_size\n                shutil\.copyfileobj\(src, dst\)\n                dst\.flush\(\)\n                _ours\(tmp, mine\)\n                want = os\.fstat\(src\.fileno\(\)\)\.st_size\n                if initial != want or dst\.tell\(\) != want or os\.fstat\(dst\.fileno\(\)\)\.st_size != want:\n                    raise PermissionError\([^\n]*\n    except BaseException as err:\n        _drop\(new, born\)\n[\s\S]*?\n    return new, born\n/,
    '只抄到新開的暫存檔，從開好到抄完都自己開著寫、來源也自己開著讀；抄之前、抄完都核對來源身分與實長，副本位置和實長也要相符；回報的身分是開檔時記下的那一個（swap 拿它改名之前照這個身分核對）；抄不完就把那一份收掉、往外丟');
  assert.match(helper, /\n    return path\n\n\n# 把 tmp（身分 mine）完整抄到/, '回傳這一版真的存在哪個檔');
  assert.match(helper, /def keep_best\(out, write\):\n    for old, was in \[[^\n]*\n        if _identity\(old\) == was:\n            with contextlib\.suppress\(OSError\):\n                os\.remove\(old\)\n/, '以前刪不掉的暫存檔，還是當初那個檔才刪');
  assert.match(helper, /def keep_best\(out, write\):[\s\S]*?fd, tmp = tempfile\.mkstemp\(dir=os\.path\.dirname\(out\), prefix=os\.path\.basename\(out\) \+ '\.', suffix='\.tmp'\)\n    born = _identity\(tmp\)[^\n]*\n    os\.close\(fd\)\n    try:\n        write\(tmp\)\n    except BaseException:\n        _drop\(tmp, born\)\n        raise\n    return swap\(tmp, out, born\)\n/,
    '每次存都在這一輪的資料夾裡開新的暫存檔（還開著的時候就記下身分）；寫到一半出錯就收掉半成品；把開檔時記下的身分交給 swap，之後每一步照它核對；換上去之後不再去動原本的暫存路徑');
  assert.match(helper, /\nSPARES = 9 /, '備用檔名九個');
  for (const name of ['train_wanwan.py', 'video_walk.py']) {
    assert.match(read(name), /\n            kept = keep_best\(out, lambda tmp: torch\.save\([^\n]*, tmp\)\)\n/, name + '：每次存都交給 keep_best（新的暫存檔），記下實際存在哪');
    assert.doesNotMatch(read(name), /out \+ '\.tmp'|\bswap\(/, name + '：不再重用固定的暫存檔名');
    assert.match(read(name), /\n    saved = kept is not None\n    finish\((run|folder), kind='[\w-]+', saved=saved, file=os\.path\.basename\(kept\) if saved else None, /, name + '：run.json 記最好的那版真的存在哪個檔');
    assert.match(read(name), /\n    print\(f'這一輪最好的那版存在 \{kept\}。' if saved else /, name + '：最後講的也是真的存的那個檔');
  }
  assert.match(walk, /\$s = \(\$_\.CommandLine -replace '\\x22', ''\) -replace '\\\\', '\/'; "\n\s+r"while \(\$s -match '\/\\\.\/\|\/\/'\)/, '命令列先去掉雙引號（Windows 拆參數時會拿掉），同一個入口的別種寫法（路徑中間的 ./、重複的斜線）也要認得');
  
  assert.ok(walk.includes(String.raw`r"elseif ($c | Where-Object { $_ -match '(^|[/\s=:])src/au\.js($|[\s/])' }) { 'BODY-ON' } "`), '是 src/au.js 才算開著，前後要有邊界（src/au.js.bak 不算；src/au.js/ 算）');
  assert.ok(walk.includes(String.raw`r"elseif ($c | Where-Object { $_ -match '(^|[^\w.\-])au\.js(?!\w|\.\w)' }) { 'BODY-UNKNOWN' } else { 'BODY-OFF' }")`), '排除不了是她的身體就算查不出來，不能當成沒開');
  assert.ok(walk.includes(String.raw`r"if ($p | Where-Object { -not $_.CommandLine -and (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue) }) { 'BODY-UNKNOWN' } "`), '讀不到命令列、還在跑的程序：整份清單每一個都看');
  assert.ok(walk.includes(String.raw`BODY_JUDGE = (r"$c = @($p | Where-Object { $_.CommandLine } | ForEach-Object {`), '每一個程序的命令列都整理過再比');
  assert.match(helper, /def evenly\(path, times, hz\):\n    for k, t in enumerate\(times\):\n        if not abs\(t - k \/ hz\) <= TIME_SLACK:\n            raise SystemExit\(/, '不是數字的也要停');
  assert.match(helper, /def finish\(run, \*\*info\):[\s\S]*?with new_file\(path\) as f:/, 'run.json 整份寫完才出現');
  assert.match(helper, /def only_me\(path\):\n    lock = path \+ '\.lock'\n    try:\n        fd = os\.open\(lock, os\.O_CREAT \| os\.O_EXCL \| os\.O_WRONLY\)\n    except FileExistsError:\n        raise SystemExit\([^\n]*\n    born = None\n    try:\n        try:\n            born = _identity\(lock\)\n        finally:\n            os\.close\(fd\)\n        yield\n    finally:\n        _drop\(lock, born\)\n/,
    '佔位：佔到之後的每一步都在會清掉 .lock 的那一段裡');
  assert.match(helper, /def rewriting\(path\):\n    with only_me\(path\):\n/, '改寫既有的檔先佔位');
  assert.match(helper, /def rewriting\(path\):[\s\S]*?        fd, tmp = tempfile\.mkstemp\([^\n]*\n        born = None\n        try:\n            with os\.fdopen\([^\n]* as f:\n                born = _identity\(tmp\)\n                yield f, backup\n            _ours\(tmp, born\)\n            os\.replace\(tmp, path\)\n        except BaseException:\n            _drop\(tmp, born\)\n            raise\n/, '改寫只清理失敗且能核對的暫存檔');
  for (const name of ['deliver', 'new_file', 'only_me', 'rewriting']) {
    const start = helper.indexOf('\ndef ' + name + '(');
    const end = helper.indexOf('\ndef ', start + 1);
    assert.ok(start >= 0 && end > start, '找得到 ' + name + ' 與下一段');
    assert.doesNotMatch(helper.slice(start, end), /os\.(?:remove|unlink)\(/, name + ' 不依路徑直接刪除檔案');
  }
  assert.match(helper, /def selftest\(\):\n    from multiprocessing import Pool\n    _check_lengths\(\)\n    _check_ownership\(\)/, 'FR-32：自檢包含副本長度及外來檔交錯');
  assert.match(read('video_scan.py'), /def make_tpl\([^\n]*\n[^\n]*\n[^\n]*\n    with only_me\(npz\):[^\n]*\n        if os\.path\.exists\(npz\) or os\.path\.exists\(picture\):/, '樣板：佔到之後才看有沒有、才寫');
  assert.match(helper, /with new_file\(name, binary=True\) as copy, open\(path, 'rb'\) as src:/, '備份也是排他建立');
  assert.match(helper, /\nTIME_SLACK = 0\.5\n/, '時間的門檻只有一個');
  assert.match(helper, /def frame_rate\(cap, video\):\n    fps = cap\.get\(5\)[^\n]*\n    if not 0 < fps < math\.inf:\n        raise SystemExit\([^\n]*\n    return fps\n/, '0、不是數字、無限大都算沒寫');
  assert.match(helper, /def moment\(cap, video, before\):\n    t = cap\.get\(0\) \/ 1000[^\n]*\n    if not math\.isfinite\(t\) or before is not None and t <= before:\n        raise SystemExit\([^\n]*\n    return t\n/, '那一幀的時間不是數字、沒有比上一幀晚都停');
  assert.match(helper, /def time_gap\(cap, t\):\n    gap = abs\(t - cap\.get\(0\) \/ 1000\)[^\n]*\n    return gap if gap >= 0 else float\('inf'\)/, '影片沒寫時間、時間不是數字都當成差很多');
  assert.match(helper, /def whole\(video, frames, fps, total, off\):\n    read = frames \/ fps if fps > 0 else 0\n    seconds = duration\(video\) or \(total \/ fps if fps > 0 and total > 0 else 0\)\n    if read <= 0:\n[\s\S]*?\n    elif off > TIME_SLACK:\n[\s\S]*?\n    elif not seconds:\n[\s\S]*?\n    elif read < max\(seconds - 2, 0\.98 \* seconds\):\n[^\n]*\n    else:\n        return\n    raise SystemExit\(f'\{video\} \{why\}/,
    '讀完了沒：先照影片旁邊 .info.json 的長度，沒有才照檔頭；一幀都沒有、時間對不上、沒辦法確認、少超過 2 秒或 2% 都停');
  assert.match(helper, /def duration\(video\):\n    try:\n        with open\(os\.path\.splitext\(video\)\[0\] \+ '\.info\.json', encoding='utf-8'\) as f:\n            seconds = float\(json\.load\(f\)\['duration'\]\)\n    except \(OSError, ValueError, KeyError, TypeError\):\n        return None\n    return seconds if seconds > 0 else None\n/);
});

test('FR-32：文字辨識出錯、裁圖存不成、影片找不到、有一幀解不出來都停下來不交付；成套的檔不誤刪', () => {
  const read = name => fs.readFileSync(path.join(AI, name), 'utf8');
  
  const raw = fs.readFileSync(path.join(AI, 'winocr.ps1')), ps = raw.toString('utf8');
  assert.deepEqual([...raw.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'winocr.ps1 要存成有 BOM 的 UTF-8');
  assert.ok(!raw.includes(13), 'winocr.ps1 的換行維持 LF');
  assert.match(ps, /\nparam\([^\n]*\n\$ErrorActionPreference = 'Stop'[^\n]*\nif \(\$Paths\.Count/, '參數之後第一件事就設成出錯就停');
  assert.match(ps, /TryCreateFromLanguage\([^\n]*\nif \(-not \$engine\) \{ throw '[^\n]*\nforeach \(\$p in \$Paths\)/, '辨識引擎叫不起來要報錯，不能每張都回空的');
  
  const chat = read('video_chat.py');
  assert.match(chat, /def ocr\(folder\):\n    want = sorted\(n for n in os\.listdir\(folder\) if n\.lower\(\)\.endswith\('\.png'\)\)\n    if not want:\n        return \{\}\n/);
  assert.match(chat, /\n    if res\.returncode or res\.stderr\.strip\(\):\n        raise SystemExit\(/);
  assert.match(chat, /\n    if sorted\(got\) != want:[^\n]*\n        raise SystemExit\(/);
  assert.match(chat, /def save_crop\(path, img\):\n    if not cv2\.imwrite\(path, img\):\n        raise SystemExit\(/);
  for (const name of ['video_chat.py', 'video_sight.py']) {
    const src = read(name);
    assert.equal(src.split('cv2.imwrite(').length - 1, name === 'video_chat.py' ? 1 : 0, name + '：裁圖一律經過 save_crop');
    assert.match(src, /\n    tmp = tempfile\.mkdtemp\(prefix='\w+', dir=TMP\)\n    try:[^\n]*\n        cap = cv2\.VideoCapture\(video\)\n[\s\S]*?\n        text = ocr\(tmp\)\n    finally:\n        shutil\.rmtree\(tmp, ignore_errors=True\)\n/,
      name + '：不管怎麼離開（沒讀完、辨識出錯、被按掉）都清掉裁下來的小圖');
    assert.equal(src.split('shutil.rmtree(').length - 1, 1, name + '：清小圖只靠那一個 finally');
  }
  
  for (const name of ['video_scan.py', 'video_motion.py', 'video_where.py', 'video_meetings.py', 'video_chat.py', 'video_sight.py']) {
    const src = read(name);
    assert.doesNotMatch(src, /cap\.retrieve\(\)/, name);
    assert.match(src, /\n +img = retrieve\(cap, video\)\n/, name);
    assert.match(src, /from safe_write import [\w, ]*\bretrieve\b/, name);
  }
  assert.match(read('safe_write.py'), /def retrieve\(cap, video\):\n    ok, img = cap\.retrieve\(\)\n    if not ok:\n        raise SystemExit\(/);
  
  const rooms = read('video_rooms.py');
  assert.match(rooms, /\n        found = \[beside\[vid\] \+ ext for ext in \('\.webm', '\.mp4'\) if os\.path\.exists\(beside\[vid\] \+ ext\)\]\n        if len\(found\) != 1:\n            why = [^\n]*\n            raise SystemExit\(/, '旁邊沒有影片、同名的影片有兩部都停');
  assert.doesNotMatch(rooms, /np\.zeros\(\(/, '讀不到的那一格不能用全黑的圖代替');
  assert.match(rooms, /\n        image = sheet\(groups, out, paths\)\n        with only_me\(OUT\):[^\n]*\n            fresh\(OUT\)[^\n]*\n            with new_file\(out, binary=True\) as f:/, '圖編好（每一幀都讀到了）才佔位、再確認一次、開始寫檔');
  assert.match(rooms, /\n        if not ok or time_gap\(cap, t\) > TIME_SLACK:[^\n]*\n            raise SystemExit\(/, '跳到別的時間的畫面不能拿來認房間');
  assert.match(rooms, /\n        names = \[os\.path\.splitext\(os\.path\.basename\(p\)\)\[0\]\.lower\(\) for p in paths\][^\n]*\n        if len\(set\(names\)\) < len\(names\):[^\n]*\n            raise SystemExit\(/, '同名的影片分不出是哪一部（副檔名、大小寫不同也算）');
  
  assert.match(rooms, /except BaseException as e:\n[^\n]*\n                if isinstance\(e, FileExistsError\) or not os\.path\.exists\(OUT\):\n                    os\.remove\(out\)\n                raise\n/);
  assert.match(read('video_scan.py'), /except BaseException as e:\n[^\n]*\n            if isinstance\(e, FileExistsError\) or not os\.path\.exists\(picture\):\n                os\.remove\(npz\)\n            raise\n/);
});
