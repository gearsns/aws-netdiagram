import { createSignal, For, Show } from "solid-js";
import { icons, type Type } from "../icons";
import type { Added, Note } from "../io/parse";
import { style, type Box } from "../diagram/layout";

type Kind = Type | "vpc" | "public" | "private";
const isSubnet = (t: Kind) => t === "public" || t === "private";

const title = (t: Kind) => (t === "vpc" ? "VPC" : t === "public" ? "パブリックサブネット" : t === "private" ? "プライベートサブネット" : icons[t].title);
/** 名前の候補に使う短い呼び方 */
const short = (t: Kind) => (t === "public" ? "Public" : t === "private" ? "Private" : title(t));
/** VPC とサブネットは、図の枠と同じ色の四角で表す */
const frame = (t: "vpc" | "public" | "private") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2" fill="${style[t].fill}" stroke="${style[t].stroke}" stroke-width="2"/></svg>`;
/** アイコンの下に出す短い名前（長いものだけ省略形にする） */
const LABEL: Partial<Record<Kind, string>> = {
  public: "Public", private: "Private", apigw: "API GW", lb: "LB", igw: "IGW", nat: "NAT GW", endpoint: "Endpoint",
  stepfunctions: "StepFn", secrets: "Secrets", asg: "ASG", fcknat: "fck-nat", firehose: "Firehose",
};
export const iconSrc = (t: Kind) => `data:image/svg+xml,${encodeURIComponent(t === "vpc" || isSubnet(t) ? frame(t as "vpc") : icons[t as Type].svg)}`;

/** self 以外が label を使っているか */
export const isTaken = (boxes: Box[], added: Added[], label: string, self?: string) =>
  boxes.flatMap((b) => b.members ?? []).some((m) => m.id !== self && m.name === label) || added.some((a) => a.id !== self && a.name === label);
export const usedMessage = (label: string) => `「${label}」は使われています。別の名前にしてください。`;

/** VPC を削除すると中のサブネットも消し、置いたものは VPC の外に移す。サブネットを削除したら VPC の直下に移す */
export const removeAdded = (added: Added[], a: Added) => {
  const gone = [a.id, ...added.filter((x) => isSubnet(x.type) && x.place === `vpc:${a.id}`).map((x) => x.id)];
  const inside = new Set([`vpc:${a.id}`, ...gone.map((id) => `subnet:${id}`)]);
  const to = isSubnet(a.type) ? a.place : "";
  return added.filter((x) => !gone.includes(x.id)).map((x) => (inside.has(x.place) ? { ...x, place: to } : x));
};
/** 名前を省いたときの候補（Lambda 1, Lambda 2, …） */
export const autoName = (type: Kind, boxes: Box[], added: Added[]) => {
  let n = 1;
  while (isTaken(boxes, added, `${short(type)} ${n}`)) n++;
  return `${short(type)} ${n}`;
};

export function AddPane(p: {
  added: Added[]; boxes: Box[];
  onAdded: (v: Added[]) => void; onNewNote: () => void;
  /** 一覧からのドラッグの開始と終了 */
  onDrag: (v?: { type: Kind; name: string }) => void;
}) {
  const [type, setType] = createSignal<Kind>("lambda");
  const [name, setName] = createSignal("");
  const [place, setPlace] = createSignal("");
  const [error, setError] = createSignal("");
  // サブネットを置けるのは VPC の中だけ
  const places = () => p.boxes.filter((b) => b.kind !== "res" && (isSubnet(type()) ? /^vpc:/ : /^(vpc|subnet):/).test(b.key));
  /** 選べる AZ: 読み込んだ図にあるものと、AZ-1〜3 */
  const azs = () => [...new Set([...p.boxes.filter((b) => b.key.startsWith(`az:${place().slice(4)}:`)).map((b) => b.lines[0]), "AZ-1", "AZ-2", "AZ-3"])];
  const [az, setAz] = createSignal("");
  /** VPC とユーザーは、VPC の中には置けない */
  const outside = () => type() === "vpc" || type() === "user";
  const auto = () => autoName(type(), p.boxes, p.added);
  const submit = () => {
    const label = name().trim() || auto();
    // 線をつなぐ相手を見分けられるように、同じ名前は使わない
    if (isTaken(p.boxes, p.added, label)) return setError(usedMessage(label));
    const at = !outside() && places().some((b) => b.key === place()) ? place() : "";
    if (isSubnet(type()) && !at) return setError("場所で VPC を選んでください。");
    p.onAdded([...p.added, { id: `add:${Date.now().toString(36)}`, type: type(), name: label, place: at, ...(isSubnet(type()) ? { az: azs().includes(az()) ? az() : azs()[0] } : {}) }]);
    setName(""); setError("");
  };
  return <>
    <h2>手で追加</h2>
    <div class="types" role="group" aria-label="種類">
      <For each={["vpc", "public", "private", ...Object.keys(icons)] as Kind[]}>{(t) =>
        <button aria-label={title(t)} title={title(t)} aria-pressed={type() === t} onClick={() => setType(t)}
          draggable="true" onDragStart={(e) => { e.dataTransfer!.setData("text/plain", title(t)); e.dataTransfer!.effectAllowed = "copy"; setType(t); p.onDrag({ type: t, name: name().trim() }); }} onDragEnd={() => p.onDrag()}><img draggable={false} src={iconSrc(t)} alt="" width="24" height="24" /><span>{LABEL[t] ?? title(t)}</span></button>}</For>
    </div>
    <label>名前（省略可）
      <input type="text" placeholder={auto()} value={name()} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) submit(); }} />
    </label>
    <label>場所
      <select value={outside() ? "" : place()} disabled={outside()} onChange={(e) => setPlace(e.currentTarget.value)}>
        <option value="">{isSubnet(type()) ? "VPC を選択" : "VPCの外"}</option>
        <For each={places()}>{(b) => <option value={b.key}>{b.lines[0]}</option>}</For>
      </select>
    </label>
    <Show when={isSubnet(type())}>
      <label>AZ
        <select onChange={(e) => setAz(e.currentTarget.value)}>
          <For each={azs()}>{(v) => <option value={v} selected={az() === v}>{v}</option>}</For>
        </select>
      </label>
    </Show>
    <button class="primary" onClick={submit}>追加する</button>
    <Show when={error()}><p role="alert">{error()}</p></Show>
    <h3>コメント</h3>
    <button onClick={p.onNewNote}>コメントを追加</button>
  </>;
}

/** 手で追加したもの（資源・線・コメント）の一覧。右の「図全体」に表示する */
export function ManagePane(p: {
  added: Added[]; notes: Note[]; boxes: Box[]; lines: { key: string; label: string }[];
  onRemoveLine: (key: string) => void;
  removed: { id: string; name: string }[]; onRestore: (ids: string[]) => void;
  onAdded: (v: Added[]) => void; onNotes: (v: Note[]) => void;
}) {
  const [error, setError] = createSignal("");
  const rename = (a: Added, input: HTMLInputElement) => {
    const label = input.value.trim();
    if (!label || label === a.name) { input.value = a.name; return setError(""); }
    if (isTaken(p.boxes, p.added, label, a.id)) { input.value = a.name; return setError(usedMessage(label)); }
    setError("");
    p.onAdded(p.added.map((x) => (x.id === a.id ? { ...x, name: label } : x)));
  };
  return <>
    <h3>手で追加した資源（{p.added.length}件）</h3>
    <Show when={error()}><p role="alert">{error()}</p></Show>
    <ul class="rows">
      <For each={p.added} fallback={<li>なし</li>}>{(a) => <li>
        <img src={iconSrc(a.type)} alt={title(a.type)} title={title(a.type)} width="20" height="20" />
        <input type="text" aria-label={`${a.name}の名前`} value={a.name} onChange={(e) => rename(a, e.currentTarget)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) e.currentTarget.blur(); }} />
        <button aria-label={`${a.name}を削除`} onClick={() => p.onAdded(removeAdded(p.added, a))}>削除</button>
      </li>}</For>
    </ul>
    <h3>削除した資源・枠（{p.removed.length}件）</h3>
    <ul class="rows">
      <For each={p.removed} fallback={<li>なし</li>}>{(r) => <li><span>{r.name}</span><button aria-label={`${r.name}を元に戻す`} onClick={() => p.onRestore([r.id])}>戻す</button></li>}</For>
    </ul>
    <h3>手で追加した線（{p.lines.length}件）</h3>
    <ul class="rows">
      <For each={p.lines} fallback={<li>なし</li>}>{(l) => <li><span>{l.label}</span><button onClick={() => p.onRemoveLine(l.key)}>削除</button></li>}</For>
    </ul>
    <p>線は、図で箱をクリックして右のプロパティから追加します。</p>
    <h3>コメント（{p.notes.length}件）</h3>
    <ul class="rows">
      <For each={p.notes} fallback={<li>なし</li>}>{(n) => <li>
        <textarea rows="2" aria-label="コメントの本文" value={n.text} onChange={(e) => p.onNotes(p.notes.map((x) => (x.id === n.id ? { ...x, text: e.currentTarget.value } : x)))} />
        <button onClick={() => p.onNotes(p.notes.filter((x) => x.id !== n.id))}>削除</button>
      </li>}</For>
    </ul>
  </>;
}
