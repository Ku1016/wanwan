"""FR-32　可見集合、條件有向圖與單一路徑記憶，所有角色共用。"""
import hashlib
import math
import torch
from torch import nn

from .schema import COLUMNS, CONTRACT, FINGERPRINT, GESTURES, digest, pack

WIDTH = 64


# 對有效列正規化，回傳全空時恰為零的權重。
def masked_softmax(scores, mask):
    return scores.masked_fill(~mask, -1e9).softmax(-1) * mask


# 只讀有效集合，回傳查詢向量加權的摘要。
def attend(query, rows, mask):
    scores = (rows * query.unsqueeze(1)).sum(-1) / math.sqrt(WIDTH)
    return (masked_softmax(scores, mask).unsqueeze(-1) * rows).sum(1)


# 在同一合法集合比較父子分布，回傳各筆 KL，空集合不提供改善證據。
def masked_kl(parent, child, mask):
    p = parent.masked_fill(~mask, -1e9).log_softmax(-1)
    q = child.masked_fill(~mask, -1e9).log_softmax(-1)
    return (p.exp() * (p-q) * mask).sum(-1).clamp_min(0)


# 用張量名稱、規格和實際位元組計算可再現指紋，回傳十六進位字串。
def signature(model):
    h = hashlib.sha256(FINGERPRINT.encode())
    for name, t in sorted(model.state_dict().items()):
        h.update(str((name, t.shape, t.dtype)).encode())
        h.update(t.detach().contiguous().numpy().tobytes())
    return h.hexdigest()


class Policy(nn.Module):
    # 初始權重建立前先核對契約，建立局部、圖、注意力、記憶和輸出層。
    def __init__(self):
        if digest(CONTRACT) != FINGERPRINT:
            raise ValueError('契約在初始化之前被改動')
        super().__init__()
        self.encoder = nn.ModuleDict({k: nn.Sequential(nn.Linear(len(v), WIDTH), nn.Tanh())
                                      for k, v in COLUMNS.items() if k != 'edge'})
        self.edge = nn.Linear(WIDTH+len(COLUMNS['edge'])-2, WIDTH)
        self.gru = nn.GRU(WIDTH*4, WIDTH, batch_first=True)
        self.query = nn.Linear(WIDTH, WIDTH)
        self.value = nn.Linear(WIDTH, 1)
        self.gesture = nn.Linear(WIDTH, len(GESTURES)+5)

    # 依有向邊從起點傳到終點，不把序號當特徵，回傳節點表示。
    def graph(self, x):
        nodes = self.encoder['node'](x['node'])
        edges = x['edge']
        src, dest = (edges[:, :, j:j+1].long().expand(-1, -1, WIDTH) for j in (0, 1))
        incoming = torch.cat((nodes.gather(1, src), edges[:, :, 2:]), dim=-1)
        messages = self.edge(incoming).tanh() * x['edge_mask'].unsqueeze(-1)
        return (nodes + torch.zeros_like(nodes).scatter_add(1, dest, messages)).tanh()

    # 批次每條串流恰推進一個時步，回傳遮罩分數、價值、記憶及預留手勢。
    def forward(self, x, hidden=None):
        q = self.encoder['local'](x['local'])
        nodes = self.graph(x)
        people = self.encoder['entity'](x['entity'])
        ui = self.encoder['ui'](x['ui'])
        latent = torch.cat([q, attend(q, people, x['entity_mask']),
                            attend(q, nodes, x['node_mask']), attend(q, ui, x['gesture_mask'])], dim=-1)
        _, hidden = self.gru(latent.unsqueeze(1), hidden)
        state = hidden[0]
        scores = (nodes * self.query(state).unsqueeze(1)).sum(-1) / math.sqrt(WIDTH)
        scores = scores.masked_fill(~x['legal'], -1e9)
        raw = self.gesture(state)
        types = raw[:, :len(GESTURES)]
        coords = raw[:, len(GESTURES):].sigmoid()
        targets = (ui*state.unsqueeze(1)).sum(-1).masked_fill(~x['gesture_mask'], -1e9)
        gestures = torch.cat((types, coords, targets), dim=-1)
        gestures = torch.where(x['gesture_mask'].any(1, keepdim=True), gestures, 0.)
        return scores, self.value(state).squeeze(-1), hidden, gestures


# 單一時步也走同一套張量與遮罩，回傳分數、價值與可延續記憶。
def forward_one(net, obs, hidden=None):
    batch = {k: v.unsqueeze(0) for k, v in pack(obs).items()}
    scores, value, h, _ = net(batch, None if obs['reset'] else hidden)
    return scores[0], value[0], h


# 依時間順序重建記憶，接管雙端與前段邊界切斷梯度，只回傳有效窗。
def unroll(net, observations, control, *, initial=None, burn=0):
    if not 0 <= burn <= len(observations):
        raise ValueError('前段長度錯誤')
    hidden = initial
    results = []
    for t, (obs, active) in enumerate(zip(observations, control, strict=True)):
        if hidden is not None and (t == burn or (t > 0 and active != control[t-1])):
            hidden = hidden.detach()
        score, v, hidden = forward_one(net, obs, hidden)
        if t >= burn:
            results.append((score, v, hidden))
    return results
