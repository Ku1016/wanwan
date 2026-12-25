
# 預設不連遊戲、不寫檔、不覆蓋既有的檔，影片沒讀完或文字辨識出錯不交付，訓練只寫進新的一輪資料夾；
# 還有它們算出來的東西沒有變：拿一部自己畫的影片（guard_film.py）和固定種子的假資料，從切樣板跑到走路輸入和數值、真的各練一次，跟加保護之前的程式（v2.867）比。
# 用法（在 AI 資料夾裡）：python guard_test.py　→ 全過印 guard ok（有略過的會寫出來）
# 真的訓練資料和模型只讀不寫（讀樣板、地圖、房間名、walk-v1.pt）；腳本裡指向線上模型的 LIVE 和 INIT 在這裡都換成暫存資料夾裡的假檔，
# 所以就算哪天有人把訓練改回直接寫線上的檔，被蓋掉的也只是假檔。影片都是假的（怪狀況那幾部是全黑的畫面，影片檔不在就打不開）。
# 文字辨識在掃影片的那幾段換成假的；另外真的用這台的 Windows 辨識讀幾張自己畫的圖（讀得出字、混進壞的圖要停）。
import contextlib
import csv
import functools
import hashlib
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import types
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

import guard_film
import safe_write
import train_values as tv
import train_wanwan as tw
import video_chat as vc
import video_meetings as vm
import video_motion as vmo
import video_rooms as vr
import video_scan as vs
import video_sight as vsi
import video_walk as vw
import video_where as vwh

REAL = (tw.LIVE, vw.LIVE, tv.LIVE, vw.INIT)  # 真的線上模型和權重、影片走路的起點：只拿來前後比（雜湊，或原本就沒有）
SKIPPED = []                         # 這台機器上驗不了、略過的段落
REAL_OCR = vc.ocr                    # 真的文字辨識函式：掃影片的那幾段平常換成假的，驗辨識出錯時才換回來


# 資料夾底下每個檔的雜湊；skip 是不看的資料夾，寫從 root 算起的完整路徑（別的地方有同名的照看）。回傳 { 相對路徑: sha256 }
def tree(root, skip=()):
    out = {}
    for folder, inside, names in os.walk(root):
        inside[:] = [d for d in inside if os.path.relpath(os.path.join(folder, d), root) not in skip]
        for n in names:
            p = os.path.join(folder, n)
            out[os.path.relpath(p, root)] = hashlib.sha256(open(p, 'rb').read()).hexdigest()
    return out


# 寫一個檔；回傳路徑
def put(path, data=b'sentinel'):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    return path


# 寫一份 csv；回傳路徑
def put_csv(path, head, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows(rows)
    return path


# 這個呼叫要被擋下來（SystemExit）；回傳擋下來時的訊息
def stopped(call):
    try:
        call()
    except SystemExit as e:
        return str(e)
    raise AssertionError('應該要被擋下來')


# 一局假的走路資料，rng 給固定的種子就每次都一樣：每 20 幀換一次方向（往右、往上），第 71～94 幀站著不動、第 55 幀對不到任務點（這兩種都不能當答案）；回傳 (X, Y, P, T)
def fake_game(rng, n):
    k = np.arange(n)
    right = k // 20 % 2 == 0
    X, Y = rng.random((n, 115)).astype(np.float32), np.zeros((n, 7), np.float32)
    Y[right, 0], Y[~right, 2] = 1, 1
    P = np.cumsum(np.stack([right, ~right], axis=1) * np.where((k > 70) & (k < 95), 0, 0.5)[:, None], axis=0).astype(np.float32)
    T = np.tile(np.array([-1.0, 0.0, 0.0], np.float32), (n, 20, 1))
    T[:, 0], T[:, 1] = [2.0, 0.0, 1.0], [3.0, 1.0, 0.0]
    T[55, :2] = [-1.0, 0.0, 0.0]
    return X, Y, P, T


# 假的影片：平常 50 秒、每秒 30 幀、全黑；影片檔不在就打不開（跟真的一樣：一幀都讀不到、問什麼都回 0）。reset 回到正常，再照給的設定變成某一種怪狀況：
# dead＝檔在但開不起來，total＝檔頭寫幾幀，fps＝檔頭寫每秒幾幀，readable＝讀得到第幾幀為止，jump＝(從第幾次讀起, 中間掉了幾幀)，
# every＝每幾幀才讀得出一幀（只剩關鍵幀），interrupt＝讀到第幾次時像被人按掉一樣中斷，broken＝從第幾次讀起抓得到、解不出來，stamp＝影片自己的時間（real 正常、zero 沒寫、nan 不是數字），
# glitch＝(第幾次讀, 秒)：只有那一幀的時間寫錯成那一秒，shift＝(從第幾次讀起, 秒)：之後每一幀的時間都偏這麼多，stall＝(從第幾次讀起, 幾幀)：時間停住這麼多幀，
# seek＝跳到指定時間時偏幾秒（None＝跳不過去：回 False、留在原地），bubble＝畫面上有沒有一個聊天泡泡（白色的長方塊），size＝檔頭寫的寬高。
# opened＝開了幾次、paths＝開過哪些檔、seen＝解出來看過的是影片裡真正的第幾幀
class Capture:
    frame = np.zeros((720, 1280, 3), np.uint8)  # 每一幀的畫面

    @classmethod
    def reset(cls, **odd):
        for key, value in {**dict(dead=False, total=1500, fps=30.0, readable=1500, jump=(1500, 0), every=1, interrupt=None, broken=None, stamp='real',
                                  glitch=(None, 0), shift=(1500, 0), stall=(1500, 0), seek=0, bubble=False, size=(1280.0, 720.0), opened=0, paths=[], seen=[]), **odd}.items():
            setattr(cls, key, value)

    def __init__(self, path):
        Capture.opened += 1
        Capture.paths.append(path)
        self.there = os.path.exists(path) and not Capture.dead
        self.i = 0  # 讀過幾次（下一次讀的是第 i 次）

    # 第 i 次讀到的是影片裡真正的第幾幀
    def real(self, i):
        return (i if i < Capture.jump[0] else i + Capture.jump[1]) * Capture.every

    def get(self, prop):
        if not self.there:
            return 0.0
        late = min(max(self.i - Capture.stall[0], 0), Capture.stall[1])  # 時間停住了幾幀
        now = {'real': self.real(self.i - 1 - late) * 1000 / 30, 'zero': 0.0, 'nan': float('nan')}[Capture.stamp]
        if self.i - 1 == Capture.glitch[0]:
            now = Capture.glitch[1] * 1000
        if self.i - 1 >= Capture.shift[0]:
            now += Capture.shift[1] * 1000
        return {cv2.CAP_PROP_FPS: Capture.fps, cv2.CAP_PROP_FRAME_COUNT: float(Capture.total), cv2.CAP_PROP_POS_MSEC: now,
                cv2.CAP_PROP_FRAME_WIDTH: Capture.size[0], cv2.CAP_PROP_FRAME_HEIGHT: Capture.size[1]}[prop]

    def set(self, prop, value):
        assert prop == cv2.CAP_PROP_POS_MSEC
        if Capture.seek is None:
            return False
        want = max(0, int(round((value / 1000 + Capture.seek) * 30)))
        self.i = next(i for i in range(9999) if self.real(i) >= want)
        return True

    def grab(self):
        if self.i == Capture.interrupt:
            raise KeyboardInterrupt
        if not self.there or self.real(self.i) >= Capture.readable:
            return False
        self.i += 1
        return True

    def retrieve(self):
        if Capture.broken is not None and self.i > Capture.broken:
            return False, None
        Capture.seen.append(self.real(self.i - 1))
        img = Capture.frame.copy()
        if Capture.bubble:
            img[300:350, 300:700] = 255
        return True, img

    def read(self):
        return self.retrieve() if self.grab() else (False, None)


Capture.reset()


def main():
    root = tempfile.mkdtemp(prefix='wanwan-guard-')
    real = {p: safe_write.sha256(p) if os.path.exists(p) else None for p in REAL}  # 現在 walk-v1.pt 和起點是同一個檔，只算一次
    try:
        check(root)
    finally:
        shutil.rmtree(root, ignore_errors=True)
    assert real == {p: safe_write.sha256(p) if os.path.exists(p) else None for p in REAL}, '真的模型檔被動到（或憑空多出來）了'
    print('guard ok（真的模型和權重沒有變：' + '、'.join(os.path.basename(p) for p, h in real.items() if h) + '）'
          + (''.join(f'\n略過：{s}' for s in SKIPPED)))


# 全部的檢查；root 是這次用的暫存資料夾
def check(root):
    # 腳本眼中的線上模型全部換成假檔；最後看它們有沒有被碰。裁圖用的暫存資料夾、文字辨識也換掉
    live = os.path.join(root, 'live')
    tw.LIVE, vw.LIVE, tv.LIVE = (put(os.path.join(live, name)) for name in ('walk-v1.pt', 'walk-human-v2.pt', 'values-v1.json'))
    runs = os.path.join(root, 'runs')
    tw.new_run = vw.new_run = tv.new_run = lambda kind: safe_write.new_run(kind, runs)
    vc.TMP = vsi.TMP = os.path.join(root, 'ocr-tmp')
    recognition(root)                    # 文字辨識本身先驗（用真的函式），之後掃影片的幾段才換成假的
    vc.ocr = vsi.ocr = lambda folder: {}
    real_capture = cv2.VideoCapture
    cv2.VideoCapture = Capture  # 每支腳本用的是同一個 cv2
    try:
        prep(root)
        walk_inputs(root)
        rooms(root)
        derived(root)
        unfinished(root)
        templates(root)
        recount(root)
    finally:
        cv2.VideoCapture = real_capture
    training(root, runs)
    assert tree(live) == dict.fromkeys(('walk-v1.pt', 'walk-human-v2.pt', 'values-v1.json'), hashlib.sha256(b'sentinel').hexdigest()), '訓練寫到線上的檔了'


# 1. 轉錄影（train_wanwan.py prep）：預設只列出、不寫；遊戲還在寫的那一局不轉；已經在快取裡的不管格式新舊都不覆蓋；別的程序先轉好的不蓋
def prep(root):
    tw.REC, tw.CACHE = os.path.join(root, 'rec'), os.path.join(root, 'cache')
    for name in ('new', 'good', 'old', 'busy'):
        put(os.path.join(tw.REC, name + '.gymbag2'))
    recording = lambda: open(os.path.join(tw.REC, 'busy.gymbag2'), 'rb')  # noqa: E731  （被開著的檔＝遊戲還在寫的那一局）
    os.makedirs(tw.CACHE)
    X, Y, P, T = fake_game(np.random.default_rng(0), 60)
    np.savez_compressed(os.path.join(tw.CACHE, 'good.npz'), X=X, Y=Y, P=P, T=T)
    np.savez_compressed(os.path.join(tw.CACHE, 'old.npz'), X=X, Y=Y)  # 舊格式：沒有 T
    before = tree(root)
    real_pool, tw.Pool = tw.Pool, lambda n: (_ for _ in ()).throw(AssertionError('沒加 --add 不能開始轉'))
    with recording(), contextlib.redirect_stdout(io.StringIO()) as said:
        assert [os.path.basename(f) for f in tw.prep(False)] == ['new.gymbag2']
    assert 'new.gymbag2' in said.getvalue() and 'old.npz' in said.getvalue(), '還沒轉的、快取裡格式舊的都要列出來'
    assert tw.prep_one(os.path.join(tw.REC, 'good.gymbag2')) == ('good', 60)
    assert tw.prep_one(os.path.join(tw.REC, 'old.gymbag2')) == ('old', -1)
    assert tree(root) == before, '預設的 prep 和已經轉過的局都不能動到任何檔'
    assert 'old.npz' in stopped(tw.load_games), '快取裡有舊格式的局：訓練前講清楚，不偷偷略過'

    # 真的走一次轉檔（錄影內容用假的，四幀、第三幀是要丟掉的）：每一幀的內容要對、照先後；轉的途中別的程序先把同一局寫好了，就留它的
    import data.game_state
    import util.loader
    thing = types.SimpleNamespace
    spot = lambda far, x, y: thing(total_distance=far, next_node_offset=thing(x=x, y=y))  # noqa: E731
    frames = [thing(header='第一幀', number=k, tasks=thing(tasks=[thing(consoles_of_interest=[spot(5.0 + k, 1, 0), spot(-1, 9, 9), spot(0.5, 9, 9)]), thing(consoles_of_interest=[spot(3.0, 0, -1)])]),
                    local_player=thing(position=thing(x=1.0 + k, y=20.0 + k))) for k in range(4)]
    real_load, real_state = util.loader.deserialize_gymbag, data.game_state.GameState
    util.loader.deserialize_gymbag = lambda path: frames
    target = os.path.join(tw.CACHE, 'new.npz')

    class State:
        other = None

        def __init__(self, frame, last, header):
            assert header == '第一幀'
            if State.other and not os.path.exists(target):
                put(target, State.other)
            if frame.number == 2:
                raise data.game_state.ShittyFrameException
            self.number, self.last = frame.number, last.number if last else -1

        def get_x(self):
            return np.r_[self.number, self.last, np.zeros(113)]

        def get_y(self):
            return np.r_[np.zeros(6), self.number]
    data.game_state.GameState = State
    try:
        State.other = b'another process'
        assert tw.prep_one(os.path.join(tw.REC, 'new.gymbag2')) == ('new', 3)
        assert open(target, 'rb').read() == b'another process', '別的程序先寫好的快取不能被蓋掉'
        os.remove(target)
        State.other = None
        assert tw.prep_one(os.path.join(tw.REC, 'new.gymbag2')) == ('new', 3), '沒有人搶著寫的時候，回傳的也要是真的留下幾幀'
        os.remove(target)
        tw.Pool = lambda n: contextlib.nullcontext(types.SimpleNamespace(imap_unordered=map))  # 在這個程序裡一局一局轉（另開的程序不知道這裡換過的資料夾）
        with recording(), contextlib.redirect_stdout(io.StringIO()) as said:
            assert [os.path.basename(f) for f in tw.prep(True)] == ['new.gymbag2']
        assert said.getvalue() == 'new 3\n', '轉了哪一局、留下幾幀要照實印出來'
        after = tree(root)
        assert after.pop(os.path.join('cache', 'new.npz')) and after == before, '只多轉好的那一局：還在錄的不轉，原始錄影、已經在快取裡的（含舊格式）都不動，也不能留下暫存檔'
        with np.load(target) as made:  # 用完就關：Windows 上檔案開著刪不掉
            assert sorted(made.files) == ['P', 'T', 'X', 'Y'] and all(made[k].dtype == np.float32 for k in made.files)
            assert made['X'].shape == (3, 115) and made['X'][:, :2].tolist() == [[0, -1], [1, 0], [3, 1]] and made['Y'].shape == (3, 7) and made['Y'][:, 6].tolist() == [0, 1, 3]
            assert made['P'].tolist() == [[1, 20], [2, 21], [4, 23]]
            assert made['T'].tolist() == [[[3, 0, -1], [5 + k, 1, 0]] + [[-1, 0, 0]] * 18 for k in (0, 1, 3)], '近的排前面、走不到的和每個任務第三個之後的點不要'
    finally:
        util.loader.deserialize_gymbag, data.game_state.GameState, tw.Pool = real_load, real_state, real_pool
    os.remove(target)


# 2. 算走路輸入（video_walk.py inputs）：預設零連線、零寫入；沒有要算的不連；查不出身體有沒有開著就不連；別的程序先算好的不蓋
def walk_inputs(root):
    calls = []
    real_connect, real_run, real_body = socket.create_connection, subprocess.run, vw.body_running
    socket.create_connection = lambda *a, **k: calls.append(a) or (_ for _ in ()).throw(AssertionError('不該連線'))
    try:
        vw.VIDEOS, vw.CACHE = os.path.join(root, 'videos'), os.path.join(root, 'walk-human')
        put(os.path.join(vw.VIDEOS, 'done.where.csv'))
        put(os.path.join(vw.CACHE, 'done.npz'))
        before = tree(root)
        vw.body_running = lambda: (_ for _ in ()).throw(AssertionError('沒有要算的就不用查'))
        vw.inputs(True)                                    # 沒有還沒算的影片：加了 --add 也不查、不連
        for name in ('todo', *vw.SKIP):                    # SKIP：重複上傳的那部，不加進訓練資料
            put(os.path.join(vw.VIDEOS, name + '.where.csv'))
            before[os.path.join('videos', name + '.where.csv')] = hashlib.sha256(b'sentinel').hexdigest()
        assert vw.pending() == ['todo']
        with contextlib.redirect_stdout(io.StringIO()) as said:
            vw.inputs()                                    # 預設只列出
        assert 'todo' in said.getvalue()
        vw.body_running = lambda: True
        assert '身體' in stopped(lambda: vw.inputs(True))  # 身體開著（或查不出來）：不連
        assert calls == [] and tree(root) == before, '這幾種情況都不能連線、不能寫檔'
        vw.body_running = real_body

        # 查到的結果怎麼收：只認結束碼 0、沒有錯誤輸出、剛好是那兩個固定的字；其他（含解不開的位元組、沒有輸出）都算查不出來
        answer = lambda code, out, err=b'': types.SimpleNamespace(returncode=code, stdout=out, stderr=err)  # noqa: E731
        for result, expect in ((answer(0, b'BODY-OFF\r\n'), 'off'), (answer(0, b'BODY-ON\r\n'), 'on'), (answer(0, b'BODY-UNKNOWN\r\n'), 'unknown'),
                               (answer(1, b'BODY-OFF\r\n'), 'unknown'), (answer(0, b'BODY-OFF\r\n', b'Access denied'), 'unknown'), (answer(0, b''), 'unknown'),
                               (answer(0, b'node D:\\\xe6\xb8\xac\xe8\xa9\xa6\\qq.js\r\nBODY-OFF'), 'unknown'), (answer(0, None), 'unknown')):
            subprocess.run = lambda *a, timeout, **k: result  # 一定要給時限：查詢卡住的時候不能跟著卡住
            assert vw.body_state() == expect and vw.body_running() is (expect != 'off'), (result, expect)
        subprocess.run = lambda *a, **k: (_ for _ in ()).throw(OSError('查不到'))
        assert vw.body_state() == 'unknown' and vw.body_running() is True
        subprocess.run = real_run

        # 判斷本身是在 PowerShell 裡做的：拿假的行程清單真的跑一次（命令列有中文也不影響）。
        # 讀不到命令列的：還在跑就判斷不了（None，用 PowerShell 自己的編號），已經結束的不算（空字串，沒有 1 號行程）
        node = lambda *lines: '@(' + ', '.join('[pscustomobject]@{CommandLine=' + (f"'{line}'" if line else '$null') + f";ProcessId={'1' if line == '' else '$PID'}}}" for line in lines) + ')'  # noqa: E731
        for processes, expect in ((node('C:\\x\\node.exe src/her.js', 'node D:\\測試\\app\\qq.js'), 'off'), (node(), 'off'),
                                  (node('node src/her.js', 'node  --env-file-if-exists=.env src/au.js'), 'on'), (node('"C:\\node.exe" D:\\WANWAN\\APP\\SRC\\AU.JS'), 'on'),
                                  (node('node src/her.js', ''), 'off'), (node('', 'node src/au.js'), 'on'),
                                  (node('node src/her.js', None), 'unknown'), (node('', None), 'unknown'), ("$(throw '查詢失敗')", 'unknown'),
                                  # 同一個入口的別種寫法（路徑中間有 ./、斜線重複）也是開著；有 au.js 這個檔名、卻看不出是不是 src 底下那一個的
                                  # （在 src 資料夾裡跑、路徑裡有 ..）不能當成沒開；只是名字像的不算
                                  (node('node .\\src\\.\\au.js'), 'on'), (node('node src/her.js', '"C:\\node.exe" D:\\wanwan\\app\\src\\\\au.js'), 'on'),
                                  (node('node au.js'), 'unknown'), (node('node src/her.js', '"C:\\node.exe" .\\AU.JS --x'), 'unknown'), (node('node src\\x\\..\\au.js'), 'unknown'),
                                  (node('node au.js', 'node src/au.js'), 'on'), (node('node tableau.js', 'node test/au.test.js', 'node src/au/modlog.js', 'node au.js.bak'), 'off'),

                                  (node('node "src/au".js'), 'on'), (node('node src\\a"u.js"'), 'on'), (node('node src/her.js', 'node "./src/au".js --x'), 'on'),
                                  (node('node "au".js'), 'unknown'), (node('node src/au.js.bak', 'node src/au.json'), 'off'), (node('node xsrc/au.js'), 'unknown'),
                                  # 第十次審查：這幾種寫法 Node 也打得開 src/au.js（結尾多斜線、多一段 . 或 x/..）；磁碟機相對路徑（在 src 裡跑 node C:au.js）排除不了
                                  (node('node src/au.js/'), 'on'), (node('node src\\au.js\\.'), 'on'), (node('node src/her.js', 'node src/au.js/dir/..'), 'on'), (node('node C:src/au.js'), 'on'),
                                  (node('node C:au.js'), 'unknown'), (node('node src/au.js.'), 'unknown'), (node('node my-au.js', 'node .au.js', 'node src/au.jsx'), 'off'),
                                  # 看不出來的那個程序不管排在別的程序前面還是後面，都要看到（整份清單每一個都看）
                                  (node('node au.js', 'node src/her.js'), 'unknown'), (node('node src/her.js', 'node au.js', 'node src/qq.js'), 'unknown'),
                                  (node('node src/au.js', 'node src/her.js'), 'on'), (node('node src/her.js', 'node src/au.js', 'node src/qq.js'), 'on')):
            assert vw.body_state(processes) == expect, (processes, expect, vw.body_state(processes))
        assert vw.body_state() in ('on', 'off'), '在這台機器上真的查一次，要查得出來（不能永遠是查不出來）'

        assert vw.body_state.__defaults__ == (vw.BODY_QUERY,)
        child = subprocess.Popen(['node', '-e', 'setTimeout(() => {}, 60000)'])
        try:
            found = subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', f'{vw.BODY_QUERY}.ProcessId -contains {child.pid}'], capture_output=True, timeout=60)
            assert found.stdout.strip() == b'True', found
        finally:
            child.kill()
            child.wait()

        # 真的走一次（模組那頭用假的）：算的途中別的程序先把同一部寫好了，就留它的
        target = os.path.join(vw.CACHE, 'todo.npz')
        vw.body_running = lambda: False
        socket.create_connection = lambda *a, **k: types.SimpleNamespace(makefile=lambda *a, **k: None, close=lambda: None)
        real_prepare, real_ask, real_assemble = vw.prepare, vw.ask_mod, vw.assemble
        vw.prepare = lambda vid: {'moving': np.array([0]), 'p': np.zeros((1, 2)), 'goal': np.array([0]), 't': np.zeros(1)}
        vw.assemble = lambda d, rows, offset: (np.zeros((1, 115), np.float32), np.zeros((1, 7), np.float32), np.ones(1, bool))
        try:
            vw.ask_mod = lambda pts, link: put(target, b'another process') and {'rows': [[0.0] * 33], 'offset': [0, 0], 'camera': [0, 0]}
            vw.inputs(True)
            assert open(target, 'rb').read() == b'another process', '別的程序先寫好的快取不能被蓋掉'
            os.remove(target)
            vw.ask_mod = lambda pts, link: {'rows': [[0.0] * 33], 'offset': [0, 0], 'camera': [0, 0]}
            vw.inputs(True)
            with np.load(target) as made:                  # 內容對不對，有內容的那部假影片（guard_film.py）會看
                assert sorted(made.files) == ['X', 'Y', 'ok', 'p', 't']
            after = tree(root)
            assert after.pop(os.path.join('walk-human', 'todo.npz')) and after == before, '只多算好的那一部：已經算過的、影片的產物都不動，也不能留下暫存檔'
        finally:
            vw.prepare, vw.ask_mod, vw.assemble = real_prepare, real_ask, real_assemble
    finally:
        socket.create_connection, subprocess.run, vw.body_running = real_connect, real_run, real_body


# 3. 房間名（video_rooms.py）：已經有檔（有名字的、壞掉的都算）或輸出圖已經有了就不分群；每群的圖從 .csv 旁邊的影片裁，影片不在或讀不到就停；
#    圖和房間名檔成套寫；寫名字先留備份、同時只讓一個程序改
def rooms(root):
    folder = os.path.join(root, 'rooms')
    named = put(os.path.join(folder, 'video_rooms.json'), json.dumps([{'sig': 'ff', 'count': 30, 'where': ['v', 1.0], 'name': 'Cafeteria'},
                                                                           {'sig': '0f', 'count': 25, 'where': ['w', 2.0], 'name': '醫務室'}], ensure_ascii=False).encode('utf-8'))
    broken = put(os.path.join(root, 'rooms2', 'video_rooms.json'), b'{broken')
    old_sheet = put(os.path.join(folder, 'old-sheet.png'))
    real_group, real_encode, real_dump, real_deliver, argv = vr.group, cv2.imencode, json.dump, safe_write.deliver, sys.argv
    try:
        vr.group = lambda paths: (_ for _ in ()).throw(AssertionError('不該開始分群'))
        before = tree(root)
        sys.argv = ['video_rooms.py', 'groups', os.path.join(folder, 'sheet.png'), os.path.join(root, 'v.csv')]
        vr.OUT = named
        assert '不覆蓋' in stopped(vr.main)               # 已經有認過名字的檔
        vr.OUT = broken
        assert '不覆蓋' in stopped(vr.main)               # 檔壞掉也不當成沒有
        vr.OUT, sys.argv[2] = os.path.join(root, 'rooms2', 'none.json'), old_sheet
        assert '不覆蓋' in stopped(vr.main)               # 輸出圖已經有了
        assert tree(root) == before

        # 每群那一幀從那份 .csv 旁邊同名的影片讀（.webm 或 .mp4，各在各的資料夾）：影片不在、那一幀讀不到都停下來，圖和房間名檔都不存
        vr.group = lambda paths: [{'bits': None, 'sig': 'ff', 'count': 30, 'where': ['v', 1.0]}, {'bits': None, 'sig': '0f', 'count': 25, 'where': ['w', 2.0]}]
        vr.OUT, sys.argv[2] = os.path.join(root, 'rooms3', 'video_rooms.json'), os.path.join(root, 'rooms3', 'sheet.png')
        sys.argv[3:] = [os.path.join(root, 'v.csv'), os.path.join(root, 'elsewhere', 'w.csv')]
        os.makedirs(os.path.dirname(vr.OUT))
        nothing = lambda: os.listdir(os.path.dirname(vr.OUT)) == []  # noqa: E731
        opened = Capture.opened
        assert 'v.csv 旁邊找不到' in stopped(vr.main) and nothing() and Capture.opened == opened
        mp4 = put(os.path.join(root, 'v.mp4'), b'')                                  # 既有的影片多半是 .mp4：不能只找 .webm
        assert 'w.csv 旁邊找不到' in stopped(vr.main) and nothing()
        webm = put(os.path.join(root, 'elsewhere', 'w.webm'), b'')
        both = put(os.path.join(root, 'elsewhere', 'w.mp4'), b'')                    # 旁邊的 .webm 和 .mp4 都在：分不出那份 .csv 是從哪一部來的
        assert 'w.csv 旁邊同名的影片有兩部' in stopped(vr.main) and nothing()
        os.remove(both)
        Capture.reset(readable=45)                                                   # 第二群要的第 2 秒讀不到
        assert '讀不到' in stopped(vr.main) and nothing()
        Capture.reset(broken=0)                                                      # 抓得到、解不出來
        assert '讀不到' in stopped(vr.main) and nothing()
        for wrong in (dict(seek=None), dict(seek=-1), dict(seek=1), dict(stamp='zero'), dict(stamp='nan')):  # 跳不過去（會讀到片頭）、跳早跳晚一秒、影片沒寫時間
            Capture.reset(**wrong)
            assert '跳不到那一秒' in stopped(vr.main) and nothing(), wrong
        Capture.reset()
        put(os.path.join(root, 'elsewhere', 'v.mp4'), b'')                           # 不同資料夾的同名影片分不出是哪一部（副檔名大小寫不同也算）：開影片之前就停
        for second in ('v.csv', 'v.CSV', 'V.csv'):
            sys.argv[3:] = [os.path.join(root, 'v.csv'), os.path.join(root, 'elsewhere', second), os.path.join(root, 'elsewhere', 'w.csv')]
            assert '有同名的影片：v。' in stopped(vr.main) and nothing() and Capture.opened == 0, second
        sys.argv[3:] = [os.path.join(root, 'v.csv'), os.path.join(root, 'elsewhere', 'w.csv')]

        # 圖和房間名檔是一套：圖編不出來、圖的資料夾不存在、房間名檔寫不成，都不能只留下其中一個
        cv2.imencode = lambda *a, **k: (False, None)
        assert '編不出來' in stopped(vr.main) and os.listdir(os.path.dirname(vr.OUT)) == []
        cv2.imencode = real_encode
        sys.argv[2] = os.path.join(root, 'no-such-folder', 'sheet.png')
        try:
            vr.main()
            raise AssertionError('圖的資料夾不存在要報錯')
        except FileNotFoundError:
            assert os.listdir(os.path.dirname(vr.OUT)) == []
        sys.argv[2] = os.path.join(root, 'rooms3', 'sheet.png')
        json.dump = lambda *a, **k: (_ for _ in ()).throw(OSError('磁碟滿了'))
        try:
            vr.main()
            raise AssertionError('房間名檔寫不成要報錯')
        except OSError:
            assert os.listdir(os.path.dirname(vr.OUT)) == [], '房間名檔沒寫成，剛寫的圖也要拿掉'
        json.dump = lambda *a, **k: put(vr.OUT, b'[]')                               # 寫到一半別的程序先把房間名檔寫好了：留它的，自己的圖收回
        try:
            vr.main()
            raise AssertionError('別人先寫好的房間名檔不能蓋')
        except FileExistsError:
            assert os.listdir(os.path.dirname(vr.OUT)) == ['video_rooms.json'] and open(vr.OUT, 'rb').read() == b'[]'
        json.dump = real_dump
        os.remove(vr.OUT)
        blocked = []

        def another(*a, **k):  # 自己還在寫房間名檔：別的程序拿另一個圖名也來分群，要被擋下；接著自己被按掉
            json.dump, sys.argv[2] = real_dump, os.path.join(root, 'rooms3', 'other.png')
            blocked.append(stopped(vr.main))
            raise KeyboardInterrupt
        json.dump = another
        try:
            vr.main()
            raise AssertionError('被按掉要往外丟')
        except KeyboardInterrupt:
            assert '.lock' in blocked[0] and nothing(), '別的程序的、自己的都不能留下半套'
        json.dump, sys.argv[2], real_sheet = real_dump, os.path.join(root, 'rooms3', 'sheet.png'), vr.sheet
        vr.sheet = lambda *a: put(vr.OUT, b'[]') and real_sheet(*a)                  # 還在裁圖，別的程序先把一整套寫好了：留它的，自己什麼都不寫
        assert '不覆蓋' in stopped(vr.main) and os.listdir(os.path.dirname(vr.OUT)) == ['video_rooms.json'] and open(vr.OUT, 'rb').read() == b'[]'
        vr.sheet = real_sheet
        os.remove(vr.OUT)

        def late(tmp, path):  # 房間名檔已經換上去了才被按掉
            real_deliver(tmp, path)
            if path == vr.OUT:
                raise KeyboardInterrupt
        safe_write.deliver = late
        try:
            vr.main()
            raise AssertionError('被按掉要往外丟')
        except KeyboardInterrupt:
            assert sorted(os.listdir(os.path.dirname(vr.OUT))) == ['sheet.png', 'video_rooms.json'], '兩個檔都在就是完整的一套，圖不能收回'
            assert len(json.load(open(vr.OUT, encoding='utf-8'))) == 2 and open(sys.argv[2], 'rb').read()[:4] == b'\x89PNG'
        safe_write.deliver = real_deliver
        os.remove(vr.OUT)
        os.remove(sys.argv[2])
        vr.main()
        assert sorted(os.listdir(os.path.dirname(vr.OUT))) == ['sheet.png', 'video_rooms.json']
        assert json.load(open(vr.OUT, encoding='utf-8')) == [{'sig': 'ff', 'count': 30, 'where': ['v', 1.0], 'name': ''},
                                                             {'sig': '0f', 'count': 25, 'where': ['w', 2.0], 'name': ''}]
        assert open(sys.argv[2], 'rb').read()[:4] == b'\x89PNG'
        assert Capture.paths[-2:] == [mp4, webm], '各自從那份 .csv 旁邊的影片讀'

        # 寫名字：改之前的那份留著；別的程序正在改（.lock 在）就停下來、什麼都不動
        vr.OUT, old = named, open(named, 'rb').read()
        sys.argv = ['video_rooms.py', 'name', '0=MedBay']
        put(named + '.lock', b'')
        assert '.lock' in stopped(vr.main) and open(named, 'rb').read() == old
        os.remove(named + '.lock')
        vr.main()
        backups = [n for n in os.listdir(folder) if '.before-' in n]
        wanted = json.loads(old)
        wanted[0]['name'] = 'MedBay'
        assert json.load(open(named, encoding='utf-8')) == wanted and len(backups) == 1, '跟原本只差那一個名字'
        assert open(os.path.join(folder, backups[0]), 'rb').read() == old
        assert sorted(os.listdir(folder)) == sorted(['old-sheet.png', 'video_rooms.json', backups[0]]), '不能留下 .lock 或暫存檔'
    finally:
        vr.group, cv2.imencode, json.dump, safe_write.deliver, sys.argv = real_group, real_encode, real_dump, real_deliver, argv
        Capture.reset()


# 4. 影片衍生檔：輸出已經有了就停，在打開影片之前；既有的檔一個位元組都不變
def derived(root):
    video = put(os.path.join(root, 'scan', 'v.webm'), b'')
    base = os.path.splitext(video)[0]
    Capture.reset()
    for call, suffix in ((lambda: vs.scan(video), '.csv'), (lambda: vs.scan(video, extra='tasks'), '.tasks.csv'), (lambda: vmo.scan(video), '.motion.csv'),
                         (lambda: vwh.run(video), '.where.csv'), (lambda: vm.scan(video), '.meetings.csv'), (lambda: vc.scan(video), '.chat.jsonl'),
                         (lambda: vsi.scan(video), '.sight.jsonl')):
        put(base + suffix)
        before = tree(root)
        assert '不覆蓋' in stopped(call), suffix
        assert tree(root) == before and Capture.opened == 0, suffix + '：要在打開影片之前就停'


# 5. 影片的怪狀況（打不開、讀一半、壞掉、被按掉、檔頭寫錯、時間不對、中間掉一段…）、裁圖存不成、文字辨識出錯：每一支掃描遇到每一種，
#    是要停下來（什麼都不留、說得出原因）還是照樣交付（看過的畫面、交付的內容都跟正常時一樣，也不動別的檔），一格一格寫死在 ODD、QUIET 和 LAST 裡。
#    一支一個程序、同時跑（排隊跑要兩分鐘）
SCANS = {'.csv': vs.scan, '.motion.csv': vmo.scan, '.where.csv': vwh.run, '.meetings.csv': vm.scan, '.chat.jsonl': vc.scan, '.sight.jsonl': vsi.scan}  # 照先後：後面的讀前面的產物
TASKS = '.tasks.csv'                 # 主掃描另外量一組按鈕（緊急按鈕的面板、小遊戲），程式同一支：對照表照主掃描那一欄
WHOLE = ('.csv', '.motion.csv', TASKS)  # 整部從頭讀到尾、要確認讀完了的
NAN, INF, BAD = float('nan'), float('inf'), '沒有比上一幀晚（那一幀是'
HALF = '只讀到 25.0 秒｜只讀到 25.0 秒｜只讀到 125／250 幀｜看了 18 幀、讀到 25 秒｜看了 5 幀、讀到 25 秒｜-'

ODD = {  # 50 秒、開一場會的那部
    '檔頭沒寫幀數': (dict(total=0), '-｜-｜-｜-｜-｜-'),
    '檔頭幀數是負的': (dict(total=-1), '-｜-｜-｜-｜-｜-'),
    '檔頭多報幀數': (dict(total=2000), '-｜-｜-｜-｜-｜-'),
    '跳不過去（從頭讀到那一場）': (dict(seek=None), '-｜-｜-｜-｜-｜-'),
    '跳早了半秒': (dict(seek=-0.5), '-｜-｜-｜-｜-｜-'),
    '跳過頭 0.6 秒': (dict(seek=0.6), '-｜-｜-｜最久跳過 0.6 秒｜最久跳過 0.6 秒｜-'),
    '跳過頭 5 秒': (dict(seek=5), '-｜-｜-｜最久跳過 5.0 秒｜最久跳過 5.0 秒｜-'),
    '打不開': (dict(dead=True), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜看了 0 幀｜看了 0 幀｜只看了 0／18 幀'),
    '一幀都讀不到': (dict(readable=0), '一幀都讀不到｜一幀都讀不到｜只讀到 0／250 幀｜看了 0 幀｜看了 0 幀｜只看了 0／18 幀'),
    '走路時讀到一半停了': (dict(readable=240), '只讀到 8.0 秒｜只讀到 8.0 秒｜只讀到 40／250 幀｜看了 0 幀｜看了 0 幀｜只看了 8／18 幀'),
    '開會前最後一張讀不到': (dict(readable=500), '只讀到 16.7 秒｜只讀到 16.7 秒｜只讀到 84／250 幀｜看了 0 幀｜看了 0 幀｜只看了 17／18 幀'),
    '開會中讀到一半停了': (dict(readable=750), HALF),
    '開會中讀到一半停了、檔頭沒寫幀數': (dict(readable=750, total=0), HALF),
    '下載到一半、檔頭跟著少報': (dict(readable=750, total=750), HALF),
    '差 3 秒沒讀完': (dict(readable=1400), '只讀到 46.7 秒｜只讀到 46.7 秒｜只讀到 234／250 幀｜看了 72 幀、讀到 47 秒｜看了 20 幀、讀到 47 秒｜-'),
    '第一幀就解不出來': (dict(broken=0), '解不出來｜解不出來｜解不出來｜解不出來｜解不出來｜解不出來'),
    '走路時解不出來': (dict(broken=100), '解不出來｜解不出來｜解不出來｜解不出來｜解不出來｜解不出來'),
    '開會中解不出來': (dict(broken=700), '解不出來｜解不出來｜解不出來｜解不出來｜解不出來｜-'),
    '剛開始就被按掉': (dict(interrupt=20), '^C｜^C｜^C｜-｜-｜^C'),
    '走路時被按掉': (dict(interrupt=300), '^C｜^C｜^C｜-｜-｜^C'),
    '開會中被按掉': (dict(interrupt=700), '^C｜^C｜^C｜^C｜^C｜-'),
    '檔頭的每秒幾幀沒寫': (dict(fps=0.0), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀不是數字': (dict(fps=NAN), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀是無限大': (dict(fps=INF), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀多報一倍': (dict(fps=60.0), '差到 24.8 秒｜差到 24.8 秒｜最多差 24.8 秒｜-｜-｜-'),
    '檔頭的每秒幾幀少報一點': (dict(fps=29.64), '差到 0.6 秒｜差到 0.6 秒｜最多差 0.6 秒｜-｜-｜-'),  # 列數不會少，只有時間的門檻擋得住
    '檔頭的每秒幾幀少報一半': (dict(fps=15.0), '差到 49.9 秒｜差到 49.9 秒｜最多差 25.0 秒｜-｜-｜-'),
    '檔頭的每秒幾幀少報一半、只讀一半': (dict(fps=15.0, readable=750), '差到 24.9 秒｜差到 24.9 秒｜最多差 24.9 秒｜看了 18 幀、讀到 25 秒｜看了 5 幀、讀到 25 秒｜-'),
    '影片沒寫時間': (dict(stamp='zero'), f'差到 49.8 秒｜差到 49.8 秒｜最多差 49.8 秒｜{BAD} 0.00 秒｜{BAD} 0.00 秒｜{BAD} 0.00 秒'),
    '影片沒寫時間、每秒幾幀少報一半、只讀一半': (dict(stamp='zero', fps=15.0, readable=750), f'差到 49.9 秒｜差到 49.9 秒｜最多差 49.9 秒｜{BAD} 0.00 秒｜{BAD} 0.00 秒｜{BAD} 0.00 秒'),
    '時間都不是數字': (dict(stamp='nan'), f'差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜{BAD} nan 秒｜{BAD} nan 秒｜{BAD} nan 秒'),
    '時間都不是數字、每秒幾幀少報一半、只讀一半': (dict(stamp='nan', fps=15.0, readable=750), f'差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜{BAD} nan 秒｜{BAD} nan 秒｜{BAD} nan 秒'),
    '走路時有一幀的時間不是數字': (dict(glitch=(300, NAN)), f'差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜-｜-｜{BAD} nan 秒'),
    '開會中有一幀的時間不是數字': (dict(glitch=(702, NAN)), f'差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜{BAD} nan 秒｜{BAD} nan 秒｜-'),
    '走路時有一幀的時間變回 0': (dict(glitch=(300, 0.0)), f'差到 10.0 秒｜差到 10.0 秒｜最多差 10.0 秒｜-｜-｜{BAD} 0.00 秒'),
    '開會中有一幀的時間變回 0': (dict(glitch=(702, 0.0)), f'差到 23.4 秒｜差到 23.4 秒｜最多差 23.4 秒｜{BAD} 0.00 秒｜{BAD} 0.00 秒｜-'),
    '走路時有一幀的時間跳到 99 秒': (dict(glitch=(300, 99.0)), '差到 89.0 秒｜差到 89.0 秒｜最多差 89.0 秒｜-｜-｜讀不到第 10.0 秒'),
    '開會中有一幀的時間跳到 99 秒': (dict(glitch=(702, 99.0)), '差到 75.6 秒｜差到 75.6 秒｜最多差 75.6 秒｜最久跳過 75.6 秒｜最久跳過 75.6 秒｜-'),
    '走路時時間倒退 10 秒': (dict(shift=(300, -10)), f'差到 10.0 秒｜差到 10.0 秒｜最多差 10.0 秒｜看了 55 幀、讀到 40 秒｜看了 15 幀、讀到 40 秒｜{BAD} 0.00 秒'),
    '開會中時間倒退 1 秒': (dict(shift=(702, -1)), f'差到 1.0 秒｜差到 1.0 秒｜最多差 1.0 秒｜{BAD} 22.40 秒｜{BAD} 22.40 秒｜-'),
    '開會中時間倒退 0.4 秒': (dict(shift=(702, -0.4)), f'-｜-｜-｜{BAD} 23.00 秒｜{BAD} 23.00 秒｜-'),
    '開會中時間往前 10 秒': (dict(shift=(702, 10)), '差到 10.0 秒｜差到 10.0 秒｜最多差 10.0 秒｜最久跳過 10.0 秒｜最久跳過 10.0 秒｜-'),
    '走路時時間停住 10 秒': (dict(stall=(300, 300)), f'差到 10.0 秒｜差到 10.0 秒｜最多差 10.0 秒｜{BAD} 9.97 秒｜{BAD} 9.97 秒｜{BAD} 9.97 秒'),
    '開會中時間停住 10 秒': (dict(stall=(702, 300)), f'差到 10.0 秒｜差到 10.0 秒｜最多差 10.0 秒｜{BAD} 23.37 秒｜{BAD} 23.37 秒｜-'),
    '走路時掉 0.6 秒': (dict(jump=(300, 18)), '差到 0.6 秒｜差到 0.6 秒｜最多差 0.6 秒｜-｜-｜讀不到第 10.0 秒'),
    '走路時掉 3 秒': (dict(jump=(300, 90)), '差到 3.0 秒｜差到 3.0 秒｜最多差 3.0 秒｜-｜-｜讀不到第 10.0 秒'),
    '開會中掉 0.6 秒': (dict(jump=(700, 18)), '差到 0.6 秒｜差到 0.6 秒｜最多差 0.6 秒｜最久跳過 0.6 秒｜最久跳過 0.6 秒｜-'),
    '開會中掉 3 秒': (dict(jump=(700, 90)), '差到 3.0 秒｜差到 3.0 秒｜最多差 3.0 秒｜最久跳過 3.0 秒｜最久跳過 3.0 秒｜-'),
    '只讀得出每 2 秒一張的關鍵幀': (dict(every=60), '差到 47.2 秒｜差到 47.2 秒｜最多差 47.2 秒｜最久跳過 2.0 秒｜最久跳過 2.0 秒｜讀不到第 1.0 秒'),
    '會議只剩開頭兩秒': (dict(jump=(601, 870)), '差到 29.0 秒｜差到 29.0 秒｜最多差 29.0 秒｜最久跳過 29.0 秒｜最久跳過 29.0 秒｜-'),
    '整場掉了，掉之前那一幀的時間不是數字': (dict(jump=(542, 930), glitch=(541, NAN)), f'差到 31.0 秒｜差到 31.0 秒｜最多差 31.0 秒｜{BAD} nan 秒｜{BAD} nan 秒｜-'),
    '整場掉了，掉之後那一幀的時間不是數字': (dict(jump=(542, 930), glitch=(542, NAN)), f'差到 31.0 秒｜差到 31.0 秒｜最多差 31.0 秒｜{BAD} nan 秒｜{BAD} nan 秒｜-'),
}

QUIET = {  # 2 秒、全程沒有走路也沒有會議的那部：後三支沒有要看的畫面，影片怎麼壞都不影響
    '檔頭沒寫幀數': (dict(total=0), '-｜-｜-｜-｜-｜-'),
    '檔頭幀數是負的': (dict(total=-1), '-｜-｜-｜-｜-｜-'),
    '檔頭多報幀數': (dict(total=90), '-｜-｜-｜-｜-｜-'),
    '最後一幀讀不到': (dict(readable=59), '-｜-｜-｜-｜-｜-'),
    '最後兩幀讀不到': (dict(readable=58), '只讀到 1.9 秒｜只讀到 1.9 秒｜-｜-｜-｜-'),
    '讀到一半停了': (dict(readable=30), '只讀到 1.0 秒｜只讀到 1.0 秒｜只讀到 5／10 幀｜-｜-｜-'),
    '讀到一半停了、檔頭沒寫幀數': (dict(readable=30, total=0), '只讀到 1.0 秒｜只讀到 1.0 秒｜只讀到 5／10 幀｜-｜-｜-'),
    '下載到一半、檔頭跟著少報': (dict(readable=30, total=30), '只讀到 1.0 秒｜只讀到 1.0 秒｜只讀到 5／10 幀｜-｜-｜-'),
    '只剩第一幀': (dict(readable=1), '只讀到 0.0 秒｜只讀到 0.0 秒｜只讀到 1／10 幀｜-｜-｜-'),
    '一幀都讀不到': (dict(readable=0), '一幀都讀不到｜一幀都讀不到｜只讀到 0／10 幀｜-｜-｜-'),
    '打不開': (dict(dead=True), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '第一幀就解不出來': (dict(broken=0), '解不出來｜解不出來｜-｜-｜-｜-'),  # 沒走路的那幾列不用看畫面：地圖定位一幀都不解
    '讀到一半解不出來': (dict(broken=12), '解不出來｜解不出來｜-｜-｜-｜-'),
    '第一幀就被按掉': (dict(interrupt=0), '^C｜^C｜^C｜-｜-｜-'),
    '剛開始就被按掉': (dict(interrupt=20), '^C｜^C｜^C｜-｜-｜-'),
    '最後一幀被按掉': (dict(interrupt=59), '^C｜^C｜^C｜-｜-｜-'),
    '檔頭的每秒幾幀沒寫': (dict(fps=0.0), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀不是數字': (dict(fps=NAN), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀是無限大': (dict(fps=INF), '打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜打不開，或檔頭沒寫每秒幾幀｜-｜-｜-'),
    '檔頭的每秒幾幀多報一倍': (dict(fps=60.0), '差到 0.8 秒｜差到 0.8 秒｜只讀到 5／10 幀｜-｜-｜-'),
    '檔頭的每秒幾幀少報一半': (dict(fps=15.0), '差到 1.9 秒｜差到 1.9 秒｜最多差 1.0 秒｜-｜-｜-'),
    '檔頭的每秒幾幀少報一半、只讀一半': (dict(fps=15.0, readable=30), '差到 0.9 秒｜差到 0.9 秒｜最多差 0.9 秒｜-｜-｜-'),
    '影片沒寫時間': (dict(stamp='zero'), '差到 1.8 秒｜差到 1.8 秒｜最多差 1.8 秒｜-｜-｜-'),
    '時間都不是數字': (dict(stamp='nan'), '差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜-｜-｜-'),
    '有一幀的時間不是數字': (dict(glitch=(30, NAN)), '差到 inf 秒｜差到 inf 秒｜最多差 inf 秒｜-｜-｜-'),
    '有一幀的時間變回 0': (dict(glitch=(30, 0.0)), '差到 1.0 秒｜差到 1.0 秒｜最多差 1.0 秒｜-｜-｜-'),
    '時間倒退 0.6 秒': (dict(shift=(30, -0.6)), '差到 0.6 秒｜差到 0.6 秒｜最多差 0.6 秒｜-｜-｜-'),
    '時間停住 1 秒': (dict(stall=(20, 30)), '差到 1.0 秒｜差到 1.0 秒｜最多差 1.0 秒｜-｜-｜-'),
    '掉 0.6 秒': (dict(jump=(30, 18)), '差到 0.6 秒｜差到 0.6 秒｜只讀到 7／10 幀｜-｜-｜-'),
}
TWO = {  # 90 秒、開兩場會的那部：每一場都要讀完，不能只看最後一場
    '檔頭沒寫幀數': (dict(total=0), '-｜-｜-｜-｜-｜-'),
    '第一場掉 3 秒': (dict(jump=(700, 90)), '差到 3.0 秒｜差到 3.0 秒｜最多差 3.0 秒｜最久跳過 3.0 秒｜最久跳過 3.0 秒｜-'),
    '兩場中間掉 3 秒': (dict(jump=(1500, 90)), '差到 3.0 秒｜差到 3.0 秒｜最多差 3.0 秒｜-｜-｜讀不到第 50.0 秒'),
    '第二場掉 3 秒': (dict(jump=(2100, 90)), '差到 3.0 秒｜差到 3.0 秒｜最多差 3.0 秒｜最久跳過 3.0 秒｜最久跳過 3.0 秒｜-'),
    '第二場讀到一半停了': (dict(readable=2190), '只讀到 73.0 秒｜只讀到 73.0 秒｜只讀到 365／450 幀｜看了 30 幀、讀到 73 秒｜看了 8 幀、讀到 73 秒｜-'),
    '第一場解不出來': (dict(broken=700), '解不出來｜解不出來｜解不出來｜解不出來｜解不出來｜解不出來'),
    '第二場解不出來': (dict(broken=2100), '解不出來｜解不出來｜解不出來｜解不出來｜解不出來｜-'),
    '第二場中被按掉': (dict(interrupt=2100), '^C｜^C｜^C｜^C｜^C｜-'),
}
LAST = {  # 40 秒、開會一直開到影片最後的那部：會議那支正常時就是影片讀完才停的，不能當成沒讀完
    '檔頭沒寫幀數': (dict(total=0), '-｜-｜-｜-｜-｜-'),
    '最後一秒讀不到': (dict(readable=1170), '只讀到 39.0 秒｜只讀到 39.0 秒｜只讀到 195／200 幀｜看了 53 幀、讀到 39 秒｜看了 14 幀、讀到 39 秒｜-'),
}
# 四部假影片（每秒 30 幀）。film：假影片平常的設定，walking：主掃描的 .csv 每一列（每秒 5 列）在不在走路，body：有報屍體的那幾列，odd：對照表，
# looks：每一支正常時看的是影片裡的哪幾幀，lines：正常時產出幾行（.csv 多一行標頭）
# 有會議的那部：前 20 秒在走路（畫面上有一個名字）、20～48 秒開會（開頭有報屍體，會議從 18 秒算到 47.8 秒）、最後 2 秒在走路。
# 開會開到最後的那部：前 20 秒在走路（畫面上有一個名字）、之後都在開會（會議從 18 秒算到 39.8 秒）。
# 開兩場會的那部：20～40 秒、63～83 秒開會（從 18 秒算到 39.8 秒、從 61 秒算到 82.8 秒），其他時間在走路；第二場在一分鐘之後，列數也超過 300。
# 看的是：每秒 5 幀；在走路的每秒 5 幀；會議每 0.4 秒；聊天每 1.5 秒；開會前那一輪每秒 1 幀
def every(first, last, step):  # 從第 first 幀看到第 last 幀，每次從剛看的那一幀往後推 step 秒（秒數的小數進位會讓它有時晚一幀，跟正式的程式一樣）；回傳看了哪幾幀
    seen, nxt = [], 0
    for i in range(first, last + 1):
        t = i * 1000 / 30 / 1000
        if t >= nxt:
            seen, nxt = [*seen, i], t + step
    return seen


FILMS = {
    'q': dict(film=dict(total=60, readable=60), walking=[False] * 10, body=(), odd=QUIET,
              looks={'.csv': range(0, 60, 6), '.motion.csv': range(0, 60, 6), '.where.csv': (), '.meetings.csv': (), '.chat.jsonl': (), '.sight.jsonl': ()},
              lines={'.csv': 11, '.motion.csv': 11, '.where.csv': 11, '.meetings.csv': 1, '.chat.jsonl': 0, '.sight.jsonl': 0}),
    'e': dict(film=dict(total=1200, readable=1200), walking=[k < 100 for k in range(200)], body=range(100, 111), odd=LAST,
              looks={'.csv': range(0, 1200, 6), '.motion.csv': range(0, 1200, 6), '.where.csv': range(0, 600, 6), '.meetings.csv': range(540, 1200, 12),
                     '.chat.jsonl': range(540, 1195, 45), '.sight.jsonl': range(0, 540, 30)},
              lines={'.csv': 201, '.motion.csv': 201, '.where.csv': 201, '.meetings.csv': 2, '.chat.jsonl': 1, '.sight.jsonl': 1}),
    'w': dict(film=dict(total=2700, readable=2700), walking=[k < 100 or 200 <= k < 315 or k >= 415 for k in range(450)], body=(*range(100, 111), *range(315, 326)), odd=TWO,
              looks={'.csv': range(0, 2700, 6), '.motion.csv': range(0, 2700, 6), '.where.csv': [k * 6 for k in range(450) if k < 100 or 200 <= k < 315 or k >= 415],
                     '.meetings.csv': [*every(540, 1224, 0.4), *every(1830, 2514, 0.4)], '.chat.jsonl': [*every(540, 1194, 1.5), *every(1830, 2484, 1.5)], '.sight.jsonl': [*range(0, 540, 30), *range(1200, 1830, 30)]},
              lines={'.csv': 451, '.motion.csv': 451, '.where.csv': 451, '.meetings.csv': 3, '.chat.jsonl': 2, '.sight.jsonl': 2}),
    'm': dict(film=dict(total=1500, readable=1500), walking=[k < 100 or k >= 240 for k in range(250)], body=range(100, 111), odd=ODD,
              looks={'.csv': range(0, 1500, 6), '.motion.csv': range(0, 1500, 6), '.where.csv': [k * 6 for k in range(250) if k < 100 or k >= 240],
                     '.meetings.csv': range(540, 1465, 12), '.chat.jsonl': range(540, 1435, 45), '.sight.jsonl': range(0, 540, 30)},
              lines={'.csv': 251, '.motion.csv': 251, '.where.csv': 251, '.meetings.csv': 2, '.chat.jsonl': 1, '.sight.jsonl': 1}),
}


# 一支掃描要先有哪幾支的產物（照先後；另外那組按鈕跟主掃描是同一支，當作主掃描那份已經在了）；回傳副檔名清單
def earlier(suffix):
    return list(SCANS)[:list(SCANS).index(suffix)] if suffix in SCANS else ['.csv']


def unfinished(root):
    before, suffixes = tree(root), [*SCANS, TASKS]
    # 一個程序只跑一支：跑完的程序裡假的零件還裝著，不能接著跑別支。平常八支一起跑；環境變數 GUARD_WORKERS 可以改少（例如 4），排隊跑、慢一點，不佔那麼多處理器
    with ProcessPoolExecutor(min(len(suffixes) + 1, int(os.environ.get('GUARD_WORKERS') or 99)), max_tasks_per_child=1) as pool:
        whole = pool.submit(film, root)
        list(pool.map(odd_videos, [root] * len(suffixes), suffixes))
        SKIPPED.extend(whole.result())
    for path in (os.path.join(root, 'odd' + s, name + e) for s in suffixes for name in FILMS for e in ('.webm', '.info.json', *earlier(s))):
        if os.path.exists(path):  # 每一支自己擺的假影片和前面幾支的產物收掉，剩下的就是多出來的
            os.remove(path)
    assert tree(root) == before, '多出別的檔（寫進別支的資料夾也算），或動到既有的檔'


# 有內容的假影片（guard_film.py）：從切樣板一路跑到走路輸入和數值，每一步的產物都要跟加保護之前的程式算的一樣，也只准多出該有的檔。
# 在自己的程序裡跑，換掉的東西不用還原（所以線上的檔在這裡也要換成假的）。回傳這台驗不了的段落
def film(root):
    folder = os.path.join(root, 'film')
    tw.LIVE, vw.LIVE, tv.LIVE, vw.INIT = live = [put(os.path.join(folder, 'live', name)) for name in ('walk-v1.pt', 'walk-human-v2.pt', 'values-v1.json', 'init.pt')]
    tv.new_run = vw.new_run = tw.new_run = lambda kind: safe_write.new_run(kind, os.path.join(folder, 'runs'))
    with contextlib.redirect_stdout(io.StringIO()):
        made = guard_film.chain(sys.modules[__name__], folder)
    assert all(open(p, 'rb').read() == b'sentinel' for p in live), '寫到線上的檔了'
    left = sorted(os.path.basename(p).split('.before-')[0] for p in tree(folder, ['live', 'maps', 'tpl']))  # 改寫過的兩個檔各留一份 .before-<時間>
    assert left == sorted([*(f'{guard_film.VID}{x}' for x in ('.webm', '.info.json', '.npz', '.chat.jsonl', *SCANS, *(f'.{group}.csv' for group in vs.EXTRA))),
                           'rooms.png', *['video_rooms.json'] * 2, 'run.json', 'values-v1.json']), left
    shutil.rmtree(folder)
    if not guard_film.same_version():
        return [f'有內容的假影片跟以前比（雜湊是用 OpenCV、NumPy {guard_film.MADE_WITH} 算的，這裡是 {(cv2.__version__, np.__version__)}）']
    assert made == guard_film.SAME, ('產物跟以前的程式算的不一樣', [k for k in {**made, **guard_film.SAME} if made.get(k) != guard_film.SAME.get(k)])
    return []


# 一支掃描的第 5 項：suffix 是它產出的副檔名，root 底下的 odd<副檔名> 是它自己的資料夾。在自己的程序裡跑，換掉的東西不用還原
def odd_videos(root, suffix):
    mine, column = 'odd' + suffix, '.csv' if suffix == TASKS else suffix
    folder = os.path.join(root, mine)
    cv2.VideoCapture, vc.TMP, vsi.TMP = Capture, os.path.join(folder, 'ocr-tmp'), os.path.join(folder, 'ocr-tmp')
    vc.ocr = vsi.ocr = lambda crops: {}
    make = SCANS.get(suffix) or (lambda path: vs.scan(path, extra='tasks'))
    video = base = out = ''  # 現在這一部假影片、它的路徑去掉副檔名、這一支的產物
    info = lambda seconds: put(base + '.info.json', json.dumps({'duration': seconds}).encode('utf-8'))  # noqa: E731
    lines = lambda: open(out, encoding='utf-8').read().count('\n')  # noqa: E731
    # 整個 root 都看，只有兩種不看（照完整的路徑認）：自己放裁圖的暫存資料夾（另外看）、另外幾個程序同時在用的資料夾（unfinished 最後整個再看一次）
    files = lambda: tree(root, [os.path.join(mine, 'ocr-tmp'), 'film'] + ['odd' + s for s in (*SCANS, TASKS) if s != suffix])  # noqa: E731
    result = []  # 最近一次交付時，掃描函式回傳了什麼

    # 跑一次這支掃描。停下來的話不能留任何新檔（含暫存檔），交付的話只能多出 out 這一個檔；兩種都不能動到別的檔，裁下來的小圖要由正式程式自己清掉。
    # 回傳停下來的原因（SystemExit 的訊息；被按掉、辨識程式叫不起來的是例外本身），交付了回 None。別種例外不接，直接讓檢查失敗
    def scan(what):
        before, why = files(), None
        try:
            result[:] = [make(video)]
        except SystemExit as e:
            why = str(e)
        except (KeyboardInterrupt, OSError) as e:
            why = e
        after = files()
        if why is None:
            assert after.pop(os.path.relpath(out, root), None), what + '：沒有停下來，也沒有交付'
        assert after == before, what + '：多出別的檔、留下暫存檔，或動到既有的檔'
        assert not os.path.exists(vc.TMP) or os.listdir(vc.TMP) == [], what + '：不管是讀完、自己停下來還是被按掉，裁下來的小圖都要清掉'
        return why


    slow = [(vs, 'read_frame', lambda img, tpls: {'rep_n': 0.0}), (vs, 'measure_extra', lambda *a: (0.0, 0.0)), (vwh, 'frame_edges', lambda img: (None, None)),
            (vwh, 'locate', lambda *a: (0.0, 0.0, 0.9, (0, 0))), (vm, 'measure', lambda *a, **k: (0.0, 0.0)), (vc, 'measure', lambda *a, **k: (0.0, 0.0)), (vc, 'bubbles', lambda img: [])]
    real = [(module, name, getattr(module, name)) for module, name, _ in slow]
    whole_frame = Capture.frame
    if suffix in WHOLE:  # 這幾支每一幀都要縮小、轉灰階：反正是全黑的，用小張的快很多
        Capture.frame = np.zeros((9, 16, 3), np.uint8)
    for module, name, fake in slow:
        setattr(module, name, fake)
    for film_name, film in FILMS.items():
        count = film['film']['total']  # 整部幾幀
        video = put(os.path.join(folder, film_name + '.webm'), b'')
        base = os.path.splitext(video)[0]
        out = base + suffix
        info(count / 30)
        if suffix != '.csv':
            put_csv(base + '.csv', ['t', 'rep_n', 'body_n', 'emerg_n', 'names'],
                    [[round(k * 0.2, 2), int(on), 0.9 if k in film['body'] else 0, 0, '600,300,80,0' if on else ''] for k, on in enumerate(film['walking'])])
            for before in earlier(suffix)[1:]:
                Capture.reset(**film['film'])
                SCANS[before](video)
        Capture.reset(**film['film'])
        assert scan(f'{suffix} {film_name} 正常') is None and lines() == film['lines'][column], (suffix, film_name)
        normal, frames, usual, looks = open(out, 'rb').read(), Capture.seen, list(result), film['looks'][column]
        assert len(frames) == len(looks) and all(abs(a - b) <= 1 for a, b in zip(frames, looks)), (suffix, film_name, frames)  # 秒數的小數進位會差到一幀
        if suffix in (*WHOLE, '.where.csv'):  # 每一列的時間：從 0 秒起每 0.2 秒一列；全程沒走路的那部每一列都是空的位置
            table = list(csv.reader(normal.decode('utf-8').splitlines()))[1:]
            assert len(table) == count // 6 and all(abs(float(row[0]) - k * 0.2) < 0.04 for k, row in enumerate(table)), (suffix, film_name, table)
            assert suffix == '.where.csv' or usual == [len(table)], (suffix, film_name, usual)  # 回傳掃了幾列
            assert suffix != '.where.csv' or film_name != 'q' or [row[1:] for row in table] == [[''] * 4] * 10, table
        os.remove(out)
        if suffix == '.motion.csv' and film_name == 'q':  # 每秒幾列可以另外指定（平常是 5）：指定 30 就幾乎每一幀一列，回傳的列數、檔裡的行數都要對，也只多出這一個檔
            Capture.reset(**film['film'])
            before, want, nxt = files(), 0, 0.0
            for k in range(count):
                if k / 30 >= nxt:
                    want, nxt = want + 1, nxt + 1 / 30
            assert vmo.scan(video, fps=30.0) == want > count * 0.9 and lines() == want + 1, (want, lines())
            after = files()
            assert after.pop(os.path.relpath(out, root)) and after == before
            os.remove(out)
        for name, (odd, wants) in film['odd'].items():
            Capture.reset(**{**film['film'], **odd})
            what, want = f'{suffix} {film_name} {name}', dict(zip(SCANS, wants.split('｜'), strict=True))[column]
            why = scan(what)
            if want == '-':
                assert why is None, (what + '：不影響這一支，不該停下來', why)
                assert open(out, 'rb').read() == normal and Capture.seen == frames and result == usual, what + '：交付了，但內容、看過的畫面或回傳值跟正常時不一樣'
                os.remove(out)
            elif want == '^C':
                assert isinstance(why, KeyboardInterrupt), (what, why)
            else:
                assert isinstance(why, str) and want in why and '沒有存檔' in why, (what, want, why)
        # 沒有 .info.json（None）：檔頭的幀數對就照它，讀一半照樣擋；檔頭多報寧可擋；檔頭也沒寫就沒辦法確認。.info.json 寫的比讀到的長一倍（檔頭跟著少報）：照長度擋
        if suffix in WHOLE:
            for odd, seconds, want in (({}, None, ''), (dict(readable=0), None, '一幀都讀不到'), (dict(readable=1), None, '只讀到 0.0 秒'),
                                       (dict(readable=count // 2), None, f'只讀到 {count / 60:.1f} 秒'), (dict(total=count * 4 // 3), None, f'只讀到 {count / 30:.1f} 秒'),
                                       (dict(total=0), None, '沒辦法確認'), (dict(total=-1), None, '沒辦法確認'), (dict(total=0, readable=count // 2), None, '沒辦法確認'),
                                       (dict(fps=100000.0), None, '整部只取到 1 幀'),  # 每秒幾幀寫大很多倍：只取得到第一幀，整部多長也跟著算短，看起來像讀完了
                                       ({}, count / 15, f'整部是 {count / 15:.1f} 秒'), (dict(total=0), count / 15, f'整部是 {count / 15:.1f} 秒')):
                if seconds:
                    info(seconds)
                elif os.path.exists(base + '.info.json'):
                    os.remove(base + '.info.json')
                Capture.reset(**{**film['film'], **odd})
                what = f'{suffix} {film_name} .info.json 寫 {seconds} 秒、{odd}'
                why = scan(what)
                if want:
                    assert isinstance(why, str) and want in why and '沒有存檔' in why, (what, want, why)
                else:
                    assert why is None and open(out, 'rb').read() == normal, (what, why)
                    os.remove(out)
            info(count / 30)
        # 主掃描的 .csv 時間不對就不能拿來用：掃的時候指定了別的每秒幾幀、中間少了 0.6 秒；影片還沒完它就沒有列了（整部從頭讀到尾的只有地圖定位，看得出來）
        if suffix in ('.where.csv', '.meetings.csv', '.sight.jsonl'):
            scanned = open(base + '.csv', 'rb').read()
            head, *table = csv.reader(scanned.decode('utf-8').splitlines())
            wrong = {'每秒 2 列': ([[round(k * 0.5, 2), *row[1:]] for k, row in enumerate(table)], '照每秒 5 列應該是'), '中間少了 0.6 秒': (table[:5] + table[8:], '照每秒 5 列應該是')}
            if suffix == '.where.csv':
                wrong.update({'只有前半': (table[:len(table) // 2], '影片還沒完'), '少了最後一列': (table[:-1], '影片還沒完')})
            for name, (rows, want) in wrong.items():
                put_csv(base + '.csv', head, rows)
                Capture.reset(**film['film'])
                why = scan(f'{suffix} {film_name} 主掃描{name}')
                assert isinstance(why, str) and want in why and '沒有存檔' in why, (suffix, film_name, name, want, why)
            put(base + '.csv', scanned)

    if column == '.csv':  # 只認 1280x720：按鈕位置寫死，別的大小量出來都是錯的
        for size in ((1920.0, 1080.0), (1280.0, 960.0), (960.0, 720.0)):
            Capture.reset(**film['film'], size=size)
            why = scan(f'{suffix} 畫面大小 {size}')
            assert isinstance(why, str) and '只認 1280x720' in why, (size, why)

    # 用真的認字認圖再跑一次正常的，看產出的行數（地圖定位很慢，全黑的畫面也比不出位置，照舊用假的；主掃描只跑 1 秒的影片）
    Capture.frame = whole_frame
    if suffix != '.where.csv':
        for module, name, f in real:
            setattr(module, name, f)
    short = column == '.csv'
    Capture.reset(**(dict(total=30, readable=30) if short else {}))
    if short:
        os.remove(base + '.info.json')
    assert scan(suffix + ' 真的認字認圖') is None and lines() == (6 if short else FILMS['m']['lines'][suffix]), suffix
    os.remove(out)
    if suffix == '.meetings.csv':  # 一場會議都沒有：不用讀影片，影片打不開也照樣交付空的結果
        put_csv(base + '.csv', ['t', 'rep_n', 'body_n', 'emerg_n', 'names'], [[round(k * 0.2, 2), 0, 0, 0, ''] for k in range(10)])
        for odd in ({}, dict(readable=0), dict(dead=True)):
            Capture.reset(**odd)
            assert scan(f'{suffix} 沒有會議 {odd}') is None and lines() == 1 and result == [[]]
            os.remove(out)
    if suffix not in ('.chat.jsonl', '.sight.jsonl'):
        return

    # 裁圖存不成、文字辨識出錯都不交付。這一段用真的辨識函式，只把它叫的 PowerShell 換成假的：把資料夾裡每張圖都回一行（字是 texts，故意不照上下排）
    def powershell(code=0, err='', skip=0, texts=()):
        def run(args, **kw):
            names = sorted(os.listdir(args[-1]))[skip:]
            lines = ''.join(json.dumps({'file': os.path.join(args[-1], n), 'lines': [{'text': s, 'y': y} for s, y in texts]}) + '\n' for n in names)
            return types.SimpleNamespace(returncode=code, stdout=lines, stderr=err)
        return run
    vc.ocr = vsi.ocr = REAL_OCR
    Capture.reset(bubble=suffix == '.chat.jsonl')  # 聊天：聊天室開著、畫面上有一個泡泡；看到誰：名字標籤每秒裁一張
    real_write, cv2.imwrite = cv2.imwrite, lambda *a, **k: False
    why = scan(suffix + ' 裁圖存不成')  # 要是程式自己停下來的（講得出原因），別種錯誤剛好帶到這幾個字的不算
    assert isinstance(why, str) and '裁圖存不成' in why, why
    cv2.imwrite = real_write
    for what, run in (('辨識程式的結束碼不是 0', powershell(code=1)),
                      ('結束碼是 0、每張圖都有結果，但有錯誤輸出（壞掉的圖被填上前一張的字就是這樣）', powershell(err='以 "1" 引數呼叫 "Wait" 時發生例外狀況')),
                      ('少回一張', powershell(skip=1))):
        subprocess.run = run
        why = scan(f'{suffix} {what}')
        assert isinstance(why, str) and '沒有存檔' in why, (what, why)
    subprocess.run = lambda *a, **k: (_ for _ in ()).throw(OSError('叫不起來 PowerShell'))
    assert isinstance(scan(suffix + ' 叫不起來 PowerShell'), OSError)
    if suffix == '.chat.jsonl':  # 辨識順利：泡泡上的字照上下排、進到那一場的聊天裡
        subprocess.run = powershell(texts=(('blue sus', 40), ('Red', 5)))
        assert scan(suffix + ' 辨識順利') is None and lines() == 1 and result == [1]
        assert json.loads(open(out, encoding='utf-8').read())['said'] == [['Red', 'blue sus']]
    else:  # 辨識順利：標籤上的名字對到名牌，那個人進到那一輪看到的人裡（走路的 18 秒、每秒一次）
        chat = json.load(open(base + '.chat.jsonl', encoding='utf-8'))
        chat['plates'][3] = [['red'], None]
        put(base + '.chat.jsonl', (json.dumps(chat) + '\n').encode('utf-8'))
        subprocess.run = powershell(texts=(('Red', 5),))
        assert scan(suffix + ' 辨識順利') is None and lines() == 1 and result == [(1, 18, 18)], result
        seen = json.loads(open(out, encoding='utf-8').read())['seen']
        assert list(seen) == ['3'] and [row[0] for row in seen['3']] == list(range(18)), seen
    os.remove(out)


# 6. 樣板：.npz 或 .png 有一個已經在就不重做（回 False、檔案不變）；.npy 另外看；都沒有的才新增；兩個檔成套寫
#    （圖沒寫成就把 .npz 收回；圖已經換上去才被按掉的話兩個都留著）
def templates(root):
    vs.TPL_DIR = vm.TPL_DIR = os.path.join(root, 'tpl')
    put(os.path.join(vs.TPL_DIR, 'have.npz'))
    put(os.path.join(vs.TPL_DIR, 'have.npy'))
    put(os.path.join(vs.TPL_DIR, 'onlypng.png'))
    before = tree(root)
    img = np.zeros((720, 1280, 3), np.uint8)
    assert vs.make_tpl(img, 'have', 100, 100, 10, 10, False) is False and vs.make_tpl(img, 'onlypng', 100, 100, 10, 10, False) is False
    assert vm.save_npy('have', np.zeros(3)) is False
    real_encode, real_deliver = cv2.imencode, safe_write.deliver
    cv2.imencode = lambda *a, **k: (False, None)

    def taken(tmp, path):  # 圖要換上去的時候，別的程序先把圖寫好了
        if path.endswith('.png'):
            put(path, b'another process')
        real_deliver(tmp, path)

    def full(tmp, path):   # 圖要換上去的時候磁碟滿了
        if path.endswith('.png'):
            raise OSError('磁碟滿了')
        real_deliver(tmp, path)

    def late(tmp, path):   # 圖已經換上去了才被按掉
        real_deliver(tmp, path)
        if path.endswith('.png'):
            raise KeyboardInterrupt
    listed = lambda name: sorted(n for n in os.listdir(vs.TPL_DIR) if n.startswith(name))  # noqa: E731
    try:
        assert '編不出來' in stopped(lambda: vs.make_tpl(img, 'noimage', 100, 100, 10, 10, False)) and listed('noimage') == []
        lock = put(os.path.join(vs.TPL_DIR, 'busy.npz.lock'), b'')
        assert '.lock' in stopped(lambda: vs.make_tpl(img, 'busy', 100, 100, 10, 10, False)) and listed('busy') == ['busy.npz.lock'], '別的程序正在寫同一個樣板'
        os.remove(lock)
        cv2.imencode, safe_write.deliver = real_encode, taken
        try:
            vs.make_tpl(img, 'taken', 100, 100, 10, 10, False)
            raise AssertionError('別人先寫好的圖不能蓋')
        except FileExistsError:
            assert listed('taken') == ['taken.png'], '圖是別人的：自己剛寫的 .npz 收回'
        os.remove(os.path.join(vs.TPL_DIR, 'taken.png'))
        safe_write.deliver = full
        try:
            vs.make_tpl(img, 'full', 100, 100, 10, 10, False)
            raise AssertionError('圖寫不成要報錯')
        except OSError:
            assert listed('full') == [], '圖沒寫成：剛寫的 .npz 也收回，下次才重做得了'
        safe_write.deliver = late
        try:
            vs.make_tpl(img, 'late', 100, 100, 10, 10, False)
            raise AssertionError('被按掉要往外丟')
        except KeyboardInterrupt:
            assert listed('late') == ['late.npz', 'late.png'], '兩個檔都在就是完整的一套，.npz 不能收回'
        os.remove(os.path.join(vs.TPL_DIR, 'late.npz'))
        os.remove(os.path.join(vs.TPL_DIR, 'late.png'))
    finally:
        cv2.imencode, safe_write.deliver = real_encode, real_deliver
    assert tree(root) == before
    assert vs.make_tpl(img, 'fresh', 100, 100, 10, 10, False) is True and vs.make_tpl(img, 'whole', 100, 100, 10, 10, True) is True
    assert vm.save_npy('fresh', np.zeros(3)) is True and np.load(os.path.join(vs.TPL_DIR, 'fresh.npy')).shape == (3,)
    assert sorted(set(tree(root)) - set(before)) == [os.path.join('tpl', n) for n in ('fresh.npy', 'fresh.npz', 'fresh.png', 'whole.npz', 'whole.png')]
    for name, mask in (('fresh', 0), ('whole', 1)):  # 全黑的圖沒有亮的字，遮罩是空的；整塊比的遮罩是滿的
        with np.load(os.path.join(vs.TPL_DIR, name + '.npz')) as made:
            assert sorted(made.files) == ['band', 'cx', 'cy', 'mask', 'tpl'] and made['tpl'].shape == (20, 20) and (made['mask'] == mask).all()
        assert cv2.imread(os.path.join(vs.TPL_DIR, name + '.png')).shape == (20, 40, 3), '圖要打得開：樣板和遮罩左右並排'


# 7. 重新算點名（video_chat.py recount）：只有算出來的那幾欄換新的，讀到的（開場時間、名牌、活著的人、說的話）一個字都不變；改之前的那份留著，新的寫完才換上去；
#    別的程序正在改就停下來
def recount(root):
    chat = os.path.join(root, 'chat', 'v.chat.jsonl')
    plates = [[['coco'], 'red'], [['sim'], 'blue'], *[None] * 13]
    kept = [{'start': 1.0, 'plates': plates, 'alive': [0, 1], 'said': [['Coco', 'blue sus'], ['Sim', '不是我']]}, {'start': 60.5, 'plates': plates, 'alive': [1], 'said': [['Sim', 'gg']]}]
    put(chat, ''.join(json.dumps({**row, 'mentions': {'9': 9}, 'extra': '舊欄位'}, ensure_ascii=False) + '\n' for row in kept).encode('utf-8'))
    old = open(chat, 'rb').read()
    put(chat + '.lock', b'')
    assert '.lock' in stopped(lambda: vc.recount(chat)) and open(chat, 'rb').read() == old
    os.remove(chat + '.lock')
    assert vc.recount(chat) == 2
    backups = [n for n in os.listdir(os.path.dirname(chat)) if '.before-' in n]
    assert len(backups) == 1 and open(os.path.join(os.path.dirname(chat), backups[0]), 'rb').read() == old
    text = open(chat, encoding='utf-8').read()
    assert '不是我' in text, '中文照原樣寫，不能變成跳脫碼'
    made = [json.loads(line) for line in text.splitlines()]
    assert [{k: row.pop(k) for k in kept[0]} for row in made] == kept, '讀到的那幾欄不能變、不能少一場'
    none = {'mentions': {}, 'accused': {}, 'defended': {}, 'mine': [], 'mine_accused': []}
    assert made == [{**none, 'mentions': {'1': 1}, 'accused': {'1': 1}, 'lines': [[0, [['accuse', [1], 0]], ''], [1, [], '']]}, {**none, 'lines': [[1, [], '']]}], made
    assert sorted(os.listdir(os.path.dirname(chat))) == sorted(['v.chat.jsonl', backups[0]]), '不能留下 .lock 或暫存檔'


# 9. 文字辨識本身（video_chat.ocr 和它叫的 winocr.ps1）：沒有圖就不用辨識、回空的；結束碼不是 0、有錯誤輸出、少回、多回、同一張回兩次都停下來。
#    最後真的用這台的 Windows 辨識讀自己畫的圖：好的讀得出字；混進一張壞的要整個停下來（以前不會停，壞的那張會被填上前一張的字）
def recognition(root):
    folder = os.path.join(root, 'ocr')
    os.makedirs(folder)
    answer = lambda code, out, err='': types.SimpleNamespace(returncode=code, stdout=out, stderr=err)  # noqa: E731
    line = lambda name, *texts: json.dumps({'file': os.path.join(folder, name), 'lines': [{'text': s, 'y': y} for s, y in texts]}) + '\n'  # noqa: E731
    real_run = subprocess.run
    try:
        subprocess.run = lambda *a, **k: (_ for _ in ()).throw(AssertionError('沒有圖就不用叫文字辨識'))
        put(os.path.join(folder, 'notes.txt'))
        assert vc.ocr(folder) == {}
        put(os.path.join(folder, 'a.png'))
        put(os.path.join(folder, 'b.png'))
        both = line('a.png', ('second', 30), ('first', 5)) + line('b.png')
        subprocess.run = lambda *a, **k: answer(0, both)
        assert vc.ocr(folder) == {'a.png': ['first', 'second'], 'b.png': []}, '每張圖的字照上下排；沒有字的圖是空的'
        for result in (answer(1, both), answer(0, both, '以 "1" 引數呼叫 "Wait" 時發生例外狀況'), answer(0, line('a.png')), answer(0, both + line('c.png')), answer(0, both + line('a.png')), answer(0, '')):
            subprocess.run = lambda *a, **k: result
            assert '沒有存檔' in stopped(lambda: vc.ocr(folder)), result
    finally:
        subprocess.run = real_run
    for name, words in (('a.png', 'HELLO THERE'), ('b.png', 'WORLD AGAIN'), ('blank.png', '')):
        img = np.full((80, 520, 3), 255, np.uint8)
        cv2.putText(img, words, (10, 55), cv2.FONT_HERSHEY_SIMPLEX, 1.5, (0, 0, 0), 3)
        assert cv2.imwrite(os.path.join(folder, name), img)
    got = vc.ocr(folder)
    assert {n: vc.norm(' '.join(v)) for n, v in got.items()} == {'a.png': vc.norm('HELLO THERE'), 'b.png': vc.norm('WORLD AGAIN'), 'blank.png': ''}, got
    put(os.path.join(folder, 'ab.png'), b'not a png')  # 壞的圖排在兩張好圖中間
    assert '文字辨識出錯' in stopped(lambda: vc.ocr(folder))
    res = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', vc.OCR, folder], capture_output=True)
    assert res.returncode != 0 and b'b.png' not in res.stdout, 'winocr.ps1 自己要在壞的那張停下來：結束碼不是 0，壞的那張和它後面的都不能印出結果'
    shutil.rmtree(folder)


# 假的主掃描和它後面幾支的產物，三部各 8 分鐘（一部船員、兩部內鬼），全是固定種子的亂數，每次都一樣。內容沒有意義：只要讓每一種數值都有得練，好看練出來的是不是跟以前一樣。
# 回傳三份 .csv 的路徑
def fake_scans(folder):
    paths, n = [], 2400
    t = [round(k * 0.2, 2) for k in range(n)]
    for film in range(3):
        rng, base = np.random.default_rng(film), os.path.join(folder, f'v{film}')
        blocks = lambda values, short=5, long=40: np.repeat(rng.choice(values, n), rng.integers(short, long, n))[:n]  # noqa: E731  一段一段的：每段持續 short～long 列
        starts = range(150 + film * 7, n - 160, 30 if film else 60)
        away = np.isin(np.arange(n), [a + k for a in starts[::5] for k in range(65)])
        cols = {f'{key}_{x}': blocks([0.1, 1.0, 1.0], 3, 25) for key in vs.CHECKS for x in 'na'}
        cols |= {'rep_n': np.where(away, 0.1, 1.0), 'sab_n': np.full(n, 1.0 if film else 0.1), 'body_n': np.where(away, 0.9, blocks([0.1, 0.1, 0.9])), 'alert': blocks([0, 0, 1]), 'cd': blocks([0, 0, 1]),
                 'cd10': blocks([0, 1]), 'cd01': blocks([0, 1]), 'sabmap': blocks([0.0, 0.0, 0.5], 2, 12), 'room': np.full(n, '')}
        names = [';'.join([f'{x + 640 - 8},{y + 286 - 8},70,{int(film > 0)}' for x, y in rng.integers(0, 16, (int(count > 0), 2))] + [f'{x},{y},60,{red}' for x, y, red in rng.integers((100, 100, 0), (1100, 600, 2), (count, 3))])
                 for count in blocks([0, 1, 2, 4])]       # 他自己的名字（畫面中間）加幾個別人的
        paths.append(put_csv(base + '.csv', ['t', *cols, 'names'], zip(t, *cols.values(), names)))
        for suffix, keys in (('.vpanel.csv', ['vpanel_n']), ('.tasks.csv', ['epanel_n', 'xbtn_n']), ('.tools.csv', ['cams_n', 'notes_n'])):
            put_csv(base + suffix, ['t', *keys], zip(t, *(blocks([0.1, 0.1, 0.9], 5, 60) for _ in keys)))
        put_csv(base + '.motion.csv', ['t', 'dx', 'dy', 'conf'], zip(t, blocks([0, 0.7]), blocks([0, -0.4]), blocks([0.05, 0.8, 0.8])))
        x, y = (np.cumsum(blocks([-0.5, 0.0, 0.5])) for _ in 'xy')
        put_csv(base + '.where.csv', ['t', 'map', 'x', 'y', 'score'], ([a, 'Skeld', round(b % 25 - 9, 2), round(c % 15 - 6, 2), sure] for a, b, c, sure in zip(t, x, y, blocks([0.2, 0.9, 0.9, 0.9], 20, 90))))
        meets, chat, sight = [], [], []
        for a in starts:
            start, others = round(t[a] - 2, 1), rng.choice([0, 1, 2, 4, 5, 6, 7, 8, 9], rng.integers(3, 10), replace=False).tolist()  # 他自己是第 3 號
            alive = sorted([3, *others])
            plates = [([f'name{k}'], color) for k, color in enumerate(guard_film.COLORS[:10])] + [None] * 5
            said = [[rng.choice(['Mausser', *(f'Name{k}' for k in range(10))]).item(), f"{rng.choice(['vote', 'where', 'i saw', ''])} name{rng.integers(0, 10)} {rng.choice(['sus', 'is safe', 'vented', ''])}"] for _ in range(6)]
            told = vc.tally(said, plates, alive)
            chat.append({'start': start, 'plates': plates, 'alive': alive, 'said': said, **told})
            blamed = [k for k in others if k in {int(k) for k in told['accused']}] * 9  # 他多半投被別人指控的人
            meets.append([start, t[a + 64], rng.choice(['impostor', 'innocent', 'skipped', 'tie', '']), 5.0, 9.0, rng.choice([*blamed, *others, 'skip', '']), rng.choice([7.4, 9.0, 12.2]),
                          ' '.join(map(str, rng.integers(0, 3, 16))), rng.choice(['body', 'button']), rng.choice([3, 3, 3, *range(10)]), 3, len(alive)])
            sight.append({'start': start, 'from': start - 25, 'secs': 25.0, 'seen': {k: [[round(start - 24 + 2 * j, 1), *rng.uniform(-9, 9, 2).round(1).tolist(), 'Cafeteria', *rng.uniform(-3, 3, 2).round(1).tolist()]
                                                                                        for j in range(rng.integers(10, 14))] for k in range(10) if k != 3}})
        put_csv(base + '.meetings.csv', ['start', 'end', 'outcome', 'vote_start', 'me_voted', 'my_vote', 'voted_at', 'ballots', 'kind', 'caller', 'my_slot', 'alive'], meets)
        for suffix, rows in (('.chat.jsonl', chat), ('.sight.jsonl', sight)):
            put(base + suffix, ''.join(json.dumps(row) + '\n' for row in rows).encode('utf-8'))
    return paths


# 訓練的設定：改了就會改變訓練資料或練出來的東西。真的要調的時候連這裡和 guard_film.py 的數字一起改
SETTINGS = (
    (tw, dict(WINDOW=50, STUCK_FRAMES=6, STUCK_DIST=0.5)),
    (vw, dict(SKIP={'67I9T8_ZNjI'}, MAP='Skeld', SURE=0.45, TAU=0.17, GAP=0.3, MOVE=1.5, SLOW=1.0, STOP=5, DETOUR=1.3, SLACK=1.0, BATCH=400, WINDOW=50,
              VAL=('a4ht29uCG3Q', 'PqCqQBgJuhI'), ZERO=[1, 2, 3, *range(50, 107)], AHEAD=24, PAD=[6, 7, 10, 11, 14, 15, 18, 19, 22, 23])),
    (tv, dict(HZ=5, ON=0.6, LIT=0.45, AHEAD=1.0, L2=20.0, MIN_PRESSES=8, MIN_AUC=0.65, MOVE_AHEAD=5, SUSPECT_L2=0.3, MIN_SUSPECT=50)),
)


# 8. 訓練（假資料、固定種子）：真的練，誤差和數值要跟加保護之前的程式（v2.867）練出來的一樣——學習率、種子、切分、濾掉哪些幀、怎麼算分，改了任何一個就不同。
#    只有更好的才存，存的要是正在練的那個模型；接著練的要真的從起點檔的權重開始；只多出新的一輪資料夾，其他檔（快取、起點、線上的假檔、前幾輪）一個位元組都不變；
#    有存、沒存、存在哪個檔都照實記；練到一半檔被別的程式開著要照樣練完（新的一版存到備用檔名，被開著的那個一個位元組都不動；對方准不准別人寫都一樣），
#    存到一半被按掉不能弄壞前一次存的；每一種存的格式、這一輪資料夾裡有哪些檔、回傳和印出來的路徑都要對
def training(root, runs):
    import nn.model
    import torch
    for module, settings in SETTINGS:
        assert {k: getattr(module, k) for k in settings} == settings, module.__name__ + ' 的訓練設定跟以前不一樣'
    LSTMModel = nn.model.LSTMModel
    real_threads, real_init, real_save, real_score, argv = torch.get_num_threads(), LSTMModel.__init__, torch.save, vw.score, sys.argv
    torch.set_num_threads(1)  # 好幾條執行緒加總的先後每次不同，最後幾位數字會不一樣
    same = torch.__version__ == guard_film.TORCH and guard_film.same_version()
    if not same:
        SKIPPED.append(f'訓練出來的數字跟以前比（數字是用 PyTorch {guard_film.TORCH}、NumPy {guard_film.MADE_WITH[1]} 算的，這裡是 {torch.__version__}、{np.__version__}）')

    # 練一次 kind 這一種，回傳 (這一輪的資料夾, run.json 的內容, 每次存的權重, (train 回傳的, 它印的字))。swapped：練的途中會被換掉的起點檔；
    # hold：第三次存之前有別的程式用一般的開法把那個檔開著不放（拿去試玩、看檔；Windows 不讓換掉開著的檔），新的一版只能存到備用檔名；deny＝(第幾次存之前, 第幾次存之前放手、不放手是 None)：
    # 開著它的程式連寫都不准別人寫，新的一版只能存到備用檔名；stuck：第幾次存的暫存檔一寫好就被別的程式開著不放（刪不掉、也寫不進去），之後幾次要照樣存得成；
    # 寫成 (第幾次, 第幾次存的時候放手)：放手之後下一次存要順手把它清掉，資料夾裡不留；
    # jam：第二次存的暫存檔一寫好就被別的程式開著、又鎖住第一個位元組（改不了名、也抄不出來）：那一次存要往外丟、訓練停在那裡，
    # 第一次存的那一版一個位元組都不動，新的一版還完整地留在那個暫存檔裡；cut：第二次存到一半被按掉。jam、cut 這時候 run.json 的內容是 None
    seen = []  # 每一次存用的暫存檔

    def one(kind, train, swapped=None, hold=False, cut=False, deny=None, stuck=0, jam=0):
        before, built, saves, opened, free, said, returned, kept = tree(root), [], [], [], [], io.StringIO(), None, []
        held, loose = stuck if isinstance(stuck, tuple) else (stuck, 0)
        jammed, halted = [], cut or bool(jam)  # halted：沒練完（被按掉，或暫存檔讀不出來停在那裡）
        assert jam in (0, 2)
        name = {'walk-v1': 'walk-v1.pt', 'walk-human-v2': 'walk-human-v2.pt', 'values-v1': 'values-v1.json'}[kind]
        spare = '.spare1'.join(os.path.splitext(name))
        # 兩種走路模型存的格式不一樣，不能混：walk-v1.pt 直接就是權重（線上的程式、用影片接著練都這樣讀它）；用影片接著練的多包一層，另外記哪幾格歸零、往前看幾格
        wrapped = kind == 'walk-human-v2'

        def weights_of(obj):
            assert not wrapped or sorted(obj) == ['ahead', 'state', 'zero'] and obj['zero'] == vw.ZERO and obj['ahead'] == vw.AHEAD, sorted(obj)
            return obj['state'] if wrapped else obj

        def init(self, *a, **k):
            real_init(self, *a, **k)
            built.append(self)

        def save(obj, path):
            weights, now = weights_of(obj), built[0].state_dict()
            assert os.path.basename(path).startswith(name + '.') and path.endswith('.tmp') and os.path.dirname(os.path.dirname(path)) == runs, path
            assert path not in seen, '每次存都要用新的暫存檔：上一次的可能還被別的程式開著'
            seen.append(path)
            assert weights.keys() == now.keys() and all(torch.equal(v, now[k]) for k, v in weights.items()), '存的要是正在練的那個模型'
            saves.append({k: v.clone() for k, v in weights.items()})
            if cut and len(saves) == 2:
                put(path, b'half')
                raise KeyboardInterrupt
            if hold and len(saves) == 3:
                opened.append(open(os.path.join(os.path.dirname(path), name), 'rb'))
            if deny and len(saves) == deny[0]:
                free.append(safe_write.deny_write(os.path.join(os.path.dirname(path), name)))
            if deny and len(saves) == deny[1]:
                free.pop()()
            if loose and len(saves) == loose:  # 開著那個暫存檔的程式放手了
                free.pop()()
                kept.clear()
            real_save(obj, path)
            if len(saves) == held:
                free.append(safe_write.deny_write(path))
                kept.append(os.path.basename(path))
            if len(saves) == jam:
                import msvcrt
                jammed.append(open(path, 'r+b'))
                msvcrt.locking(jammed[0].fileno(), msvcrt.LK_NBLCK, 1)
                kept.append(os.path.basename(path))
        LSTMModel.__init__, torch.save = init, save
        try:
            with contextlib.redirect_stdout(said):
                returned = train()
            assert not cut, '被按掉要往外丟'
            assert not jam, '暫存檔讀不出來要往外丟，不能當成存好了'
        except KeyboardInterrupt:
            assert cut
        except PermissionError as e:
            assert jam and kept[0] in str(e) and '讀不出來' in str(e) and '備用檔名' not in str(e), e
        finally:
            LSTMModel.__init__, torch.save = real_init, real_save
            for f in opened + jammed:
                f.close()
            for done in free:
                done()
        after = tree(root)
        assert {p for p in before if after.get(p) != before[p]} == ({os.path.relpath(swapped, root)} if swapped else set()), '訓練動到既有的檔'
        (folder,) = {os.path.dirname(p) for p in after if p not in before}  # 只多出一個資料夾的東西
        assert os.path.dirname(folder) == os.path.relpath(runs, root) and os.path.basename(folder).startswith(kind + '-') and len(opened) == hold, folder
        folder = os.path.join(root, folder)
        since, until = deny or ((3, None) if hold else (0, None))  # 正式的檔從第幾次存之前被開著、第幾次存之前放手
        away = bool(since) and len(saves) >= since and not (until and len(saves) >= until)  # 練完的時候最好的那版還在備用檔名
        final = spare if away else name
        # 這一輪的資料夾裡只能有這幾個檔：沒存出東西的只有 run.json；被按掉的沒有 run.json，寫到一半的暫存檔也不留；被別的程式開著刪不掉的那個暫存檔還在
        # （對方中途放手的，下一次存的時候就清掉了）；暫存檔讀不出來停下來的也沒有 run.json，那個暫存檔留著
        files = ['run.json'] * (not halted) + [name] * bool(saves or kind == 'values-v1') + [spare] * away + kept
        assert sorted(os.listdir(folder)) == sorted(files), (sorted(os.listdir(folder)), files)
        if saves:  # 留下來的要是最後存的那一版（被按掉的那次不算），格式照它那一種，而且載得進同一種模型
            state = weights_of(torch.load(os.path.join(folder, final), map_location='cpu'))
            assert all(torch.equal(v, saves[0 if halted else -1][k]) for k, v in state.items()), final + '：留下的要是最後存的那一版'
            LSTMModel().load_state_dict(state)
        if jam:  # 沒換上去的那一版還完整地留在暫存檔裡
            fresh = weights_of(torch.load(os.path.join(folder, kept[0]), map_location='cpu'))
            assert fresh.keys() == saves[-1].keys() and all(torch.equal(v, saves[-1][k]) for k, v in fresh.items()), kept[0]
        if away:  # 被開著的那個檔一個位元組都沒動：還是對方開它之前存的那一版
            stale = weights_of(torch.load(os.path.join(folder, name), map_location='cpu'))
            assert stale.keys() == saves[0].keys() and all(torch.equal(v, saves[since - 2][k]) for k, v in stale.items()), name
        record = os.path.join(folder, 'run.json')
        assert os.path.exists(record) != halted, '沒練完的那一輪不能有 run.json：會看起來像練完了'
        record = None if halted else json.load(open(record, encoding='utf-8'))
        if record and kind != 'values-v1':  # 有沒有存、最好的那版在哪個檔：run.json 和最後印的那句都要照實講
            assert record['saved'] is bool(saves) and record['file'] == (final if saves else None), record
            assert not saves or f'存在 {os.path.join(folder, final)}。' in said.getvalue(), said.getvalue()[-300:]
        return folder, record, saves, (returned, said.getvalue())

    tw.CACHE, vw.CACHE = os.path.join(root, 'train-cache'), os.path.join(root, 'train-human')
    os.makedirs(tw.CACHE)
    os.makedirs(vw.CACHE)
    rng = np.random.default_rng(3)
    for k in range(12):
        np.savez_compressed(os.path.join(tw.CACHE, f'{k:02}.npz'), **dict(zip('XYPT', fake_game(rng, 110 + 7 * k))))
    for name in (*vw.VAL, 'x', 'y', 'z'):
        X, Y, _, _ = fake_game(rng, 130)
        np.savez_compressed(os.path.join(vw.CACHE, name + '.npz'), X=X, Y=Y, ok=np.arange(130) % 5 > 0)
    real_start = open(vw.INIT, 'rb').read() if os.path.exists(vw.INIT) else None
    torch.manual_seed(11)
    vw.INIT = os.path.join(root, 'init', 'walk-v1.pt')  # 起點用假的權重（大小、格式跟真的一樣）
    os.makedirs(os.path.dirname(vw.INIT))
    torch.save(LSTMModel().state_dict(), vw.INIT)
    start = open(vw.INIT, 'rb').read()
    try:

        folder, record, saves, _ = one('walk-v1', lambda: tw.train(0))
        assert saves == [] and record['saved'] is False and record['best_val_loss'] is None and record['epochs'] == 0
        folder, record, saves, _ = one('walk-v1', lambda: tw.train(13), hold=True)
        assert sorted(os.listdir(folder)) == ['run.json', 'walk-v1.pt', 'walk-v1.spare1.pt'] and os.path.basename(folder).startswith('walk-v1-')
        assert record['file'] == 'walk-v1.spare1.pt', '第三次起正式的檔被開著：之後幾版都存在備用檔名，run.json 要記的是它'
        assert {k: record[k] for k in ('kind', 'saved', 'epochs', 'games')} == {'kind': 'walk-v1', 'saved': True, 'epochs': 13, 'games': 12}
        walk = len(saves), record['best_val_loss']
        one('walk-v1', lambda: tw.train(3), cut=True)
        # 開著它的程式連寫都不准：第二次起存到備用檔名，一直不放手就留在那裡；第三次存之前放手了就換回正式的檔名、備用的收掉
        for deny, final in (((2, None), 'walk-v1.spare1.pt'), ((2, 3), 'walk-v1.pt')):
            folder, record, saves, _ = one('walk-v1', lambda: tw.train(3), deny=deny)
            assert len(saves) == 3 and record['file'] == final and record['saved'] is True, (deny, len(saves), record)
        # 第一次存的暫存檔一寫好就被別的程式開著不放：後面兩次照樣存得成（第九次審查：以前重用同一個暫存檔名，第二次存就寫不進去、整個訓練停掉）
        folder, record, saves, _ = one('walk-v1', lambda: tw.train(3), stuck=1)
        assert len(saves) == 3 and record['file'] == 'walk-v1.pt' and record['saved'] is True, (len(saves), record)
        # 第二次存的時候對方放手了：第三次存之前順手清掉，練完資料夾裡不留那個暫存檔
        folder, record, saves, _ = one('walk-v1', lambda: tw.train(3), stuck=(1, 2))
        assert len(saves) == 3 and record['file'] == 'walk-v1.pt' and sorted(os.listdir(folder)) == ['run.json', 'walk-v1.pt'], (len(saves), record)
        # 第二次存的暫存檔有一段被別的程式鎖住：抄不出來就停，第一次存的那一版一個位元組都不動（第十次審查：以前會先把正式的檔清空再抄，已經存好的權重就壞了）
        folder, record, saves, _ = one('walk-v1', lambda: tw.train(3), jam=2)
        assert len(saves) == 2 and record is None and len(os.listdir(folder)) == 2, (len(saves), os.listdir(folder))

        # 用影片接著練，真的算分：第一次算分時就是起點檔的權重；起點檔這時候被換成別的內容，記的還是真的載進來的那一份
        begin, scored = torch.load(io.BytesIO(start), map_location='cpu'), []

        def watch(model, games):
            scored.append(all(torch.equal(v, begin[k]) for k, v in model.state_dict().items()))
            put(vw.INIT, b'swapped while training')
            return real_score(model, games)
        vw.score = watch
        folder, record, saves, _ = one('walk-human-v2', lambda: vw.train(3), swapped=vw.INIT)
        assert scored == [True, False, False, False], '第一次算分時就是起點檔的權重（不是從頭練），練了一輪之後不一樣'
        assert open(vw.INIT, 'rb').read() == b'swapped while training', '起點檔只准讀'
        human = len(saves), record['best_val_loss']
        put(vw.INIT, start)
        assert sorted(os.listdir(folder)) == ['run.json', 'walk-human-v2.pt'] and os.path.basename(folder).startswith('walk-human-v2-')
        assert {k: record[k] for k in ('kind', 'saved', 'epochs', 'init', 'init_sha256', 'videos')} == {
            'kind': 'walk-human-v2', 'saved': True, 'epochs': 3, 'init': vw.INIT, 'init_sha256': hashlib.sha256(start).hexdigest(), 'videos': sorted([*vw.VAL, 'x', 'y', 'z'])}
        made = torch.load(os.path.join(folder, 'walk-human-v2.pt'), map_location='cpu')
        assert sorted(made) == ['ahead', 'state', 'zero'] and made['zero'] == vw.ZERO and made['ahead'] == vw.AHEAD
        if same:
            for got, want in ((walk, guard_film.WALK), (human, guard_film.HUMAN)):
                assert got[0] == want[0] and abs(got[1] - want[1]) < 1e-5, ('練出來的跟以前不一樣（存了幾次、最好的誤差）', got, want)

        # 分數用假的：只有比目前最好的還好才存（第一個是起點的分數）；沒有比起點好就不存、照實記
        # 存三次的那種再跑五遍：第三次存之前檔被開著；第二次存之前被開著、連寫都不准（留在備用檔名）；第三次存之前對方放手了（換回正式的檔名）；
        # 第一次存的暫存檔被開著不放（後面照樣存得成）；那個暫存檔第二次存的時候被放手了（之後清掉）
        for scores, times, best, odd, final in (([1.0, 0.5, 0.8, 0.3, 0.6], 2, 0.3, {}, 'walk-human-v2.pt'), ([0.1, 0.5], 0, None, {}, None),
                                               ([0.9, 0.8, 0.7, 0.6], 3, 0.6, dict(hold=True), 'walk-human-v2.spare1.pt'),
                                               ([0.9, 0.8, 0.7, 0.6], 3, 0.6, dict(deny=(2, None)), 'walk-human-v2.spare1.pt'),
                                               ([0.9, 0.8, 0.7, 0.6], 3, 0.6, dict(deny=(2, 3)), 'walk-human-v2.pt'),
                                               ([0.9, 0.8, 0.7, 0.6], 3, 0.6, dict(stuck=1), 'walk-human-v2.pt'),
                                               ([0.9, 0.8, 0.7, 0.6], 3, 0.6, dict(stuck=(1, 2)), 'walk-human-v2.pt')):
            each = iter(scores)
            vw.score = lambda model, games: (next(each), 0.0)
            folder, record, saves, _ = one('walk-human-v2', lambda: vw.train(len(scores) - 1), **odd)
            assert (len(saves), record['saved'], record['best_val_loss'], record['file']) == (times, times > 0, best, final), (scores, odd, record)
        each = iter([1.0, 0.5, 0.4])
        one('walk-human-v2', lambda: vw.train(2), cut=True)
        each = iter([1.0, 0.5, 0.4])
        folder, record, saves, _ = one('walk-human-v2', lambda: vw.train(2), jam=2)
        assert len(saves) == 2 and record is None, (len(saves), record)
    finally:
        torch.set_num_threads(real_threads)
        vw.score = real_score
    if real_start:
        LSTMModel().load_state_dict(torch.load(io.BytesIO(real_start), map_location='cpu'))  # 真的那份起點也載得進現在的模型
    else:
        SKIPPED.append('真的 walk-v1.pt 載不載得進現在的模型（檔不在）')

    # 數值：只有報告鍵亮著、沒有可以學的一分鐘也要從頭跑完、照實記；三部有得練的，練出來的數字要跟以前一樣
    head = ['t', *(f'{k}_{x}' for k in vs.CHECKS for x in 'na'), 'alert', 'cd', 'cd10', 'cd01', 'sabmap', 'room', 'names']
    rows = lambda gap: [[round(k * gap, 2), 1, *[0] * (len(head) - 4), '', ''] for k in range(300)]  # noqa: E731
    table = put_csv(os.path.join(root, 'values', 'v.csv'), head, rows(0.2))
    many = fake_scans(os.path.join(root, 'values3'))
    tv.ROOMS_FILE = os.path.join(root, 'no-rooms.json')
    real_maps, vwh.MAPS_DIR = vwh.MAPS_DIR, os.path.join(root, 'maps')
    guard_film.put_maps(vwh.MAPS_DIR, vwh.MAPS)
    tv.load_map = functools.cache(tv.load_map)  # 正式的程式每一幀都重讀一次地圖；這裡讀一次就好，省二十秒
    tv.MIN_AUC = 0.0                            # 亂數考不好：門檻先拿掉，每一個數值都存，才看得到練出來的權重
    try:
        sys.argv = ['train_values.py', table]
        folder, record, _, (_, said) = one('values-v1', tv.main)
        assert f"存好 {os.path.join(folder, 'values-v1.json')} 數值：" in said, '印出來的要是真的存的那個檔'
        made = json.load(open(os.path.join(folder, 'values-v1.json'), encoding='utf-8'))
        assert os.path.basename(folder).startswith('values-v1-') and record['videos'] == made['videos'] == ['v'] and record['heads'] == [] and record['saved'] is True
        sys.argv = ['train_values.py', *many]
        folder, record, _, _ = one('values-v1', tv.main)
        got = guard_film.values_digest(os.path.join(folder, 'values-v1.json'))
        assert record['heads'] and (not same or got == guard_film.VALUES), ('練出來的數值跟以前不一樣', got, record)

        sys.argv = ['train_values.py', table, put_csv(os.path.join(root, 'values2', 'slow.csv'), head, rows(0.5))]
        before = tree(root)
        why = stopped(tv.main)
        assert 'slow.csv' in why and '照每秒 5 列應該是' in why and tree(root) == before, why
    finally:
        sys.argv, vwh.MAPS_DIR = argv, real_maps
    folder, record, _, (out, _) = one('values-v1', lambda: tv.save({'version': 1, 'heads': {'kill': {'w': [0.5]}}}, ['v1', 'v2']))
    assert out == os.path.join(folder, 'values-v1.json'), ('回傳的要是真的存的那個檔（主程式照它印「存好」）', out)
    assert json.load(open(os.path.join(folder, 'values-v1.json'), encoding='utf-8')) == {'version': 1, 'heads': {'kill': {'w': [0.5]}}}
    assert record['kind'] == 'values-v1' and record['saved'] is True and record['heads'] == ['kill'] and record['videos'] == ['v1', 'v2']


if __name__ == '__main__':
    main()
