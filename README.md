# AWS構成図

AWS CLIの出力やCloudFormationのテンプレートから、\
AWS構成図を自動で描くツールです。\
ブラウザで動き、読み込んだファイルは外部に送信されません。

- 公開版：<https://gearsns.github.io/aws-netdiagram/>
- リポジトリ：<https://github.com/gearsns/aws-netdiagram>

## できること

- ファイルを読み込むだけで、構成図を自動で配置します。
- 箱の移動、資源や線の追加、コメントの書き込みができます。
- 同じ接続を持つ資源は、1つの箱にまとめて表示します。
- 資源を名前で検索し、画面内に表示できます。
- WAFのルールやセキュリティグループの内容を確認できます。
- SVG、draw.io、awsdac\
  （YAML）の形式で保存できます。

## 対応している入力

- AWS CLIの出力\
  （JSON）
- CloudFormationのテンプレート\
  （JSON / YAML）
- `cdk synth` で作られたテンプレート
- awsdac\
  （diagram-as-code）のYAML

## はじめかた

Node.jsと [pnpm](https://pnpm.io/) が必要です。\
（Node.js 22で動作を確認しています）

```bash
pnpm install
pnpm dev
```

ターミナルに表示されたURLを、ブラウザで開きます。\
開いた画面にファイルをドロップすると、構成図が表示されます。

## ビルド

```bash
pnpm build     # dist/ に出力
pnpm preview   # ビルド結果を確認
```

ビルド版では、CSPで外部との通信を禁止しています。

## マニュアル

入力ファイルの作り方や画面の操作は、\
[操作マニュアル](docs/manual.md)を参照してください。\
アプリの「ヘルプ」→「使い方マニュアル」でも読めます。

![画面全体](docs/images/overview.png)

## GitHub Pagesで公開する

リポジトリの「Settings」→「Pages」で、\
「Source」を「GitHub Actions」にします。\
`main` ブランチにpushすると、テストのあとに公開します。

## ライセンス

[MIT License](LICENSE)です。\
AWSのアイコンはAWSの利用条件に従い、\
MITライセンスの対象外です。

## 開発

```
src/
├── main.tsx    画面全体
├── icons.ts    アイコンと資源の種類
├── io/         読み込みと書き出し
├── diagram/    まとめ、配置、線の経路
└── ui/         画面の部品とスタイル
test/           Playwrightのテストとテストデータ
```

マニュアルの画像は `pnpm screenshots` で撮り直せます。

テストの実行方法は、\
[test/README.md](test/README.md)を参照してください。
