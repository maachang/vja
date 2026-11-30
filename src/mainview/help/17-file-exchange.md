<!-- summary: 署名付きURL（S3のプリサインドURL・AzureのSAS・Google Cloudの署名付きURL）でファイルを受け渡す。vja.fetchでCSVのダウンロード・アップロード、バイナリ、Shift_JIS、BOM、有効期限、ファイル名の付け方 -->
# 署名付きURLでファイルを受け渡す（vja.fetch）

クラウドのストレージ（S3・Azure Blob Storage・Google Cloudなど）には、「期限付きで、特定のファイルだけを読み書きできるURL」（署名付きURL）を発行する仕組みがあります。管理側がユーザー・日付ごとのURLを発行し、VJAのアプリはそのURLへGET／PUTするだけでファイルを受け渡せます。アプリにアクセスキーを持たせずに済みます。

- URLの発行は、VJAの外（管理側の仕組み）で行います。VJAにURLを発行する機能はありません。
- 通信には **`vja.fetch`** を使います。通信はブラウザではなくVJAが代わりに送るので、CORSの制約を受けません。
- クラウド設定への登録は要りません。

## ダウンロード（CSVを取り込む）

```javascript
const res = await vja.fetch(url);   // url: 発行された署名付きURL
if (!res.ok) {
    await vja.app.showDialog('取得できませんでした（' + res.status + '）');
    return;
}
const rows = vja.io.parseCsv(await res.text());
vja.widget.set('grid1', rows);
```

## アップロード（テーブルの内容をCSVで置く）

```javascript
const rows = await vja.db.query('SELECT * FROM orders');
const csv = vja.io.toCsv(rows);
const res = await vja.fetch(url, { method: 'PUT', body: csv });
if (!res.ok) {
    await vja.app.showDialog('送信できませんでした（' + res.status + '）');
}
```

## 補足

- 戻り値は `{ ok, status, headers, text(), json() }` です。有効期限が切れたURLなどは、例外ではなく `ok` が `false`（`403` など）で返ります。ネットワークエラーのときだけ例外になります。
- 画像やPDFなどのバイナリは、受け取るときに `{ responseType: 'binary' }` を指定して `res.bytes()` で読みます。送るときは `body` に `Uint8Array` か `ArrayBuffer` を渡します。
- 業務のCSVはShift_JISのことがあります。その場合は `{ responseType: 'binary' }` で受け取り、`new TextDecoder('shift_jis').decode(await res.bytes())` で文字列にしてから `vja.io.parseCsv` に渡します。
- ExcelでUTF-8のCSVを開く場合は、CSVの先頭にBOM（`'﻿' + csv`）を付けます。
- 配布したアプリでは、プロジェクトに書いた値（定数など）を全員が共有します。人ごとに別のURLを使うときは、URLをプロジェクトに書かず、管理側が人ごとに渡す仕組みを別に用意してください。
- 受け渡しの単位は「ファイル」です。複数人が同じファイルを同時に書き換える同期の仕組みはありません。ファイル名にユーザーIDと日付を含めて、1人1ファイルにすると衝突しません。
