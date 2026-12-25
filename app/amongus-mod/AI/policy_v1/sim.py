"""FR-32、D-13　合成局部環境。策略只提交當前允許的子目標，走位及操作由環境執行。"""
from dataclasses import dataclass, field
import math

from .schema import CONTRACT, RESETS

HALL, DOOR, LADDER, PLATFORM, ZIP, VENT, AIRLOCK = range(7)
NON_POLICY = ('observation', 'authority', 'latency', 'path', 'operator')
TICKS = CONTRACT['ticks']


@dataclass
class Confirmation:
    press: int | None = None
    death: int | None = None
    planner_ms: int | None = None
    authorized: bool = True
    same_goal: bool = True
    same_target: bool = True
    confirmed: bool = True
    impostor: bool = True
    done: bool = True
    movable: bool = True
    alive: bool = True
    vent: bool = False
    protected: bool = False
    reserved: bool = False
    pending: bool = False
    cancel: bool = False
    stopped: bool = False
    meeting: bool = False
    manual: bool = False
    standby: bool = False
    then: str | None = None
    room: int | None = None
    done_at: int | None = None
    ready_at: int | None = None
    grant_at: int | None = None
    observed: int | None = None
    branch: str | None = None
    destination: int | None = None
    used: bool = field(default=False, init=False)

    # 用事件自己帶的時刻及明示分支核對，回傳可執行的接續或空值。
    def resolve(self):
        return self.take(self.grant_at, self.observed, self.branch, self.destination)

    # 同代按鍵、死亡、完成與當下可動皆成立才消費一次，回傳分支或空值。
    def take(self, now, observed, branch='depart', room=None):
        if self.used or self.cancel or self.stopped or self.meeting or self.manual:
            self.used = True
            return None
        proof = (self.authorized, self.same_goal, self.same_target, self.done,
                 self.confirmed, self.impostor, self.alive, self.movable)
        blocked = (self.vent, self.protected, self.reserved, self.pending, self.cancel,
                   self.stopped, self.meeting, self.manual)
        if any(v is not True for v in proof) or any(v is not False for v in blocked):
            return None
        times = (self.press, self.death, self.done_at, self.ready_at, observed, now)
        if any(type(t) is not int or t < 0 for t in times):
            return None
        if not (self.press <= self.death <= self.press+500 and self.death <= self.done_at <= now
                and self.death <= self.ready_at <= observed <= now <= observed+150):
            return None
        if self.then == 'none':
            if (branch != 'depart' or now-self.death >= 2000 or self.standby is not False
                    or self.room is not None or room is not None):
                return None
        elif self.then != branch or branch not in ('go', 'vent'):
            return None
        elif branch == 'go' and (type(room) is not int or type(self.room) is not int
                                 or room not in (1, 2, 3) or room != self.room):
            return None
        self.used = True
        return branch


# 回傳這一幀離場是否完成，尚未到期時回傳空值。
def departure(elapsed, distance):
    if elapsed >= 6000:
        return elapsed == 6000 and distance is not None and distance >= 3
    return True if distance is not None and distance >= 4 else None


# 依可驗證的條件分類，回傳風格或待查原因，不處罰資訊不足。
def style(known, waiting, mistake, progress):
    if not known:
        return 'unknown'
    if waiting:
        return 'legal_wait'
    if mistake:
        return 'avoidable_mistake'
    return 'progress' if progress else 'harmless_style'


@dataclass
class Actor:
    identity: int
    pos: tuple
    color: int
    hidden: bool = False
    vent: bool = False
    occluded: bool = False
    confused: bool = False


@dataclass(frozen=True)
class Step:
    source: str
    actual: int | None
    movement: tuple
    reward: float
    style: str
    success: bool
    finished: bool
    reason: str


# 回傳八向固定操作器的一步，不依賴策略權重。
def direction(pos, target):
    return tuple(int(b > a)-int(b < a) for a, b in zip(pos, target))


# 回傳兩點的固定操作器步數。
def distance(a, b):
    return max(abs(i-j) for i, j in zip(a, b))


# 環境與評估共用同一能力清單，回傳地圖及任務是否都能處理。
def supports(scene):
    return scene.family in ('service', 'relay', 'inspection') and scene.layout in ('fork', 'loop', 'islands')


class World:
    # 保存整局種子與幾何轉換並重設，無回傳。
    def __init__(self, scene, offset=0, mirror=False, confirmation=None):
        self.scene = scene
        self.offset = offset
        self.sign = -1 if mirror != scene.mirrored else 1
        self.confirmation = confirmation
        self.reset()

    # 從同一公開配置建立新局，回傳首個觀察。
    def reset(self):
        s = self.scene
        self.pos = self.offset, self.offset
        self.start = self.pos
        self.assigned = 1
        self.grant = s.intent if s.intent in ('task', 'tasks', 'depart') else 'none'
        if self.grant == 'depart':
            receipt = self.confirmation
            self.grant = receipt.resolve() if isinstance(receipt, Confirmation) and s.role == 'impostor' else None
            if self.grant == 'go':
                self.assigned = receipt.room
        if self.grant not in ('task', 'tasks', 'depart', 'go'):
            self.grant = 'none'
        self.supported = supports(s)
        a, b, c = s.distances
        self.nodes = [self.pos, (self.offset+self.sign*a, self.offset), (self.offset, self.offset+b),
                      (self.offset-self.sign*c, self.offset), (self.offset+6, self.offset+6)]
        self.island = 4
        self.edges = []
        for i, kind in enumerate((DOOR, AIRLOCK, LADDER), 1):
            kind = PLATFORM if s.layout == 'islands' else kind
            self.edges.extend([(0, i, kind), (i, 0, kind)])
        if s.layout == 'islands':
            self.edges.append((1, 2, ZIP))
        elif s.layout == 'loop':
            self.edges.extend([(2, 3, HALL), (3, 2, HALL)])
        if s.layout not in ('fork', 'loop', 'islands'):
            self.edges.clear()
            self.nodes = [self.pos]
        self.door_at = self.pos
        self.door_until = s.door
        self.span = max(1, *(max(axis)-min(axis) for axis in zip(*self.nodes)))
        self.here = self.tick = self.task_step = self.waits = self.loops = 0
        self.goal = self.interacting = self.follow = None
        self.route = []
        self.done = set()
        self.seen = set()
        self.actors = []
        self.tracks = {}
        self.last_public = None
        self.next_track = 0
        self.movement = (0, 0)
        self.success = self.finished = self.manual = self.stopped = False
        self.congestion = False
        self.reason = ''
        self.sight = 4
        self.reset_event = 'start'
        self.history = []
        return self.observe()

    # 只依可見外表和相鄰位置配軌，回傳相對座標及追蹤欄位。
    def visible(self):
        public = []
        for actor in self.actors:
            if (actor.pos is None or actor.hidden or actor.occluded or actor.vent or
                    math.dist(self.pos, actor.pos) > self.sight):
                continue
            public.append((actor.pos, 0 if actor.confused else actor.color, actor.confused))
        if len(public) > 16:
            raise ValueError('unsupported_entity')
        public.sort()
        fingerprint = (self.tick, self.pos, tuple(public), self.follow)
        if fingerprint == self.last_public:
            return [r.copy() for r in self.last_entities]
        available = self.tracks.copy()
        self.tracks = {}
        rows = []
        for pos, color, confused in public:
            matches = sorted((distance(old, pos), track, old) for track, (old, prior) in available.items()
                             if prior == color and distance(old, pos) <= 1)
            if matches and (len(matches) == 1 or matches[0][0] < matches[1][0]):
                _, track, old = matches[0]
                del available[track]
            else:
                self.next_track += 1
                track, old = self.next_track, pos
            self.tracks[track] = pos, color
            dx, dy = self.relative(pos)
            rows.append([dx, dy, pos[0]-old[0], pos[1]-old[1], color/18, track/512,
                         0, track == self.follow, 0, 0, 0, confused])
        self.last_public = fingerprint
        self.last_entities = [r.copy() for r in rows]
        return rows

    # 回傳以公開邊界正規化的當幀相對位置。
    def relative(self, pos):
        return [(p-x)/self.span for p, x in zip(pos, self.pos)]

    # 只用靜態有向邊與當下可見的通行限制建立路徑，回傳各節點的步數與路線。
    def paths(self, blocked):
        routes = {self.here: (0, [])}
        pending = [self.here]
        while pending:
            node = pending.pop()
            cost, route = routes[node]
            for a, b, kind in self.edges:
                if not 0 <= a < len(self.nodes) or not 0 <= b < len(self.nodes):
                    raise ValueError('unsupported_edge')
                if a != node or kind == VENT or (blocked and a == 0):
                    continue
                price = cost + distance(self.nodes[a], self.nodes[b])
                if b not in routes or routes[b][0] > price:
                    routes[b] = (price, route+[b])
                    pending.append(b)
        return routes

    # 先處理撤銷和接管，再回傳這一步的控制來源。
    def control(self, blocked):
        if self.manual:
            return 'manual'
        if self.stopped or self.finished or not self.supported or self.grant == 'none':
            return 'stopped'
        if self.tick == self.scene.meeting:
            return 'meeting'
        if self.interacting is not None:
            return 'operator'
        if (blocked and self.pos == self.start) or self.congestion or (
                self.grant == 'depart' and self.goal is not None and not self.route):
            return 'wait'
        return 'navigation' if self.route else 'policy'

    # 先限制可見範圍再投影，只回傳當下資料，絕不輸出種子、地圖、真身、未來或答案。
    def observe(self):
        known = distance(self.door_at, self.pos) <= self.sight
        blocked = known and self.tick < self.door_until
        control = self.control(blocked)
        reset = 'meeting' if control == 'meeting' else self.reset_event
        if reset == 'meeting':
            self.tracks.clear()
        entities = [] if control == 'meeting' else self.visible()
        routes = self.paths(blocked)
        allowed = {self.assigned} if self.grant in ('task', 'go') else {1, 2, 3}
        legal = sorted(allowed.intersection(routes)-self.done) if control == 'policy' else []
        target = self.assigned if self.supported and self.grant in ('task', 'go') else self.goal
        goal_xy = self.relative(self.nodes[target]) if target is not None else [0, 0]
        local = [*self.movement, int(self.tick > 0), *self.movement,
                 CONTRACT['grant'].index(self.grant), any(r[7] for r in entities), *goal_xy,
                 blocked, control == 'operator', self.task_step/3, CONTRACT['control'].index(control),
                 0, self.scene.role == 'impostor', max(0, TICKS-self.tick)/TICKS]
        nodes = []
        for i, pos in enumerate(self.nodes):
            cost = routes[i][0] if i in routes else 0
            nodes.append([*self.relative(pos), self.pos == pos, i in legal, i in self.done,
                          self.service_ticks(i)/3, cost/16, known and i == 0, blocked and i == 0, 1])
        edges = []
        for a, b, kind in self.edges:
            dx, dy = [(v-u)/self.span for u, v in zip(self.nodes[a], self.nodes[b])]
            dynamic = a == 0
            edges.append([a, b, kind, dx, dy, not dynamic or known, dynamic and blocked,
                          kind != HALL, kind != VENT and not (dynamic and blocked), 0])
        return dict(local=local, node=nodes, edge=edges, entity=entities, ui=[], legal=legal, reset=reset)

    # 回傳可見操作所需步數，移動接續不用開啟介面。
    def service_ticks(self, node):
        if self.grant in ('depart', 'go') or node in (0, self.island):
            return 0
        return {'relay': 2 if node == 1 else 1, 'inspection': 2}.get(self.scene.family, 1)

    # 同一目標進度只計首筆，回傳這次取得的獎勵。
    def credit(self, key, amount):
        if key in self.seen:
            return 0.
        self.seen.add(key)
        return amount

    # 採用合法建議並讓固定操作器走一個時步，回傳獨立的實採與驗真結果。
    def step(self, action):
        if self.finished:
            raise ValueError('本局已結束')
        obs = self.observe()
        control = CONTRACT['control'][obs['local'][12]]
        if (action is not None and (type(action) is not int or action not in obs['legal'])) or (
                obs['legal'] and action is None):
            raise ValueError('越權或缺少合法建議')
        self.movement = (0, 0)
        self.reset_event = None
        reward, mistake, progress = 0., False, False
        if control in ('manual', 'stopped'):
            self.finished = True
            self.reason = 'unsupported' if control == 'stopped' and not self.supported else control
        elif control == 'meeting':
            self.reset_event = 'resume'
            self.route.clear()
            self.goal = self.interacting = None
            self.task_step = 0
            self.tracks.clear()
            if self.grant in ('depart', 'go'):
                self.grant = 'none'
                self.finished, self.reason = True, 'revoked'
            elif self.pos != self.nodes[self.here]:
                self.pos = self.nodes[self.here]
        elif control == 'wait':
            self.waits += 1
        elif control == 'operator':
            self.task_step += 1
            reward += self.credit(('step', self.interacting, self.task_step), .25)
            progress = True
            if self.task_step >= self.service_ticks(self.interacting):
                self.done.add(self.interacting)
                self.goal = self.interacting = None
                self.task_step = 0
                self.success = len(self.done) >= (2 if self.grant == 'tasks' else 1)
        else:
            if action is not None:
                self.goal = action
                self.route = self.paths(bool(obs['local'][9]))[action][1]
                costs = {i: obs['node'][i][6]*16+obs['node'][i][5]*3 for i in obs['legal']}
                if self.grant == 'depart':
                    mistake = costs[action] < 3 <= max(costs.values())
                elif self.grant == 'tasks' and not self.done and len(costs) > 1:
                    # 短時限下，只有可見路徑確實能多完成一步才計可避免費用。
                    costs = {i: c + min(self.paths_from(i, j) + self.service_ticks(j)
                                        for j in obs['legal'] if i != j) for i, c in costs.items()}
                    mistake = min(costs.values()) <= TICKS-self.tick < costs[action]
                if mistake:
                    reward -= 1.
            if self.route:
                d = direction(self.pos, self.nodes[self.route[0]])
                self.movement = d
                self.pos = tuple(x+y for x, y in zip(self.pos, d))
                progress = True
                if self.pos == self.nodes[self.route[0]]:
                    self.here = self.route.pop(0)
                if not self.route:
                    if self.grant == 'go':
                        self.success = True
                    elif self.grant != 'depart':
                        self.interacting = self.goal
                reward += self.credit(('advance', self.goal, self.pos), .05)
            elif self.goal == self.here and self.grant in ('tasks', 'task'):
                self.interacting = self.goal
            elif self.grant == 'depart':
                self.waits += 1
            else:
                self.finished, self.reason = True, 'no_route'
        self.tick += 1
        if self.grant == 'depart' and not self.finished:
            verdict = departure(self.tick*500, distance(self.start, self.pos))
            if verdict is not None:
                self.success = verdict
                self.finished = True
        if self.success:
            reward += self.credit(('complete',), 1.)
        self.finished |= self.success or self.tick >= TICKS
        if self.finished and not self.reason:
            self.reason = 'verified' if self.success else 'timeout'
        self.congestion = False
        label = style(self.supported and control not in ('manual', 'stopped'),
                      control in ('operator', 'wait', 'meeting'), mistake, progress)
        result = Step(control, action, self.movement, reward, label, self.success, self.finished, self.reason)
        self.history.append(result)
        return result

    # 以公開邊預估下一段成本，回傳兩任務間最短步數。
    def paths_from(self, a, b):
        if any((x, y) == (a, b) and k != VENT for x, y, k in self.edges):
            return distance(self.nodes[a], self.nodes[b])
        return distance(self.nodes[a], self.start)+distance(self.start, self.nodes[b])
