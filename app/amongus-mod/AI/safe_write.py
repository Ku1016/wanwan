# 訓練資產的保護（SPEC FR-32）。這個資料夾的訓練和影片處理腳本都照這四條：
#   1. 訓練出來的模型、權重一律寫進新開的一輪資料夾（models\runs\<種類>-<時間>\），不碰線上在用的檔。要不要換上線由人決定，腳本自己不做。
#   2. 已經算好的訓練資料（影片衍生檔、樣板、快取）不覆蓋：要重算，先自己把舊檔移到別的資料夾（只改名、還放在原地的話，
#      訓練會把新舊兩份都讀進去，同一局算兩次）。新檔都先寫到自己專用的暫存檔，
#      整個寫完才換成正式的名字——中途停掉不會留下半個檔，兩個程序同時寫同一個檔也只有先寫完的那個算數。
#   3. 一定要改寫既有的檔（重新算點名、寫房間名）時，同一時間只讓一個程序改，先留一份備份，新內容寫完才換上去。
#   4. 影片沒讀完（打不開、壞了、讀到一半停了、有一幀解不出來）或文字辨識沒做完就不交付：半份資料一旦存成正式的檔，照第 2 條就重跑不了了。
# 自己檢查：python safe_write.py selftest（只用暫存資料夾）
import contextlib
import hashlib
import io
import json
import math
import os
import shutil
import sys
import tempfile
import time

RUNS = r'D:\wanwan\amongus\models\runs'
KINDS = ('walk-v1', 'walk-human-v2', 'values-v1', 'policy-v1')  # 一輪的種類＝它練的是哪一個檔


# 開一個原本不存在的輸出資料夾 <root>\<kind>-<年月日-時分秒>[-序號]；回傳路徑。同名已經有了就換序號，絕不寫進別輪的資料夾
def new_run(kind, root=RUNS):
    if kind not in KINDS:
        raise ValueError(f'不認得的種類：{kind}（只有 {"、".join(KINDS)}）')
    stamp = time.strftime('%Y%m%d-%H%M%S')
    os.makedirs(root, exist_ok=True)
    for n in range(1, 100):
        path = os.path.join(root, f'{kind}-{stamp}' + (f'-{n}' if n > 1 else ''))
        try:
            os.mkdir(path)  # 已經有的話丟 FileExistsError，不會跟別輪共用
            return path
        except FileExistsError:
            continue
    raise RuntimeError(f'開不出新的輸出資料夾：{root}')


# 把寫好的暫存檔換成正式的檔名；正式的檔已經在就不蓋，丟 FileExistsError（暫存檔留著給呼叫的人清）
def deliver(tmp, path):
    if os.name == 'nt':
        os.rename(tmp, path)  # Windows 上目的檔已經在會失敗，不會蓋掉
    else:
        mine = _identity(tmp)
        os.link(tmp, path)    # 其他系統的 rename 會直接蓋掉，改用硬連結（目的檔已經在就失敗）
        _drop(tmp, mine)


SPARES = 9  # 一輪最好的那版存不進正式的檔名時，最多往後試幾個備用檔名


_left = {}  # 這個程序建過、還刪不掉的暫存檔（被別的程式開著）：路徑 → 記下來那時候的身分


# 一個檔的身分（在哪個磁碟、檔案編號、大小、修改時間）：同一個路徑後來換成別的檔，前兩個數字會不一樣。
# 問不到、或檔案系統不給檔案編號（那就分不出是不是同一個檔）回 None：拿不到身分的暫存檔一律留著不清
def _identity(path):
    try:
        s = os.stat(path)
    except OSError:
        return None
    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns) if s.st_ino else None


# 路徑上還是不是自己開的那個檔。mine 是它還確定是自己的檔的時候記下來的身分。已經不是同一個檔（別的程式把它的檔換進同一個路徑，或把檔拿走了）

# 拿不到身分（mine 是 None：檔案系統不給檔案編號）就沒辦法核對，照舊往下做。keep 給了就在訊息裡講新的一版還在哪
def _ours(path, mine, keep=None):
    if not mine:
        return
    now = _identity(path)
    if not now or now[:2] != mine[:2]:
        raise OSError(f'{path} 已經不是這個程序開的那個暫存檔（被別的程式換掉或拿走了），這一版沒有存；已經存好的檔都沒有動'
                      + (f'，新的一版還在 {keep}' if keep else ''))


# 這個暫存檔不要了。mine 是它還確定是自己的檔的時候記下來的身分：路徑上還是同一個檔（同一個磁碟、同一個檔案編號）才刪；
# 已經是別的檔（別的程式剛好把東西放進同一個路徑）就不碰、也不記。被別的程式開著刪不掉，就記下剛核對過的那個身分，之後再清
def _drop(tmp, mine):
    now = _identity(tmp)
    if not mine or not now or now[:2] != mine[:2]:
        return
    try:
        os.remove(tmp)
    except OSError:
        _left[tmp] = now


# 訓練途中存到更好的一版：把剛寫好的暫存檔 tmp 換成 out（這一輪自己的輸出，蓋掉前一個最好的沒關係）。回傳這一版最後存在哪個檔，呼叫的人要記進 run.json。

# out 被別的程式開著（拿去試玩、看檔）時 Windows 不讓換，就換到旁邊的備用檔名 <名字>.spare<幾><副檔名>，out 一個位元組都不動，還是比較舊的那一版；
# 用不到的備用檔順手刪掉（正式檔名和這九個備用檔名是這一輪專用的輸出檔名，照名字認）。每個檔名都換不上去時，可能是 tmp 自己被開著、改不了名：
# 把它完整抄到一個新的暫存檔，拿那一份再換一輪（抄不完就是 tmp 讀不出來，馬上往外丟，已經存好的檔一個都不動）。還是都換不上去才往外丟，新的一版還在 tmp：
# 訓練不能因為有人在看檔就整個停掉。
# 每一步動手之前都重新核對那個路徑上還是不是自己的檔（_ours）：改名每試一個檔名之前、抄之前、抄完之後。中間被別的程式換成它的檔，就整個停下來，
# 不把別人的檔當成這一版交付，也不刪它。tmp 直接改名換上去的，原本的路徑不用清；換上去的是抄出來的那一份時才清 tmp，而且要還是交付之前的那個檔。
# mine 是 tmp 的身分（keep_best 給的是它一開好就記下的；沒給就在這裡問）
def swap(tmp, out, mine=None):
    name, ext = os.path.splitext(out)
    places = [out, *(f'{name}.spare{n}{ext}' for n in range(1, SPARES + 1))]
    mine = mine or _identity(tmp)

    def move(src, own, keep=None):  # src 依序試每個檔名，回傳換成的那個；都換不上去回 None。每試一個之前先核對 src 還是自己那個檔
        for path in places:
            _ours(src, own, keep)
            with contextlib.suppress(PermissionError):
                os.replace(src, path)
                return path

    path = move(tmp, mine)
    if not path:
        copy, made = _copy(tmp, mine)
        path = move(copy, made, tmp)
        if not path:
            _drop(copy, made)
            raise PermissionError(f'{out} 和它的 {SPARES} 個備用檔名都換不上去（那些檔被別的程式開著，或這一版的暫存檔自己被開著、改不了名），存不進去。新的一版還在 {tmp}')
        _drop(tmp, mine)
    for spare in places[1:]:
        if spare != path:
            with contextlib.suppress(FileNotFoundError, PermissionError):
                os.remove(spare)
    if path != out:
        print(f'{out} 被別的程式開著，存不進去：這一版改存在 {path}（{os.path.basename(out)} 還是比較舊的那一版）。', flush=True)
    return path


# 把 tmp（身分 mine）完整抄到同一個資料夾裡一個新開的暫存檔，回傳 (它的路徑, 它一開好就記下的身分)。
# 新開的那個檔從開好到抄完都自己開著寫，來源也是自己開著讀：開著的檔別的程式換不掉（Windows），抄的途中兩邊都不會變成別的檔。
# 抄之前核對來源還是自己那個檔，抄完（還開著的時候）再核對一次；不是就停（_ours）。抄出來的那一份要等這裡關上之後才換得掉，
# 所以回傳的是它一開好就記下的身分，不是抄完才問的：swap 每次拿它改名之前都照這個身分核對。新檔抄壞了也不影響任何已經存好的檔。
# 抄不完（tmp 整個、或其中一段被別的程式鎖住讀不出來，複製期間來源長度有變，或抄出來的跟來源不一樣大）就把抄到一半的收掉、往外丟
def _copy(tmp, mine):
    fd, new = tempfile.mkstemp(dir=os.path.dirname(tmp), prefix=os.path.basename(tmp) + '.', suffix='.tmp')
    born = None
    try:
        with os.fdopen(fd, 'wb') as dst:
            born = _identity(new)
            _ours(tmp, mine)
            with open(tmp, 'rb') as src:
                initial = os.fstat(src.fileno()).st_size
                shutil.copyfileobj(src, dst)
                dst.flush()
                _ours(tmp, mine)
                want = os.fstat(src.fileno()).st_size
                if initial != want or dst.tell() != want or os.fstat(dst.fileno()).st_size != want:
                    raise PermissionError('沒有抄完')
    except BaseException as err:
        _drop(new, born)
        if isinstance(err, PermissionError):
            raise PermissionError(f'{tmp} 讀不出來或沒有完整抄好（{err}），已停止交付。請核對這個暫存檔的內容') from None
        raise
    return new, born


# 訓練途中存到更好的一版（train_wanwan.py、video_walk.py 用）：write(暫存檔的路徑) 把這一版寫好，再照 swap 的規矩換成 out；回傳這一版最後存在哪個檔。
# 每一次都在這一輪的資料夾裡開一個新的暫存檔，不重用固定的檔名：上一次的暫存檔還被別的程式開著（刪不掉、也寫不進去）時，這一次照樣存得成。
# 寫到一半出錯或被按掉，那個半成品收掉（前一個最好的版本不受影響）。以前刪不掉的暫存檔之後刪得掉了就順手清掉：只清這個程序自己建的、在這一輪資料夾裡的，
# 而且還是當初那個檔的（同一個路徑後來被放了別的檔就不管）。換不上去、還放著新的一版的那個暫存檔不清。
# 暫存檔一開好、還開著的時候就記下它的身分，交給 swap：之後每一步都照這個身分核對。write 要直接寫進那個暫存檔（torch.save 就是）
def keep_best(out, write):
    for old, was in [(p, i) for p, i in _left.items() if os.path.dirname(p) == os.path.dirname(out)]:
        if _identity(old) == was:
            with contextlib.suppress(OSError):
                os.remove(old)
        if _identity(old) != was:
            del _left[old]
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(out), prefix=os.path.basename(out) + '.', suffix='.tmp')
    born = _identity(tmp)  # 還開著它的時候問：這時候路徑上一定是自己剛開的那個檔
    os.close(fd)
    try:
        write(tmp)
    except BaseException:
        _drop(tmp, born)
        raise
    return swap(tmp, out, born)


# 寫一個新檔，絕不蓋掉已經有的。用法跟 open 一樣：with new_file(路徑) as f。內容先寫進同資料夾裡這個程序專用的暫存檔，
# with 那一段整個做完才換成正式的名字；中途出錯或被停掉不留下正式檔；正式的檔已經在（包括別的程序剛寫好的）丟 FileExistsError
@contextlib.contextmanager
def new_file(path, binary=False, newline=None):
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path) or '.', prefix=os.path.basename(path) + '.', suffix='.tmp')
    born = None
    try:
        with (os.fdopen(fd, 'wb') if binary else os.fdopen(fd, 'w', encoding='utf-8', newline=newline)) as f:
            born = _identity(tmp)
            yield f
        _ours(tmp, born)
        deliver(tmp, path)
    except BaseException:
        _drop(tmp, born)
        raise


# 一輪跑完時寫一份 run.json（有這個檔才算跑完，中途停掉的那輪沒有）；info 是這一輪的事實（存了沒、從哪個檔接著練…）。回傳路徑
def finish(run, **info):
    path = os.path.join(run, 'run.json')
    with new_file(path) as f:  # 整份寫完才出現，不會留下寫到一半的 run.json
        json.dump({'finished': time.strftime('%Y-%m-%d %H:%M:%S'), 'argv': sys.argv, **info}, f, ensure_ascii=False, indent=1)
    return path


# 一個檔的 SHA-256；回傳 16 進位字串
def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


# 這個輸出還沒有才回傳它的路徑；已經有了就停下來（不覆蓋訓練會用到的資料）。在動手算之前先問，免得白算
def fresh(path):
    if os.path.exists(path):
        raise SystemExit(f'{path} 已經有了，不覆蓋（訓練會用到它）。要重算請先把舊檔移到別的資料夾，再跑一次（只改名、還放在這裡，訓練可能會把兩份都讀進去）。')
    return path


# 影片旁邊 yt-dlp 存的 <影片>.info.json 寫的長度（秒）；沒有這個檔、讀不懂、裡面沒有長度都回 None
def duration(video):
    try:
        with open(os.path.splitext(video)[0] + '.info.json', encoding='utf-8') as f:
            seconds = float(json.load(f)['duration'])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return seconds if seconds > 0 else None


# 把剛抓到的那一幀解出來；解不出來就停（不拿沒有畫面的幀去算）。回傳那一幀的圖
def retrieve(cap, video):
    ok, img = cap.retrieve()
    if not ok:
        raise SystemExit(f'{video} 有一幀解不出來：影片壞了。沒有存檔；確定影片沒問題再重跑。')
    return img


# 影片檔頭寫的每秒幾幀；沒寫（0、不是數字或無限大，影片打不開時問到的也是 0）就停：算不出每一幀是第幾秒
def frame_rate(cap, video):
    fps = cap.get(5)  # 5 就是 cv2.CAP_PROP_FPS（這支不載入 cv2）
    if not 0 < fps < math.inf:
        raise SystemExit(f'{video} 打不開，或檔頭沒寫每秒幾幀。沒有存檔；排除之後再重跑。')
    return fps


# 剛抓到的那一幀在影片裡是第幾秒；before 是上一幀的（剛跳過來、還沒有上一幀是 None）。時間不是數字、或沒有比上一幀晚就停：
# 前後跳過的那一段會看不出來，之後的每一幀也不是它自己說的那一秒（既有的 71 部每一幀都比上一幀晚）
def moment(cap, video, before):
    t = cap.get(0) / 1000  # 0 就是 cv2.CAP_PROP_POS_MSEC
    if not math.isfinite(t) or before is not None and t <= before:
        raise SystemExit(f'{video} 有一幀的時間不是數字，或沒有比上一幀晚（那一幀是 {t:.2f} 秒）：影片壞了。沒有存檔；把影片重新封裝或重新下載再重跑。')
    return t


# 影片的時間最多容許差幾秒，超過就停下來不存：拿來用的時間跟影片自己的時間（time_gap）、會議裡相鄰兩幀的間隔、會議結尾少讀的
# （既有的 71 部共 481 萬幀：時間最多差 0.064 秒，相鄰兩幀最久隔 0.035 秒）
TIME_SLACK = 0.5


# 剛抓到的那一幀，要拿來用的時間 t 跟影片自己的時間差幾秒。影片沒寫時間（OpenCV 回 0 或不是數字）就會差很多，用到的地方都會停下來
def time_gap(cap, t):
    gap = abs(t - cap.get(0) / 1000)          # 0 就是 cv2.CAP_PROP_POS_MSEC
    return gap if gap >= 0 else float('inf')  # 不是數字的跟什麼比都不成立



# 掃的時候指定了別的每秒幾幀，或中間少了幾列，拿去用會整份錯開，看不出來。times 是每一列的秒數。（既有的 71 部最多差 0.03 秒）
def evenly(path, times, hz):
    for k, t in enumerate(times):
        if not abs(t - k / hz) <= TIME_SLACK:
            raise SystemExit(f'{path} 的第 {k} 列寫 {t:.1f} 秒，照每秒 {hz:g} 列應該是 {k / hz:.1f} 秒：掃的時候指定了別的每秒幾幀，或中間少了幾列。'
                             '沒有存檔；把它移到別的資料夾、用 video_scan.py scan 重掃（不要另外指定每秒幾幀）再跑。')


# 影片讀完了沒，沒讀完就停。frames 是實際讀到的幀數，fps、total 是影片檔頭寫的每秒幾幀、總共幾幀（沒寫是 0），
# off 是存進資料的時間（第幾幀÷每秒幾幀）跟影片自己的時間最多差幾秒（time_gap）。
# 差超過 TIME_SLACK 秒：檔頭的每秒幾幀寫錯、中間掉了一段、影片沒寫時間，存下來會錯位，讀一半還會看起來像讀完。

# 沒有才照檔頭（檔頭多報的話寧可擋），兩個都沒有就沒辦法確認。（既有的 71 部最短 298 秒，最多少讀 0.4 秒。）
# 要在 with new_file(...) 裡面叫：這樣停下來的時候暫存檔會被丟掉，不會留下半份正式的檔
def whole(video, frames, fps, total, off):
    read = frames / fps if fps > 0 else 0
    seconds = duration(video) or (total / fps if fps > 0 and total > 0 else 0)
    if read <= 0:
        why = '一幀都讀不到，或檔頭沒寫每秒幾幀：影片打不開或壞了'
    elif off > TIME_SLACK:
        why = (f'的時間對不上：照檔頭的每秒 {fps:g} 幀算出來的時間，跟影片自己的時間差到 {off:.1f} 秒（檔頭寫錯、中間掉了一段，或影片沒寫時間）；'
               '把影片重新封裝或重新下載')
    elif not seconds:
        why = (f'讀到 {read:.1f} 秒，但沒辦法確認是不是整部（旁邊沒有 .info.json 或裡面沒有 duration，檔頭也沒寫總共幾幀）；'
               '把 yt-dlp 存的 <影片>.info.json 放在影片旁邊')
    elif read < max(seconds - 2, 0.98 * seconds):
        why = f'只讀到 {read:.1f} 秒，整部是 {seconds:.1f} 秒：影片壞了，或讀到一半停了'
    else:
        return
    raise SystemExit(f'{video} {why}。沒有存檔；排除之後再重跑。')


# 佔位：with 那一段裡，同一時間只讓一個程序寫 path（和跟它成套的檔），用 <檔名>.lock 佔著；已經有人佔著就停下來。離開時只清身分相符的 .lock
@contextlib.contextmanager
def only_me(path):
    lock = path + '.lock'
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise SystemExit(f'{lock} 已經在：有別的程序正在寫這個檔，等它做完再跑。確定沒有程序在寫（上次中途斷掉）才把這個 .lock 刪掉。')
    born = None
    try:
        try:
            born = _identity(lock)
        finally:
            os.close(fd)
        yield
    finally:
        _drop(lock, born)


# 改寫既有的檔。用法：with rewriting(路徑) as (f, backup)：在裡面重新讀原檔、把新內容寫進 f。
# 同一時間只讓一個程序改同一個檔（only_me，不會兩邊各拿舊內容去改）；
# 進來時先排他建立備份 <檔名>.before-<時間>[-序號]（絕不蓋掉別的備份），with 那一段做完新內容才換上去，中途出錯原檔不變
@contextlib.contextmanager
def rewriting(path):
    with only_me(path):
        stamp, backup = time.strftime('%Y%m%d-%H%M%S'), None
        for n in range(1, 100):
            name = f'{path}.before-{stamp}' + (f'-{n}' if n > 1 else '')
            try:
                with new_file(name, binary=True) as copy, open(path, 'rb') as src:
                    shutil.copyfileobj(src, copy)
                backup = name
                break
            except FileExistsError:
                continue
        if not backup:
            raise RuntimeError(f'留不了備份：{path}')
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path) or '.', prefix=os.path.basename(path) + '.', suffix='.tmp')
        born = None
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                born = _identity(tmp)
                yield f, backup
            _ours(tmp, born)
            os.replace(tmp, path)
        except BaseException:
            _drop(tmp, born)
            raise


# selftest 用：另一個程序搶著寫同一個檔；回傳有沒有寫成
def _race(args):
    path, who = args
    try:
        with new_file(path) as f:
            f.write(who * 200_000)
        return True
    except FileExistsError:
        return False


# selftest 和 guard_test.py 用：像只讓別人讀的程式那樣開著 path（別人不能寫、不能換掉、不能刪；share 給 0 就連讀都不讓）；回傳放手用的函式。這種開法只有 Windows 有
def deny_write(path, share=1):
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateFileW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
    kernel.CreateFileW.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    handle = kernel.CreateFileW(path, 0x80000000, share, None, 3, 0, None)  # 只要讀（GENERIC_READ）、只讓別人讀（FILE_SHARE_READ＝1；給 0 連讀都不讓）、檔要已經在（OPEN_EXISTING）
    if handle in (None, wintypes.HANDLE(-1).value):
        raise ctypes.WinError(ctypes.get_last_error())
    return lambda: kernel.CloseHandle(handle)


# FR-32：只在隔離目錄模擬同一副本的長度變化，回傳 None，放行殘檔時丟出斷言。
def _check_lengths():
    from unittest.mock import patch
    from pathlib import Path

    with tempfile.TemporaryDirectory() as root:
        source = Path(root, 'source')
        source.write_bytes(b'complete')
        original = shutil.copyfileobj
        for short in (False, True):
            # 短寫後補長，或寫完再截短，不改變寫入端位置；回傳 None。
            def changed(src, dst):
                if short:
                    dst.write(src.read(1))
                else:
                    original(src, dst)
                dst.flush()
                size = os.fstat(src.fileno()).st_size
                os.ftruncate(dst.fileno(), size if short else 0)
                assert dst.tell() == (1 if short else size)
                assert os.fstat(dst.fileno()).st_size == (size if short else 0)

            with patch.object(shutil, 'copyfileobj', changed):
                try:
                    _copy(str(source), _identity(source))
                    raise AssertionError('位置或實長不對的副本不能交付')
                except PermissionError as err:
                    assert '沒有抄完' in str(err)
            assert list(Path(root).iterdir()) == [source] and source.read_bytes() == b'complete'

        # FR-32：第一段抄完後，另一個開檔者截短或加長來源。即使最後兩邊等長也不能覆蓋上一版。
        target = Path(root, 'best.pt')
        target.write_bytes(b'previous')
        replace = os.replace
        chunk = 1024 * 1024
        for length in (chunk, 3 * chunk):
            source.write_bytes(b'x' * (2 * chunk))

            # 讓原檔走複製分支，副本若獲放行則真的改名，回傳系統改名結果。
            def locked(src, dst):
                if src == str(source):
                    raise PermissionError
                return replace(src, dst)

            # 第一段寫完才調整來源實長，再讀到結尾，回傳 None。
            def resize(src, dst):
                dst.write(src.read(chunk))
                with open(source, 'r+b') as writer:
                    writer.truncate(length)
                original(src, dst)
                assert dst.tell() == length == os.fstat(src.fileno()).st_size

            with patch.object(os, 'replace', locked), patch.object(shutil, 'copyfileobj', resize):
                try:
                    swap(str(source), str(target))
                    raise AssertionError('複製期間來源長度改變，不可交付')
                except PermissionError as err:
                    assert '沒有抄完' in str(err) and str(source) in str(err)
            assert target.read_bytes() == b'previous' and source.stat().st_size == length
            assert set(Path(root).iterdir()) == {source, target}


# FR-32：在交付前、後與失敗時，把別人的檔放進原路徑。回傳 None，誤刪或誤交付即失敗。
def _check_ownership():
    from unittest.mock import patch
    from pathlib import Path

    # 同一套驗證涵蓋排他新建、先備份再改寫、連結和佔位；回傳 None。
    def run(kind, when, held):
        with tempfile.TemporaryDirectory() as root, contextlib.ExitStack() as stack:
            target = os.path.join(root, 'out')
            temp = None
            before = dict(_left)

            # 把原來的檔移走，必要時另放外來檔並持續開著，回傳 None。
            def intrude(path):
                nonlocal temp
                assert temp is None
                temp = path
                if os.path.exists(path):
                    os.rename(path, path + '.moved')
                if when != '移走':
                    with open(path, 'xb') as outsider:
                        outsider.write(b'other')
                    if held:
                        stack.enter_context(open(path, 'rb'))

            if kind == '佔位':
                with only_me(target):
                    intrude(target + '.lock')
            elif kind == '連結':
                path = target + '.tmp'
                Path(path).write_bytes(b'new')
                link = os.link

                # 實際建立硬連結，然後換掉暫存路徑的檔案，回傳 None。
                def linked(src, dst):
                    link(src, dst)
                    intrude(src)

                with patch.object(os, 'link', linked), patch.object(os, 'name', 'posix'):
                    deliver(path, target)
                assert Path(target).read_bytes() == b'new'
            else:
                rewrite = kind == '改寫'
                if rewrite:
                    Path(target).write_bytes(b'old')
                op = 'replace' if rewrite else ('rename' if os.name == 'nt' else 'link')
                commit = getattr(os, op)
                mkstemp, fdopen = tempfile.mkstemp, os.fdopen
                pending = {}

                # 記住待驗輸出的控制代碼，略過改寫前的獨立備份，回傳原始開檔結果。
                def created(*args, **kw):
                    fd, path = mkstemp(*args, **kw)
                    if kw.get('prefix') == 'out.':
                        pending[fd] = path
                    return fd, path

                # 寫入期間失敗，或完成寫入還沒交付就被換掉；交出原本的檔案物件。
                @contextlib.contextmanager
                def opened(fd, *args, **kw):
                    path = pending.pop(fd, None)
                    try:
                        with fdopen(fd, *args, **kw) as writer:
                            yield writer
                    finally:
                        if path and when in ('交付前', '移走', '寫入失敗'):
                            intrude(path)

                # 交付失敗或成功後才替換暫存路徑，回傳 None。
                def move(src, dst):
                    if dst == target and when == '交付失敗':
                        intrude(src)
                        raise OSError('交付失敗')
                    commit(src, dst)
                    if dst == target and when == '成功':
                        intrude(src)

                with patch.object(tempfile, 'mkstemp', created), patch.object(os, 'fdopen', opened), patch.object(os, op, move):
                    try:
                        with (rewriting(target) if rewrite else new_file(target)) as value:
                            writer = value[0] if rewrite else value
                            writer.write('new')
                            if when == '寫入失敗':
                                raise OSError('寫入失敗')
                    except OSError as err:
                        assert when != '成功'
                        if when.endswith('失敗'):
                            assert str(err) == when
                        else:
                            assert '已經不是' in str(err)
                    else:
                        assert when == '成功'
                if rewrite:
                    assert Path(value[1]).read_bytes() == b'old'
                if when == '成功' or rewrite:
                    assert Path(target).read_bytes() == (b'new' if when == '成功' else b'old')
                else:
                    assert not os.path.exists(target)
            assert temp and _left == before
            if when == '移走':
                assert not os.path.exists(temp)
            else:
                assert Path(temp).read_bytes() == b'other'

    for kind in ('新檔', '改寫', '佔位', '連結'):
        if kind != '連結':
            run(kind, '移走', False)
        for held in (False, True):
            run(kind, '成功', held)
            if kind in ('新檔', '改寫'):
                for when in ('交付前', '交付失敗', '寫入失敗'):
                    run(kind, when, held)


# 自己檢查；回傳 None（錯了丟 AssertionError）
def selftest():
    from multiprocessing import Pool
    _check_lengths()
    _check_ownership()
    with tempfile.TemporaryDirectory() as root:
        a, b = new_run('walk-v1', root), new_run('walk-v1', root)       # 同一秒開兩輪：兩個不同的新資料夾
        assert a != b and os.path.isdir(a) and os.path.isdir(b) and os.path.dirname(a) == root
        assert os.path.basename(a).startswith('walk-v1-') and os.listdir(a) == []
        try:
            new_run('別的', root)
            raise AssertionError('不認得的種類要擋')
        except ValueError:
            pass
        done = finish(a, saved=True)
        record = json.load(open(done, encoding='utf-8'))
        assert record['saved'] is True and record['argv'] == sys.argv and os.listdir(a) == ['run.json']
        assert 0 <= time.time() - time.mktime(time.strptime(record['finished'], '%Y-%m-%d %H:%M:%S')) < 60, '之後要查得到是什麼時候、用什麼參數練的'
        try:
            finish(a, saved=False)
            raise AssertionError('一輪只能寫一次 run.json')
        except FileExistsError:
            pass
        assert json.load(open(done, encoding='utf-8'))['saved'] is True and os.listdir(a) == ['run.json']
        try:
            finish(b, bad={1})                                          # 存不成 JSON 的內容：不留下半個 run.json
            raise AssertionError('寫不出來要報錯')
        except TypeError:
            assert os.listdir(b) == []

        old = os.path.join(root, 'old.json')
        with open(old, 'w', encoding='utf-8') as f:
            f.write('舊的')
        try:
            fresh(old)
            raise AssertionError('已經有的檔要擋')
        except SystemExit as e:
            assert '不覆蓋' in str(e)
        assert fresh(os.path.join(root, 'new.json')).endswith('new.json')

        # 改寫：改之前的那份留著；改到一半別的程序想改同一個檔會被擋下、什麼都不動；同一秒改兩次，兩份備份都在；中途出錯原檔不變
        with rewriting(old) as (f, first):
            assert open(old, encoding='utf-8').read() == '舊的'       # 佔位之後讀到的原檔
            f.write('新的')
            (tmp,) = [n for n in os.listdir(root) if n.endswith('.tmp')]
            assert tmp.startswith('old.json.')                        # 新內容先寫在原檔旁邊的暫存檔，最後才換得上去
            try:
                with rewriting(old):
                    raise AssertionError('有人在改的時候不能再進來')
            except SystemExit as e:
                assert '.lock' in str(e)
            assert open(old, encoding='utf-8').read() == '舊的' and open(first, encoding='utf-8').read() == '舊的'
        assert open(old, encoding='utf-8').read() == '新的' and open(first, encoding='utf-8').read() == '舊的'
        with rewriting(old) as (f, second):
            f.write('更新的')
        assert second != first and open(first, encoding='utf-8').read() == '舊的' and open(second, encoding='utf-8').read() == '新的'
        try:
            with rewriting(old) as (f, third):
                f.write('寫到一半')
                raise KeyboardInterrupt
        except KeyboardInterrupt:
            assert open(old, encoding='utf-8').read() == '更新的' and open(third, encoding='utf-8').read() == '更新的'
        real_close = os.close

        def interrupted(fd):  # 剛佔到位、還沒留備份就被按掉
            real_close(fd)
            raise KeyboardInterrupt
        os.close = interrupted
        try:
            with rewriting(old):
                raise AssertionError('不該進得來')
        except KeyboardInterrupt:
            assert open(old, encoding='utf-8').read() == '更新的'
        finally:
            os.close = real_close

        def taken(*a, **k):  # 同一秒能用的名字全被佔走了：報錯，不寫進別輪的資料夾，也不在沒留備份的情況下改檔
            raise FileExistsError
        real_names, os.mkdir, os.rename, os.link = (os.mkdir, os.rename, os.link), taken, taken, taken
        try:
            for call in (lambda: new_run('walk-v1', root), lambda: rewriting(old).__enter__()):
                try:
                    call()
                    raise AssertionError('沒有名字可用要報錯')
                except RuntimeError:
                    assert open(old, encoding='utf-8').read() == '更新的'
        finally:
            os.mkdir, os.rename, os.link = real_names
        assert sorted(os.listdir(root)) == sorted([os.path.basename(p) for p in (a, b, old, first, second, third)]), '不能留下 .lock 或暫存檔'
        assert sha256(old) == hashlib.sha256('更新的'.encode('utf-8')).hexdigest()
        # 影片讀完了沒：timed 旁邊的 .info.json 寫 100 秒，plain 沒有。每一種：影片、讀到幾幀、檔頭每秒幾幀、檔頭總共幾幀、時間最多差幾秒、停下來的原因（空的＝讀完了）
        plain, timed = os.path.join(root, 'plain.webm'), os.path.join(root, 'timed.mp4')
        with open(os.path.join(root, 'timed.info.json'), 'w', encoding='utf-8') as f:
            json.dump({'title': '片名 €', 'duration': 100}, f, ensure_ascii=False)
        long, short = os.path.join(root, 'long.webm'), os.path.join(root, 'short.webm')  # 整部 600 秒、2 秒
        for name, seconds in (('long', 600), ('short', 2)):
            with open(os.path.join(root, name + '.info.json'), 'w', encoding='utf-8') as f:
                json.dump({'duration': seconds}, f)
        assert duration(plain) is None and duration(timed) == 100.0
        inf = float('inf')
        for video, frames, fps, total, off, why in (
                (timed, 3000, 30, 3000, 0.2, ''), (timed, 2940, 30, 3000, TIME_SLACK, ''), (timed, 2939, 30, 3000, 0, '只讀到'),   # 剛好少 2 秒、時間剛好差到門檻還算
                (timed, 1500, 30, 3000, 0, '只讀到'), (timed, 1500, 30, 1500, 0, '只讀到'),                                  # 讀一半；檔頭跟著少報（下載到一半）
                (timed, 3000, 30, 0, 0, ''), (timed, 3000, 30, -1, 0, ''), (timed, 3000, 30, 4000, 0, ''), (timed, 1500, 30, 0, 0, '只讀到'),  # 檔頭沒寫或多報：照長度
                (timed, 1500, 15, 3000, 50, '對不上'), (timed, 3000, 60, 3000, 50, '對不上'), (timed, 3000, 30, 3000, TIME_SLACK + 0.01, '對不上'), (timed, 3000, 30, 3000, inf, '對不上'),
                (timed, 0, 30, 3000, 0, '一幀都讀不到'), (timed, 3000, 0, 3000, 0, '一幀都讀不到'), (plain, 0, 0, 0, 0, '一幀都讀不到'), (plain, 3000, 0, 3000, 0, '一幀都讀不到'),
                (plain, 3000, 30, 3000, 0, ''), (plain, 2940, 30, 3000, 0, ''), (plain, 2939, 30, 3000, 0, '只讀到'), (plain, 3000, 30, 4000, 0, '只讀到'),
                (long, 17940, 30, 18000, 0, ''), (long, 17939, 30, 18000, 0, '只讀到'),                                       # 長的照 2 秒：598 秒還算
                (short, 60, 30, 60, 0, ''), (short, 59, 30, 60, 0, ''), (short, 58, 30, 60, 0, '只讀到'), (short, 1, 30, 60, 0, '只讀到'),
                (plain, 59, 30, 60, 0, ''), (plain, 58, 30, 60, 0, '只讀到'), (plain, 1, 30, 60, 0, '只讀到'),
                (plain, 5, 30, 0, 0, '沒辦法確認'), (plain, 3000, 30, -1, 0, '沒辦法確認'),
                (plain, 1500, 30, 3000, 0, '只讀到'), (plain, 3000, 30, 3000, TIME_SLACK, ''), (plain, 3000, 30, 3000, TIME_SLACK + 0.01, '對不上'), (plain, 3000, 30, 3000, inf, '對不上'),
                (plain, 1500, 30, 1500, 0, '')):                                                                    # 沒有長度、檔頭又跟著少報：分不出來，照樣算讀完（已知限制）
            try:
                whole(video, frames, fps, total, off)
                assert not why, (video, frames, fps, total, off)
            except SystemExit as e:
                assert why and why in str(e) and '沒有存檔' in str(e), (video, frames, fps, total, off, str(e))

        class Clock:  # 假的影片：影片自己的時間（毫秒）
            def __init__(self, ms):
                self.ms = ms

            def get(self, prop):
                assert prop == 0
                return self.ms
        assert time_gap(Clock(5000), 5.2) < 0.21 and time_gap(Clock(0), 0) == 0 and time_gap(Clock(0), 60) == 60 and time_gap(Clock(float('nan')), 0) == inf
        for text in ('{broken', '[]', '{}', '{"duration": null}', '{"duration": 0}', '{"duration": "很長"}'):  # 讀不懂、沒有長度：都當成沒有
            with open(os.path.join(root, 'odd.info.json'), 'w', encoding='utf-8') as f:
                f.write(text)
            assert duration(os.path.join(root, 'odd.webm')) is None, text

        class Cap:  # 假的影片：這一幀解不解得出來
            def __init__(self, ok):
                self.ok = ok

            def retrieve(self):
                return (True, '一幀') if self.ok else (False, None)
        assert retrieve(Cap(True), plain) == '一幀'
        try:
            retrieve(Cap(False), plain)
            raise AssertionError('解不出來的幀要擋')
        except SystemExit as e:
            assert '沒有存檔' in str(e)

        # 寫新檔：寫到一半出錯不留下任何檔；已經有的不蓋；寫的途中別的程序先寫好了也不蓋
        out = os.path.join(root, 'out', 'a.csv')
        os.makedirs(os.path.dirname(out))
        try:
            with new_file(out) as f:
                f.write('半份')
                raise KeyboardInterrupt
        except KeyboardInterrupt:
            assert os.listdir(os.path.dirname(out)) == []
        with new_file(out, newline='') as f:
            f.write('a,b\r\n')
            (tmp,) = os.listdir(os.path.dirname(out))                      # 還沒寫完：旁邊只有這個程序專用的暫存檔，正式的檔還沒出現
            assert tmp.startswith('a.csv.') and tmp.endswith('.tmp')
        assert open(out, 'rb').read() == b'a,b\r\n' and os.listdir(os.path.dirname(out)) == ['a.csv']
        try:
            with new_file(out) as f:
                f.write('後到的')
            raise AssertionError('已經有的檔不能蓋')
        except FileExistsError:
            pass
        other = out + '2'
        try:
            with new_file(other) as f:
                f.write('後到的')
                with open(other, 'w', encoding='utf-8') as g:  # 這個程序還在寫，別的程序先把正式的檔寫好了
                    g.write('別人先寫好了')
            raise AssertionError('別人先寫好的檔不能蓋')
        except FileExistsError:
            pass
        assert open(out, 'rb').read() == b'a,b\r\n' and open(other, encoding='utf-8').read() == '別人先寫好了'
        system, os.name = os.name, 'posix'                                 # 不是 Windows 的那條路（改名會直接蓋掉）：一樣寫得出新檔、不蓋已經有的
        try:
            with new_file(out + '3') as f:
                f.write('先到的')
            with contextlib.suppress(FileExistsError), new_file(out + '3') as f:
                f.write('後到的')
        finally:
            os.name = system
        assert open(out + '3', encoding='utf-8').read() == '先到的'
        assert sorted(os.listdir(os.path.dirname(out))) == ['a.csv', 'a.csv2', 'a.csv3']
        with new_file(os.path.join(root, 'b.bin'), binary=True) as f:
            f.write(b'\x00\x01')
        with new_file(os.path.join(root, 'c.txt')) as f:
            f.write('汀晚 €')
        assert open(os.path.join(root, 'b.bin'), 'rb').read() == b'\x00\x01' and open(os.path.join(root, 'c.txt'), 'rb').read() == '汀晚 €'.encode('utf-8')

        # 主掃描的時間：每一列都在它該在的那一秒（差到門檻還算）；別的每秒幾列、中間少了幾列、從半路開始、不是數字都停
        for good in ([], [0.0], [0.0, 0.2, 0.43, 0.6], [0.0, 0.2, 0.4 + TIME_SLACK]):
            evenly('v.csv', good, 5)
        for wrong in ([0.0, 0.5, 1.0], [0.0, 0.2, 0.4, 1.2], [0.6, 0.8], [0.0, float('nan')], [0.0, 0.2, 0.4 + TIME_SLACK + 0.01]):
            try:
                evenly('v.csv', wrong, 5)
                raise AssertionError(wrong)
            except SystemExit as e:
                assert 'v.csv' in str(e) and '沒有存檔' in str(e)

        # 訓練途中換上更好的一版（swap）：只用整個檔改名，不直接往已經有的檔裡寫。原本沒有、已經有了，都換成新的內容、回傳正式的檔名；
        # 正式的檔被別的程式開著（一般的開法，對方准別人寫也一樣）就存到備用檔名，正式的那個一個位元組都不動；
        # 暫存檔自己被開著改不了名，就抄一份出來換上去，被開著的那個留著
        out = os.path.join(root, 'swap', 'walk.pt')
        os.makedirs(os.path.dirname(out))
        spare = [os.path.join(root, 'swap', f'walk.spare{n}.pt') for n in range(1, SPARES + 1)]
        left = lambda: sorted(os.listdir(os.path.dirname(out)))  # noqa: E731
        read = lambda *paths: [open(p, 'rb').read() for p in paths]  # noqa: E731

        def fill(k):  # 第 k 版寫進暫存檔
            with open(out + '.tmp', 'wb') as f:
                f.write(b'%d' % k)

        def quiet(tmp=None):  # 換一次，不印字；回傳存在哪
            with contextlib.redirect_stdout(io.StringIO()):
                return swap(tmp or out + '.tmp', out)
        for k in (0, 1):
            fill(k)
            assert quiet() == out and read(out) == [b'%d' % k] and left() == ['walk.pt'], (k, left())
        fill(2)
        with open(out, 'rb'):
            assert quiet() == spare[0]
        assert read(out, spare[0]) == [b'1', b'2'] and left() == ['walk.pt', 'walk.spare1.pt'], left()
        fill(3)
        with open(out + '.tmp', 'rb'):
            assert quiet() == out
            assert read(out) == [b'3'] and left() == ['walk.pt', 'walk.pt.tmp'], ('正式的檔放開了：換回正式的檔名、備用的收掉；被開著的暫存檔留著', left())
            assert out + '.tmp' in _left, '直接叫 swap、沒給身分：它在動手之前自己問一次，刪不掉的暫存檔照樣記著'
        fill(4)
        assert quiet() == out and read(out) == [b'4'] and left() == ['walk.pt'], left()
        # 對方開檔時連寫都不准（只讓別人讀）：一樣存到備用檔名、講得出存在哪；備用的也被開著就再往下一個；
        # 每個檔名都被開著才往外丟，新的一版還在暫存檔裡；都放手之後下一版換回正式的檔名，備用的全部收掉
        if os.name == 'nt':
            free = [deny_write(out)]  # 正式的檔現在是第 4 版
            try:
                for k in (5, 6):
                    fill(k)
                    with contextlib.redirect_stdout(io.StringIO()) as said:
                        assert swap(out + '.tmp', out) == spare[0]
                    assert spare[0] in said.getvalue() and read(out, spare[0]) == [b'4', b'%d' % k] and left() == ['walk.pt', 'walk.spare1.pt'], (k, left())
                free.append(deny_write(spare[0]))
                fill(7)
                assert quiet() == spare[1]
                assert read(out, *spare[:2]) == [b'4', b'6', b'7'] and left() == ['walk.pt', 'walk.spare1.pt', 'walk.spare2.pt'], left()
                # 再開著七個，只剩第九個備用檔名：存得到那裡（備用檔名要有九個，少了這裡會存不進去）
                for path in spare[2:8]:
                    with open(path, 'wb'):
                        pass
                free += [deny_write(path) for path in spare[1:8]]
                fill(8)
                assert quiet() == spare[8]
                assert len(spare) == SPARES == 9 and os.path.basename(spare[8]) == 'walk.spare9.pt' and read(spare[8]) == [b'8']
                free.append(deny_write(spare[8]))
                fill(9)
                try:
                    swap(out + '.tmp', out)
                    raise AssertionError('每個檔名都被開著：要往外丟，不能當成存好了')
                except PermissionError as e:
                    assert '備用檔名都換不上去' in str(e) and out + '.tmp' in str(e), e
                assert read(out + '.tmp', out, *spare[:2], spare[8]) == [b'9', b'4', b'6', b'7', b'8'] and len(left()) == 9 + 2, ('抄出來的那一份不能留著', left())
            finally:  # 不管上面哪一步不對，開著的檔都要放手，不然暫存資料夾清不掉
                for done in free:
                    done()
            assert quiet() == out and read(out) == [b'9'] and left() == ['walk.pt'], left()

            # 暫存檔讀不出來：整個被獨占開著，或只有中間一段被鎖住（第十次審查：以前會先把目的檔清空再抄，抄到一半失敗，正式的檔和九個備用檔全變成半成品）。
            # 都要馬上往外丟、講得出是暫存檔的問題；正式的檔和已經有的備用檔一個位元組都不動，新的一版還在暫存檔裡，抄到一半的那份不留
            import msvcrt
            big = bytes(range(256)) * 8192  # 2 MiB
            with open(spare[0], 'wb') as f:
                f.write(b'older')
            for where in (0, len(big) // 2, len(big) - 1):
                with open(out + '.tmp', 'wb') as f:
                    f.write(big)
                with open(out + '.tmp', 'r+b') as lock:
                    lock.seek(where)
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    try:
                        swap(out + '.tmp', out)
                        raise AssertionError('暫存檔有一段讀不出來：不能當成存好了')
                    except PermissionError as e:
                        assert out + '.tmp' in str(e) and '讀不出來' in str(e) and '備用檔名' not in str(e), e
                    assert read(out, spare[0]) == [b'9', b'older'] and left() == ['walk.pt', 'walk.pt.tmp', 'walk.spare1.pt'], (where, left())
                    lock.seek(where)
                    msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
                assert read(out + '.tmp') == [big]
            held = deny_write(out + '.tmp', share=0)
            try:
                swap(out + '.tmp', out)
                raise AssertionError('暫存檔被獨占開著：不能當成存好了')
            except PermissionError as e:
                assert out + '.tmp' in str(e) and '讀不出來' in str(e) and '備用檔名' not in str(e), e
            finally:
                held()
            assert read(out, spare[0]) == [b'9', b'older'] and left() == ['walk.pt', 'walk.pt.tmp', 'walk.spare1.pt'], left()
            assert quiet() == out and read(out) == [big] and left() == ['walk.pt'], left()

            # 抄出來的那一份自己也被別的程式開著（第十一次審查）。grab：抄的那一下一結束，別的程式就開著那一份不放
            # （那一份這時候還被這邊開著寫，所以對方用的是准別人讀寫、不准改名刪除的開法）
            real_copy, grab = shutil.copyfileobj, []

            def grabbed(src, dst, *more):
                try:
                    return real_copy(src, dst, *more)
                finally:
                    dst.flush()
                    grab.extend(deny_write(os.path.join(root, 'swap', n), share=3) for n in left() if n.startswith('walk.pt.tmp.'))
            # ①暫存檔有一段讀不出來、抄到一半的那一份又被開著刪不掉：照樣往外丟；那一份先記著，放手之後下一次存的時候清掉（以前就一直留著）
            with open(out + '.tmp', 'wb') as f:
                f.write(big)
            shutil.copyfileobj = grabbed
            try:
                with open(out + '.tmp', 'r+b') as lock:
                    lock.seek(len(big) // 2)
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    try:
                        swap(out + '.tmp', out)
                        raise AssertionError('暫存檔有一段讀不出來：不能當成存好了')
                    except PermissionError as e:
                        assert out + '.tmp' in str(e) and '讀不出來' in str(e), e
                    finally:
                        shutil.copyfileobj = real_copy
                half = [n for n in left() if n not in ('walk.pt', 'walk.pt.tmp')]
                assert len(half) == 1 and read(out) == [big] and os.path.join(root, 'swap', half[0]) in _left, left()
            finally:
                shutil.copyfileobj = real_copy
                for done in grab:
                    done()
            os.remove(out + '.tmp')
            assert keep_best(out, lambda tmp: open(tmp, 'wb').close()) == out and left() == ['walk.pt'], ('抄到一半的那一份要清掉', left())

            # 新的一版還在暫存檔裡，正式的檔不動、沒有多出備用檔；那一份先記著，放手之後清掉
            with open(out, 'wb') as f:
                f.write(b'kept')
            fill(30)
            grab.clear()
            shutil.copyfileobj = grabbed
            try:
                with open(out + '.tmp', 'rb'):
                    try:
                        swap(out + '.tmp', out)
                        raise AssertionError('換不上去：不能當成存好了')
                    except PermissionError as e:
                        assert '換不上去' in str(e) and '都被別的程式開著' not in str(e) and out + '.tmp' in str(e), e
                    finally:
                        shutil.copyfileobj = real_copy
                extra = [n for n in left() if n not in ('walk.pt', 'walk.pt.tmp')]
                assert len(extra) == 1 and extra[0].endswith('.tmp') and read(out, out + '.tmp') == [b'kept', b'30'], left()
            finally:
                shutil.copyfileobj = real_copy
                for done in grab:
                    done()
            os.remove(out + '.tmp')
            assert keep_best(out, lambda tmp: open(tmp, 'wb').close()) == out and left() == ['walk.pt'], ('換不上去的那一份要清掉', left())
            # ③抄的那一下沒有出錯，抄出來的那一份卻跟來源不一樣大（來源在抄的時候被別的程式改了）：不能拿去交付；那一份收掉，正式的檔不動
            fill(31)
            shutil.copyfileobj = lambda src, dst, *more: dst.write(src.read(1))
            try:
                with open(out + '.tmp', 'rb'):
                    try:
                        swap(out + '.tmp', out)
                        raise AssertionError('沒有抄完：不能當成存好了')
                    except PermissionError as e:
                        assert '沒有抄完' in str(e) and out + '.tmp' in str(e), e
            finally:
                shutil.copyfileobj = real_copy
            assert read(out, out + '.tmp') == [b'', b'31'] and left() == ['walk.pt', 'walk.pt.tmp'], left()
            os.remove(out + '.tmp')

        # 檔案系統不給檔案編號的時候分不出是不是自己的檔：身分當成問不到，暫存檔寧可留著（_drop 不動它）
        real_stat = os.stat
        no_id = lambda path, **k: type('S', (), dict(st_dev=1, st_ino=0, st_size=1, st_mtime_ns=1))()  # noqa: E731
        os.stat = no_id
        try:
            assert _identity(out) is None
            _drop(out, (1, 0, 1, 1))
        finally:
            os.stat = real_stat
        assert os.path.exists(out) and out not in _left and _identity(out)[1], '分不出是不是自己的檔就不能刪'
        # 每次存都用新的暫存檔（keep_best）：寫到一半出錯，半成品不留、前一版還在；上一次的暫存檔被別的程式一直開著（刪不掉、也寫不進去），
        # 之後連存幾次都要成功，放手之後順手清掉——但只清還是當初那個檔的：同一個路徑後來被放了別的檔，不能刪
        def version(k, then=None):  # 把第 k 版寫進暫存檔；then(暫存檔) 在寫好之後、換上去之前做
            def write(tmp):
                with open(tmp, 'wb') as f:
                    f.write(b'%d' % k)
                if then:
                    then(tmp)
            return write

        def stop(tmp):
            raise KeyboardInterrupt
        assert keep_best(out, version(10)) == out and read(out) == [b'10'] and left() == ['walk.pt']
        try:
            keep_best(out, version(11, stop))
            raise AssertionError('寫到一半被按掉要往外丟')
        except KeyboardInterrupt:
            pass
        assert read(out) == [b'10'] and left() == ['walk.pt'], left()
        os.stat = no_id  # 不給檔案編號的檔案系統上核對不了是不是自己的檔：照舊存得成，不能因為核對不了就不存
        try:
            assert keep_best(out, version(9)) == out
        finally:
            os.stat = real_stat
        assert read(out) == [b'9'] and left() == ['walk.pt'], left()
        if os.name == 'nt':
            held = []
            hold = lambda tmp: held.append((tmp, deny_write(tmp)))  # noqa: E731  寫好之後、換上去之前就被別的程式開著
            try:
                assert keep_best(out, version(12, hold)) == out and read(out) == [b'12']
                stuck = sorted(['walk.pt', os.path.basename(held[0][0])])
                assert left() == stuck and stuck[1].endswith('.tmp') and stuck[1] != 'walk.pt.tmp', left()
                for k in (13, 14):  # 那個暫存檔還被開著：之後每一次照樣存得成，不會多留別的檔
                    assert keep_best(out, version(k)) == out and read(out) == [b'%d' % k] and left() == stuck, (k, left())
            finally:
                for _, done in held:
                    done()
            assert keep_best(out, version(15)) == out and read(out) == [b'15'] and left() == ['walk.pt'], left()
            # 放手之後，那個路徑被換成別的檔（不是這個程序當初建的那個）：下一次存不能把它刪掉
            held = []
            try:
                assert keep_best(out, version(16, hold)) == out
            finally:
                for _, done in held:
                    done()
            other = os.path.join(root, 'swap', 'someone-else')
            with open(other, 'wb') as f:
                f.write(b'not mine')
            os.replace(other, held[0][0])
            assert keep_best(out, version(17)) == out and read(out, held[0][0]) == [b'17', b'not mine'], '同一個路徑上已經不是當初那個檔：不能刪'
            assert keep_best(out, version(18)) == out and read(held[0][0]) == [b'not mine'] and held[0][0] not in _left
            os.remove(held[0][0])
            # 寫到一半被按掉，半成品剛好又被開著刪不掉：先留著，放手之後下一次存清掉
            held = []
            try:
                try:
                    keep_best(out, version(19, lambda tmp: (hold(tmp), stop(tmp))))
                    raise AssertionError('寫到一半被按掉要往外丟')
                except KeyboardInterrupt:
                    pass
                assert read(out) == [b'18'] and left() == sorted(['walk.pt', os.path.basename(held[0][0])]), left()
            finally:
                for _, done in held:
                    done()
            assert keep_best(out, version(20)) == out and read(out) == [b'20'] and left() == ['walk.pt'], left()
            # 換不上去、還放著新的一版的暫存檔（每個檔名都被開著）不能被之後的存檔清掉
            free = [deny_write(out)]
            try:
                for path in spare:
                    with open(path, 'wb'):
                        pass
                free += [deny_write(path) for path in spare]
                made = []
                try:
                    keep_best(out, version(21, made.append))
                    raise AssertionError('每個檔名都被開著：要往外丟')
                except PermissionError:
                    pass
                assert read(made[0]) == [b'21'] and made[0] not in _left, '新的一版還在那個暫存檔裡，而且不在待清的名單上'
            finally:
                for done in free:
                    done()
            assert keep_best(out, version(22)) == out and read(out, made[0]) == [b'22', b'21'], '之後存別的版本，不會把它清掉'
            os.remove(made[0])
            # 暫存檔一寫好就被別的程式獨占開著（改不了名、也讀不出來）：往外丟，講的是那個暫存檔；前一版不動，
            # 新的一版還在那個暫存檔裡、不在待清的名單上，之後存別的版本也不會把它清掉
            held = []
            try:
                try:
                    keep_best(out, version(23, lambda tmp: held.append((tmp, deny_write(tmp, share=0)))))
                    raise AssertionError('暫存檔讀不出來：不能當成存好了')
                except PermissionError as e:
                    assert held[0][0] in str(e) and '讀不出來' in str(e) and '備用檔名' not in str(e), e
            finally:
                for _, done in held:
                    done()
            assert read(out, held[0][0]) == [b'22', b'23'] and held[0][0] not in _left and left() == sorted(['walk.pt', os.path.basename(held[0][0])]), left()
            assert keep_best(out, version(24)) == out and read(out, held[0][0]) == [b'24', b'23'], '之後存別的版本，不會把它清掉'
            os.remove(held[0][0])
            assert left() == ['walk.pt'], left()

            # 這一版剛換上去的那一瞬間，別的程式剛好把它的檔放進原本的暫存路徑（第十一次審查：以前換上去之後不核對就清，那個檔會被立刻刪掉，
            # 或被當成自己的記下來、下一次存的時候刪掉）。交付的方式兩種（暫存檔直接改名｜暫存檔被開著，抄一份出來改名）
            # × 插進來的時間點兩種（改名一成功的那一刻｜印出存在哪的那一刻）× 那個外來的檔開著或關著：它都不能被動到，之後再存一次也不能刪它
            real_replace, foreign = os.replace, os.path.join(root, 'swap', 'someone-else')
            for via_copy, at_print, kept_open in ((v, a, k) for v in (False, True) for a in (False, True) for k in (False, True)):
                made, grip, free, todo = [], [], [deny_write(out)], []  # 正式的檔被開著：這一版會存到備用檔名，swap 會印一行

                def intrude():
                    for done in grip:  # 抄一份的那一種：開著暫存檔的程式放手，換別的檔進來
                        done()
                    with open(foreign, 'wb') as f:
                        f.write(b'not mine')
                    real_replace(foreign, made[0])
                    if kept_open:
                        free.append(deny_write(made[0]))

                def write(tmp):
                    with open(tmp, 'wb') as f:
                        f.write(b'25')
                    made.append(tmp)
                    if via_copy:
                        grip.append(deny_write(tmp))
                    todo.append(intrude)

                def replace(src, dst):
                    real_replace(src, dst)
                    if not at_print and todo:
                        todo.pop()()

                class Said(io.StringIO):
                    def write(self, text):
                        if at_print and todo:
                            todo.pop()()
                        return super().write(text)
                case = (via_copy, at_print, kept_open)
                os.replace = replace
                try:
                    with contextlib.redirect_stdout(Said()):
                        got = keep_best(out, write)
                    os.replace = real_replace
                    assert not todo and got == spare[0] and os.path.exists(made[0]), (case, '別人放進原本暫存路徑的檔被刪掉了', left())
                    assert read(got, made[0]) == [b'25', b'not mine'], (case, left())
                    with contextlib.redirect_stdout(io.StringIO()):
                        assert keep_best(out, version(26)) == spare[0], case  # 再存一次：外來的檔還在、沒被動到，也不在待清的名單上
                    assert os.path.exists(made[0]) and made[0] not in _left, (case, '別人的檔不能被當成自己的記下來、之後刪掉', left())
                    assert read(spare[0], made[0]) == [b'26', b'not mine'], (case, left())
                finally:
                    os.replace = real_replace
                    for done in free:
                        done()
                os.remove(made[0])
                assert keep_best(out, version(27)) == out and read(out) == [b'27'] and left() == ['walk.pt'], (case, left())

            # 清暫存檔的那一下（刪不掉）路徑上剛好換成了別人的檔：記下來的只能是剛核對過、自己那個檔的身分，之後不能把別人的檔刪掉
            real_remove, made, grip = os.remove, [], []

            def write(tmp):
                with open(tmp, 'wb') as f:
                    f.write(b'28')
                made.append(tmp)
                grip.append(deny_write(tmp))  # 暫存檔被開著：會抄一份出來換上去，再來清它

            def remove(path):
                if made and path == made[0] and grip:
                    grip.pop()()
                    with open(foreign, 'wb') as f:
                        f.write(b'not mine')
                    real_replace(foreign, path)
                    raise PermissionError(13, '被別的程式開著')
                return real_remove(path)
            os.remove = remove
            try:
                assert keep_best(out, write) == out and read(out) == [b'28'], left()
            finally:
                os.remove = real_remove
                for done in grip:
                    done()
            assert read(made[0]) == [b'not mine'], left()
            assert keep_best(out, version(29)) == out and os.path.exists(made[0]) and made[0] not in _left, ('別人的檔不能被當成自己的記下來、之後刪掉', left())
            assert read(out, made[0]) == [b'29', b'not mine'], left()
            os.remove(made[0])
            assert left() == ['walk.pt'], left()

            # 寫好之後、換上去之前，暫存路徑上已經不是自己開的那個檔（別的程式把它的檔換進來了）：不能把別人的檔當成這一版搬去正式的檔名，
            # 也不能刪它、記它；往外丟，已經存好的不動
            for kept_open in (False, True):
                made, free = [], []

                def write(tmp):
                    with open(tmp, 'wb') as f:
                        f.write(b'31')
                    made.append(tmp)
                    with open(foreign, 'wb') as f:
                        f.write(b'not mine')
                    real_replace(foreign, tmp)
                    if kept_open:
                        free.append(deny_write(tmp))
                try:
                    keep_best(out, write)
                    raise AssertionError('暫存路徑上已經是別人的檔：不能當成存好了')
                except OSError as e:
                    assert not isinstance(e, PermissionError) and made[0] in str(e) and '不是這個程序開的' in str(e), e
                finally:
                    for done in free:
                        done()
                assert read(out, made[0]) == [b'29', b'not mine'] and made[0] not in _left, (kept_open, left())
                assert left() == sorted(['walk.pt', os.path.basename(made[0])]), (kept_open, left())
                assert keep_best(out, version(29)) == out and read(made[0]) == [b'not mine'], (kept_open, '之後再存也不能動它')
                os.remove(made[0])
            try:  # 暫存檔被拿走了（不見了）也一樣：沒有東西可以交付
                keep_best(out, os.remove)
                raise AssertionError('暫存檔不見了：不能當成存好了')
            except OSError as e:
                assert not isinstance(e, PermissionError) and '不是這個程序開的' in str(e), e
            assert read(out) == [b'29'] and left() == ['walk.pt'], left()

            # 第十二次審查：改名失敗再試下一個檔名、要抄一份、抄完再改名——這幾步之間，路徑上的檔被別的程式換成它的（或拿走）。

            # 也不能刪它、記它；正式的檔不動，沒有多出備用檔。被換掉的是暫存檔自己，訊息就不能說新的一版還在哪（已經不在了）；
            # 被換掉的是抄出來的那一份，新的一版還在暫存檔，訊息要講
            import builtins
            g, real_identity, real_open = globals(), _identity, builtins.open

            # 存第 40 版，中間照 when(哪一種時刻, 是不是暫存檔, 那個檔第幾次改名) 挑一個時刻，別的程式把它的檔（一樣大）換進那個路徑（take：把那個檔拿走）。
            # 時刻：stuck 一次改名失敗之後｜ask 問身分之前｜open 開來讀之前｜copied 剛抄完（抄出來的那一份還被這邊開著）。那個檔還被開著、換不進去就下一個時刻再試。
            # 回傳 (丟出來的錯誤, 暫存檔, 被換掉的路徑, 因為檔還開著而換不進去幾次)
            def tamper(when, hold_out=False, hold_tmp=False, hold_spares=False, kept_open=False, take=False):
                made, grip, free, tries, hit, blocked = [], [], [], {}, [], [0]

                def write(tmp):
                    with real_open(tmp, 'wb') as f:
                        f.write(b'40')
                    made.append(tmp)
                    if hold_tmp:
                        grip.append(deny_write(tmp))

                def event(kind, path, n=0):
                    if hit or not made or not when(kind, path == made[0], n):
                        return
                    if path == made[0]:
                        while grip:  # 開著暫存檔的程式放手了
                            grip.pop()()
                    try:
                        if take:
                            real_remove(path)
                        else:
                            with real_open(foreign, 'wb') as f:
                                f.write(b'xx')
                            real_replace(foreign, path)
                    except PermissionError:
                        blocked[0] += 1
                        return
                    hit.append(path)
                    if kept_open and not take:
                        free.append(deny_write(path))

                def replace(src, dst):
                    tries[src] = tries.get(src, 0) + 1
                    try:
                        real_replace(src, dst)
                    except PermissionError:
                        event('stuck', src, tries[src])
                        raise

                def ask(path):
                    event('ask', path)
                    return real_identity(path)

                def opened(file, mode='r', *more, **kw):
                    if mode == 'rb':
                        event('open', file)
                    return real_open(file, mode, *more, **kw)

                def copied(src, dst, *more):
                    got = real_copy(src, dst, *more)
                    for x in left():
                        if x.startswith(os.path.basename(made[0]) + '.'):
                            event('copied', os.path.join(os.path.dirname(out), x))
                    return got
                if hold_out:
                    free.append(deny_write(out))
                if hold_spares:
                    for path in spare:
                        with real_open(path, 'wb'):
                            pass
                    free.extend(deny_write(path) for path in spare)
                os.replace, g['_identity'], g['open'], shutil.copyfileobj = replace, ask, opened, copied
                err = None
                try:
                    with contextlib.redirect_stdout(io.StringIO()):
                        keep_best(out, write)
                except OSError as e:
                    err = e
                finally:
                    os.replace, g['_identity'], shutil.copyfileobj = real_replace, real_identity, real_copy
                    del g['open']
                    for done in grip + free:
                        done()
                return err, made[0], (hit or [None])[0], blocked[0]

            swapped = lambda err: isinstance(err, OSError) and not isinstance(err, PermissionError) and '不是這個程序開的' in str(err)  # noqa: E731
            here = lambda *paths: sorted(['walk.pt', *(os.path.basename(x) for x in paths)])  # noqa: E731

            def tidy(*kept):  # 之後再存一次：留下來的那幾個檔（別人的檔、還放著新一版的暫存檔）都還在、不在待清的名單上；然後清場
                assert keep_best(out, version(41)) == out and read(out) == [b'41'], left()
                assert all(os.path.exists(x) and x not in _left for x in kept) and left() == here(*kept), (kept, left())
                for x in kept:
                    os.remove(x)
                with open(out, 'wb') as f:
                    f.write(b'29')

            # ①正式的檔被開著：第一次改名失敗之後、試備用檔名之前，暫存檔被換掉 → 不能把別人的檔交付到備用檔名
            err, tmp, hit, _ = tamper(lambda kind, is_tmp, n: kind == 'stuck' and is_tmp and n == 1, hold_out=True)
            assert swapped(err) and '還在' not in str(err) and hit == tmp and read(out, tmp) == [b'29', b'xx'] and left() == here(tmp) and tmp not in _left, (err, left())
            tidy(tmp)
            # ②暫存檔被開著，十個檔名都換不上去；要抄一份的時候對方放手、換了別的檔進來（或把它拿走）→ 不能把別人的內容抄去交付
            for take in (False, True):
                err, tmp, hit, _ = tamper(lambda kind, is_tmp, n: kind == 'stuck' and is_tmp and n == SPARES + 1, hold_tmp=True, take=take)
                assert swapped(err) and '還在' not in str(err) and hit == tmp and read(out) == [b'29'] and left() == here(*[tmp] * (not take)) and tmp not in _left, (take, err, left())
                assert take or read(tmp) == [b'xx'], take
                tidy(*[tmp] * (not take))
            # ③核對過、開來讀的那一下才被換掉（抄到的是別人的內容）：抄完再核對一次來源，一樣停；抄出來的那一份收掉
            err, tmp, hit, _ = tamper(lambda kind, is_tmp, n: kind == 'open' and is_tmp, hold_tmp=True)
            assert swapped(err) and '還在' not in str(err) and hit == tmp and read(out, tmp) == [b'29', b'xx'] and left() == here(tmp) and tmp not in _left, (err, left())
            tidy(tmp)
            # ④抄出來的那一份被換掉（正式的檔沒有人開）：不能讓別人的檔變成正式的權重；它開著、關著都不能刪它、記它。
            # 那一份從開好到抄完都被這邊開著，別的程式換不進去（blocked：剛開好、剛抄完各試一次都不成）；關上之後、改名之前才換得進去，
            # 那時候照開檔時記下的身分核對，停下來。新的一版還完整地留在原本的暫存檔
            for kept_open in (False, True):
                err, tmp, hit, blocked = tamper(lambda kind, is_tmp, n: kind in ('ask', 'copied') and not is_tmp, hold_tmp=True, kept_open=kept_open)
                assert swapped(err) and str(err).endswith(f'新的一版還在 {tmp}') and blocked == 2 and hit and hit != tmp, (kept_open, err, blocked)
                assert read(out, tmp, hit) == [b'29', b'40', b'xx'] and left() == here(tmp, hit) and not {tmp, hit} & set(_left), (kept_open, left())
                tidy(tmp, hit)
            # ⑤正式的檔和暫存檔都被開著：抄出來的那一份第一次改名失敗之後、試備用檔名之前被換掉 → 不能把別人的檔交付到備用檔名
            err, tmp, hit, _ = tamper(lambda kind, is_tmp, n: kind == 'stuck' and not is_tmp and n == 1, hold_out=True, hold_tmp=True)
            assert swapped(err) and str(err).endswith(f'新的一版還在 {tmp}') and hit and hit != tmp, err
            assert read(out, tmp, hit) == [b'29', b'40', b'xx'] and left() == here(tmp, hit) and not {tmp, hit} & set(_left), left()
            tidy(tmp, hit)
            # ⑥十個檔名都被開著：抄出來的那一份十次都換不上去之後被換掉 → 照樣說換不上去，但不能把別人的檔刪掉或記下來
            for kept_open in (False, True):
                err, tmp, hit, _ = tamper(lambda kind, is_tmp, n: kind == 'stuck' and not is_tmp and n == SPARES + 1, hold_out=True, hold_tmp=True, hold_spares=True, kept_open=kept_open)
                assert isinstance(err, PermissionError) and '換不上去' in str(err) and tmp in str(err) and hit and hit != tmp, (kept_open, err)
                assert read(out, tmp, hit) == [b'29', b'40', b'xx'] and not {tmp, hit} & set(_left), (kept_open, left())
                tidy(tmp, hit)
            assert left() == ['walk.pt'], left()

        # 八個程序同時搶著寫同一個檔：只有一個寫成，內容是它完整的那一份，沒有殘留的暫存檔
        race = os.path.join(root, 'race', 'same.npz')
        os.makedirs(os.path.dirname(race))
        with Pool(8) as pool:
            won = pool.map(_race, [(race, str(k)) for k in range(8)])
        text = open(race, encoding='utf-8').read()
        assert won.count(True) == 1 and text == str(won.index(True)) * 200_000, won
        assert os.listdir(os.path.dirname(race)) == ['same.npz']
    print('selftest ok')


if __name__ == '__main__':
    if sys.argv[1:] == ['selftest']:
        selftest()
    else:
        print('用法：python safe_write.py selftest')
