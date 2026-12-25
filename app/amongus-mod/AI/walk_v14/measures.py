"""FR-32　沿用多格、三格及停步的口徑。只對十四、十七期共同自主抵達的路線計算額外移動。"""
from walk_v12.measures import account,cycles
from walk_v11.measures import efficiency as paired


# 映射原配對公式的參照與候選，不使用十五、十六期結果篩選共同局。
def efficiency(details):
    return paired([dict(fixed=row['fixed'],v10_child=row['v11_child'],v11_child=row['v14_child'])
                   for row in details])
