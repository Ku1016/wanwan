# -*- coding: utf-8 -*-
"""聲紋資料庫：像人一樣，聽到誰講話就記住那個聲音，下次大概認得出是誰（SPEC FR-28，2026-11-16 開發需求→「按照人類的方式來建」）。

做法：Discord 已經告訴我們每一句是哪個帳號講的。每聽到一句夠長的話，就拿它的聲紋（CAM++ 向量）跟那個帳號底下記過的聲音比：
像（相似度 ≥ same）就當同一個人，把這次的聲音平均進去；不像就先記成一個新的聲音。
一個聲音要聽到 CONFIRM 次才算數（一兩次可能是雜音、別人插一句）。同一個帳號底下算數的聲音有兩個以上，就分成甲、乙…
主人可以幫每個聲音取名字（--name），取了之後標名字。沒有人需要特別錄音。

存在執行時資料夾（runtime，舊的是 ~/.xiaxi-bridge）的 voiceprints.json。聲紋是別人的生物特徵，存之前請先跟朋友說一聲。

用法：python voice/voices.py --list            看記了哪些聲音
      python voice/voices.py --name p3 安安    幫編號 p3 的聲音取名字（空字串是拿掉名字）
      python voice/voices.py --forget p3       忘掉編號 p3 的聲音
      python voice/voices.py --selftest
"""
import json
import os
import sys
import threading
import time

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # D:\wanwan（舊的是 D:\xiaxi）

BRIDGE = os.path.join(ROOT, "runtime") if os.path.isdir(os.path.join(ROOT, "runtime")) else os.path.join(os.path.expanduser("~"), ".xiaxi-bridge")
FILE = os.path.join(BRIDGE, "voiceprints.json")
SAME = 0.40
MIN_S = 2.0  # 比這短的話聲紋不準：不記、也不認
CONFIRM = 3  # 一個聲音聽到幾次才算數
KEEP_S = 24 * 3600  # 還沒算數的聲音留多久（太久沒再聽到就丟掉）
LETTERS = "甲乙丙丁戊己庚辛"


class VoiceBook:
    """記聲音、認聲音；回傳值都是一般的 dict／list，檔案讀寫都在這裡"""

    def __init__(self, path=FILE, same=SAME, now=time.time):
        self.path, self.same, self.now = path, same, now
        self.lock = threading.Lock()

    def load(self):
        """讀資料庫；回傳 [{id, account, accountName, name, embedding, count, seconds, at}]（沒有檔、壞掉回 []）"""
        try:
            with open(self.path, encoding="utf-8") as f:
                return list(json.load(f).get("voices", []))
        except Exception:
            return []

    def save(self, voices):
        """寫回資料庫（先寫暫存檔再換上去，寫到一半當掉不會留壞檔）；回傳 None"""
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"說明": "汀晚記得的聲音（voice/voices.py）。name 是主人取的名字，可以直接改；其他欄位不要動。", "voices": voices}, f, ensure_ascii=False)
        os.replace(tmp, self.path)

    @staticmethod
    def label(voice, mine):
        """這個聲音給她看的叫法：主人取了名字就用名字；同一個帳號有兩個以上算數的聲音就叫聲音甲、乙…；只有一個就不用標（回空字串）"""
        if voice.get("name"):
            return str(voice["name"])
        sure = [v for v in mine if v["count"] >= CONFIRM]
        if len(sure) >= 2 and voice in sure:
            return "聲音" + LETTERS[min(sure.index(voice), len(LETTERS) - 1)]
        return ""

    def hear(self, account, account_name, emb, seconds, key=""):
        """聽到某個帳號講的一句：記住、順便認；key 是這一句的記號（同一句先聽寫前半、再聽寫整句會來兩次，只算聽到一次）；
        回傳 {id, label, sim, sure}（label 可能是空字串），太短或沒有聲紋回 None"""
        if not account or emb is None or seconds < MIN_S:
            return None
        e = np.asarray(emb, np.float32).reshape(-1)
        e = e / (np.linalg.norm(e) + 1e-9)
        with self.lock:
            voices = self.load()
            t = self.now()
            voices = [v for v in voices if v["count"] >= CONFIRM or t - v.get("at", 0) < KEEP_S]
            mine = [v for v in voices if v.get("account") == account]
            best, sim = None, -1.0
            for v in mine:
                s = float(np.asarray(v["embedding"], np.float32) @ e)
                if s > sim:
                    best, sim = v, s
            if best is not None and sim >= self.same:
                n = min(best["count"], 50)
                c = np.asarray(best["embedding"], np.float32) * n + e
                best["embedding"] = [round(float(x), 5) for x in c / (np.linalg.norm(c) + 1e-9)]
                if not key or best.get("last") != key:
                    best["count"] += 1
                    best["seconds"] = round(best.get("seconds", 0) + seconds, 1)
            else:  # 沒聽過的聲音：先記一筆，聽到 CONFIRM 次才算數
                used = {v["id"] for v in voices}
                k = 1
                while f"p{k}" in used:
                    k += 1
                best, sim = {"id": f"p{k}", "account": account, "name": "", "embedding": [round(float(x), 5) for x in e], "count": 1, "seconds": round(seconds, 1)}, 1.0
                voices.append(best)
                mine.append(best)
            best["accountName"], best["at"], best["last"] = str(account_name or ""), t, str(key or "")
            self.save(voices)
            return {"id": best["id"], "label": self.label(best, mine), "sim": round(sim, 3), "sure": best["count"] >= CONFIRM}

    def rename(self, vid, name):
        """幫一個聲音取名字（空字串是拿掉）；回傳有沒有這個編號"""
        with self.lock:
            voices = self.load()
            hit = [v for v in voices if v["id"] == vid]
            for v in hit:
                v["name"] = str(name).strip()
            if hit:
                self.save(voices)
            return bool(hit)

    def forget(self, vid):
        """忘掉一個聲音；回傳有沒有這個編號"""
        with self.lock:
            voices = self.load()
            left = [v for v in voices if v["id"] != vid]
            if len(left) != len(voices):
                self.save(left)
            return len(left) != len(voices)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if "--selftest" in sys.argv:
        import tempfile
        rng = np.random.default_rng(0)
        person = lambda: rng.standard_normal(192)  # noqa: E731  一個人的聲音
        said = lambda p: p + 0.5 * rng.standard_normal(192)  # noqa: E731  同一個人這次講的（每次有點不一樣；跟自己像約 0.8、跟別人約 0）
        with tempfile.TemporaryDirectory() as d:
            clock = [1000.0]
            book = VoiceBook(os.path.join(d, "v.json"), now=lambda: clock[0])
            amy, bob, cat = person(), person(), person()
            assert book.hear("a1", "阿米", said(amy), 1.0) is None, "太短不記"
            assert book.hear("a1", "阿米", None, 5.0) is None
            r = [book.hear("a1", "阿米", said(amy), 3.0) for _ in range(3)]
            assert [x["id"] for x in r] == ["p1"] * 3 and [x["sure"] for x in r] == [False, False, True], r
            assert r[2]["label"] == "", "這個帳號只有一個聲音：不用標"
            assert [book.hear("k1", "小黑", said(cat), 3.0, key="同一句")["sure"] for _ in range(4)] == [False] * 4, "同一句來幾次都只算聽到一次"
            assert book.forget("p2")
            assert r[2]["sim"] > 0.6, r[2]
            # 同一個帳號出現第二個人：先記著，聽到三次才分成甲、乙
            x = book.hear("a1", "阿米", said(bob), 3.0)
            assert x["id"] == "p2" and not x["sure"] and x["label"] == ""
            assert book.hear("a1", "阿米", said(amy), 3.0)["label"] == "", "第二個聲音還沒算數，第一個照舊不標"
            book.hear("a1", "阿米", said(bob), 3.0)
            assert book.hear("a1", "阿米", said(bob), 3.0)["label"] == "聲音乙"
            assert book.hear("a1", "阿米", said(amy), 3.0)["label"] == "聲音甲"
            # 別的帳號各記各的（同一個人換帳號講，不會被當成那個帳號原本的人）
            assert book.hear("b1", "小白", said(cat), 3.0)["id"] == "p3"
            # 取名字之後標名字
            assert book.rename("p2", "安安") and not book.rename("p9", "沒這個人")
            assert book.hear("a1", "阿米", said(bob), 3.0)["label"] == "安安"
            # 只聽過一次的聲音，一天沒再聽到就丟掉；算數的留著
            clock[0] += KEEP_S + 1
            book.hear("a1", "阿米", said(amy), 3.0)
            assert [v["id"] for v in book.load()] == ["p1", "p2"], [v["id"] for v in book.load()]
            assert book.forget("p2") and [v["id"] for v in book.load()] == ["p1"]
        print("voices 自我檢查通過")
    elif "--name" in sys.argv:
        i = sys.argv.index("--name")
        vid, name = sys.argv[i + 1], (sys.argv[i + 2] if len(sys.argv) > i + 2 else "")
        print(f"{vid} 改叫「{name}」" if VoiceBook().rename(vid, name) else f"沒有編號 {vid} 的聲音")
    elif "--forget" in sys.argv:
        vid = sys.argv[sys.argv.index("--forget") + 1]
        print(f"忘掉 {vid} 了" if VoiceBook().forget(vid) else f"沒有編號 {vid} 的聲音")
    else:
        vs = VoiceBook().load()
        print(f"記了 {len(vs)} 個聲音（{FILE}）")
        for v in vs:
            mine = [x for x in vs if x.get("account") == v.get("account")]
            print(f"  {v['id']}｜帳號「{v.get('accountName', '')}」｜{VoiceBook.label(v, mine) or '（這個帳號只有這個聲音）'}｜聽到 {v['count']} 次、共 {v.get('seconds', 0)} 秒｜{'算數' if v['count'] >= CONFIRM else '還不算數'}")
