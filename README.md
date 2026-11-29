# modit.

**Version 1.0.0**

Inspect. Map. Modify. — データを読み解き、自在に編集する。

ブラウザ内で完結する汎用データモディファイア。外部依存なしの静的Webアプリです。

## 開発コンセプト

対応する形式のデータについて、構造の把握・マッピング定義・閲覧・編集を容易にすることを目的とする。特定の製品や用途に依存しない汎用データ編集ツールとして設計する。

- **RawData**: 編集対象の実データ。**MappingData**: データ位置・型・意味・編集可否を定義する再利用可能な設定。
- **Inspect**: 元データの構造を把握する。**Map**: マッピングを定義する。**Modify**: 表形式で値を編集し、元の形式で出力する。
- グラフィカルなノードやキャンバスではなく、データの理解と編集のしやすさを優先する。
- GitHub Pages上の静的Webアプリとして、処理をブラウザ内で完結させる。バックエンド・認証・DB・外部ライブラリは必要性が明確になるまで追加しない。
- 元ファイルを上書きせず、マッピング対象外のデータを保持する。無効な入力や定義は拒否し、任意コード実行は認めない。
- UIはモノクロ＋オレンジを基調とし、意味が明確な操作は内蔵SVGアイコンに集約する。必要な文字ラベル、ツールチップ、アクセシブルな名前を残す。
- RawData形式と取得元は必要に応じて拡張する。MappingDataの形式は現時点でJSON v1とし、アプリのバージョンとは独立して管理する。

## 利用方法

1. RawDataの形式（Binary / JSON）を選択し、ファイル選択・ドロップ・貼り付け・HTTPS URLで読み込む。サンプルも利用可能。
2. Inspectで元データを確認し、項目をMapに追加。
3. MapでMappingData（JSON v1）を作成または読み込み、「適用」。
4. Modifyで項目を検索・編集し、ダウンロードアイコンから編集済みコピーを出力。元ファイルは上書きしない。

操作ボタンはアイコン中心。フォルダーはファイルを開く、フラスコはサンプル、クリップボードは貼り付け入力の読み込み、リンクはURL取得、フロッピーは定義保存、下向き矢印は編集済みRawDataの出力、回転矢印は全編集値の破棄。各アイコンにはツールチップとアクセシブルな名前を設定。

## 公開

GitHub PagesのSettings → Pages → Deploy from a branch → main / (root) を選択。公開予定URL: https://chuta2323.github.io/modit/

ローカルでは、ルートで `python -m http.server 8000` を起動し、http://localhost:8000/ を開く。ES modulesを使用するためfile://での直接起動は対象外。

## MappingData v1

RawDataの形式をBinaryまたはJSONに選択し、MappingData欄の「サンプル」（ダウンロードアイコン）から、対応する定義のJSONファイルを取得できます。RawDataの読み込みは不要です。ダウンロードは現在の作業内容を変更しません。ヘッダーのフラスコアイコンで開く動作確認用サンプルと同じ定義です。実データに合わせて項目名・offset/path・typeなどを編集して利用してください。

```json
{"version":1,"format":"binary","fields":[{"name":"HP","offset":0,"type":"u16","endian":"le"},{"name":"Unlocked","offset":2,"type":"bool"}]}
```

Binaryは固定バイト位置（0始まり）、u8/i8/u16/i16/u32/i32/f32/f64/bool。複数バイト型はendian leまたはbe。boolは0/1。重複・重なり・範囲外は拒否。

```json
{"version":1,"format":"json","fields":[{"name":"HP","path":["player","hp"],"type":"number"},{"name":"Enabled","path":["player","enabled"],"type":"boolean"}]}
```

JSONはUTF-8（BOMなし）、pathはキー文字列と配列インデックスの配列。型はstring/number/boolean/null。null、非有限数、安全整数範囲外の整数は読取専用。重複キーは拒否。変更した値のトークンのみ差し替えるため他の値、空白、改行は維持。数値編集はJavaScriptの数値精度の範囲内。両形式とも名前は一意、任意でreadOnly:true。

## 初期版の制約

- RawData最大8 MiB、マッピング最大1000項目。JSON最大100000値、深さ128。
- URLはCORS許可された、リダイレクト不要のHTTPS直接URLのみ。GitHubの公開raw URLを利用可能。認証付きAPIや直接更新は未対応。
- バイナリは固定位置・固定長の数値とbool。可変長、文字列、ビットフィールド、繰り返し定義、チェックサム、暗号化、圧縮は未対応。
- JSONは既存のプリミティブ値の編集のみ。追加・削除、XML/CSV、複数RawData、Undo/Redo、永続保存は今後の拡張候補。
- 宣言的な定義のみ。任意コード実行なし。RawDataをアップロードしない。URL取得先には取得リクエストが送信される。
- ファイル形式固有の整合性は利用者が確認すること。元ファイルを保管する。

## 実装・検証

| ファイル | 責務 |
| --- | --- |
| `index.html` | 画面構造、内蔵SVGアイコン |
| `style.css` | レスポンシブUI、配色、アイコンの共通スタイル |
| `app.mjs` | UI状態、ファイル・URL入出力、モード切替、編集操作 |
| `core.mjs` | RawDataの解析、マッピング検証、型変換、非破壊書き戻し |
| `samples.mjs` | 動作確認用RawDataとダウンロード用MappingDataの共通サンプル定義 |
| `test/core.test.mjs` | マッピングエンジン・サンプルの回帰テスト |
| `.nojekyll` | GitHub Pagesの静的配信 |

ライブラリやビルド工程なし。開発時はREADME、既存コード、テストを正本として参照し、変更後は関連する仕様・サンプル・テストを整合させる。

```sh
node --test test/core.test.mjs
```

開発規約: https://github.com/chuta2323/personal-knowledge/blob/main/ai/context/coding-guidelines.md

## バージョン履歴

### 1.0.0

- 初期正式版としてBinary/JSONのInspect・Map・Modify、非破壊出力、入力検証、アイコン中心UI、MappingDataサンプルのダウンロードを確定。
- 実装の基準コミット: [aac9d7b](https://github.com/chuta2323/modit/commit/aac9d7b939a12f32a7ad456ee334bad3fc5241e6)。この後のバージョン記録コミットはドキュメントのみの変更。
- 確認済み: コアおよびサンプルの3テストケース（JavaScript検証環境でアサーションを実行）。ブラウザ実機での全操作と公開サイトへの反映は開発者による未確認項目。
