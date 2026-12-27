// cdk synth の結果で test/fixtures を置き換える（パターンを変えるときだけ手動で実行）
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

rmSync("../fixtures", { recursive: true, force: true });
mkdirSync("../fixtures");
for (const f of readdirSync("../cdk.out").filter((f) => f.endsWith(".template.json")))
  cpSync(`../cdk.out/${f}`, `../fixtures/${f}`);
