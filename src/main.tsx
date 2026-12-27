import { createMemo, createSignal, For, on, createEffect, Show } from "solid-js";
import { render } from "solid-js/web";
import { parse, type Added, type Links, type Note } from "./io/parse";
import { AddPane, autoName, iconSrc, isTaken, ManagePane, removeAdded } from "./ui/add";
import { dropTarget, type Rect, type Target } from "./ui/drop";
import { ObjectMenu, type MenuItem } from "./ui/object-menu";
import { Manual } from "./ui/manual";
import { enclose, grid, ICON, ICON_TOP, layout, NAME_MAX, ROW, type Box, type Labels, type View } from "./diagram/layout";
import { toDac } from "./io/dac";
import { NoteMenu, type NoteAction } from "./ui/note-menu";
import { download, toDrawio, toSvg, type Highlight } from "./io/export";
import icon from "./icon.svg?inline";
import "./ui/style.css";

/** 選択中の箱 */
type Sel = { id: string; member?: string };

const Icon = (p: { d: string }) => <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={p.d} /></svg>;
const FRAME = "M6 3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z";
const PANEL_LEFT = FRAME + "M8 6v8", PANEL_RIGHT = FRAME + "M12 6v8";
const COPY = "M7 7h9v9H7zM4 13V4h9", CHECK = "M4 10.5l4 4 8-9";

function App() {
  // 元に戻す対象: 読み込んだファイル、手で追加した線、ユーザー表示、ドラッグで動かした量（ボックスごと）
  type Doc = { files: { name: string; text: string }[]; links: Links; showUser: boolean; merge: boolean; force: boolean; groups: Record<string, string>; moved: Record<string, [number, number]>; added: Added[]; notes: Note[]; names: Record<string, string>; seats: Record<string, { x: number; y: number }>; view: Record<string, View>; labels: Labels; hidden: string[]; places: Record<string, string> };
  const [history, setHistory] = createSignal<{ past: Doc[]; now: Doc; future: Doc[] }>({ past: [], now: { files: [], links: {}, showUser: true, merge: true, force: false, groups: {}, moved: {}, added: [], notes: [], names: {}, seats: {}, view: {}, labels: "all", hidden: [], places: {} }, future: [] });
  const files = () => history().now.files;
  const moved = () => history().now.moved;
  const showUser = () => history().now.showUser;
  const merge = () => history().now.merge;
  /** 変更する前の状態を履歴に残す（中身が変わらない操作は残さない） */
  const commit = (change: Partial<Doc>) => setHistory((h) => {
    const next = { ...h.now, ...change };
    return JSON.stringify(next) === JSON.stringify(h.now) ? h : { past: [...h.past, h.now].slice(-100), now: next, future: [] };
  });
  const [zoom, setZoom] = createSignal(1);
  const [dragging, setDragging] = createSignal(false); // ドラッグ中は、線の回り込みを省いて軽くする
  const [sel, setSel] = createSignal<Sel | undefined>();
  const [noteSel, setNoteSel] = createSignal<string | undefined>(); // 選んでいるコメント
  let canvas: HTMLDivElement | undefined;
  const [mode, setMode] = createSignal<"select" | "move">("select");
  const [grid20, setGrid] = createSignal(true);
  const [snap, setSnap] = createSignal(true);
  const [leftW, setLeftW] = createSignal(200); // アイコンが3列になる幅
  const [leftOpen, setLeftOpen] = createSignal(true);
  const [allNames, setAllNames] = createSignal(false);
  const NAMES = 5;
  const [copied, setCopied] = createSignal("");
  const copy = (name: string) => navigator.clipboard.writeText(name).then(() => {
    setCopied(name);
    setTimeout(() => setCopied(""), 1500);
  }, () => setCopied(""));
  const [props, setProps] = createSignal(true); // 右のペインの表示
  const [cursor, setCursor] = createSignal<[number, number]>([0, 0]);
  let pan: { x: number; y: number; left: number; top: number } | undefined;
  let origin: { x: number; y: number } | undefined; // ドラッグする箱の、動かし始めの絶対座標
  const SNAP = 10;
  let drag: { key: string; member?: string; x: number; y: number; sx: number; sy: number; from: [number, number] } | undefined;
  let pointer: PointerEvent | undefined; // スクロールしたときに、同じ位置でドラッグを続ける
  let frame = 0;
  const EDGE = 48, SPEED = 18;
  /** ドラッグ中にポインタが端に近いほど速くスクロールする。下はツールバーの分だけ広くとる */
  const autoScroll = () => {
    frame = 0;
    if (!canvas || !pointer || !(dragging() || noteDrag?.saved || band())) return;
    const r = canvas.getBoundingClientRect();
    const speed = (p: number, min: number, max: number, near: number, far: number) =>
      p < min + near ? -SPEED * Math.min(1, (min + near - p) / near) : p > max - far ? SPEED * Math.min(1, (p - max + far) / far) : 0;
    canvas.scrollBy(speed(pointer.clientX, r.left, r.right, EDGE, EDGE), speed(pointer.clientY, r.top, r.bottom, EDGE, EDGE * 2));
    frame = requestAnimationFrame(autoScroll);
  };
  let downTarget: Element | undefined; // 押した場所（クリックの判定用）
  let travelled = 0; // ドラッグで動いた距離（小さければクリックとみなす）
  const clamp = (z: number) => Math.min(3, Math.max(0.1, z));

  // まとめて選択。中身は箱の key と "note:ID"。2件以上のときだけ使う（1件は sel / noteSel）
  const [picks, setPicks] = createSignal<string[]>([]);
  const [band, setBand] = createSignal<Rect | undefined>(); // 範囲選択の枠（図の座標）
  let banding: { x: number; y: number; add: boolean } | undefined;
  let many: { x: number; y: number; sx: number; sy: number; boxes: { key: string; from: [number, number] }[]; notes: Note[]; saved: boolean } | undefined;
  /** 画面の座標を、図の座標にする */
  const point = (e: { clientX: number; clientY: number }) => {
    const r = canvas?.querySelector("svg")?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / zoom(), y: (e.clientY - r.top) / zoom() } : { x: 0, y: 0 };
  };
  const current = () => {
    if (picks().length) return picks();
    if (noteSel()) return [`note:${noteSel()}`];
    const s = sel();
    const box = s && result().diagram?.boxes.find((b) => (s.member ? b.members?.some((x) => x.key === s.member) : b.id === s.id));
    return box ? [box.key] : [];
  };
  const choose = (list: string[]) => {
    const one = list.length === 1 ? list[0] : undefined;
    const box = result().diagram?.boxes.find((b) => b.key === one);
    setPicks(list.length > 1 ? list : []);
    setNoteSel(one?.startsWith("note:") ? one.slice(5) : undefined);
    setSel(box ? { id: box.id } : undefined);
  };
  const pickedBoxes = () => (result().diagram?.boxes ?? []).filter((b) => picks().includes(b.key));
  const pickedNotes = () => history().now.notes.filter((n) => picks().includes(`note:${n.id}`));
  const selectAll = () => choose([
    ...(result().diagram?.boxes ?? []).filter((b) => b.kind === "res").map((b) => b.key),
    ...history().now.notes.map((n) => `note:${n.id}`),
  ]);

  let noteDrag: { id: string; x: number; y: number; sx: number; sy: number; from: Note; saved: boolean } | undefined;
  const grab = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button === 2) return;
    downTarget = e.target as Element;
    travelled = 0;
    if (mode() === "move") {
      pan = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    origin = undefined;
    const extend = e.shiftKey || e.ctrlKey || e.metaKey;
    const hitNote = downTarget.closest("[data-note]")?.getAttribute("data-note");
    const hitBox = result().diagram?.boxes.find((b) => b.id === downTarget!.closest("[data-id]")?.getAttribute("data-id"));
    // Shift / Ctrl を押しているか、何もないところからのドラッグは範囲選択
    if (extend || (!hitNote && !hitBox && downTarget.closest("svg"))) {
      banding = { ...point(e), add: extend };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    // まとめて選んだものをつかんだら、全部を一緒に動かす
    if (picks().includes(hitNote ? `note:${hitNote}` : hitBox?.key ?? "")) {
      many = { x: e.clientX, y: e.clientY, sx: e.currentTarget.scrollLeft, sy: e.currentTarget.scrollTop, saved: false,
        boxes: pickedBoxes().map((b) => ({ key: b.key, from: moved()[b.key] ?? [0, 0] })), notes: pickedNotes() };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const noteId = downTarget.closest("[data-note]")?.getAttribute("data-note");
    const note = history().now.notes.find((n) => n.id === noteId);
    if (note) {
      noteDrag = { id: note.id, x: e.clientX, y: e.clientY, sx: e.currentTarget.scrollLeft, sy: e.currentTarget.scrollTop, from: note, saved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const id = downTarget.closest("[data-id]")?.getAttribute("data-id");
    const box = result().diagram?.boxes.find((b) => b.id === id);
    if (!box) return;
    const member = downTarget.closest("[data-member]")?.getAttribute("data-member") ?? undefined;
    drag = { key: box.key, member, x: e.clientX, y: e.clientY, sx: e.currentTarget.scrollLeft, sy: e.currentTarget.scrollTop, from: moved()[box.key] ?? [0, 0] };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const paper = canvas?.querySelector("svg")?.getBoundingClientRect();
    if (paper) setCursor([Math.round((e.clientX - paper.left) / zoom()), Math.round((e.clientY - paper.top) / zoom())]);
    if (pan && canvas) {
      canvas.scrollLeft = pan.left - (e.clientX - pan.x);
      canvas.scrollTop = pan.top - (e.clientY - pan.y);
      return;
    }
    pointer = e;
    if (!frame) frame = requestAnimationFrame(autoScroll);
    /** つかんだ位置からの移動量。スクロールした分も含める */
    const shift = (d: { x: number; y: number; sx: number; sy: number }) =>
      [e.clientX - d.x + (canvas?.scrollLeft ?? 0) - d.sx, e.clientY - d.y + (canvas?.scrollTop ?? 0) - d.sy];
    if (noteDrag) {
      const d = noteDrag;
      if (!d.saved && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 3) return;
      const step = snap() ? SNAP : 1;
      const at = (from: number, delta: number) => Math.max(0, Math.round((from + delta / zoom()) / step) * step);
      const first = !d.saved;
      d.saved = true;
      setHistory((h) => ({
        past: first ? [...h.past, h.now].slice(-100) : h.past, future: [],
        now: { ...h.now, notes: h.now.notes.map((n) => (n.id === d.id ? { ...n, x: at(d.from.x, shift(d)[0]), y: at(d.from.y, shift(d)[1]) } : n)) },
      }));
      return;
    }
    if (banding) {
      const from = banding, to = point(e);
      travelled = Math.max(travelled, Math.hypot(to.x - from.x, to.y - from.y) * zoom());
      if (travelled > 3) setBand({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) });
      return;
    }
    if (many) {
      const g = many, [dx, dy] = shift(g);
      travelled = Math.max(travelled, Math.hypot(e.clientX - g.x, e.clientY - g.y));
      if (travelled <= 3) return;
      const step = snap() ? SNAP : 1;
      const by = [Math.round(dx / zoom() / step) * step, Math.round(dy / zoom() / step) * step];
      const first = !g.saved;
      g.saved = true;
      setDragging(true);
      setHistory((h) => ({
        past: first ? [...h.past, h.now].slice(-100) : h.past, future: [],
        now: {
          ...h.now,
          moved: { ...h.now.moved, ...Object.fromEntries(g.boxes.map((b) => [b.key, [b.from[0] + by[0], b.from[1] + by[1]] as [number, number]])) },
          notes: h.now.notes.map((n) => {
            const from = g.notes.find((o) => o.id === n.id);
            return from ? { ...n, x: Math.max(0, from.x + by[0]), y: Math.max(0, from.y + by[1]) } : n;
          }),
        },
      }));
      return;
    }
    if (!drag) return;
    const d = drag;
    travelled = Math.max(travelled, Math.hypot(e.clientX - d.x, e.clientY - d.y));
    if (travelled <= 3) return;
    // ドラッグは、動かし始めに1回だけ履歴に残す
    if (!dragging()) {
      setHistory((h) => ({ past: [...h.past, h.now].slice(-100), now: h.now, future: [] }));
      setDragging(true);
      // まとめた箱の行を引き出すと、その1件だけの箱になる
      if (d.member) pull(d);
    }
    // 拡大縮小中も、画面上の動きと同じ距離だけ動くように倍率で割る
    const to: [number, number] = [d.from[0] + shift(d)[0] / zoom(), d.from[1] + shift(d)[1] / zoom()];
    if (snap()) {
      if (!origin) {
        const { diagram, abs } = build(history().now);
        const box = diagram.boxes.find((b) => b.key === d.key);
        const [mx, my] = history().now.moved[d.key] ?? [0, 0];
        // 動かし始める前（d.from の位置）の座標に戻して覚える
        if (box) origin = { x: abs(box).x - mx + d.from[0], y: abs(box).y - my + d.from[1] };
      }
      if (origin) {
        to[0] += Math.round((origin.x + to[0] - d.from[0]) / SNAP) * SNAP - (origin.x + to[0] - d.from[0]);
        to[1] += Math.round((origin.y + to[1] - d.from[1]) / SNAP) * SNAP - (origin.y + to[1] - d.from[1]);
      }
    }
    setHistory((h) => ({ ...h, now: { ...h.now, moved: { ...h.now.moved, [d.key]: to } } }));
  };
  let serial = 0;
  const fresh = () => `g${++serial}`; // 組の名前
  /** 保存している状態から図を組み立てる */
  const build = (doc: Doc) => {
    const model = parse(doc.files, doc.showUser, doc.added, doc.links, doc.names);
    // 読み込んだ資源の場所の変更。移し先が無いときは元のまま
    for (const [id, place] of Object.entries(doc.places)) {
      const first = model.res.find((r) => r.id === id);
      const sn = model.subnets.find((s) => `subnet:${s.id}` === place);
      const vpc = sn?.vpc ?? model.vpcs.find((v) => `vpc:${v.id}` === place)?.id;
      if (first && (vpc || place === "")) model.res = [...model.res.filter((r) => r.id !== id), { ...first, vpc, subnet: sn?.id }];
    }
    // 図から省いた資源と、その線は描かない
    const gone = new Set(doc.hidden);
    const removed = [...new Map(model.res.filter((r) => gone.has(r.id)).map((r) => [r.id, r])).values()];
    model.res = model.res.filter((r) => !gone.has(r.id));
    model.edges = model.edges.filter(([a, b]) => !gone.has(a) && !gone.has(b));
    // 省いた枠: 中身は残して、サブネットなら VPC の直下、VPC なら外に出す
    const frames = [
      ...model.vpcs.filter((v) => gone.has(`vpc:${v.id}`)).map((v) => ({ id: `vpc:${v.id}`, name: `VPC ${v.name.replace(/^VPC ?/, "")}` })),
      ...model.subnets.filter((s) => gone.has(`subnet:${s.id}`)).map((s) => ({ id: `subnet:${s.id}`, name: `サブネット ${s.name}` })),
    ];
    model.vpcs = model.vpcs.filter((v) => !gone.has(`vpc:${v.id}`));
    model.subnets = model.subnets.filter((s) => !gone.has(`subnet:${s.id}`) && !gone.has(`vpc:${s.vpc}`));
    const moved_ = model.res.map((r) => {
      const vpc = gone.has(`vpc:${r.vpc}`) ? undefined : r.vpc;
      return { ...r, vpc, subnet: vpc && !gone.has(`subnet:${r.subnet}`) ? r.subnet : undefined };
    });
    // 複数のサブネットにあった資源が、同じ場所に重ならないようにする
    model.res = [...new Map(moved_.map((r) => [`${r.id}\n${r.vpc}\n${r.subnet}`, r])).values()];
    const base = layout(model, { labels: doc.labels, groups: doc.groups, merge: doc.merge, force: doc.force, view: doc.view });
    const origin = new Map<string, { x: number; y: number; depth: number }>(); // 広げる前の左上の絶対座標と、入れ子の深さ
    const shifted = base.boxes.map((b) => {
      const p = origin.get(b.parent ?? "") ?? { x: 0, y: 0, depth: -1 };
      const depth = p.depth + 1;
      const [dx, dy] = doc.moved[b.key] ?? [0, 0];
      // 外側の枠が広がる分の余白を残して、図の左と上からはみ出さないようにする
      // 中身のある枠は中身に合わせて描くので、ここでは止めない（止めると、見た目より手前で動かなくなる）
      const frame = base.boxes.some((o) => o.parent === b.id);
      const box = frame ? { ...b, x: b.x + dx, y: b.y + dy } : { ...b, x: Math.max(depth * 14 - p.x, b.x + dx), y: Math.max(depth * 44 - p.y, b.y + dy) };
      origin.set(b.id, { x: p.x + box.x, y: p.y + box.y, depth });
      return box;
    });
    const boxes = enclose(shifted, new Set(shifted.filter((b) => doc.moved[b.key]?.some((v) => Math.abs(v) > 0.5)).map((b) => b.id)));
    for (const b of boxes) if (!b.parent) { b.x = Math.max(0, b.x); b.y = Math.max(0, b.y); }
    const byId = new Map<string, { x: number; y: number }>(); // 左上の絶対座標
    for (const b of boxes) {
      const p = byId.get(b.parent ?? "") ?? { x: 0, y: 0 };
      byId.set(b.id, { x: p.x + b.x, y: p.y + b.y });
    }
    return { removed: [...removed, ...frames], diagram: { ...base, boxes, notes: doc.notes }, abs: (b: Box) => byId.get(b.id)! };
  };
  /** doc の中で key の箱を、絶対座標 to に置いた doc を返す */
  const placed = (doc: Doc, key: string, to: { x: number; y: number }): Doc => {
    const { diagram, abs } = build(doc);
    const box = diagram.boxes.find((b) => b.key === key);
    if (!box) return doc;
    const at = abs(box), [dx, dy] = doc.moved[key] ?? [0, 0];
    return { ...doc, moved: { ...doc.moved, [key]: [dx + to.x - at.x, dy + to.y - at.y] } };
  };
  /** 図を変える操作は必ずここを通し、今ある箱と枠の位置を保つ。全体を並べるのは、初回と「配置をリセット」だけ。
   * regroup は、まとめ方そのものを切り替えるとき */
  const keep = (change: Partial<Doc>, regroup = false, after?: (doc: Doc) => Doc) => {
    const doc = history().now, old = result().built;
    if (!old?.diagram.boxes.length) return commit(change);
    const at = new Map<string, { x: number; y: number }>(), groups: Record<string, string> = regroup ? {} : { ...doc.groups };
    const taken: { x: number; y: number; w: number; h: number }[] = [];
    for (const b of old.diagram.boxes) for (const m of b.members ?? []) {
      at.set(m.key, old.abs(b));
      // サブネットの削除などで置き場所が変わった資源は、ID で元の位置を探す
      at.set(m.id, old.abs(b));
      if (!regroup) groups[m.key] = `keep:${b.members![0].key}`;
    }
    // 中身のない VPC とサブネットの枠は、箱と同じように今の位置を保つ
    const empties = (boxes: Box[]) => {
      const parent = new Map(boxes.map((b) => [b.id, b.parent]));
      const used = new Set<string>(); // 資源が入っている枠
      for (const b of boxes) if (b.kind === "res") for (let p = b.parent; p; p = parent.get(p)) used.add(p);
      return boxes.filter((b) => /^(vpc|subnet):/.test(b.key) && !used.has(b.id));
    };
    const frames = new Map(empties(old.diagram.boxes).map((b) => [b.key, old.abs(b)]));
    const seats = { ...doc.seats, ...Object.fromEntries(at) };
    const next: Doc = { ...doc, ...change, groups, seats };
    let built: ReturnType<typeof build>;
    // 位置は、手で動かした量を外した状態との差で覚え直す（下限で丸めた値を基準にすると、ずれるため）
    try { built = build({ ...next, moved: {} }); } catch { return commit(change); }
    const moved: Doc["moved"] = {};
    const res = built.diagram.boxes.filter((b) => b.kind === "res");
    const put = (b: Box, to: { x: number; y: number }) => {
      const now = built.abs(b);
      moved[b.key] = [to.x - now.x, to.y - now.y];
      if (b.kind === "res") taken.push({ ...to, w: b.w, h: b.h });
    };
    const was = (b: Box) => b.members!.map((m) => at.get(m.key)).find(Boolean)
      ?? b.members!.map((m) => at.get(m.id) ?? seats[m.key]).find(Boolean);
    const before = new Map(old.diagram.boxes.map((b) => [b.key, old.abs(b)]));
    const rect = new Map(old.diagram.boxes.map((b) => [b.key, { ...old.abs(b), w: b.w, h: b.h }]));
    const right = Math.max(0, ...old.diagram.boxes.map((b) => old.abs(b).x + b.w));
    const byId = new Map(built.diagram.boxes.map((b) => [b.id, b]));
    const contents = (b: Box) => b.members!.map((m) => m.key).sort().join("\n");
    const same = new Map(old.diagram.boxes.filter((b) => b.kind === "res").map((b) => [contents(b), old.abs(b)]));
    /** b が、今回増えた VPC（またはその中）なら、図の右へずらす量 */
    const aside = (b: Box) => {
      let top = b;
      while (top.parent) top = byId.get(top.parent)!;
      return top.kind === "vpc" && !before.has(top.key) ? right + 40 - built.abs(top).x : undefined;
    };
    const free = (to: { x: number; y: number }, b: Box) => {
      for (let hit; (hit = taken.find((o) => to.x < o.x + o.w && o.x < to.x + b.w && to.y < o.y + o.h && o.y < to.y + b.h));) to.y = hit.y + hit.h + 14;
      return to;
    };
    // 同じ箱は、そのままの位置に置く
    for (const b of res.filter((b) => same.has(contents(b)))) put(b, same.get(contents(b))!);
    // 分かれた箱・まとまった箱は、元の位置の近くの空いている場所に置く
    for (const b of res.filter((b) => !same.has(contents(b)))) { const to = was(b); if (to) put(b, free({ ...to }, b)); }
    const bottom = Math.max(0, ...taken.map((o) => o.y + o.h));
    // 空の枠は元の位置のまま。新しいサブネットは、同じ AZ の右（AZ もなければ VPC の下）に置く
    for (const b of empties(built.diagram.boxes)) {
      const parent = byId.get(b.parent ?? "");
      // 空の VPC の中の枠は、VPC と一緒に動く
      if (parent && empties(built.diagram.boxes).some((o) => o.key.startsWith("vpc:") && (o.id === parent.id || o.id === parent.parent))) continue;
      let to = before.get(b.key);
      if (!to) {
        const dx = aside(b), az = parent && rect.get(parent.key);
        const vpc = parent?.parent ? rect.get(byId.get(parent.parent)!.key) : undefined;
        if (dx !== undefined) to = { x: built.abs(b).x + dx, y: built.abs(b).y };
        else if (az) { to = { x: az.x + az.w, y: az.y + 30 }; az.w += b.w + 14; }
        else if (vpc) { to = { x: vpc.x + 14, y: vpc.y + vpc.h + 30 }; vpc.h += b.h + 44; }
        else to = { x: right + 40, y: 14 };
      }
      put(b, to);
    }
    // 新しい箱は空いている場所に置く（VPC の外のものは、図の下）
    for (const b of res.filter((b) => !was(b))) {
      // 空だった枠に置くときは、その枠の中に置く
      const frame = b.members!.map((m) => {
        const place = m.key.slice(m.key.indexOf("@") + 1);
        return frames.get(`subnet:${place}`) ?? frames.get(`vpc:${place}`);
      }).find(Boolean);
      const dx = aside(b);
      const to = frame ? { x: frame.x + (dx === undefined ? 8 : 14), y: frame.y + 44 }
        : dx !== undefined ? { x: built.abs(b).x + dx, y: built.abs(b).y }
        : b.members!.some((m) => m.key.endsWith("@")) ? { x: 14, y: bottom + 44 } : { ...built.abs(b) };
      put(b, free(to, b));
    }
    const changed = { ...change, groups, moved, seats };
    commit(after ? after({ ...doc, ...changed }) : changed);
  };
  const pull = (d: NonNullable<typeof drag>) => {
    const { diagram, abs } = build(history().now);
    const group = diagram.boxes.find((b) => b.key === d.key)!;
    const index = group.members!.findIndex((x) => x.key === d.member);
    const at = abs(group);
    let next: Doc = { ...history().now, groups: { ...history().now.groups, [d.member!]: fresh() } };
    // 2件の箱から引き出したら、残った1件は元の場所に置く
    const rest = group.members!.filter((x) => x.key !== d.member);
    if (rest.length === 1) next = placed(next, rest[0].key, at);
    // 引き出した箱は、つかんだ名前がポインタの下に来るように置く
    const g = grid(group.lines.slice(1), group.cols);
    next = placed(next, d.member!, { x: at.x + Math.floor(index / g.rows) * g.cw, y: at.y + (index % g.rows) * ROW });
    setHistory((h) => ({ ...h, now: next }));
    d.key = d.member!;
    d.from = next.moved[d.key] ?? [0, 0];
  };
  /** key の箱を今離すとドッキングする相手（同じ種類で同じ場所の箱） */
  const nearby = ({ diagram, abs }: ReturnType<typeof build>, key: string) => {
    const self = diagram.boxes.find((b) => b.key === key && b.kind === "res");
    if (!self) return;
    const cx = abs(self).x + self.w / 2, cy = abs(self).y + ICON_TOP + ICON / 2;
    const near = diagram.boxes.find((b) => b !== self && b.sig === self.sig && Math.abs(abs(b).x + b.w / 2 - cx) < b.w / 2 && cy > abs(b).y - 24 && cy < abs(b).y + b.h + 24);
    return near && { self, near };
  };
  /** ドッキングで大きくなった key の箱（と外側の枠）に重なる箱を、下へずらす */
  const settle = (doc: Doc, key: string): Doc => {
    let next = doc;
    for (let k: string | undefined = key; k;) {
      const { boxes } = build(next).diagram;
      const fixed = boxes.find((b) => b.key === k);
      if (!fixed) break;
      const done = [fixed.key];
      for (const other of boxes.filter((b) => b.parent === fixed.parent && b !== fixed).sort((a, b) => a.y - b.y)) {
        for (let i = 0; i <= done.length; i++) {
          const { diagram, abs } = build(next);
          const box = diagram.boxes.find((b) => b.key === other.key)!, a = abs(box);
          const hit = diagram.boxes.find((o) => done.includes(o.key) && a.x < abs(o).x + o.w && abs(o).x < a.x + box.w && a.y < abs(o).y + o.h && abs(o).y < a.y + box.h);
          if (!hit) break;
          next = placed(next, box.key, { x: a.x, y: abs(hit).y + hit.h + 14 });
        }
        done.push(other.key);
      }
      k = boxes.find((b) => b.id === fixed.parent)?.key;
    }
    return next;
  };
  /** 離した場所が、同じ種類の箱の上ならドッキングする */
  const dock = (key: string) => {
    const doc = history().now;
    if (!doc.merge) return;
    const built = build(doc), hit = nearby(built, key);
    if (!hit) return;
    const { self, near } = hit, { abs } = built;
    const joined = [...self.members!, ...near.members!].map((x) => x.key);
    const moved = { ...doc.moved };
    delete moved[self.key];
    delete moved[near.key];
    const label = fresh();
    const next: Doc = { ...doc, groups: { ...doc.groups, ...Object.fromEntries(joined.map((k) => [k, label])) }, moved };
    const together = build(next).diagram.boxes.find((b) => b.members?.some((x) => x.key === joined[0]))!;
    const done = settle(placed(next, together.key, abs(near)), together.key);
    setHistory((h) => ({ ...h, now: done }));
  };
  const release = () => {
    if (drag && dragging()) dock(drag.key);
    const area = band();
    if (banding && area) {
      const inside = (r: Rect) => r.x < area.x + area.w && area.x < r.x + r.w && r.y < area.y + area.h && area.y < r.y + r.h;
      const built = result().built;
      const found = [
        ...(built?.diagram.boxes ?? []).filter((b) => b.kind === "res" && inside({ ...built!.abs(b), w: b.w, h: b.h })).map((b) => b.key),
        ...history().now.notes.filter((n) => {
          const r = canvas!.querySelector<SVGGraphicsElement>(`[data-note="${CSS.escape(n.id)}"]`)?.getBBox();
          return r && inside({ x: r.x, y: r.y, w: r.width, h: r.height });
        }).map((n) => `note:${n.id}`),
      ];
      choose([...new Set([...(banding.add ? current() : []), ...found])]);
    }
    banding = undefined;
    many = undefined;
    setBand(undefined);
    drag = undefined;
    noteDrag = undefined;
    pan = undefined;
    pointer = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    setDragging(false);
  };
  const click = (e: MouseEvent) => {
    if (mode() === "move" || travelled > 3 || !downTarget) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const note = downTarget.closest("[data-note]")?.getAttribute("data-note");
      const box = result().diagram?.boxes.find((b) => b.id === downTarget!.closest("[data-id]")?.getAttribute("data-id"));
      const key = note ? `note:${note}` : box?.kind === "res" ? box.key : undefined;
      if (key) choose(current().includes(key) ? current().filter((k) => k !== key) : [...current(), key]);
      return;
    }
    setPicks([]);
    setNoteSel(downTarget.closest("[data-note]")?.getAttribute("data-note") ?? undefined);
    const id = downTarget.closest("[data-id]")?.getAttribute("data-id");
    const box = result().diagram?.boxes.find((b) => b.id === id);
    const member = downTarget.closest("[data-member]")?.getAttribute("data-member") ?? undefined;
    setSel(box?.kind === "res" ? { id: box.id, member } : undefined);
  };
  // コメントの右クリックメニューとキー操作
  const [menu, setMenu] = createSignal<{ x: number; y: number; at: { x: number; y: number }; id?: string } | undefined>();
  const [clip, setClip] = createSignal<Note | undefined>();
  let noteText: HTMLTextAreaElement | undefined;
  const [objectMenu, setObjectMenu] = createSignal<{ x: number; y: number; groups: MenuItem[][] } | undefined>();
  let nameInput: HTMLInputElement | undefined;
  const isAdded = (id: string) => history().now.added.some((a) => a.id === id);
  type Item = { id: string; key: string; name: string; box: Box };
  const membersOf = (boxes: Box[]): Item[] => boxes.flatMap((box) => (box.members ?? []).map((m) => ({ ...m, box })));
  /** 手で追加したものは消し、読み込んだ資源は図から隠す（元に戻せる） */
  const remove = (ids: string[], noteIds: string[] = []) => {
    let added = history().now.added;
    for (const id of ids) { const a = added.find((x) => x.id === id); if (a) added = removeAdded(added, a); }
    const loaded = ids.filter((id) => !isAdded(id) && result().diagram?.boxes.some((b) => b.members?.some((m) => m.id === id)));
    choose([]);
    setSel(undefined);
    keep({ added, hidden: [...new Set([...history().now.hidden, ...loaded])], notes: history().now.notes.filter((n) => !noteIds.includes(n.id)) });
  };
  /** 同じ種類を同じ場所に、手で追加した資源として増やす */
  const duplicate = (items: Item[], notes: Note[] = []) => {
    const built = result().built, boxes = result().diagram?.boxes ?? [], stamp = Date.now().toString(36);
    let added = history().now.added;
    const made: { id: string; to: { x: number; y: number } }[] = [];
    items.forEach((m, i) => {
      const at = m.key.slice(m.key.indexOf("@") + 1);
      const place = [`subnet:${at}`, `vpc:${at}`].find((k) => boxes.some((b) => b.key === k)) ?? "";
      let name = `${m.name} コピー`;
      for (let n = 2; isTaken(boxes, added, name); n++) name = `${m.name} コピー${n}`;
      const id = `add:${stamp}-${i}`, p = built!.abs(m.box);
      added = [...added, { id, type: m.box.icon!, name, place }];
      made.push({ id, to: { x: p.x + 20, y: p.y + m.box.h + 20 } });
    });
    const copies = notes.map((n, i) => ({ ...n, id: `note-${stamp}-${i}`, x: n.x + 20, y: n.y + 20 }));
    choose([]);
    keep({ added, notes: [...history().now.notes, ...copies] });
    let next = history().now;
    const keys: string[] = [];
    for (const { id, to } of made) {
      const key = result().diagram?.boxes.find((b) => b.members?.some((x) => x.id === id))?.key;
      if (key && !keys.includes(key)) { keys.push(key); next = placed(next, key, to); }
    }
    setHistory((h) => ({ ...h, now: next }));
    choose([...keys, ...copies.map((n) => `note:${n.id}`)]);
  };
  const duplicatePicks = () => duplicate(membersOf(pickedBoxes()), pickedNotes());
  const removable = () => [...new Set(membersOf(pickedBoxes()).map((m) => m.id)), ...pickedNotes().map((n) => n.id)];
  const removePicks = () => remove(membersOf(pickedBoxes()).map((m) => m.id), pickedNotes().map((n) => n.id));
  const rootItems = (): MenuItem[][] => [[
    { label: "貼り付け", key: "Ctrl+V", disabled: !clip(), run: () => noteAction("paste", undefined, menuAt) },
    { label: "すべて選択", key: "Ctrl+A", run: selectAll },
  ]];
  let menuAt = { x: 0, y: 0 };
  const openMenu = (e: MouseEvent) => {
    const target = e.target as Element;
    const id = target.closest("[data-note]")?.getAttribute("data-note") ?? undefined;
    const box = result().diagram?.boxes.find((b) => b.id === target.closest("[data-id]")?.getAttribute("data-id"));
    if (!target.closest("svg")) return;
    e.preventDefault();
    setMenu(undefined);
    setObjectMenu(undefined);
    menuAt = { x: Math.round(point(e).x), y: Math.round(point(e).y) };
    const show = (groups: MenuItem[][]) => setObjectMenu({ x: e.clientX, y: e.clientY, groups });
    if (picks().includes(id ? `note:${id}` : box?.key ?? "")) {
      return show([[
        { label: `複製（${picks().length}件）`, key: "Ctrl+D", run: duplicatePicks },
        { label: `削除（${removable().length}件）`, key: "Delete", disabled: !removable().length, run: removePicks },
      ], [{ label: "選択を解除", key: "Esc", run: () => choose([]) }]]);
    }
    setPicks([]);
    if (!id && box?.kind === "res") {
      const member = target.closest("[data-member]")?.getAttribute("data-member") ?? undefined;
      const m = box.members!.find((x) => x.key === member) ?? (box.members!.length === 1 ? box.members![0] : undefined);
      setNoteSel(undefined);
      setSel({ id: box.id, member });
      const items = membersOf([box]).filter((x) => !m || x.key === m.key);
      return show([[
        { label: "名前を変更", disabled: !m, run: () => { setProps(true); queueMicrotask(() => { nameInput?.focus(); nameInput?.select(); }); } },
        { label: "名前をコピー", disabled: !m, run: () => copy(m!.name) },
        { label: "複製", key: "Ctrl+D", run: () => duplicate(items) },
      ], [{ label: "削除", key: "Delete", run: () => remove(items.map((x) => x.id)) }]]);
    }
    if (!id) {
      const frame = box?.key.match(/^(?:vpc|subnet):(.*)$/)?.[1];
      return show(frame ? [[{ label: `${box!.lines[0]} の枠を削除`, run: () => (isAdded(frame) ? remove([frame]) : keep({ hidden: [...history().now.hidden, box!.key] })) }], ...rootItems()] : rootItems());
    }
    setSel(undefined);
    setNoteSel(id);
    const r = canvas!.querySelector("svg")!.getBoundingClientRect();
    setMenu({ x: e.clientX, y: e.clientY, at: { x: Math.round((e.clientX - r.left) / zoom()), y: Math.round((e.clientY - r.top) / zoom()) }, id });
  };
  const noteAction = (action: NoteAction, id = noteSel(), at?: { x: number; y: number }) => {
    setMenu(undefined);
    const notes = history().now.notes, i = notes.findIndex((n) => n.id === id), n = notes[i];
    const add = (from: Note, pos: { x: number; y: number }) => {
      const copy = { ...from, ...pos, id: `note-${Date.now().toString(36)}-${notes.length}` };
      commit({ notes: [...notes, copy] });
      setNoteSel(copy.id);
    };
    if (action === "paste") {
      const c = clip();
      if (c) add(c, at ?? { x: c.x + 20, y: c.y + 20 });
      return;
    }
    if (!n) return;
    if (action === "edit") { setProps(true); queueMicrotask(() => { noteText?.focus(); noteText?.select(); }); return; }
    if (action === "copy" || action === "cut") setClip({ ...n });
    if (action === "duplicate") return add(n, { x: n.x + 20, y: n.y + 20 });
    if (action === "cut" || action === "delete") { commit({ notes: notes.filter((x) => x !== n) }); setNoteSel(undefined); return; }
    if (action === "copy") return;
    // 配列の後ろほど手前に描く
    const rest = notes.filter((x) => x !== n);
    const to = action === "front" ? rest.length : action === "back" ? 0 : Math.max(0, Math.min(rest.length, i + (action === "forward" ? 1 : -1)));
    commit({ notes: [...rest.slice(0, to), n, ...rest.slice(to)] });
  };
  const noteColor = (color: string) => {
    const id = menu()?.id;
    commit({ notes: history().now.notes.map((n) => (n.id === id ? { ...n, color } : n)) });
    setMenu(undefined);
  };
  const noteKey = (e: KeyboardEvent): NoteAction | undefined => {
    const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (ctrl && key === "v") return clip() && "paste";
    if (!noteSel()) return;
    if (!ctrl) return e.key === "Delete" ? "delete" : e.key === "Enter" ? "edit" : undefined;
    if (e.code === "BracketRight") return e.shiftKey ? "front" : "forward";
    if (e.code === "BracketLeft") return e.shiftKey ? "back" : "backward";
    return key === "c" ? "copy" : key === "x" ? "cut" : key === "d" ? "duplicate" : undefined;
  };
  document.addEventListener("pointerdown", (e) => { if (!(e.target as Element).closest(".context")) { setMenu(undefined); setObjectMenu(undefined); } });
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return; // マニュアル表示中は図を操作しない
    // 入力欄やボタンの操作中は、そちらを優先する
    if ((e.target as Element).closest("input, textarea, select, button, summary")) return;
    const ctrl = e.ctrlKey || e.metaKey, pressed = e.key.toLowerCase();
    if (ctrl && pressed === "a") { e.preventDefault(); return selectAll(); }
    if (picks().length) {
      if (ctrl && pressed === "d") { e.preventDefault(); duplicatePicks(); }
      else if (e.key === "Delete" && removable().length) removePicks();
      if (!(ctrl && pressed === "v")) return;
    } else if (sel() && !noteSel()) {
      const p = picked();
      const items = p ? membersOf([p.box]).filter((x) => !p.me || x.key === p.me.key) : [];
      if (ctrl && pressed === "d" && items.length) { e.preventDefault(); return duplicate(items); }
      if (e.key === "Delete" && items.length) return remove(items.map((x) => x.id));
    }
    const action = noteKey(e);
    if (action) { e.preventDefault(); noteAction(action); }
  });
  const undo = () => {
    if (drag || many) return;
    setPicks([]);
    setSel(undefined);
    setHistory((h) => h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] } : h);
  };
  const redo = () => {
    if (drag || many) return;
    setPicks([]);
    setSel(undefined);
    setHistory((h) => h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h);
  };
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return; // マニュアル表示中は図を操作しない
    if (e.key === "Escape") { choose([]); setMenu(undefined); setObjectMenu(undefined); }
    // 入力欄の中では、ブラウザの文字の取り消しを優先する
    if (!(e.ctrlKey || e.metaKey) || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement && e.target.type === "text") return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (key === "y" || (key === "z" && e.shiftKey)) { e.preventDefault(); redo(); }
  });

  const result = createMemo(() => {
    if (!files().length && !history().now.added.length && !history().now.notes.length) return {};
    try {
      const built = build(history().now), { diagram } = built;
      return { built, diagram, svg: toSvg(diagram, { quick: dragging() }) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  // 選んだ箱・線につながるものを調べる
  const hl = createMemo<Highlight | undefined>(() => {
    const d = result().diagram, s = sel();
    if (!d || !s) return undefined;
    const nodes = new Set<string>(), edges = new Set<string>();
    // 名前を選んだときは、その1件の接続だけをたどる
    const box = s.member ? d.boxes.find((b) => b.members?.some((x) => x.key === s.member)) : undefined;
    const id = box?.members!.find((x) => x.key === s.member)!.id;
    const self = box?.id ?? s.id;
    nodes.add(self);
    for (const [a, b] of d.edges) {
      const hit = id ? d.via.get(a + "\n" + b)?.some((p) => p.includes(id)) : a === self || b === self;
      if (hit) { nodes.add(a); nodes.add(b); edges.add(a + "\n" + b); }
    }
    const members = id ? new Set([id, ...d.links.filter((p) => p.includes(id)).flat()]) : undefined;
    return { nodes, edges, members };
  });

  // 名前で検索。同じ資源が複数の場所にあれば、それぞれが候補になる
  const [query, setQuery] = createSignal("");
  const [hit, setHit] = createSignal(-1); // いま表示している候補
  const fold = (s: string) => s.normalize("NFKC").toLowerCase();
  const hits = createMemo(() => {
    const q = fold(query().trim());
    if (!q) return [];
    return (result().diagram?.boxes ?? []).flatMap((box) => (box.members ?? []).filter((m) => fold(m.name).includes(q)).map((m) => ({ box, key: m.key })));
  });
  createEffect(on(query, () => setHit(-1)));
  const [flash, setFlash] = createSignal<Rect | undefined>(); // 表示した箱を一時的に囲む
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  /** 資源を選択して、画面の外にあれば中央までスクロールする */
  const reveal = (key: string) => {
    const built = result().built;
    const box = built?.diagram.boxes.find((b) => b.members?.some((m) => m.key === key));
    const svg = canvas?.querySelector("svg");
    if (!built || !box || !svg) return;
    setPicks([]);
    setNoteSel(undefined);
    setSel({ id: box.id, member: key });
    clearTimeout(flashTimer);
    setFlash(undefined);
    // 選んだ後に描き直された実際の位置を使う（名前を開いた箱は、計算上の大きさより大きい）
    requestAnimationFrame(() => {
      const now = canvas!.querySelector("svg");
      const el = now?.querySelector(`[data-id="${box.id}"] > rect`);
      if (!now || !el) return;
      const v = canvas!.getBoundingClientRect(), o = now.getBoundingClientRect(), r = el.getBoundingClientRect();
      // 下はツールバーより上を「画面内」とする
      const bottom = Math.min(v.top + canvas!.clientHeight, document.querySelector(".toolbar")?.getBoundingClientRect().top ?? Infinity) - 8;
      const right = v.left + canvas!.clientWidth, height = bottom - v.top;
      // 画面より大きい箱は、箱の中心ではなく、選んだ名前の行を表示する
      const row = now.querySelector(`[data-member="${CSS.escape(key)}"]`)?.getBoundingClientRect();
      const t = row && (r.height > height || r.width > canvas!.clientWidth) ? row : r;
      if (t.left < v.left || t.right > right || t.top < v.top || t.bottom > bottom) {
        canvas!.scrollBy({ left: t.left + t.width / 2 - (v.left + canvas!.clientWidth / 2), top: t.top + t.height / 2 - (v.top + height / 2), behavior: "smooth" });
      }
      const z = zoom();
      setFlash({ x: (r.left - o.left) / z, y: (r.top - o.top) / z, w: r.width / z, h: r.height / z });
    });
    flashTimer = setTimeout(() => setFlash(undefined), 1600);
  };
  const jump = (step: 1 | -1) => {
    const list = hits();
    if (!list.length) return;
    const n = hit() < 0 ? (step > 0 ? 0 : list.length - 1) : (hit() + step + list.length) % list.length;
    setHit(n);
    reveal(list[n].key);
  };
  const [manual, setManual] = createSignal(false);

  // 画面に出す図（強調と倍率を反映）。保存用のSVGには、強調も倍率も入れない
  const view = createMemo(() => {
    const d = result().diagram;
    if (!d) return "";
    const z = zoom();
    const built = result().built!;
    const target = dragging() && drag && merge() ? nearby(built, drag.key)?.near.id : undefined;
    return toSvg(d, { open: history().now.labels !== "all" && sel() ? picked()?.box.id : undefined, hl: hl(), quick: dragging(), target, note: noteSel(), picks: new Set(picks()), match: query().trim() ? new Set(hits().map((h) => h.key)) : undefined }).replace(
      /^<svg (xmlns="[^"]*" )width="([\d.]+)" height="([\d.]+)"/,
      (_, ns, w, h) => `<svg ${ns}width="${Number(w) * z}" height="${Number(h) * z}"`,
    );
  });
  const size = () => {
    const m = result().svg?.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    return m ? [Number(m[1]), Number(m[2])] : undefined;
  };
  const fit = () => {
    const s = size();
    if (s && canvas) setZoom(clamp(Math.min((canvas.clientWidth - 48) / s[0], (canvas.clientHeight - 100) / s[1])));
  };

  const load = async (list?: FileList | null) => {
    // cdk.out の assets / manifest / tree は構成図の元データではないので読み飛ばす
    const skip = /(^|\.)(assets|manifest|tree)\.json$|^cdk\.out$/;
    const added = (await Promise.all([...(list ?? [])].filter((f) => !skip.test(f.name)).map(async (f) => ({ name: f.name, text: await f.text() }))));
    if (!added.length) return;
    choose([]);
    keep({ files: [...files().filter((o) => !added.some((a) => a.name === o.name)), ...added] });
  };
  // 表示用: 拡張子と、全ファイル共通の前半（ハイフン区切り）を省く
  const shortNames = () => {
    const n = files().map((f) => f.name.replace(/(\.template)?\.json$/, ""));
    if (n.length < 2) return n;
    let p = n[0];
    for (const s of n) while (!s.startsWith(p)) p = p.slice(0, -1);
    const cut = p.lastIndexOf("-") + 1;
    return n.map((s) => s.slice(cut) || s);
  };
  const total = () => result().diagram?.boxes.reduce((n, b) => n + (b.members?.length ?? 0), 0) ?? 0;
  /** 図にある資源（同じ資源が複数の場所にあるときは1つ） */
  const everyone = () => [...new Map((result().diagram?.boxes ?? []).flatMap((b) => (b.members ?? []).map((m) => [m.id, { ...m, type: b.lines[0], icon: b.icon }] as const))).values()];
  /** 線を追加（on）または削除する */
  const setLine = (from: string, to: string, on: boolean, me: { id: string; key: string }) => {
    const links = { ...history().now.links }, key = from + "\n" + to;
    // 手で追加した線の削除と、削除した線の復活は、記録を消すだけにする
    if (links[key] === !on) delete links[key];
    else links[key] = on;
    setSel({ id: "", member: me.key });
    keep({ links });
  };
  /** 資源の名前を変える。空にすると、読み込んだ資源は元の名前に戻る */
  const rename = (me: { id: string; key: string; name: string }, input: HTMLInputElement) => {
    const label = input.value.trim(), doc = history().now;
    const mine = doc.added.some((a) => a.id === me.id);
    setRenameError("");
    if (label === me.name || (!label && mine)) { input.value = me.name; return; }
    if (everyone().some((m) => m.id !== me.id && m.name === label) || doc.added.some((a) => a.id !== me.id && a.name === label)) {
      input.value = me.name;
      return setRenameError(`「${label}」は使われています。別の名前にしてください。`);
    }
    const names = { ...doc.names };
    if (label) names[me.id] = label;
    else delete names[me.id];
    keep(mine ? { added: doc.added.map((a) => (a.id === me.id ? { ...a, name: label } : a)) } : { names });
    setSel({ id: "", member: me.key });
  };
  const [renameError, setRenameError] = createSignal("");
  /** 手で追加した資源の変更。追加した直後は選択して、続けて線をつなげるようにする */
  const changeAdded = (added: Added[]) => {
    const fresh = added.find((a) => !history().now.added.some((o) => o.id === a.id));
    setSel(undefined);
    setNoteSel(undefined);
    keep({ added });
    const member = fresh && result().diagram?.boxes.flatMap((b) => b.members ?? []).find((m) => m.id === fresh.id);
    if (member) { setSel({ id: "", member: member.key }); setProps(true); }
  };
  /** コメントを追加して、すぐ本文を編集できるように選択する */
  const newNote = () => {
    const id = `note-${Date.now().toString(36)}`;
    commit({ notes: [...history().now.notes, { id, text: "コメント", x: Math.round((canvas?.scrollLeft ?? 0) / zoom()) + 20, y: Math.round((canvas?.scrollTop ?? 0) / zoom()) + 20 + (history().now.notes.length % 8) * 36 }] });
    setSel(undefined);
    setNoteSel(id);
    setProps(true);
  };
  let dragged: { type: Added["type"]; name: string } | undefined; // 一覧からドラッグ中の種類
  const [drop, setDrop] = createSignal<(Target & { x: number; y: number }) | undefined>();
  const targetOf = (e: DragEvent): Target => {
    const built = result().built;
    return dropTarget(dragged!.type, point(e), built?.diagram.boxes ?? [], (b) => built!.abs(b));
  };
  const dragOver = (e: DragEvent) => {
    if (!dragged) return;
    e.preventDefault();
    const target = targetOf(e);
    e.dataTransfer!.dropEffect = target.ok ? "copy" : "none";
    setDrop({ ...target, x: e.clientX, y: e.clientY });
  };
  const dropAdd = (e: DragEvent) => {
    if (!dragged) return;
    e.preventDefault();
    e.stopPropagation();
    const target = targetOf(e), { type } = dragged, at = point(e), boxes = result().diagram?.boxes ?? [], added = history().now.added;
    const empty = !result().svg;
    setDrop(undefined);
    if (!target.ok) return;
    const name = dragged.name && !isTaken(boxes, added, dragged.name) ? dragged.name : autoName(type, boxes, added);
    const id = `add:${Date.now().toString(36)}`;
    const subnet = type === "public" || type === "private";
    changeAdded([...added, { id, type, name, place: target.place, ...(subnet ? { az: target.az ?? "AZ-1" } : {}) }]);
    const box = result().diagram?.boxes.find((b) => b.key === `vpc:${id}` || b.key === `subnet:${id}` || b.members?.some((m) => m.id === id));
    if (!box || empty) return;
    // 落とした位置が、アイコン（枠は見出し）の中心になるように置く
    const step = snap() ? SNAP : 1, round = (v: number) => Math.round(v / step) * step;
    const next = placed(history().now, box.key, { x: round(at.x - box.w / 2), y: round(at.y - (box.kind === "res" ? ICON_TOP + ICON / 2 : 20)) });
    setHistory((h) => ({ ...h, now: next }));
  };
  const note = () => history().now.notes.find((n) => n.id === noteSel());
  /** まとめた箱の列数・文字数を変える。大きくなって重なる箱は下へずらす */
  const setView = (box: Box, change: View) => {
    const doc = history().now, keys = box.members!.map((m) => m.key);
    const next = { ...viewOf(box), ...change };
    keep({ view: { ...doc.view, ...Object.fromEntries(keys.map((k) => [k, next])) } }, false, (d) => {
      const target = build(d).diagram.boxes.find((b) => b.members?.some((m) => m.key === keys[0]));
      return target ? settle(d, target.key) : d;
    });
  };
  const viewOf = (box: Box) => box.members!.map((m) => history().now.view[m.key]).find(Boolean);
  /** 選んでいる箱と、つながる相手 */
  /** 箱が今ある場所（"subnet:ID" か "vpc:ID"。VPC の外は空） */
  const placeOf = (box: Box, key: string) => {
    const at = key.includes("@") ? key.slice(key.indexOf("@") + 1) : "";
    return [`subnet:${at}`, `vpc:${at}`].find((k) => result().diagram?.boxes.some((b) => b.key === k)) ?? "";
  };
  const placeName = (key: string) => {
    const boxes = result().diagram?.boxes ?? [], b = boxes.find((x) => x.key === key);
    if (!b) return "VPCの外";
    const az = boxes.find((x) => x.id === b.parent && x.kind === "az");
    return az ? `${b.lines[0]}（${az.lines[0]}）` : b.lines[0];
  };
  /** 資源を別の VPC・サブネットに移す */
  const move_ = (id: string, place: string) => {
    const { added, places } = history().now;
    setSel(undefined);
    keep(isAdded(id) ? { added: added.map((a) => (a.id === id ? { ...a, place } : a)) } : { places: { ...places, [id]: place } });
    const box = result().diagram?.boxes.find((b) => b.members?.some((m) => m.id === id));
    if (box) setSel({ id: box.id, member: box.members!.find((m) => m.id === id)!.key });
  };
  const picked = createMemo(() => {
    const d = result().diagram, s = sel();
    if (!d || !s) return;
    const box = d.boxes.find((b) => (s.member ? b.members?.some((x) => x.key === s.member) : b.id === s.id));
    if (!box) return;
    const id = box.members!.find((x) => x.key === s.member)?.id;
    const ids = id ? [id] : box.members!.map((x) => x.id);
    const shown = new Set(everyone().map((m) => m.id)); // 図にない相手は、名前も出せないので並べない
    const others = (from: 0 | 1) => [...new Set(d.links.filter((p) => ids.includes(p[from])).map((p) => p[1 - from]))].filter((x) => shown.has(x));
    const me = box.members!.find((x) => x.key === s.member) ?? (box.members!.length === 1 ? box.members![0] : undefined);
    return { box, me, from: others(1), to: others(0) };
  });
  const menuAction = (e: MouseEvent) => { if ((e.target as Element).closest("button")) (e.currentTarget as Element).closest("details")!.open = false; };
  document.addEventListener("pointerdown", (e) => document.querySelectorAll<HTMLDetailsElement>("details.menu[open]").forEach((d) => { if (!d.contains(e.target as Node)) d.open = false; }));
  return (
    <main
      // 画面内の画像や選択した文字は、ドラッグさせない（ファイルとして落ちたり、操作が途中で止まったりする）
      onDragStart={(e) => { if (e.target instanceof HTMLButtonElement && e.target.draggable) return; if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault(); }}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); load(e.dataTransfer?.files); }}>
      <header>
        <div class="brand">
          <img src={icon} alt="" width="24" height="24" />
          <h1>AWS構成図</h1>
          <span class="version">v{__APP_VERSION__}</span>
        </div>
        <details class="menu" name="menu">
          <summary>ファイル</summary>
          <div onClick={menuAction}>
            <label class="item">ファイルを開く<input class="visually-hidden" type="file" multiple accept=".json,.yaml,.yml,.template" onChange={(e) => { load(e.currentTarget.files); e.currentTarget.value = ""; e.currentTarget.closest("details")!.open = false; }} /></label>
            <button disabled={!result().svg} onClick={() => download("network.svg", result().svg!, "image/svg+xml")}>SVGを保存</button>
            <button disabled={!result().diagram} onClick={() => download("network.drawio", toDrawio(result().diagram!), "application/xml")}>draw.ioを保存</button>
            <button disabled={!result().diagram} onClick={() => download("network.yaml", toDac(result().diagram!), "text/yaml")}>awsdac (YAML) を保存</button>
            <button onClick={() => { setSel(undefined); commit({ files: [], links: {}, added: [], notes: [], names: {}, groups: {}, moved: {}, seats: {}, view: {} }); }} disabled={!files().length && !history().now.added.length && !history().now.notes.length}>すべて消す</button>
          </div>
        </details>
        <details class="menu" name="menu">
          <summary>ツール</summary>
          <div onClick={menuAction}>
            <button onClick={() => commit({ groups: {}, moved: {}, seats: {} })}>配置をリセット</button>
            <p class="note">次の切り替えをしても、箱の位置は保ちます（並べ直すときは「配置をリセット」）。「まとめる」の2つは手動のドッキングを解除します。</p>
              <label>名前の表示
                <select value={history().now.labels} onChange={(e) => keep({ labels: e.currentTarget.value as Labels })}>
                  <option value="all">すべて</option><option value="one">1文字</option><option value="none">非表示</option>
                </select>
              </label>
              <label><input type="checkbox" checked={showUser()} onChange={(e) => { setSel(undefined); keep({ showUser: e.currentTarget.checked }); }} />ユーザーを表示</label>
              <label><input type="checkbox" checked={merge()} onChange={(e) => { setSel(undefined); keep({ merge: e.currentTarget.checked }, true); }} />同じ接続はまとめる</label>
              <label><input type="checkbox" checked={history().now.force} disabled={!merge()} onChange={(e) => { setSel(undefined); keep({ force: e.currentTarget.checked }, true); }} />同じ種類はすべてまとめる</label>
          </div>
        </details>
        <details class="menu" name="menu">
          <summary>ヘルプ</summary>
          <div onClick={menuAction}>
            <button onClick={() => setManual(true)}>使い方マニュアル</button>
          </div>
        </details>
        <button class="icon" aria-label="元に戻す" title="元に戻す (Ctrl+Z / ⌘Z)" onClick={undo} disabled={!history().past.length}>↶</button>
        <button class="icon" aria-label="やり直す" title="やり直す (Ctrl+Y / ⇧⌘Z)" onClick={redo} disabled={!history().future.length}>↷</button>
        <span class="search">
          <input type="text" placeholder="名前で検索" aria-label="名前で検索" title="Enter で次の候補、Shift+Enter で前の候補" value={query()} onInput={(e) => setQuery(e.currentTarget.value)}
            on:keydown={(e: KeyboardEvent) => {
              if (e.isComposing) return;
              if (e.key === "Enter") { e.preventDefault(); jump(e.shiftKey ? -1 : 1); }
              else if (e.key === "Escape") { e.stopPropagation(); setQuery(""); }
            }} />
          <Show when={query().trim()}>
            <output aria-label="検索結果">{hit() < 0 || !hits().length ? `${hits().length}件` : `${Math.min(hit() + 1, hits().length)}/${hits().length}`}</output>
            <button class="icon" aria-label="検索を解除" title="検索を解除 (Esc)" onClick={() => setQuery("")}>×</button>
          </Show>
        </span>
        <a class="repo" href="https://github.com/gearsns/aws-netdiagram" target="_blank" rel="noopener noreferrer" title="ソースコード(GitHub)を新しいタブで開く">GitHub</a>
        <button class="icon side-toggle" aria-label="プロパティ" aria-pressed={props()} onClick={() => setProps((v) => !v)}><Icon d={PANEL_RIGHT} /></button>
      </header>
      <div class="body">
        <Show when={!leftOpen()}><button class="expand" aria-label="左ペインを開く" title="左ペインを開く" onClick={() => setLeftOpen(true)}><Icon d={PANEL_LEFT} /></button></Show>
        <aside class="left" classList={{ closed: !leftOpen() }} style={{ width: `${leftW()}px` }}>
          <button class="collapse" aria-label="左ペインを折りたたむ" title="折りたたむ" onClick={() => setLeftOpen(false)}><Icon d={PANEL_LEFT} /></button>
          <AddPane
            added={history().now.added}
            boxes={result().diagram?.boxes ?? []}
            onAdded={changeAdded}
            onNewNote={newNote}
            onDrag={(v) => { dragged = v; if (!v) setDrop(undefined); }}
          />
        </aside>
        <div
          class="resizer"
          classList={{ closed: !leftOpen() }}
          role="separator"
          aria-orientation="vertical"
          aria-label="左ペインの幅"
          tabindex="0"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setLeftW(Math.min(480, Math.max(160, e.clientX))); }}
          onKeyDown={(e) => { const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0; if (step) setLeftW((w) => Math.min(480, Math.max(160, w + step))); }}
        />
        <section class="stage">
          <Show when={result().error}><p role="alert">{result().error}</p></Show>
          <div
            class="canvas"
            classList={{ panning: mode() === "move" }}
            ref={(el) => {
              canvas = el;
              // Ctrl + ホイールで拡大縮小（ブラウザ全体の拡大を止めるため、passive にしない）
              el.addEventListener("wheel", (e) => {
                if (!e.ctrlKey) return;
                e.preventDefault();
                setZoom((z) => clamp(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
              }, { passive: false });
            }}
            onScroll={() => { if (pointer && (drag || noteDrag || many || banding)) move(pointer); }}
            onPointerDown={grab}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={release}
            onClick={click}
            onContextMenu={openMenu}
            onDragOver={dragOver}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(undefined); }}
            onDrop={dropAdd}
          >
            <Show when={view()} fallback={<p class="empty">JSONや左のアイコンをここにドロップ</p>}>
              <div class="paper">
                <div innerHTML={view()} />
                <Show when={flash()} keyed>{(r) => <div class="flash" style={{ left: `${r.x * zoom()}px`, top: `${r.y * zoom()}px`, width: `${r.w * zoom()}px`, height: `${r.h * zoom()}px` }} />}</Show>
                <Show when={band()}>{(r) => <div class="band" style={{ left: `${r().x * zoom()}px`, top: `${r().y * zoom()}px`, width: `${r().w * zoom()}px`, height: `${r().h * zoom()}px` }} />}</Show>
                <Show when={drop()?.rect}>{(r) => <div class="drop-hint" style={{ left: `${r().x * zoom()}px`, top: `${r().y * zoom()}px`, width: `${r().w * zoom()}px`, height: `${r().h * zoom()}px` }} />}</Show>
                <Show when={grid20()}><div class="grid" style={{ "background-size": `${20 * zoom()}px ${20 * zoom()}px` }} /></Show>
              </div>
            </Show>
          </div>
          <div class="toolbar">
            <button aria-pressed={mode() === "select"} onClick={() => setMode("select")}>選択</button>
            <button aria-pressed={mode() === "move"} onClick={() => setMode("move")}>移動</button>
            <label><input type="checkbox" checked={grid20()} onChange={(e) => setGrid(e.currentTarget.checked)} />グリッド</label>
            <label><input type="checkbox" checked={snap()} onChange={(e) => setSnap(e.currentTarget.checked)} />スナップ</label>
            <span class="zoom">
              <button onClick={() => setZoom((z) => clamp(z / 1.2))}>－</button>
              <output>{Math.round(zoom() * 100)}%</output>
              <button onClick={() => setZoom((z) => clamp(z * 1.2))}>＋</button>
              <button onClick={() => setZoom(1)}>100%</button>
              <button onClick={fit} disabled={!result().svg}>全体表示</button>
            </span>
          </div>
        </section>
        <Show when={props()}>
          <aside class="right">
            <small>プロパティ</small>
            <Show when={picks().length < 2} fallback={<>
              <h2>{picks().length}件を選択中</h2>
              <p>ドラッグすると、まとめて動きます。</p>
              <button onClick={duplicatePicks}>複製 (Ctrl+D)</button>
              <button disabled={!removable().length} onClick={removePicks}>削除（{removable().length}件）</button>
              <button onClick={() => choose([])}>選択を解除 (Esc)</button>
              <p>削除できるのは、手で追加した資源とコメントです。</p>
            </>}>
            <Show when={note()} fallback={<Show when={picked()} fallback={<>
              <h2>図全体</h2>
              <p>クリックしたものの情報を表示します。</p>
              <h3>読み込んだファイル</h3>
              <p class="files" title={files().map((f) => f.name).join("\n")}>{shortNames().join(", ") || "なし"}</p>
              <Show when={result().diagram?.skipped?.length}>
                <h3>読み込めなかった項目（{result().diagram!.skipped!.length}件）</h3>
                <ul><For each={result().diagram!.skipped}>{(s) => <li>{s}</li>}</For></ul>
              </Show>
              <ManagePane
                added={history().now.added}
                notes={history().now.notes}
                boxes={result().diagram?.boxes ?? []}
                lines={Object.entries(history().now.links).filter(([, on]) => on).flatMap(([key]) => {
                  const [a, b] = key.split("\n").map((id) => everyone().find((m) => m.id === id)?.name);
                  return a && b ? [{ key, label: `${a} → ${b}` }] : [];
                })}
                removed={result().built?.removed ?? []}
                onRestore={(ids) => keep({ hidden: history().now.hidden.filter((id) => !ids.includes(id)) })}
                onRemoveLine={(key) => { const links = { ...history().now.links }; delete links[key]; keep({ links }); }}
                onAdded={changeAdded}
                onNotes={(notes) => commit({ notes })}
              />
            </>}>
              {(p) => <>
                <h2>{p().box.lines[0]}</h2>
                <Show when={p().box.members!.find((x) => x.key === sel()?.member) ?? (p().box.members!.length === 1 ? p().box.members![0] : undefined)}>
                  {(x) => <div class="picked">
                    <span>{x().name}</span>
                    <button class="icon" aria-label="名前をコピー" title={copied() === x().name ? "コピーしました" : "名前をコピー"} onClick={() => copy(x().name)}><Icon d={copied() === x().name ? CHECK : COPY} /></button>
                  </div>}
                </Show>
                <Show when={p().me}>{(me) => <label>名前を変更
                  <input ref={nameInput} type="text" value={me().name} onChange={(e) => rename(me(), e.currentTarget)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) e.currentTarget.blur(); }} />
                </label>}</Show>
                <Show when={p().box.icon !== "user" && p().me}>{(me) => <label>配置先
                  <select onChange={(e) => move_(me().id, e.currentTarget.value)}>
                    <For each={["", ...(result().diagram?.boxes ?? []).filter((b) => /^(vpc|subnet):/.test(b.key)).map((b) => b.key)]}>{(k) =>
                      <option value={k} selected={k === placeOf(p().box, me().key)}>{placeName(k)}</option>}</For>
                  </select>
                </label>}</Show>
                <Show when={renameError()}><p role="alert">{renameError()}</p></Show>
                <Show when={p().box.members!.length > 1}>
                  <label>列数
                    <select onChange={(e) => setView(p().box, { cols: Number(e.currentTarget.value) || undefined })}>
                      <For each={[0, 1, 2, 3, 4, 5, 6]}>{(n) => <option value={n} selected={(viewOf(p().box)?.cols ?? 0) === n}>{n || "自動"}</option>}</For>
                    </select>
                  </label>
                  <label>名前の文字数
                    <input type="number" min="1" max="60" value={viewOf(p().box)?.chars ?? NAME_MAX}
                      onChange={(e) => {
                        const chars = Math.min(60, Math.max(1, Math.round(Number(e.currentTarget.value)) || NAME_MAX));
                        e.currentTarget.value = String(chars);
                        setView(p().box, { chars });
                      }} />
                  </label>
                </Show>
                <h3>名前（{p().box.members!.length}件）</h3>
                <ul>{p().box.members!.filter((x, i) => allNames() || i < NAMES || sel()?.member === x.key).map((x) => <li><button aria-pressed={sel()?.member === x.key} title={sel()?.member === x.key ? "もう一度押すと解除" : undefined} onClick={() => setSel({ id: p().box.id, member: sel()?.member === x.key ? undefined : x.key })}>{x.name}</button></li>)}</ul>
                <Show when={p().box.members!.length > NAMES}>
                  <button onClick={() => setAllNames((v) => !v)}>{allNames() ? "一部だけ表示" : `すべて表示（${p().box.members!.length}件）`}</button>
                </Show>
                <For each={[["呼び出し元", "from"], ["呼び出し先", "to"]] as const}>{([title, side]) => <>
                  <h3>{title}</h3>
                  <ul class="rows">
                    <For each={p()[side]} fallback={<li>なし</li>}>{(other) => <li>
                      <Show when={everyone().find((m) => m.id === other)}>{(m) => <>
                        <Show when={m().icon}>{(t) => <img src={iconSrc(t())} alt={m().type} title={m().type} width="20" height="20" />}</Show>
                        <button class="link" title="画面内に表示" onClick={() => {
                          const key = result().diagram?.boxes.flatMap((b) => b.members ?? []).find((x) => x.id === other)?.key;
                          if (key) reveal(key);
                        }}>{m().name}</button>
                      </>}</Show>
                      <Show when={p().me}>{(me) => <button onClick={() => side === "from" ? setLine(other, me().id, false, me()) : setLine(me().id, other, false, me())}>削除</button>}</Show>
                    </li>}</For>
                  </ul>
                  <Show when={p().me} fallback={<p>上の名前を選ぶと、線を編集できます。</p>}>
                    {(me) => <select aria-label={`${title}を追加`} onChange={(e) => {
                      const other = e.currentTarget.value;
                      e.currentTarget.value = "";
                      if (other) side === "from" ? setLine(other, me().id, true, me()) : setLine(me().id, other, true, me());
                    }}>
                      <option value="">＋ {title}を追加</option>
                      <For each={everyone().filter((m) => m.id !== me().id && !p()[side].includes(m.id))}>{(m) => <option value={m.id}>{m.name}（{m.type}）</option>}</For>
                    </select>}
                  </Show>
                </>}</For>
                <Show when={history().now.added.find((a) => a.id === p().me?.id)}>
                  {(a) => <button onClick={() => changeAdded(removeAdded(history().now.added, a()))}>この資源を削除</button>}
                </Show>
                <button onClick={() => setSel(undefined)}>選択を解除 (Esc)</button>
                <Show when={p().me && result().diagram?.info.get(p().me!.id)}>
                  {(info) => <div class="detail">
                    <For each={info().summary}>{(line) => <p><strong>{line}</strong></p>}</For>
                    <For each={info().sections}>{(s) => <>
                      <h3>{s.title}</h3>
                      <ul><For each={s.rows}>{(row) => <li>{row}</li>}</For></ul>
                    </>}</For>
                  </div>}
                </Show>
              </>}
            </Show>}>
              {(n) => <>
                <h2>コメント</h2>
                <label>本文
                  <textarea ref={noteText} rows="6" value={n().text} onChange={(e) => { const text = e.currentTarget.value, id = n().id; commit({ notes: history().now.notes.map((x) => (x.id === id ? { ...x, text } : x)) }); }} />
                </label>
                <button onClick={() => { commit({ notes: history().now.notes.filter((x) => x.id !== n().id) }); setNoteSel(undefined); }}>コメントを削除</button>
                <button onClick={() => setNoteSel(undefined)}>選択を解除 (Esc)</button>
              </>}
            </Show>
            </Show>
          </aside>
        </Show>
      </div>
      <Show when={manual()}><Manual close={() => setManual(false)} /></Show>
      <Show when={menu()} keyed>{(m) => <NoteMenu x={m.x} y={m.y} onNote={!!m.id} canPaste={!!clip()}
        color={history().now.notes.find((n) => n.id === m.id)?.color}
        onAction={(a) => noteAction(a, m.id, a === "paste" ? m.at : undefined)} onColor={noteColor} />}</Show>
      <Show when={objectMenu()} keyed>{(m) => <ObjectMenu x={m.x} y={m.y} groups={m.groups} onClose={() => setObjectMenu(undefined)} />}</Show>
      <Show when={drop()}>{(d) => <div class="drop-label" classList={{ ng: !d().ok }} style={{ left: `${d().x + 14}px`, top: `${d().y + 14}px` }}>{d().label}</div>}</Show>
      <footer>
        <span>{mode() === "select" ? "選択モード" : "移動モード"}</span>
        <span>全{total()}件</span>
        <span>X {cursor()[0]} / Y {cursor()[1]}</span>
        <span class="hint">{mode() === "select" ? "ドラッグで移動、Shift＋クリックや余白のドラッグで複数選択、右クリックでメニュー、Ctrl＋ホイールで拡大縮小" : "ドラッグで画面をスクロール、Ctrl＋ホイールで拡大縮小"}</span>
      </footer>
    </main>
  );
}

render(() => <App />, document.getElementById("root")!);
