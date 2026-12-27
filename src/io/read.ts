/* eslint-disable @typescript-eslint/no-explicit-any */
import * as yaml from "js-yaml";

// CloudFormation の短縮タグ（!Ref など）を、JSON と同じ書き方に直して読む
const fns = ["Ref", "Condition", "GetAtt", "Sub", "Join", "Select", "Split", "ImportValue", "FindInMap", "If", "Equals", "Not", "And", "Or", "Base64", "GetAZs", "Cidr"];
const types = fns.flatMap((n) => (["scalar", "sequence", "mapping"] as const).map((kind) => new yaml.Type(`!${n}`, {
  kind,
  construct: (v: any) => ({
    [n === "Ref" || n === "Condition" ? n : `Fn::${n}`]: n === "GetAtt" && typeof v === "string" ? v.split(/\.(.*)/s).slice(0, 2) : v,
  }),
})));
const schema = yaml.CORE_SCHEMA.extend(types);
const isYaml = (s: unknown): s is string => typeof s === "string" && /^(AWSTemplateFormatVersion|Resources|Description|Parameters|Diagram)\s*:/m.test(s);

/** JSON、YAML のテンプレート、`aws cloudformation get-template` の出力のどれでも読む */
export function read(text: string): any {
  let j: any;
  try { j = JSON.parse(text); } catch (e) {
    if (!isYaml(text)) throw e;
    j = text;
  }
  j = j?.TemplateBody ?? j;
  if (typeof j !== "string") return j;
  return isYaml(j) ? yaml.load(j, { schema }) : JSON.parse(j);
}
