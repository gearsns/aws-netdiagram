# 動作テスト

    pnpm install
    pnpm exec playwright install chromium   # 初回のみ
    pnpm test:e2e                           # ビルド → Playwright（cdk synth はしない）
    pnpm exec playwright show-report        # 結果と、各パターンのスクリーンショット

自分の CDK プロジェクトの出力を確認する場合:

    CDK_OUT=/path/to/cdk.out pnpm test:own

- テストデータ: `test/fixtures/*.template.json`（固定。Git にコミットする）
- データの元の定義: `test/cdk/app.ts`。パターンを変えるときだけ `pnpm fixtures` で作り直し、差分を確認してコミットする
- `patterns.spec.ts` = 構成パターン（P01〜P14）、`ui.spec.ts` = 画面操作とエラー（U01〜U11）
- 箱の親子関係と接続線は「draw.ioを保存」の XML で判定している
