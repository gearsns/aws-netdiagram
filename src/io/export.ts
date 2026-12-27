import { grid, ICON, ICON_TOP, ROW, style, type Box } from "../diagram/layout";
import { icons } from "../icons";
import type { Note } from "./parse";
import { hits, rounded, route, type Rect, corners } from "../diagram/route";

type Diagram = { boxes: Box[]; edges: [string, string][]; notes?: Note[] };

// 経路の探索は重いので、箱の配置が同じ間は結果を使い回す（選択や拡大縮小では再計算しない）
let layoutKey = "";
const routes = new Map<string, [number, number][] | undefined>();

const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** コメントの色。default 以外は右クリックで選ぶ */
export const NOTE_COLORS: Record<string, { label: string; fill: string; stroke: string }> = {
  default: { label: "標準", fill: "#fff6bf", stroke: "#c9a800" },
  green: { label: "緑", fill: "#cfeae4", stroke: "#3d8b7d" },
  blue: { label: "青", fill: "#d6e4f5", stroke: "#4a74b5" },
  orange: { label: "オレンジ", fill: "#fbe5c0", stroke: "#b97a14" },
  red: { label: "赤", fill: "#f7d7d3", stroke: "#b8544a" },
  purple: { label: "紫", fill: "#e6daf0", stroke: "#7d579c" },
};
const noteColor = (id = "default") => NOTE_COLORS[id] ?? NOTE_COLORS.default;

const noteSize = (text: string) => {
  const lines = text.split("\n");
  return { lines, w: Math.max(80, ...lines.map((l) => [...l].reduce((n, c) => n + (c.charCodeAt(0) < 0x2000 ? 7 : 12), 16))), h: lines.length * 17 + 12 };
};

/** 強調表示する箱と線（線は「元\n先」のキー） */
export type Highlight = { nodes: Set<string>; edges: Set<string>; members?: Set<string> };

export function toSvg({ boxes, edges, notes = [] }: Diagram, opt: { hl?: Highlight; quick?: boolean; target?: string; note?: string; picks?: Set<string>; match?: Set<string>; open?: string } = {}): string {
  // 強調中は、関係のない資源の箱を薄くする
  // 検索中は、接続の強調より検索の結果を優先する
  const off = (b: Box) => (opt.match ? !b.members?.some((m) => opt.match!.has(m.key)) : !!opt.hl && !opt.hl.nodes.has(b.id));
  const dim = (b: Box) => (b.kind === "res" && off(b) ? ' opacity="0.25"' : "");
  const abs = new Map<string, { x: number; y: number; w: number; h: number }>();
  let w = 0, h = 0;
  const parentOf = new Map(boxes.map((b) => [b.id, b.parent]));
  // 枠 → 線 → 資源の箱 の順に重ねる（線が箱の上に乗らないようにする）
  const frames: string[] = [], items: string[] = [];
  const front: string[] = []; // 名前を開いた箱は、いちばん手前に描く
  boxes.forEach((box) => {
    let b = box;
    // 名前を省略していても、選んだ箱は全部の名前を出す（分解できるように）
    if (opt.open === b.id && b.members) {
      const full = b.members.map((m) => m.name), g = grid(full, b.cols);
      b = { ...b, lines: [b.lines[0], ...full], w: Math.max(b.w, g.cols * g.cw + 12), h: Math.max(b.h, 80 + (g.rows - 1) * ROW + 6) };
    }
    const p = abs.get(b.parent ?? "") ?? { x: 0, y: 0 };
    const x = p.x + b.x, y = p.y + b.y;
    abs.set(b.id, { x, y, w: b.w, h: b.h });
    w = Math.max(w, x + b.w + 14); h = Math.max(h, y + b.h + 14);
    const s = style[b.kind];
    const res = b.kind === "res";
    const img = b.icon ? `<image href="data:image/svg+xml,${encodeURIComponent(icons[b.icon].svg)}" x="${x + (b.w - ICON) / 2}" y="${y + ICON_TOP}" width="${ICON}" height="${ICON}"/>` : "";
    // 資源の箱: 1行目は種類、2行目からは名前（まとめた箱では1件ずつドラッグできる）
    const line = (l: string, i: number) => {
      // 名前は上から下、次に左の列から右の列へ並べる
      const g = grid(b.lines.slice(1), b.cols);
      const col = i ? Math.floor((i - 1) / g.rows) : 0, row = i ? (i - 1) % g.rows : 0;
      const cw = (b.w - 12) / g.cols, left = x + 6 + col * cw;
      const ty = y + ICON_TOP + ICON + 15 + (i ? 14 + row * ROW : 0);
      const full = i ? b.members?.[i - 1].name : undefined;
      const tip = full && full !== l ? `<title>${esc(full)}</title>` : "";
      const t = `${tip}<text x="${i ? left + cw / 2 : x + b.w / 2}" y="${ty}" text-anchor="middle" font-size="11"${i ? ' fill="#5b6b7f"' : ""}>${esc(l)}</text>`;
      if (!i || !b.members || b.members.length < 2) return `<g>${t}</g>`;
      const member = b.members[i - 1], picked = opt.hl?.members;
      const on = !!picked?.has(member.id);
      return `<g data-member="${esc(member.key)}"${(opt.match ? !opt.match.has(member.key) : picked && !on) ? ' opacity="0.35"' : ""}><rect x="${left}" y="${ty - 12}" width="${cw - (g.cols > 1 ? 2 : 0)}" height="${ROW}" rx="3" fill="${on ? "#ffe8cc" : "#ffffff"}" stroke="${on ? "#d9480f" : "#d5dbe3"}"/>${t}</g>`;
    };
    const text = img + b.lines.map((l, i) => res ? line(b.lines.length === 1 && (b.members?.length ?? 0) > 1 ? `${l} ×${b.members!.length}` : l, i) : `<text x="${x + 8}" y="${y + 19 + i * 16}">${esc(l)}</text>`).join("");
    (opt.open === b.id ? front : b.kind === "res" ? items : frames).push(`<g data-id="${b.id}"${dim(b)}><rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="4" fill="${s.fill}"${!res ? ` stroke="${s.stroke}"` : (b.members?.length ?? 0) > 1 ? ` fill-opacity="0.07" style="fill:${s.stroke}" stroke="${s.stroke}" stroke-width="1.5"${b.mixed ? ' stroke-dasharray="5 3"' : ""}` : ' fill-opacity="0" stroke="none"'}${s.dash ? ' stroke-dasharray="6 4"' : ""}/>${text}</g>`);
  });
  items.push(...front);
  // 線はすべて、角を丸めた縦横の折れ線で描く
  const cy = (id: string) => abs.get(id)!.y + ICON_TOP + ICON / 2; // 線はアイコンの高さにつなぐ
  const uniq = [...new Map(edges.filter(([s, t]) => abs.has(s) && abs.has(t)).map(([s, t]) => [s + "\n" + t, [s, t] as [string, string]])).values()];
  const drawn: { d: string; s: string; t: string }[] = [];
  const paths: { points: [number, number][]; others: Rect[]; s: string; t: string }[] = [];
  // 同じ箱の同じ辺に出入りする線は、辺の上下に少しずつずらしてつなぐ（相手の高さ順に並べて交差を減らす）
  const slots = new Map<string, [string, string][]>();
  const isSide = (s: string, t: string) => { const a = abs.get(s)!, b = abs.get(t)!; 
    // 箱が横に重なっていても、ほぼ同じ高さでアイコンが離れていれば左右でつなぐ
    return b.x >= a.x + a.w || a.x >= b.x + b.w || (Math.abs(b.y - a.y) < Math.min(a.h, b.h) && Math.abs(b.x + b.w / 2 - a.x - a.w / 2) > ICON);
  };
  const toRight = (s: string, t: string) => { const a = abs.get(s)!, b = abs.get(t)!; return b.x + b.w / 2 > a.x + a.w / 2; };
  for (const [s, t] of uniq) {
    if (!isSide(s, t)) continue;
    const right = toRight(s, t);
    for (const k of [s + (right ? "|R" : "|L"), t + (right ? "|L" : "|R")]) slots.set(k, [...(slots.get(k) ?? []), [s, t]]);
  }
  // 出る線どうし・入る線どうしは同じ位置にまとめる。両方ある辺につながる線は、向きで上下に分ける（両端を同じだけずらすので交差しない）
  const mixed = (box: string, sideKey: string) => { const list = slots.get(box + sideKey) ?? []; return list.some((x) => x[0] === box) && list.some((x) => x[1] === box); };
  const shift = (s: string, t: string) => { const right = toRight(s, t); return mixed(s, right ? "|R" : "|L") || mixed(t, right ? "|L" : "|R") ? (right ? -4 : 4) : 0; };
  const solid = boxes.filter((o) => o.kind === "res").map((o) => ({ id: o.id, ...abs.get(o.id)! }));
  const key = JSON.stringify([solid, boxes]);
  if (key !== layoutKey) { layoutKey = key; routes.clear(); }
  const detour = (s: string, t: string) => {
    const k = s + " " + t;
    if (!routes.has(k)) routes.set(k, route(abs.get(s)!, abs.get(t)!, [...solid, ...headers]));
    return routes.get(k);
  };
  // 線は枠の見出し（サブネット名や IP アドレス）の文字も避ける
  const headers = boxes.filter((o) => o.kind !== "res").map((o) => {
    const r = abs.get(o.id)!;
    return { x: r.x, y: r.y, w: Math.min(r.w, 16 + Math.max(...o.lines.map((l) => l.length)) * 7), h: 8 + o.lines.filter(Boolean).length * 16 };
  });
  for (const [s, t] of uniq) {
    const a = abs.get(s)!, b = abs.get(t)!;
    let points: [number, number][];
    if (isSide(s, t)) {
      const right = toRight(s, t);
      const x1 = a.x + a.w / 2 + (right ? ICON / 2 : -ICON / 2), y1 = cy(s) + shift(s, t);
      const x2 = b.x + b.w / 2 + (right ? -ICON / 2 : ICON / 2), y2 = cy(t) + shift(s, t);
      points = [[x1, y1], [(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2], [x2, y2]];
    } else {
      const down = b.y > a.y;
      const x1 = a.x + a.w / 2, y1 = a.y + (down ? a.h : ICON_TOP), x2 = b.x + b.w / 2, y2 = b.y + (down ? ICON_TOP : b.h);
      points = [[x1, y1], [x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2], [x2, y2]];
    }
    // まず中間で曲げる形にして、ほかの資源の箱を通るときだけ、避ける経路を探す
    // まとめた箱の名前の一覧は、線の両端の箱でも横切らない
    const lists = [a, b].filter((r) => r.h > 80).map((r) => ({ x: r.x + 2, y: r.y + 68, w: r.w - 4, h: r.h - 70 }));
    const others = [...solid.filter((o) => o.id !== s && o.id !== t), ...lists];
    // 斜めに離れた相手には、曲がり角が1つで済むように上下も使う: 下の相手には上から入り、上の相手へは上から出る
    if (isSide(s, t) && Math.abs(b.y - a.y) >= 60) {
      const right = toRight(s, t), down = b.y > a.y;
      const ax = a.x + a.w / 2, bx = b.x + b.w / 2;
      const corner: [number, number][] = down
        ? [[ax + (right ? ICON / 2 : -ICON / 2), cy(s)], [bx, cy(s)], [bx, b.y + ICON_TOP]]
        : [[ax, a.y + ICON_TOP], [ax, cy(t)], [bx + (right ? -ICON / 2 : ICON / 2), cy(t)]];
      if (!hits(corner, [...others, ...headers])) points = corner;
    }
    paths.push({ points: (!opt.quick && hits(points, [...others, ...headers]) && detour(s, t)) || points, others, s, t });
  }
  // 直線の途中の点が残っていると、区間の一部だけが動いて斜めになる
  for (const p of paths) p.points = corners(p.points);
  // 同じ元か同じ先の線で、近くを並んで走る区間は1本に重ねる（箱や見出しを通るようになる場合はそのまま）
  for (const axis of [0, 1]) paths.forEach((p, n) => {
    for (let i = 1; i < p.points.length - 2; i++) {
      const at = p.points[i][axis];
      if (p.points[i + 1][axis] !== at) continue;
      const span = (q: [number, number][], k: number) => [q[k][1 - axis], q[k + 1][1 - axis]].sort((x, y) => x - y);
      const [lo, hi] = span(p.points, i);
      for (const o of paths.slice(0, n).filter((o) => o.s === p.s || o.t === p.t)) {
        const k = o.points.findIndex((q, k) => k > 0 && k < o.points.length - 2 && q[axis] === o.points[k + 1][axis] && q[axis] !== at
          && Math.abs(q[axis] - at) <= 24 && span(o.points, k)[0] < hi && span(o.points, k)[1] > lo);
        if (k < 0) continue;
        const moved = p.points.map((q, j) => (j === i || j === i + 1 ? (axis ? [q[0], o.points[k][1]] : [o.points[k][0], q[1]]) : q) as [number, number]);
        if (hits(moved, [...p.others, ...headers])) continue;
        p.points = corners(moved);
        break;
      }
    }
  });
  for (const p of paths) drawn.push({ d: rounded(p.points), s: p.s, t: p.t });
  // 強調中の線はオレンジで太く、ほかは薄くする。強調する線は最後に描いて手前に出す
  const styled = drawn.map((e) => {
    const on = !!opt.hl?.edges.has(e.s + "\n" + e.t);
    const off = (!!opt.hl || !!opt.match) && !on;
    return { on, str: `<path d="${e.d}" fill="none" stroke="${on ? "#d9480f" : "#44505f"}" stroke-width="${on ? 2.4 : 1.2}"${off ? ' opacity="0.12"' : ""} marker-end="url(#${on ? "b" : "a"})" pointer-events="none"/>` };
  });
  const lines = [...styled.filter((x) => !x.on).map((x) => x.str), ...styled.filter((x) => x.on).map((x) => x.str)].join("\n");
  // まとめて選んでいる箱は、青い破線で囲む
  for (const b of boxes) {
    const r = abs.get(b.id)!;
    if (opt.picks?.has(b.key)) items.push(`<rect data-picked x="${r.x - 3}" y="${r.y - 3}" width="${r.w + 6}" height="${r.h + 6}" rx="6" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="5 3" pointer-events="none"/>`);
  }
  const marker = `<defs><marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L10 5L0 10z" fill="#44505f"/></marker><marker id="b" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto"><path d="M0 0L10 5L0 10z" fill="#d9480f"/></marker></defs>`;
  // ドラッグ中: 離すとドッキングする相手を枠で示す
  const to = opt.target ? abs.get(opt.target) : undefined;
  const drop = to ? `<g pointer-events="none"><rect x="${to.x - 6}" y="${to.y - 6}" width="${to.w + 12}" height="${to.h + 12}" rx="8" fill="#2563eb" fill-opacity="0.12" stroke="#2563eb" stroke-width="3" stroke-dasharray="8 4"/><text x="${to.x + to.w / 2}" y="${to.y + to.h + 20}" text-anchor="middle" fill="#1d4ed8" font-weight="bold">ここにドッキング</text></g>` : "";
  const comments = notes.map((n) => {
    const s = noteSize(n.text);
    w = Math.max(w, n.x + s.w + 14); h = Math.max(h, n.y + s.h + 14);
    return `<g data-note="${esc(n.id)}"><rect x="${n.x}" y="${n.y}" width="${s.w}" height="${s.h}" rx="3" fill="${noteColor(n.color).fill}" stroke="${n.id === opt.note || opt.picks?.has("note:" + n.id) ? "#2563eb" : noteColor(n.color).stroke}"${n.id === opt.note || opt.picks?.has("note:" + n.id) ? ' stroke-width="2"' : ""}/>${s.lines.map((l, i) => `<text x="${n.x + 8}" y="${n.y + 19 + i * 17}">${esc(l)}</text>`).join("")}</g>`;
  }).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" font-size="12" fill="#17202b">\n${marker}${frames.join("\n")}\n${lines}\n${items.join("\n")}\n${comments}${drop}\n</svg>`;
}

/** draw.io の文字。複数列の箱は、同じ行の名前を横に並べる */
function rows(b: Box): string[] {
  if (b.kind !== "res") return b.lines;
  const [title, ...list] = b.lines, g = grid(list, b.cols);
  return [title, ...Array.from({ length: g.rows }, (_, r) => list.filter((_, i) => i % g.rows === r).join("　"))];
}

export function toDrawio({ boxes, edges, notes = [] }: Diagram): string {
  const comments = notes.map((n) => {
    const s = noteSize(n.text);
    return `<mxCell id="${n.id}" value="${s.lines.map(esc).join("&#10;")}" style="rounded=0;html=0;align=left;verticalAlign=top;spacingLeft=6;fillColor=${noteColor(n.color).fill};strokeColor=${noteColor(n.color).stroke};" vertex="1" parent="1"><mxGeometry x="${n.x}" y="${n.y}" width="${s.w}" height="${s.h}" as="geometry"/></mxCell>`;
  }).join("\n");
  const cells = boxes.map((b) => {
    const s = style[b.kind];
    const res = b.kind === "res";
    const st = `rounded=0;whiteSpace=wrap;html=0;${res ? `align=center;verticalAlign=bottom;fillColor=none;strokeColor=${(b.members?.length ?? 0) > 1 ? s.stroke + (b.mixed ? ";dashed=1" : "") : "none"}` : `align=left;verticalAlign=top;spacingLeft=6;fillColor=${s.fill};strokeColor=${s.stroke}`};${s.dash ? "dashed=1;" : ""}${b.kind === "res" ? "" : "container=1;collapsible=0;"}`;
    const i = b.icon && icons[b.icon];
    const shape = i && (i.plain ? `shape=mxgraph.aws4.${i.drawio};` : `shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.${i.drawio};`);
    const icon = i ? `\n<mxCell id="${b.id}i" value="" style="${shape}fillColor=${i.color};strokeColor=${i.plain ? "none" : "#ffffff"};" vertex="1" parent="${b.id}"><mxGeometry x="${(b.w - ICON) / 2}" y="${ICON_TOP}" width="${ICON}" height="${ICON}" as="geometry"/></mxCell>` : "";
    return `<mxCell id="${b.id}" value="${rows(b).map(esc).join("&#10;")}" style="${st}" vertex="1" parent="${b.parent ?? "1"}"><mxGeometry x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" as="geometry"/></mxCell>` + icon;
  }).join("\n");
  return `<mxfile><diagram name="network"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>\n${cells}\n${edges.map(([s, t], n) => `<mxCell id="e${n}" style="edgeStyle=orthogonalEdgeStyle;html=0;endArrow=block;" edge="1" parent="1" source="${s}" target="${t}"><mxGeometry relative="1" as="geometry"/></mxCell>`).join("\n")}\n${comments}\n</root></mxGraphModel></diagram></mxfile>`;
}

export function download(name: string, content: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
