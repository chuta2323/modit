# modit.

**Version 1.3.2**

Inspect. Map. Modify. — データを読み解き、自在に編集する。

ブラウザ内で完結する汎用データモディファイア。外部依存なしの静的Webアプリです。

## 開発コンセプト

データ構造の把握・マッピング定義・閲覧・編集を容易にする、特定の製品や用途に依存しない汎用データ編集ツール。

- **Raw**: 編集対象の実データ。**Map**: データ位置・型・意味・編集可否を定義する再利用可能な設定。
- Setupで登録、Rawで値を編集、Mapで構造を把握・定義する。表形式を優先する。
- ブラウザ内完結。元ファイルを上書きせず、マッピング対象外を保持する。
- 黒とグリーンを基調とした端末風UI。装飾を抑え、データの視認性を優先する。意味が明確な操作はアイコン化し、必要なラベル・アクセシブルな名前を維持する。
- Mapの仕様はアプリのバージョンとは独立して管理する。

## 利用方法

1. SetupでRawとMapを任意の順に登録する。Rawの形式はBinaryまたはJSON。サンプルを開くか、Mapサンプルをダウンロードできる。
2. Rawで項目を検索・ソート・グループ別に閲覧し、値を編集する。取り消し・やり直し、変更のみの表示、DEC/HEX/BINの切替が可能。ダウンロードは編集済みコピーを出力する。
3. Mapで表形式またはJSON直接編集を使用する。Raw PreviewやRaw比較の差分から項目を追加できる。適用でRawとの整合性を検証し、保存でMapを出力する。Raw未登録でもMapを作成・保存できる。
4. Raw再登録時はMapを保持し、再検証する。不一致の場合はRawの編集・出力を無効化する。Mapの未適用編集はタブ切替で保持する。

## アプリとして使用

Chrome・Edgeのインストール機能、またはiPhone/iPadの共有メニューからホーム画面に追加できます。初回はオンラインで開き、アプリ本体のキャッシュ完了後に再起動するとオフラインでも利用できます。URL取得には通信が必要です。Raw・Mapや編集内容はPWAのキャッシュに保存しません。更新は開いているmoditの画面をすべて閉じた後、次回起動時に適用されます。

## Map v1

```json
{"version":1,"format":"binary","fields":[{"name":"Device ID","offset":0,"type":"u16","endian":"le","readOnly":true,"group":"Device"},{"name":"Mode","offset":2,"type":"u8","group":"Settings","enum":{"0":"Standby","1":"Normal"},"display":"hex"}]}
```

Binaryは固定バイト位置（0始まり）、u8/i8/u16/i16/u32/i32/f32/f64/bool。複数バイト型はendian le/be。boolは0/1。

```json
{"version":1,"format":"json","fields":[{"name":"Device ID","path":["device","id"],"type":"number"},{"name":"Enabled","path":["device","enabled"],"type":"boolean"}]}
```

JSONはUTF-8（BOMなし）、pathはキー文字列と配列インデックスの配列。型はstring/number/boolean/null。null、非有限数、安全整数範囲外の整数は読取専用。

共通の任意属性: readOnly (boolean)、group (文字列)、display (dec/hex/bin)、enum (整数値を文字列キーとするラベルのオブジェクト)。HEX/BINは安全な整数を対象とし、符号付き値は負号付きの絶対値表現。enumは整数値を選択肢として表示し、定義外の元値は変更しなければ保持する。従来のMap v1も利用できる。

Raw比較はBinaryの同一オフセット、JSONの構造・値をパス単位で比較する。Binaryの挿入・削除による位置ずれは補正しない。

## 検証

```sh
node --test test/core.test.mjs
```

## ライセンス

[MIT License](LICENSE) — Copyright (c) 2026 chuta2323.

## バージョン履歴

### 1.3.2

- 8bit風のフラットな `m.` / `>modit._` アイコンに統一。PWA、ホーム画面、faviconを更新。

### 1.3.1

- MIT Licenseを採用し、READMEとアプリに著作権・ライセンス表記を追加。

### 1.3.0

- PWA対応。インストール、オフライン起動、オリジナルアイコン、アプリ本体のみのキャッシュと安全な更新管理を追加。

### 1.2.1

- 黒とグリーンのダークテーマ、端末風のデータ表示、選択・フォーカス状態の視認性を改善。機能とMap仕様は変更なし。

### 1.2.0

- Setupの入力方式切替、Rawの2列表示、Mapの一覧と詳細設定の分離、低頻度操作の集約、通知とレスポンシブ表示を改善。
- 整数のDEC/HEX/BIN直接編集に対応。選択した基数で接頭辞なしの入力が可能（HEXのFF = 255）。0x/0bで明示指定も可能。HEX入力時の0b＋二進数字はBINとして解釈し、HEXとして扱う場合は0xを付ける。非整数・浮動小数点はDECを使用。

### 1.1.1

- Map適用と出力状態の分離、数値入力の厳密化、JSON構造差分の検出を修正。未出力表示、行単位検証、Map編集履歴・並べ替え、Raw Preview位置連動・ASCII表示、登録解除を追加。

### 1.1.0

- Setup / Raw / Mapの3タブ化、呼称の統一、表形式Map編集、任意順の登録、グループ化・ソート・Undo/Redo、Enum・数値表示切替、Raw比較を追加。

### 1.0.0

- 初期正式版としてBinary/JSONのInspect・Map・Modify、非破壊出力、入力検証、アイコン中心UI、MappingDataサンプルのダウンロードを確定。
- 実装の基準コミット: [aac9d7b](https://github.com/chuta2323/modit/commit/aac9d7b939a12f32a7ad456ee334bad3fc5241e6)。この後のバージョン記録コミットはドキュメントのみの変更。
- 確認済み: コアおよびサンプルの3テストケース（JavaScript検証環境でアサーションを実行）。ブラウザ実機での全操作と公開サイトへの反映は開発者による未確認項目。
