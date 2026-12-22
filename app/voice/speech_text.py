# -*- coding: utf-8 -*-
"""汀晚的字 → 念出來的字（SPEC FR-28，2026-11-14 開發需求）。

語音合成模型（GPT-SoVITS、CosyVoice）只認漢字和少數標點：她用空格斷句會被刪光、整句黏在一起；括號只刪括號、裡面的動作會被念出來；
日期與數字先轉為適合朗讀的形式。
"""
import re

from zhconv import convert as zh_convert

CJK = r"一-鿿"


def speech_text(text: str) -> str:
    """汀晚的訊息 → 念出來的字：去動作描寫、空格和停頓符號變逗號、日期時間轉念得出的說法、句尾斷行、轉簡體；回傳一句一行的字串"""
    t = str(text)
    t = re.sub(r"（[^（）]*）|\([^()]*\)|\*[^*\n]*\*", "", t)  # 動作描寫：（把腿收起來）、(笑)、*揮手*
    t = re.sub(r"[「」『』“”\"《》【】\[\]`#＃]", "", t)  # 引號、書名號：只是標記，不念
    t = re.sub(r"(?<!\d)(\d{1,2})[-/](\d{1,2})(?![\d:：])", lambda m: f"{int(m[1])}月{int(m[2])}号", t)
    t = re.sub(r"(?<!\d)(\d{1,2})[:：](\d{2})(?!\d)", lambda m: f"{int(m[1])}点{m[2] if m[2] != '00' else ''}", t)
    t = re.sub(rf"(?<=[{CJK}])[ 　\t]+(?=[{CJK}])", "，", t)  # 漢字之間的空格＝她的停頓
    t = re.sub(r"[ 　\t]+", "", t)
    t = re.sub(r"[—–]+|-{2,}|[：:；;、/｜|]", "，", t)  # 句中停頓
    t = re.sub(r"[～~]+", "～", t)
    t = re.sub(r"\n+", "\n", t)
    t = re.sub(r"([。！？!?…]+)(?!\n)", r"\1\n", t)  # 句尾斷行
    lines = []
    for line in t.split("\n"):
        line = re.sub(r"[，,]{2,}", "，", line).strip("，, ")
        if re.search(rf"[{CJK}A-Za-z0-9]", line):  # 只剩符號的行不要
            lines.append(line)
    return zh_convert("\n".join(lines), "zh-cn")


if __name__ == "__main__":
    # 自我檢查：她真的會寫的樣子
    cases = {
        "好 這句用講的 你聽聽看": "好，这句用讲的，你听听看",
        "（把腿收起來，抱著膝蓋）嗯，認了就好。\n\n剛才那句「太 AI 了」，是指我？": "嗯，认了就好。\n刚才那句太AI了，是指我？",
        "又 6 你詞窮了": "又6你词穷了",
        "我等一下——再說：好嗎": "我等一下，再说，好吗",
        "我 11-08 才開始的 11:30 再叫我": "我11月8号，才开始的11点30再叫我",
    }
    for src, want in cases.items():
        got = speech_text(src)
        assert got == want, f"{src!r} → {got!r}，應該是 {want!r}"
    print("speech_text 自我檢查通過")
