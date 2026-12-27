// 線が資源の箱の裏を通らないように、箱を避ける折れ線の経路を探す
import { ICON, ICON_TOP } from "./layout";

export type Rect = { x: number; y: number; w: number; h: number };
type P = [number, number];

const GAP = 12; // 箱と線の間隔
const TURN = 30; // 曲がる回数を減らすための重み

const inside = (r: Rect, x: number, y: number) => x > r.x - 3 && x < r.x + r.w + 3 && y > r.y - 3 && y < r.y + r.h + 3;

/** 縦横の折れ線がどれかの箱を通るか */
export function hits(points: P[], rects: Rect[]) {
  return points.slice(1).some(([x2, y2], i) => {
    const [x1, y1] = points[i];
    return rects.some((r) => Math.max(x1, x2) > r.x && Math.min(x1, x2) < r.x + r.w && Math.max(y1, y2) > r.y && Math.min(y1, y2) < r.y + r.h);
  });
}

/** 同じ位置の点と、一直線上の途中の点を省く */
export function corners(points: P[]): P[] {
  const p = points.filter((q, i) => !i || q[0] !== points[i - 1][0] || q[1] !== points[i - 1][1]);
  return p.filter((q, i) => !i || i === p.length - 1 || !(p[i - 1][0] === q[0] && q[0] === p[i + 1][0]) && !(p[i - 1][1] === q[1] && q[1] === p[i + 1][1]));
}

/** 折れ線を、角を丸めたパスにする */
export function rounded(points: P[]) {
  const b = corners(points);
  let d = `M${b[0].join(" ")}`;
  for (let i = 1; i < b.length - 1; i++) {
    // 角から前後の点へ向かって、半径ぶん手前の点
    const near = (o: P): P => {
      const len = Math.hypot(o[0] - b[i][0], o[1] - b[i][1]), k = Math.min(8, len / 2) / len;
      return [b[i][0] + (o[0] - b[i][0]) * k, b[i][1] + (o[1] - b[i][1]) * k];
    };
    d += `L${near(b[i - 1]).join(" ")}Q${b[i].join(" ")} ${near(b[i + 1]).join(" ")}`;
  }
  return d + `L${b[b.length - 1].join(" ")}`;
}

/** 元の左右の辺から先の左右の辺まで、縦横の線だけでたどる最短経路。見つからなければ undefined */
export function route(from: Rect, to: Rect, rects: Rect[]): P[] | undefined {
  // 線の端はアイコンの左右か、箱の上下。箱の外に出てから曲がる
  type Port = { edge: P; stub: P };
  const ports = (r: Rect): Port[] => {
    const cx = r.x + r.w / 2, cy = r.y + ICON_TOP + ICON / 2;
    return [
      ...[-1, 1].map((side): Port => ({ edge: [cx + (side * ICON) / 2, cy], stub: [cx + side * (r.w / 2 + GAP), cy] })),
      { edge: [cx, r.y + ICON_TOP], stub: [cx, r.y - GAP] },
      { edge: [cx, r.y + r.h], stub: [cx, r.y + r.h + GAP] },
    ];
  };
  const starts = ports(from), goals = ports(to);
  const uniq = (v: number[]) => [...new Set(v)].filter((n) => n >= 2).sort((p, q) => p - q);
  const xs = uniq([...rects.flatMap((r) => [r.x - GAP, r.x + r.w + GAP]), ...[...starts, ...goals].map((p) => p.stub[0])]);
  const ys = uniq([...rects.flatMap((r) => [r.y - GAP, r.y + r.h + GAP]), ...[...starts, ...goals].map((p) => p.stub[1])]);
  const free = (x1: number, y1: number, x2: number, y2: number) =>
    !rects.some((r) => inside(r, (x1 + x2) / 2, (y1 + y2) / 2) || inside(r, x1, y1) || inside(r, x2, y2));

  type State = { i: number; j: number; dir: number; cost: number; prev?: State };
  // 優先度つきキュー（二分ヒープ）
  const heap: State[] = [];
  const push = (s: State) => {
    let k = heap.push(s) - 1;
    for (; k > 0 && heap[(k - 1) >> 1].cost > s.cost; k = (k - 1) >> 1) heap[k] = heap[(k - 1) >> 1];
    heap[k] = s;
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    let k = 0;
    while (heap.length) {
      let c = 2 * k + 1;
      if (c + 1 < heap.length && heap[c + 1].cost < heap[c].cost) c++;
      if (c >= heap.length || heap[c].cost >= last.cost) { heap[k] = last; break; }
      heap[k] = heap[c]; k = c;
    }
    return top;
  };
  for (const s of starts) {
    const i = xs.indexOf(s.stub[0]), j = ys.indexOf(s.stub[1]);
    if (i >= 0 && j >= 0) push({ i, j, dir: 0, cost: 0 });
  }
  const seen = new Set<string>();
  while (heap.length) {
    const s = pop(), x = xs[s.i], y = ys[s.j];
    const goal = goals.find((g) => g.stub[0] === x && g.stub[1] === y);
    if (goal) {
      const points: P[] = [goal.edge];
      for (let p: State | undefined = s; p; p = p.prev) points.unshift([xs[p.i], ys[p.j]]);
      points.unshift(starts.find((g) => g.stub[0] === points[0][0] && g.stub[1] === points[0][1])!.edge);
      return points;
    }
    const key = `${s.i},${s.j},${s.dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [di, dj, dir] of [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]]) {
      const i = s.i + di, j = s.j + dj;
      if (i < 0 || j < 0 || i >= xs.length || j >= ys.length || !free(x, y, xs[i], ys[j])) continue;
      push({ i, j, dir, cost: s.cost + Math.abs(xs[i] - x) + Math.abs(ys[j] - y) + (dir === s.dir ? 0 : TURN), prev: s });
    }
  }
  return undefined;
}
