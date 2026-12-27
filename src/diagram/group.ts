// 同じ場所にある同じ種類の資源で、入ってくる線と出ていく線がまったく同じものを1つの箱にまとめる
import type { Model, Res } from "../io/parse";

/** 箱の中の1行。key は「この資源の、この場所の表示」を指す */
export type Member = { key: string; id: string; name: string };
/** 箱1つ分。ids は中に入っている資源。sig（種類と場所）が同じ箱どうしは手でドッキングできる。mixed は接続が違うものを含む */
export type Unit = Res & { key: string; sig: string; ids: string[]; members: Member[]; mixed: boolean };

/** groups は手で組み替えた行の「組の名前」。指定のない行は、同じ接続どうしで1組になる */
export function group(m: Model, groups: Record<string, string>, merge: boolean, force = false): Unit[] {
  const links = new Map<Unit, Set<string>>(); // 箱ごとの接続の種類数
  const units = new Map<string, Unit>();
  const seen = new Set<string>();
  for (const r of m.res) {
    // ロードバランサーは複数のサブネットにあっても VPC に1つだけ描く
    const subnet = r.type === "lb" && r.vpc ? undefined : r.subnet;
    const place = subnet ?? r.vpc ?? "";
    const key = `${r.id}@${place}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ends = (from: 0 | 1) => [...new Set(m.edges.filter((e) => e[from] === r.id).map((e) => e[1 - from]))].sort();
    const sig = JSON.stringify([r.type, place, ends(1), ends(0)]);
    const kind = JSON.stringify([r.type, place]);
    // 手で組んだ行と「同じ種類はまとめる」は、接続の違いを無視する
    const id = merge ? JSON.stringify([force || groups[key] ? kind : sig, groups[key] ?? ""]) : key;
    const u = units.get(id) ?? { ...r, subnet, key: id, sig: kind, ids: [], members: [], mixed: false };
    links.set(u, (links.get(u) ?? new Set()).add(sig));
    u.mixed = links.get(u)!.size > 1;
    u.ids.push(r.id);
    u.members.push({ key, id: r.id, name: r.name });
    units.set(id, u);
  }
  return [...units.values()].map((u) => {
    u.members.sort((a, b) => a.name.localeCompare(b.name, "ja", { numeric: true }));
    // 1つだけの箱は、まとめ直しても位置が変わらないように資源の key を使う
    return u.members.length > 1 ? u : { ...u, key: u.members[0].key };
  });
}
