import type { Model } from "../io/parse";
import { group, type Member, type Unit } from "./group";
import { icons, type Type } from "../icons";

export type Kind = "vpc" | "az" | "public" | "private" | "unknown" | "res";
/** x, y は親ボックスからの相対座標。配列は必ず親が先 */
export type Box = { id: string; parent?: string; kind: Kind; lines: string[]; icon?: Type; x: number; y: number; w: number; h: number;
  /** 位置を覚えるための、組み替えても変わらない名前 */
  key: string; sig?: string; members?: Member[]; mixed?: boolean;
  /** まとめた箱で指定した列数（指定がなければ自動） */
  cols?: number };

/** まとめた箱の表示の指定。chars は名前1件に出す文字数 */
export type Labels = "all" | "one" | "none";
export type View = { cols?: number; chars?: number };

export const style: Record<Kind, { fill: string; stroke: string; dash?: boolean }> = {
  vpc: { fill: "#ffffff", stroke: "#6b3fd4" },
  az: { fill: "#ffffff", stroke: "#5b6b7f", dash: true },
  public: { fill: "#e7f4e4", stroke: "#3f7d20" },
  private: { fill: "#e3f0f8", stroke: "#146a9c" },
  unknown: { fill: "#f0f1f3", stroke: "#5b6b7f" },
  res: { fill: "#ffffff", stroke: "#b85c00" },
};

/** 資源の箱は、アイコンの下に名前を置く */
export const ICON = 44, ICON_TOP = 4;
const W = 130, RH = 80, P = 14, HEAD = 44, GAP = 40;
/** まとめた箱で、2件目から増える1行の高さ */
export const ROW = 16;
export const NAME_MAX = 20;
/** 資源の名前は先頭を残す */
const head = (s: string, max: number) => (max <= 1 ? [...s][0] ?? "" : s.length > max ? s.slice(0, max - 1) + "…" : s);
const textWidth = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2000 ? 6.5 : 11), 0);
/** 名前の並べ方。9件以上は2列、25件以上は3列にして、縦に長くなるのを抑える。cw は1列の幅 */
export function grid(names: string[], want?: number, min = W - 12) {
  const rows = Math.ceil(names.length / (want || (names.length > 24 ? 3 : names.length > 8 ? 2 : 1)));
  // 上から下に詰めるので、指定より少ない列で足りるときは空の列を作らない
  return { cols: Math.ceil(names.length / rows), rows, cw: Math.ceil(Math.max(min, ...names.map((s) => textWidth(s) + 12))) };
}
type Shown = Unit & { view?: View };
const names = (u: Shown) => (u.view?.chars === 0 ? [] : u.members).map((x) => head(x.name, u.view?.chars ?? NAME_MAX));
/** 文字数を減らした箱は、種類の名前が入る幅まで細くする */
const gridOf = (u: Shown) => grid(u.view?.chars === 0 ? [""] : names(u), u.view?.chars === 0 ? 1 : u.view?.cols, (u.view?.chars ?? NAME_MAX) < NAME_MAX
  // 名前を非表示にすると見出しに件数が付くので、その分も幅に入れる
  ? textWidth(icons[u.type].title + (u.view?.chars === 0 && u.members.length > 1 ? ` ×${u.members.length}` : "")) + 8 : undefined);
const height = (u: Unit) => RH + (gridOf(u).rows - 1) * ROW + (u.members.length > 1 ? 6 : 0);
const width = (u: Unit) => { const g = gridOf(u); return g.cols * g.cw + 12; };
const widest = (list: Unit[]) => Math.max(W, ...list.map(width));
const sum = (list: Unit[]) => list.reduce((n, u) => n + height(u), 0);
/** i 番目の箱の上端（先頭からの距離） */
const offset = (list: Unit[], i: number) => sum(list.slice(0, i));
/** VPC があるとき、その右側に置く種類（データの置き場所） */
const RIGHT: Type[] = ["dynamodb", "elasticache", "rds", "s3", "secrets"];
const short = (s: string, n: number) => (s.length > n ? "…" + s.slice(1 - n) : s);

export function layout(m: Model, opt: { groups?: Record<string, string>; merge?: boolean; force?: boolean; view?: Record<string, View>; labels?: Labels } = {}) {
  const chars = opt.labels === "one" ? 1 : opt.labels === "none" ? 0 : undefined; // 図全体の名前の表示
  const out: Box[] = [];
  let n = 0;
  const units: Shown[] = group(m, opt.groups ?? {}, opt.merge ?? true, opt.force)
    // 指定は中の資源ごとに覚えているので、組み替えても引き継がれる
    .map((u) => (u.members.length > 1 ? { ...u, view: u.members.map((x) => opt.view?.[x.key]).find(Boolean) } : u))
    .map((u: Shown): Shown => (chars === undefined ? u : { ...u, view: { ...u.view, chars } }));
  const push = (b: Omit<Box, "id">) => { const box = { id: `c${n++}`, ...b }; out.push(box); return box; };
  // 同じ資源が複数のサブネットに描かれるので、箱はすべて覚える
  const boxOf = new Map<string, { id: string; az?: string }[]>();
  const node = (u: Shown, at: { parent?: string; x: number; y: number }) => {
    const b = push({ ...at, w: width(u), kind: "res", icon: u.type, key: u.key, sig: u.sig, members: u.members, mixed: u.mixed, cols: u.view?.cols, lines: [icons[u.type].title, ...names(u)], h: height(u) });
    const az = m.subnets.find((s) => s.id === u.subnet)?.az;
    for (const id of u.ids) boxOf.set(id, [...(boxOf.get(id) ?? []), { id: b.id, az }]);
  };
  // VPC外のサービスは種類ごとの枠にまとめ、呼び出しの順番（段）で左から右へ並べる。同じ段の枠は縦に積んで詰める
  const order: Type[] = ["user", "waf", "cloudfront", "amplify", "cognito", "apigw", "eventbridge", "stepfunctions", "ses", "firehose", "sns", "sqs", "lambda", "ecs", "batch", "dynamodb", "elasticache", "rds", "s3", "secrets"];
  const free = units.filter((r) => !r.vpc);
  const types = [...new Set([...order, ...free.map((r) => r.type)])].filter((t) => free.some((r) => r.type === t));
  const frames = types.map((type) => ({ type, items: free.filter((r) => r.type === type) }));
  type Frame = (typeof frames)[number];
  const frameOf = new Map(frames.flatMap((f) => f.items.flatMap((u) => u.ids.map((id) => [id, f] as const))));
  const links = m.edges.flatMap(([a, b]) => {
    const from = frameOf.get(a), to = frameOf.get(b);
    return from && to && from !== to ? [{ from, to, a, b }] : [];
  });
  /** 枠を段ごとの列に分ける。段は、呼び出し元をたどった最長の長さ（循環する線は数えない） */
  const columns = (set: Frame[]) => {
    const inside = links.filter((l) => set.includes(l.from) && set.includes(l.to));
    const visited = new Set<Frame>(), path = new Set<Frame>(), sorted: Frame[] = [];
    const forward: typeof inside = [];
    const visit = (f: Frame) => {
      visited.add(f); path.add(f);
      for (const l of inside.filter((l) => l.from === f)) {
        if (path.has(l.to)) continue;
        forward.push(l);
        if (!visited.has(l.to)) visit(l.to);
      }
      path.delete(f); sorted.unshift(f);
    };
    set.forEach((f) => { if (!visited.has(f)) visit(f); });
    const rank = new Map(sorted.map((f) => [f, 0]));
    for (const f of sorted) for (const l of forward) if (l.from === f) rank.set(l.to, Math.max(rank.get(l.to)!, rank.get(f)! + 1));
    // 呼び出し元がない枠は、呼び出し先のすぐ左に寄せて線を短くする（ユーザーは左端のまま）
    for (const f of set) {
      const next = forward.filter((l) => l.from === f).map((l) => rank.get(l.to)!);
      if (f.type !== "user" && next.length && !forward.some((l) => l.to === f)) rank.set(f, Math.min(...next) - 1);
    }
    const cols = [...new Set(rank.values())].sort((a, b) => a - b).map((n) => set.filter((f) => rank.get(f) === n));
    // 前の列の呼び出し元の順に並べて、線の交差を減らす
    const at = new Map<string, number>();
    for (const col of cols) {
      const key = (ids: string[]) => {
        const from = m.edges.filter(([a, b]) => ids.includes(b) && at.has(a)).map(([a]) => at.get(a)!);
        return from.length ? from.reduce((s, v) => s + v, 0) / from.length : Infinity;
      };
      const by = (x: number, y: number) => (x === y ? 0 : x - y);
      col.forEach((f) => f.items.sort((a, b) => by(key(a.ids), key(b.ids))));
      col.sort((a, b) => by(key(a.items.flatMap((u) => u.ids)), key(b.items.flatMap((u) => u.ids))));
      col.flatMap((f) => f.items).forEach((u, i) => u.ids.forEach((id) => at.set(id, i)));
    }
    return cols;
  };

  // VPC の中も左から右: 入口（ロードバランサーなど）→ パブリック → プライベート → データ。AZ は上下に並べる
  const stores = (r: Unit) => Number(r.type === "rds" || r.type === "elasticache");
  const planOf = (pile: boolean) => m.vpcs.map((v) => {
    // ロードバランサーは複数のサブネットにまたがるので、1つだけ描く
    const entry = units.filter((r) => r.vpc === v.id && !r.subnet);
    const subs = m.subnets.filter((s) => s.vpc === v.id);
    const azs = [...new Set(subs.map((s) => s.az))].sort().map((az) => {
      const holds = (id: string) => Number(units.some((r) => r.subnet === id && stores(r)));
      const list = subs.filter((s) => s.az === az)
        .sort((a, b) => Number(!!b.pub) - Number(!!a.pub) || holds(a.id) - holds(b.id) || a.cidr.localeCompare(b.cidr))
        .map((s) => ({ s, rs: units.filter((r) => r.subnet === s.id).sort((a, b) => stores(a) - stores(b)) }));
      // pile なら、同じ種類（パブリック、プライベート、データあり）のサブネットを縦に積んで横幅を抑える
      const kindOf = (x: (typeof list)[number]) => (pile ? `${x.s.pub} ${holds(x.s.id)}` : x.s.id);
      const stacks = [...new Set(list.map(kindOf))].map((k) => list.filter((x) => kindOf(x) === k));
      const tall = (c: typeof list) => c.reduce((n, x) => n + HEAD + Math.max(RH, sum(x.rs)) + P, -P);
      const colWidth = (c: typeof list) => Math.max(...c.map((x) => widest(x.rs))) + 16;
      return { az, stacks, tall, colWidth, w: P + stacks.reduce((n, c) => n + colWidth(c) + P, 0), h: 30 + Math.max(HEAD + RH, ...stacks.map(tall)) + P };
    });
    const entryW = entry.length ? widest(entry) + P : 0;
    const azW = Math.max(W + 16 + 2 * P, ...azs.map((a) => a.w));
    const body = Math.max(azs.reduce((n, a) => n + a.h + P, 0), sum(entry));
    // 中身のない VPC も、見出しが読めて箱を置ける大きさにする
    const empty = !entry.length && !azs.length;
    return { v, entry, azs, entryW, azW, w: empty ? 260 : P + entryW + (azs.length ? azW + P : 0), h: HEAD + (empty ? RH : body) + P };
  });
  let plans = planOf(false);
  // 呼び出し元がすべて VPC の外にある行き止まりのデータの置き場所は、呼び出し元の真下に横に並べる（列を増やさない）
  const under = new Map<Frame, Frame[]>();
  const hung = new Set<Frame>();
  for (const f of plans.length ? frames : []) {
    const inner = m.edges.some(([a, b]) => !frameOf.has(a) && f.items.some((u) => u.ids.includes(b)));
    const caller = links.find((l) => l.to === f)?.from;
    if (!RIGHT.includes(f.type) || inner || !caller || RIGHT.includes(caller.type) || links.some((l) => l.from === f)) continue;
    under.set(caller, [...(under.get(caller) ?? []), f]);
    hung.add(f);
  }
  const isRight = (f: Frame) => plans.length > 0 && RIGHT.includes(f.type);
  const vpcH = plans.reduce((n, p) => n + p.h + 2 * P, 0);
  // 1件だけの種類は、枠を付けても同じ名前の繰り返しになるので、箱だけ置く
  const framed = (f: Frame) => f.items.length > 1;
  const ownH = (f: Frame) => (framed(f) ? 34 + sum(f.items) + 6 : sum(f.items));
  const ownW = (f: Frame) => (framed(f) ? widest(f.items) + 16 : width(f.items[0]));
  const hungOf = (f: Frame) => under.get(f) ?? [];
  const rowW = (f: Frame) => hungOf(f).reduce((n, c) => n + ownW(c) + P, -P);
  const frameH = (f: Frame) => ownH(f) + (under.has(f) ? GAP + Math.max(...hungOf(f).map(ownH)) : 0);
  const frameW = (f: Frame) => Math.max(ownW(f), rowW(f));
  /** 枠と、その真下に置く枠の位置 */
  const spots = (f: Frame, x: number, y: number, w: number) => {
    let cx = x + (w - rowW(f)) / 2;
    return [{ f, x: x + (w - ownW(f)) / 2, y }, ...hungOf(f).map((c) => {
      const spot = { f: c, x: cx, y: y + ownH(f) + GAP };
      cx += ownW(c) + P;
      return spot;
    })];
  };
  const colH = (col: Frame[]) => col.reduce((n, f) => n + frameH(f) + P, -P);
  const colW = (col: Frame[]) => Math.max(...col.map(frameW));
  const blockW = (cols: Frame[][]) => cols.reduce((n, c) => n + colW(c) + GAP, 0);
  const blockH = (cols: Frame[][]) => Math.max(0, ...cols.map(colH));

  /** 配置の悪さ。線の交差と箱の横切りを最も重く、次に全体の形（長すぎない長方形）、最後に線の長さ。extra は VPC の大きさ */
  const score = (cols: Frame[][], extra: { w: number; h: number }) => {
    const rect = new Map<string, { x: number; y: number; w: number; h: number }>();
    let x = 0;
    for (const col of cols) {
      let y = 0;
      for (const f of col) {
        for (const at of spots(f, x, y, colW(col))) at.f.items.forEach((u, i) => {
          const r = { x: at.x + (ownW(at.f) - width(u)) / 2, y: at.y + (framed(at.f) ? 34 + offset(at.f.items, i) : 0), w: width(u), h: height(u) };
          for (const id of u.ids) rect.set(id, r);
        });
        y += frameH(f) + P;
      }
      x += colW(col) + GAP;
    }
    type R = NonNullable<ReturnType<typeof rect.get>>;
    const at = (r: R) => [r.x + r.w / 2, r.y + ICON_TOP + ICON / 2] as const;
    const pairs = links.flatMap((l) => {
      const a = rect.get(l.a), b = rect.get(l.b);
      return a && b ? [[a, b] as const] : [];
    });
    const boxes = [...new Set(rect.values())];
    const side = (p: readonly number[], q: readonly number[], r: readonly number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    let bad = 0, length = 0;
    pairs.forEach(([a, b], i) => {
      const p = at(a), q = at(b);
      length += Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      if (q[0] < p[0]) bad += 600; // 右から左に戻る線
      if (boxes.some((r) => r !== a && r !== b && Array.from({ length: 19 }, (_, k) => (k + 1) / 20)
        .some((t) => { const px = p[0] + (q[0] - p[0]) * t, py = p[1] + (q[1] - p[1]) * t; return px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h; }))) bad += 800;
      for (const [c, d] of pairs.slice(i + 1)) {
        if (c === a || c === b || d === a || d === b) continue;
        const u = at(c), v = at(d);
        if (side(p, q, u) * side(p, q, v) < 0 && side(u, v, p) * side(u, v, q) < 0) bad += 1000;
      }
    });
    const W0 = blockW(cols) + extra.w, H0 = Math.max(blockH(cols), extra.h), ratio = W0 / Math.max(H0, 1);
    const tall = cols.filter((c) => c.reduce((n, f) => n + f.items.length, 0) > 4).length;
    return bad + tall * 500 + Math.max(0, ratio - 2.2) * 200 + Math.max(0, 1.1 - ratio) * 300 + (W0 * H0) / 3000 + length / 40;
  };

  /** 行き止まりの枠を呼び出し元の下に移す、隣どうしを入れ替える、を良くなる間くり返す */
  const improve = (start: Frame[][], extra: { w: number; h: number }) => {
    let best = start, value = score(start, extra);
    for (let round = 0; round < 30; round++) {
      let next: Frame[][] | undefined;
      const consider = (cols: Frame[][]) => {
        const c = cols.filter((col) => col.length), v = score(c, extra);
        if (v < value - 1) { value = v; next = c; }
      };
      best.forEach((col, i) => col.forEach((f, j) => {
        if (j + 1 < col.length) consider(best.map((c, k) => (k === i ? [...c.slice(0, j), c[j + 1], f, ...c.slice(j + 2)] : c)));
        const callers = links.filter((l) => l.to === f).map((l) => best.findIndex((c) => c.includes(l.from))).filter((k) => k >= 0);
        const set = best.flat();
        if (f.type === "user" || f.type === "waf" || !callers.length || links.some((l) => l.from === f && set.includes(l.to))) return;
        const to = Math.max(...callers); // 右端の呼び出し元の列より左には置かない
        if (to !== i) consider(best.map((c, k) => (k === i ? c.filter((x) => x !== f) : k === to ? [...c, f] : c)));
      }));
      // 1か所の入れ替えで良くならないときは、2か所を同時に入れ替える（左右の列を一緒に直さないと解けない交差がある）
      if (!next) {
        const swaps = best.flatMap((col, i) => col.slice(1).map((_, j) => [i, j] as const));
        const swap = (cols: Frame[][], [i, j]: readonly [number, number]) => cols.map((c, k) => (k === i ? [...c.slice(0, j), c[j + 1], c[j], ...c.slice(j + 2)] : c));
        swaps.forEach((a, n) => swaps.slice(n + 1).forEach((b) => consider(swap(swap(best, a), b))));
      }
      if (!next) break;
      best = next;
    }
    return best;
  };

  const vpcW = plans.length ? Math.max(...plans.map((p) => p.w)) : 0;
  const vpcBlock = { w: vpcW, h: Math.max(vpcH - 2 * P, 0) };
  const leftCols = improve(columns(frames.filter((f) => !isRight(f) && !hung.has(f))), vpcBlock);
  const rightCols = columns(frames.filter((f) => isRight(f) && !hung.has(f)));
  // VPC の右に並べると横に長くなりすぎるときは、データの置き場所を VPC の下に並べる
  const tallest = Math.max(vpcBlock.h, blockH(leftCols));
  const asRight = (blockW(leftCols) + vpcW + blockW(rightCols)) / Math.max(tallest, blockH(rightCols), 1);
  const asBelow = (blockW(leftCols) + Math.max(vpcW, blockW(rightCols))) / Math.max(tallest + GAP + blockH(rightCols), 1);
  const below = rightCols.length > 0 && asRight > 2.2 && Math.abs(Math.log(asBelow / 1.6)) < Math.abs(Math.log(asRight / 1.6));
  let total = Math.max(vpcBlock.h, blockH(leftCols), below ? 0 : blockH(rightCols));
  let left = P;
  const put = ({ f, x, y }: { f: Frame; x: number; y: number }) => {
    if (!framed(f)) return void node(f.items[0], { x, y });
    const sec = push({ kind: "az", key: `col:${f.type}`, lines: [icons[f.type].title], x, y, w: ownW(f), h: ownH(f) });
    f.items.forEach((r, k) => node(r, { parent: sec.id, x: 8, y: 34 + offset(f.items, k) }));
  };
  const place = (f: Frame, x: number, y: number, w: number) => spots(f, x, y, w).forEach(put);
  // 列の中は上をそろえて主な流れを一直線にし、かたまり全体を上下の中央に置く
  const column = (cols: Frame[][]) => {
    const start = P;
    for (const col of cols) {
      let y = start;
      for (const c of col) {
        place(c, left, y, colW(col));
        y += frameH(c) + P;
      }
      left += colW(col) + GAP;
    }
  };
  // 真下に置くと図が縦に伸びるときは、呼び出し元の左（空きがなければ右）の列の下の空きに置く
  const beside: { list: Frame[]; x: number; y: number; w: number; h: number; down: boolean }[] = [];
  for (const [caller, list] of [...under]) {
    const i = leftCols.findIndex((c) => c.includes(caller));
    if (i < 0) continue;
    const stack = { w: Math.max(...list.map(ownW)), h: list.reduce((n, f) => n + ownH(f) + P, -P), down: true };
    const row = { w: rowW(caller), h: Math.max(...list.map(ownH)), down: false };
    const before = blockH(leftCols);
    under.delete(caller);
    const short = blockH(leftCols); // 真下に置かないときの高さ
    const xs = leftCols.map((_, k) => P + blockW(leftCols.slice(0, k)));
    const spot = [(w: number) => xs[i] - GAP - w, () => xs[i] + colW(leftCols[i]) + GAP].flatMap((at) => [stack, row].map(({ w, h, down }) => {
      const x = at(w);
      const bottoms = leftCols.flatMap((c, k) => (xs[k] < x + w + P && xs[k] + colW(c) + P > x ? [P + colH(c)] : []));
      const taken = beside.filter((o) => o.x < x + w + P && o.x + o.w + P > x).map((o) => o.y + o.h);
      return { list, x, y: Math.max(P - GAP, ...bottoms, ...taken) + GAP, w, h, down };
    })).find((o) => o.x >= P && o.y + o.h <= P + short);
    if (before > short && spot) beside.push(spot);
    else under.set(caller, list);
  }
  total = Math.max(vpcBlock.h, blockH(leftCols), below ? 0 : blockH(rightCols));
  column(leftCols);
  for (const o of beside) {
    let x = o.x, y = o.y;
    for (const f of o.list) {
      put({ f, x: o.down ? x + (o.w - ownW(f)) / 2 : x, y });
      if (o.down) y += ownH(f) + P; else x += ownW(f) + P;
    }
  }

  let top = P;
  // VPC を右に置くと横に長くなりすぎるときは、呼び出し元の列の下に置く
  const flat = (blockW(leftCols) + vpcW) / Math.max(tallest, 1);
  const stacked = (blockW(leftCols) - GAP) / (tallest + GAP + vpcBlock.h);
  // 一番高い列より右の列の下に VPC が収まる（図がほぼ縦に伸びない）なら、左へ寄せる
  const tuck = (() => {
    if (!plans.length || rightCols.length || !leftCols.length) return;
    const piled = planOf(true), w = Math.max(...piled.map((p) => p.w)), h = piled.reduce((n, p) => n + p.h + 2 * P, -2 * P);
    const xs = leftCols.map((_, k) => P + blockW(leftCols.slice(0, k)));
    const highest = leftCols.map(colH).indexOf(blockH(leftCols));
    for (let k = highest; k < leftCols.length; k++) {
      const x = xs[k] + colW(leftCols[k]) + GAP;
      const over = [
        ...leftCols.flatMap((c, j) => (xs[j] < x + w && xs[j] + colW(c) > x ? [P + colH(c)] : [])),
        ...beside.filter((o) => o.x < x + w && o.x + o.w > x).map((o) => o.y + o.h),
      ];
      // 上に何もないなら、ただ右に置くのと同じなので、下に置くかどうかの判定に任せる
      if (!over.length) continue;
      const y = Math.max(...over) + GAP;
      // 少し（1割まで）伸びるのは許して、横を詰める
      if (y + h <= P + total * 1.1) return { x, y, piled };
    }
  })();
  if (tuck) { left = tuck.x; top = tuck.y; plans = tuck.piled; }
  else if (plans.length && !rightCols.length && leftCols.length && flat > 2.2 && Math.abs(Math.log(stacked / 1.6)) < Math.abs(Math.log(flat / 1.6))) {
    const spans: { f: Frame; x: number; w: number; bottom: number }[] = [];
    let x = P;
    for (const col of leftCols) {
      const bottom = P + colH(col);
      for (const f of col) spans.push({ f, x, w: colW(col), bottom });
      x += colW(col) + GAP;
    }
    for (const o of beside) spans.push({ f: o.list[0], x: o.x, w: o.w, bottom: o.y + o.h });
    const callers = spans.filter((s) => m.edges.some(([a, b]) => !frameOf.has(b) && s.f.items.some((u) => u.ids.includes(a))));
    const center = callers.length ? callers.reduce((n, s) => n + s.x + s.w / 2, 0) / callers.length : x / 2;
    left = Math.max(P, Math.min(center - vpcW / 2, x - GAP - vpcW));
    top = Math.max(...spans.filter((s) => s.x < left + vpcW && s.x + s.w > left).map((s) => s.bottom)) + GAP;
  }
  for (const { v, entry, azs, entryW, azW, w, h } of plans) {
    const vpc = push({ kind: "vpc", key: `vpc:${v.id}`, lines: [/^VPC( |$)/.test(v.name) ? short(v.name, 24) : `VPC ${short(v.name, 24)}`, v.cidr], x: left, y: top, w, h });
    entry.forEach((r, i) => node(r, { parent: vpc.id, x: P, y: HEAD + (h - HEAD - P - sum(entry)) / 2 + offset(entry, i) }));
    let y = HEAD;
    for (const a of azs) {
      const az = push({ parent: vpc.id, kind: "az", key: `az:${v.id}:${a.az}`, lines: [a.az], x: P + entryW, y, w: azW, h: a.h });
      let sx = P;
      for (const stack of a.stacks) {
        let sy = 30;
        stack.forEach(({ s, rs }, i) => {
          const kind: Kind = s.pub === undefined ? "unknown" : s.pub ? "public" : "private";
          // 一番下の枠は AZ の下端まで伸ばして、列の下をそろえる
          const sh = i === stack.length - 1 ? a.h - P - sy : HEAD + Math.max(RH, sum(rs));
          const sb = push({ parent: az.id, kind, key: `subnet:${s.id}`, lines: [short(s.name, 22), s.cidr], x: sx, y: sy, w: a.colWidth(stack), h: sh });
          rs.forEach((r, j) => node(r, { parent: sb.id, x: 8, y: HEAD + offset(rs, j) }));
          sy += sh + P;
        });
        sx += a.colWidth(stack) + P;
      }
      y += a.h + P;
    }
    top += h + 2 * P;
  }
  if (below) {
    // 呼び出し順（列の順）に、VPC の下へ横に並べる
    let x = left, y = P + (total + vpcBlock.h) / 2 + GAP, row = 0;
    for (const f of rightCols.flat()) {
      if (x > left && x + frameW(f) > left + vpcW) { x = left; y += row + P; row = 0; }
      place(f, x, y, frameW(f));
      x += frameW(f) + GAP;
      row = Math.max(row, frameH(f));
    }
  } else {
    if (plans.length) left += vpcW + GAP;
    column(rightCols);
  }
  const edges = new Map<string, [string, string]>();
  // 箱どうしの線が、どの資源どうしの接続から来たか（名前を選んだときの強調に使う）
  const via = new Map<string, [string, string][]>();
  for (const [a, b] of m.edges) {
    const from = boxOf.get(a), to = boxOf.get(b);
    if (!from || !to) continue;
    // 箱が多い側の1つずつから、同じ AZ の相手（なければ先頭）へ線を引く
    const many = from.length >= to.length;
    for (const x of many ? from : to) {
      const y = (many ? to : from).find((o) => o.az === x.az) ?? (many ? to : from)[0];
      const [s, t] = many ? [x.id, y.id] : [y.id, x.id];
      if (s === t) continue;
      edges.set(s + " " + t, [s, t]);
      via.set(s + "\n" + t, [...(via.get(s + "\n" + t) ?? []), [a, b]]);
    }
  }
  return { boxes: out, edges: [...edges.values()], via, links: m.edges, info: m.info, skipped: m.skipped };
}

/** 枠を中身に合わせる。touched（動かした箱）を含む枠は縮め、ほかは広げるだけにする。boxes は親が先の順 */
export function enclose(boxes: Box[], touched: Set<string> = new Set()): Box[] {
  const out = boxes.map((b) => ({ ...b }));
  // 後ろから処理すると、内側の枠を広げてから外側の枠を広げられる
  for (const f of [...out].reverse()) {
    const inner = out.filter((b) => b.parent === f.id);
    if (!inner.length) continue;
    const head = f.kind === "az" ? 30 : HEAD; // 見出しの高さ
    // 中身を動かした枠は、余白が残らないように縮める（見出しの文字が入る幅は残す）
    const fit = inner.some((b) => touched.has(b.id));
    if (fit) touched.add(f.id);
    const left = fit ? Math.min(...inner.map((b) => b.x - 8)) : Math.min(0, ...inner.map((b) => b.x - 8));
    const top = fit ? Math.min(...inner.map((b) => b.y - head)) : Math.min(0, ...inner.map((b) => b.y - head));
    const title = 16 + Math.max(...f.lines.map((l) => textWidth(l)));
    f.w = Math.max(fit ? left + title : f.w, ...inner.map((b) => b.x + b.w + 8)) - left;
    f.h = Math.max(fit ? 0 : f.h, ...inner.map((b) => b.y + b.h + 6)) - top;
    f.x += left;
    f.y += top;
    for (const b of inner) { b.x -= left; b.y -= top; }
  }
  return out;
}
