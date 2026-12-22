# -*- coding: utf-8 -*-
# 改寫自 luckui/dsh-singinglab。Copyright (c) 2026 luckui。MIT 授權全文見 docs/singinglab-license.md。
#   轉聲用修好的音高（plan.npy，sing_pitch.py 做的；10 毫秒一格、對齊輸入）代替 RVC 自己測的：有音高的格子用它，沒有的用 RVC 自己測的。

# 用法：cd D:\wanwan\sing\Applio && ..\venv\Scripts\python.exe sing_rvc.py <plan.npy 或 -> <core.py infer 後面那串參數>
import os
import sys

sys.path.insert(0, os.getcwd())
plan_path, rest = sys.argv[1], sys.argv[2:]
if plan_path != '-' and os.path.exists(plan_path):
    import numpy as np
    from rvc.lib.predictors import f0 as f0mod
    plan = np.load(plan_path)
    measure = f0mod.RMVPE.get_f0

    def planned(self, x, *a, **k):  # 修好的音高蓋過 RVC 自己測的（只蓋有音高的格子）
        own = measure(self, x, *a, **k)
        pad = max(0, (len(own) - len(plan)) // 2)  # 流水線兩頭各補了一樣長
        full = np.zeros(len(own))
        m = min(len(plan), len(own) - pad)
        full[pad:pad + m] = plan[:m]
        return np.where(full > 0, full, own)

    f0mod.RMVPE.get_f0 = planned
import core  # noqa: E402

sys.argv = ['core.py', 'infer', *rest]
core.main()
