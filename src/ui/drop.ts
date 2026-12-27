// 左の一覧からドラッグしたときに、ポインタの下の枠から追加先を決める
import type { Box } from "../diagram/layout";

export type Rect = { x: number; y: number; w: number; h: number };
export type Target = { place: string; az?: string; label: string; rect?: Rect; ok: boolean };

export function dropTarget(type: string, at: { x: number; y: number }, boxes: Box[], abs: (b: Box) => { x: number; y: number }): Target {
  // boxes は親が先に並ぶので、最後に当たった枠がいちばん内側
  const under = boxes.filter((b) => {
    if (!/^(vpc|subnet|az):/.test(b.key)) return false;
    const p = abs(b);
    return at.x >= p.x && at.x < p.x + b.w && at.y >= p.y && at.y < p.y + b.h;
  }).pop();
  const subnet = type === "public" || type === "private";
  let frame = under, az: string | undefined;
  if (under?.key.startsWith("az:")) az = under.lines[0];
  if (under && (under.key.startsWith("az:") || (subnet && under.key.startsWith("subnet:")))) {
    // AZ は置き場所にできないので、外側の VPC に置く
    for (let p = boxes.find((b) => b.id === under.parent); p; p = boxes.find((b) => b.id === p!.parent)) {
      if (p.key.startsWith("az:")) az = p.lines[0];
      if (p.key.startsWith("vpc:")) { frame = p; break; }
    }
  }
  const rect = frame && { ...abs(frame), w: frame.w, h: frame.h };
  const place = frame?.key ?? "";
  const name = frame ? frame.lines[0] : "VPCの外";
  if (subnet && !place) return { place, label: "サブネットは VPC の中に置きます", ok: false };
  if ((type === "vpc" || type === "user") && place) return { place, rect, label: "VPC の外に置きます", ok: false };
  return { place, az, rect, label: `追加先: ${name}${subnet && az ? ` / ${az}` : ""}`, ok: true };
}
