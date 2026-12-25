"""FR-32　示範、互動、循環 PPO 與局間診斷。勝負不進任何損失。"""
from dataclasses import dataclass, replace, asdict
import math

import torch
from torch.nn import functional as F

from . import dataset, sim
from .model import forward_one, masked_kl, signature, unroll
from .schema import digest

SETTINGS = dict(seed=873, lr=.001, clip=.2, gamma=.99, gae=.95, norm=.5,
                bc_steps=4, epochs=2, anchor=.05, kl=.05, horizon=12, window=6)


@dataclass(frozen=True)
class Row:
    obs: dict
    action: int | None
    old_logp: float
    value: float
    reward: float
    terminal: bool
    reliable: bool
    actual: sim.Step | None = None


@dataclass
class Episode:
    scene: dataset.Case
    rows: list
    win: bool
    peer_choices: tuple
    origin: str
    multi: bool


@dataclass
class Batch:
    version: str
    iteration: int
    games: list
    proof: str
    consumed: bool = False

    # 只容許產生這批新互動的同版策略消費一次，回傳按局分組的樣本。
    def consume(self, net, iteration):
        if self.consumed or self.iteration != iteration or signature(net) != self.version:
            raise ValueError('過期或已消費的互動批次')
        if self.proof != batch_proof(self.games):
            raise ValueError('採樣後資料遭修改')
        for game in self.games:
            dataset.require(game.scene, 'dev')
            validate(game)
        self.consumed = True
        return self.games


# 固定示範只用可見成本和授權種類，回傳合法集合中的當幀索引。
def teacher(obs):
    if not obs['legal']:
        return None
    if obs['local'][5] == 3:
        return max(obs['legal'], key=lambda i: obs['node'][i][6])
    return min(obs['legal'], key=lambda i: obs['node'][i][6]*16+obs['node'][i][5]*3)


# 不受控的步驟仍計算記憶但不抽動作，回傳建議、其機率、價值與新記憶。
@torch.no_grad()
def choose(net, obs, hidden, rng):
    if net is None:
        return teacher(obs), 0., 0., None
    scores, v, h = forward_one(net, obs, hidden)
    if not obs['legal']:
        return None, 0., v.item(), h
    probs = scores.softmax(-1)
    i = int(probs.argmax() if rng is None else torch.multinomial(probs, 1, generator=rng))
    return i, scores.log_softmax(-1)[i].item(), v.item(), h


# 按當前局別建立隊友或對手，回傳獨立的環境、策略與外觀。
def peers(scene, net, frozen, *, replay=False):
    out = []
    for slot, kind in enumerate(('script', scene.rival)):
        if kind == 'frozen' and frozen is None and not replay:
            raise ValueError('缺少凍結版本')
        player = {'shared': net, 'frozen': frozen, 'script': None,
                  'examiner': None, 'examiner_slow': None}[kind]
        role = scene.role if slot == 0 else ('impostor' if scene.role == 'crew' else 'crew')
        other = replace(scene, role=role, intent='tasks', door=0,
                        distances=scene.distances[slot:]+scene.distances[:slot])
        out.append((sim.World(other), player, kind))
    return out


# 在相同外部事件下推進兩名玩家，回傳他們實採的子步驟，佔用同路時確實延後主角。
def advance_peers(world, others, memories, *, recorded=None):
    t = world.tick
    decisions = []
    world.actors = []
    for j, (other, player, kind) in enumerate(others):
        actor = sim.Actor(j+1, other.pos, j+1)
        world.actors.append(actor)
        if other.finished:
            decisions.append(None)
            continue
        other.actors = [sim.Actor(3, world.pos, 3)]
        obs = other.observe()
        action, _, _, memories[j] = choose(player, obs, memories[j], None)
        if recorded is not None and kind in ('shared', 'frozen'):
            action = recorded[j]
        if kind.startswith('examiner') and obs['legal']:
            action = obs['legal'][world.scene.weather[t] % len(obs['legal'])]
        if kind == 'examiner_slow' and t % 3 == 1:
            other.congestion = True
            action = None
        other.step(action)
        decisions.append(action)
        if (other.pos == world.pos and other.movement != (0, 0)
                and world.scene.weather[t] != j and world.tick != world.scene.meeting):
            world.congestion = True
    return tuple(decisions)


# 環境不補造授權，只把該局高階來源的實際事件轉入一次性核對，回傳新世界。
def start(scene):
    receipt = sim.Confirmation(**asdict(scene.receipt)) if type(scene.receipt) is dataset.Receipt else None
    return sim.World(scene, confirmation=receipt)


# 回傳採樣快照的指紋，勝負不屬於學習資料。
def batch_proof(games):
    return digest([(g.origin, g.multi, g.peer_choices, [asdict(r) for r in g.rows]) for g in games])


# 每局重設隱狀態，直到實際終止才交回所有觀察、建議、實採、確認與獨立事後標記。
def play(net, scene, *, multi=False, frozen=None, rng=None, first=None):
    world = start(scene)
    others = peers(scene, net, frozen) if multi else []
    memories = [None]*len(others)
    h, rows, companions = None, [], []
    while not world.finished:
        if multi:
            companions.append(advance_peers(world, others, memories))
        obs = world.observe()
        a, lp, value, h = choose(net, obs, h, rng)
        if first is not None and obs['legal']:
            a, first = first, None
        step = world.step(a)
        rows.append(Row(obs, a, lp, value, step.reward, step.finished, True, step))
    return Episode(scene, rows, bool(scene.weather[-1] % 2), tuple(companions), scene.origin, multi)


# 由原始配置重新演算，每步重新取得合法集合、外部控制與回執，回傳完整實際歷程。
def replay(scene, actions, companions, multi):
    if type(multi) is not bool or not 1 <= len(actions) <= sim.TICKS:
        raise ValueError('時序長度錯誤')
    if len(companions) != (len(actions) if multi else 0):
        raise ValueError('缺少完整對手紀錄')
    world = start(scene)
    others = peers(scene, None, None, replay=True) if multi else []
    expected = []
    for i, action in enumerate(actions):
        if world.finished:
            raise ValueError('終止後仍有行動')
        if multi:
            pair = companions[i]
            if len(pair) != 2 or any(a is not None and type(a) is not int for a in pair):
                raise ValueError('對手格式錯誤')
            actual = advance_peers(world, others, [None]*len(others), recorded=pair)
            if actual != tuple(pair):
                raise ValueError('對手行動與場景不符')
        obs = world.observe()
        step = world.step(action)
        expected.append((obs, step))
    if not world.finished:
        raise ValueError('缺少完成回執')
    return expected


# 檢查完整時序、合法及實採對齊，未確認或缺口拒絕整段，無回傳。
def validate(game):
    if not game.rows or game.rows[0].obs['reset'] != 'start' or not game.rows[-1].terminal:
        raise ValueError('不完整時序')
    if (game.origin != game.scene.origin or not isinstance(game.scene.source, dataset.Source)
            or game.scene.source.value != game.scene.split
            or (game.scene.split == 'demo' and game.multi)):
        raise ValueError('整局來源不一致')
    expected = replay(game.scene, [r.action for r in game.rows], game.peer_choices, game.multi)
    for t, row in enumerate(game.rows):
        obs, step = expected[t]
        if obs != row.obs or step != row.actual:
            raise ValueError('與逐步重演不符')
        if game.scene.split == 'demo' and teacher(obs) != row.action:
            raise ValueError('示範實採與授權不合')
        valid = row.obs['legal']
        if (row.actual is None or row.actual.finished != row.terminal or row.actual.actual != row.action or row.actual.reward != row.reward
                or row.terminal != (t == len(game.rows)-1) or not row.reliable
                or (row.action is not None and row.actual.source != 'policy')
                or row.obs['local'][-1] != (sim.TICKS-t)/sim.TICKS
                or not all(math.isfinite(x) for x in (row.old_logp, row.value, row.reward))
                or (row.action not in valid if valid else row.action is not None)):
            raise ValueError('未核實的控制或操作')


# 建立受控示範，回傳整局的因果樣本，無權限的步驟不當標籤。
def demonstrations(scenes):
    demos = []
    for s in scenes:
        dataset.require(s, 'demo')
        game = play(None, s)
        validate(game)
        demos.append(game)
    return demos


# 只用示範當時核准且實採的步驟，回傳條件交叉熵。
def imitation(net, demos):
    logits, targets = [], []
    for game in demos:
        dataset.require(game.scene, 'demo')
        validate(game)
        h = None
        prev = False
        for r in game.rows:
            active = r.action is not None
            if h is not None and prev != active:
                h = h.detach()
            scores, _, h = forward_one(net, r.obs, h)
            if active:
                logits.append(scores)
                targets.append(r.action)
            prev = active
    if not targets:
        raise ValueError('缺合格的模仿動作')
    return F.cross_entropy(torch.stack(logits), torch.tensor(targets))


# 每次用當前網路重新互動，回傳包含版本、合法集合及逐步證據的批次。
def collect(net, cases, iteration, frozen=None, *, multi=True):
    version = signature(net)
    games = []
    for i, s in enumerate(cases):
        dataset.require(s, 'dev')
        rng = torch.Generator().manual_seed(dataset.draw(s.seed, iteration, i))
        game = play(net, s, multi=multi, frozen=frozen, rng=rng)
        validate(game)
        games.append(game)
    if not games or version != signature(net):
        raise ValueError('無互動或局中版本改動')
    return Batch(version, iteration, games, batch_proof(games))


# 真終止不補估，缺幀、重設及接管界線不回傳優勢，回傳各步 GAE。
def advantages(rewards, values, active, terminal, reliable, bootstrap=0.):
    out = [0.]*len(active)
    gamma = SETTINGS['gamma']
    for i in reversed(range(len(active))):
        if not active[i]:
            continue
        follow = not terminal[i] and reliable[i]
        v = values[i+1] if i+1 < len(active) else bootstrap
        out[i] = rewards[i]-values[i]+(gamma*v if follow else 0.)
        if follow and i+1 < len(active) and active[i+1]:
            out[i] += gamma*SETTINGS['gae']*out[i+1]
    return out


# 把同一建議引發的固定執行結果歸給該高階決策。接管、缺口或重設均終止歸因。
def policy_advantages(rows):
    active = [r.action is not None for r in rows]
    rewards = [0.]*len(rows)
    terminal = [r.terminal for r in rows]
    reliable = [r.reliable and (i+1 == len(rows) or not rows[i+1].obs['reset'])
                for i, r in enumerate(rows)]
    # 固定操作的回執屬於發出建議的決策。操作器的幀沒有自己的策略梯度或優勢。
    for owner, row in enumerate(rows):
        if not active[owner]:
            continue
        rewards[owner] = row.reward
        if row.terminal or not row.reliable:
            continue
        for i in range(owner+1, len(rows)):
            step = rows[i]
            if step.obs['reset'] or not step.reliable:
                reliable[owner] = False
                break
            if active[i]:
                # 若中間有固定操作，只在下一個可靠決策點補估價值，不重複加第一個導航幀的價值。
                if i > owner+1:
                    rewards[owner] += SETTINGS['gamma']**(i-owner)*step.value
                break
            reliable[owner] = False
            if not step.actual or step.actual.source not in ('navigation', 'operator', 'wait'):
                break
            rewards[owner] += SETTINGS['gamma']**(i-owner)*step.reward
            if step.terminal:
                terminal[owner] = True
                break
    return advantages(rewards, [r.value for r in rows], active, terminal, reliable)


# 先以不重計損失的前段重建記憶，再回傳循環 PPO 的裁切策略損失及價值誤差。
def loss(net, rows):
    obs = [r.obs for r in rows]
    active = [r.action is not None for r in rows]
    adv = policy_advantages(rows)
    total = next(net.parameters()).sum()*0.
    width, clip = SETTINGS['window'], SETTINGS['clip']
    for start in range(0, len(rows), width):
        end = start+width
        window = unroll(net, obs[:end], active[:end], burn=start)
        for i, (scores, v, _) in enumerate(window, start):
            if active[i]:
                row = rows[i]
                lp = scores.log_softmax(-1)[row.action]
                ratio = (lp-row.old_logp).exp()
                objective = torch.minimum(ratio*adv[i], ratio.clamp(1-clip, 1+clip)*adv[i])
                total = total-objective+.5*(v-(adv[i]+row.value)).square()
    return total/max(1, sum(active))


# 僅由已授權的局間驗證呼叫，執行一次有限梯度更新，回傳更新前損失。
def optimize(net, optimizer, objective):
    if not torch.isfinite(objective):
        raise ValueError('非有限損失')
    optimizer.zero_grad(set_to_none=True)
    objective.backward()
    torch.nn.utils.clip_grad_norm_(net.parameters(), SETTINGS['norm'], error_if_nonfinite=True)
    optimizer.step()
    return objective.item()


# 消費最新版本的一批完整對局，保留示範約束，回傳該批量測。
def ppo(net, optimizer, batch, iteration, demos):
    games = batch.consume(net, iteration)
    # 同一次策略迭代內才可重算，第二次使用更新後的機率對原始機率裁切。
    values = []
    for _ in range(SETTINGS['epochs']):
        objective = torch.stack([loss(net, g.rows) for g in games]).mean()
        values.append(optimize(net, optimizer, objective+SETTINGS['anchor']*imitation(net, demos)))
    return dict(iteration=iteration, start=batch.version, end=signature(net), loss=values,
                roles=sorted({g.scene.role for g in games}), pool=sorted({g.scene.rival for g in games if g.peer_choices}),
                games=len(games), interventions=sum(r.action is None for g in games for r in g.rows),
                actions=sum(r.action is not None for g in games for r in g.rows),
                steps=sum(len(g.rows) for g in games),
                traces=digest([[r.action for r in g.rows] for g in games]))


# 回傳診斷是否足以進行策略更新。
def eligible(cause):
    return cause == 'policy_mistake'


# 從兩條完整分支的觀測和實採找出非策略問題，回傳所有拒絕原因。
def faults_in(game):
    issues = set()
    for r in game.rows:
        if not r.reliable or r.actual is None:
            issues.add('observation')
            continue
        if r.actual.source in ('manual', 'stopped') or r.actual.reason == 'revoked':
            issues.add('authority')
        if r.actual.reason in ('late', 'latency', 'missing'):
            issues.add('latency')
        if r.actual.reason == 'no_route':
            issues.add('path')
        if r.actual.reason == 'unsupported':
            issues.add('operator')
    if not issues:
        try:
            dataset.require(game.scene, 'dev')
            validate(game)
        except (ValueError, TypeError, KeyError, AttributeError, IndexError):
            issues.add('observation')
    return issues


# 先排除非策略問題，再比較同起點兩個合法分支，回傳診斷。
def classify(fail, alternative, faults=()):
    faults = set(faults) | faults_in(fail) | faults_in(alternative)
    for cause in sim.NON_POLICY:
        if cause in faults:
            return cause
    if faults or fail.scene != alternative.scene or fail.multi != alternative.multi or fail.rows[-1].actual.success:
        return 'unknown'
    if not alternative.rows[-1].actual.success or fail.rows[-1].actual.reason != 'timeout':
        return 'unknown'
    for a, b in zip(fail.rows, alternative.rows):
        if a.obs != b.obs:
            return 'unknown'
        if a.action != b.action:
            if a.action in a.obs['legal'] and b.action in a.obs['legal']:
                return 'policy_mistake'
            break
    return 'unknown'


# 在開發局重播並做合法反事實分支，回傳可重現的錯誤及其來源。
def diagnose(parent, cases, frozen):
    for controlled in (False, True):
        for s in cases:
            dataset.require(s, 'dev')
            run = play(parent, s, multi=True, frozen=frozen)
            first = next((r for r in run.rows if r.action is not None), None)
            if first is None:
                continue
            for a in first.obs['legal']:
                if a == first.action:
                    continue
                other = play(parent, s, multi=True, frozen=frozen, first=a)
                bad, better = (other, run) if controlled else (run, other)
                cause = classify(bad, better)
                if eligible(cause):
                    repeat = play(parent, s, multi=True, frozen=frozen, first=a if controlled else None)
                    repeated_better = play(parent, s, multi=True, frozen=frozen, first=None if controlled else a)
                    if repeat.rows != bad.rows or repeated_better.rows != better.rows:
                        raise ValueError('策略失誤無法重現')
                    return s, dict(cause=cause, controlled=controlled, case=dataset.content(s),
                                   failed=[r.action for r in bad.rows], alternative=[r.action for r in better.rows])
    raise ValueError('沒有可重現且可歸因的策略失誤')


# 以合法集合上的父子 KL 封鎖過大或異常更新，無回傳。
def check_kl(value):
    if not math.isfinite(value) or value > SETTINGS['kl']:
        raise ValueError('aborted_kl_limit')


# 比較相同歷史下的真實張量與合法分布，回傳局間變動證據。
@torch.no_grad()
def change(parent, child, target, cases, frozen):
    l2 = sum((a-b).double().square().sum().item() for a, b in zip(parent.parameters(), child.parameters()))**.5
    kls, delta = [], []
    for s in cases:
        dataset.require(s, 'dev')
        h1 = h2 = None
        for r in play(parent, s, multi=True, frozen=frozen).rows:
            a, _, h1 = forward_one(parent, r.obs, h1)
            b, _, h2 = forward_one(child, r.obs, h2)
            if r.action is None:
                continue
            mask = torch.zeros_like(a, dtype=torch.bool)
            mask[r.obs['legal']] = True
            kls.append(masked_kl(a, b, mask).item())
            if s == target:
                delta.append((a.softmax(-1)-b.softmax(-1)).abs().sum().item())
    if not kls or not delta or not all(math.isfinite(x) for x in [l2, *kls, *delta]):
        raise ValueError('缺少有限的變動證據')
    check_kl(max(kls))
    if l2 <= 0 or max(delta) <= 0:
        raise ValueError('未觀察到策略更新')
    return dict(tensor_l2=l2, target_l1=max(delta), kl=max(kls), probes=len(kls))
