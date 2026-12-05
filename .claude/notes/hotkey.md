# フォームのホットキー（HotKey:Ctrl+S 形式のフォームイベント、2026-12-02）

## 仕様
- フォームのイベント名が `HotKey:<キー>`（例 `HotKey:Ctrl+S`、`HotKey:F5`）。キーごとに別イベント（`form.events["HotKey:Ctrl+S"]`がYAML、`_js_HotKey:Ctrl+S`がJS）。登録はフォームイベント欄の「⌨ ホットキー ＋追加」→登録ダイアログ（キーを実際に押して登録）。YAMLが空でも登録だけ残り、削除できる。
- **対象のキー**: 単独は F1〜F12 と Escape だけ。文字キー（英数字・Enter）は Ctrl と組み合わせる（Ctrl+Shift も可）。F1〜F12・Escape は Shift 付きも可。**Alt は対象外**。Macでは Cmd を Ctrl として扱う。
- **登録不可**: Ctrl+C/V/X/A/Z/Y、Ctrl+Shift+Z、Ctrl+Shift+V（入力欄のコピー・貼り付け・元に戻す・やり直し・書式なし貼り付け）。Tab・Shift+Tab・矢印・Home/End・PageUp/Down・Delete・Insert・Space（入力欄のカーソル移動・削除・フォーカス移動と重なる）。Alt との組み合わせ。2つの文字キーの同時押し（「Tab＋Z」のようなものはキーイベント上存在しない。キーイベントは修飾キー＋文字キー1つ）。
- 照合は実行側。生成されるHTML（`src/bun/events-js.ts` の `buildEventsJs`）が `document` の `keydown` に登録し、一致したらブラウザ標準の動作を止めて `_vjaRun("form", イベント名, event, {type:"hotKey", hotkey})` を呼ぶ。長押し（`event.repeat`）は無視。Altを押している間は一致しない。**AIにはキー判定を書かせない**（`prompt-def.js` のイベント別ヒントで「キーは確認済み。getKey等を呼ぶな」と指示）。
- 共通処理は `src/shared/hotkey.ts`（正規化・検証・キーイベント→正規形）。実行側へ埋め込む関数は文字列`HOTKEY_EVENT_JS`で、デザイナー側(TS)も同じ文字列を評価して使う（二重実装を避ける）。デザイナーの素の`<script>`へは`bridge.ts`が`window.vjaHotkey`で公開。キー名は`KeyboardEvent.code`（KeyS/Digit1）から取る。

## なぜ専用イベントにしたか（7Bの測定、2026-12-02）
- 既存のフォーム`KeyDown`でも「F5で…」は書けるが、7Bは不安定だった: 文章形式のYAML（「F5キーが押されたら〜」）は0/5（`isEnter()`でEnterを判定した）。分岐形式（「F5 キーが押された場合:」）は5/5。「Ctrl+F」は0/5で、`getKey() === "F"`（Ctrl+Fの実際のkey値は小文字の`"f"`なので実機では動かない）と、フォーカス移動に`vja.widget.show`（正しくは`vja.trigger.focus`）を書いた。大文字小文字の誤りはモック検証では見つからない。
- 専用イベントではキー判定が不要になり、`HotKey:F5`/`HotKey:Ctrl+S`/`HotKey:Escape`の3ケース×5回が15/15（キー判定の混入なし）。
- 別件（ホットキーとは無関係）: 「フォーカスを移す」に`vja.widget.show`を使う弱点が既存にある（`vja.trigger.focus`が正しい）。未対応。

## 使えるキー/使えないキーの調査（2026-12-02、ネット調査）
調べた範囲では、**Electrobunの画面（WebView2/WKWebView/WebKitGTK）でどのキーがページに届くかの記述は見つからなかった**。以下は一般的なブラウザ・個別のwebview実装の情報。vjaでの実測が必要（下の確認キー一覧）。
- ページから止められない（OS/ブラウザが先に処理）: Escape（全画面解除等）、Alt+Tab、Cmd+Tab、Windowsキー、Alt+F4、PrtScn。普通のブラウザではCtrl+N/Ctrl+W/Ctrl+T/Ctrl+Tab/Ctrl+PageUp・PageDownも止められない（Chromeが最も厳格。タブの無いvjaの画面に当てはまるかは不明）。出典: MDN Keyboard API（https://developer.mozilla.org/en-US/docs/Web/API/Keyboard_API）、Chrome Keyboard Lock（https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock）、System Keyboard Lock の提案（https://garykac.github.io/system-keyboard-lock/）、W3C議論（https://lists.w3.org/Archives/Public/public-webapps-github/2016Jan/0255.html）。
- **Windows（WebView2）**: 既定でブラウザのアクセラレータキーが有効（`AreBrowserAcceleratorKeysEnabled`が既定true）。Ctrl+F/F3（検索）、Ctrl+P（印刷）、Ctrl+R/F5（再読み込み）、Ctrl+±（拡大縮小）、**F12・Ctrl+Shift+C（開発者ツール）**、戻る/進む/検索の各キーが対象。Home/End/PageUp/PageDown/Ctrl+X/C/V/A/Zは無効化されず常に有効。ページの`preventDefault`でこれらを止められるか、ElectrobunがこのスイッチをOFFにしているかは未確認。Altの組み合わせは、別イベントで届く・ホストに取られるという報告がある（https://weblog.west-wind.com/posts/2021/Apr/15/WebView2-Forwarding-Alt-Keys-to-a-Host-WPF-Window）。出典: https://learn.microsoft.com/microsoft-edge/webview2/concepts/browser-features
- **Linux/Mac（WebKit）**: Altの組み合わせはページではなくホストへ渡る報告（https://bugs.webkit.org/show_bug.cgi?id=200464）。素のWKWebViewは、フォーカスがある間、Cmd+W/Cmd+Nなどをメニューを通さずに処理する報告がある。Cmd+C/V/X/Aは標準の「編集」メニューが無いと効かない（vjaはmacOS用に`index.ts`で編集メニューを設定済み）。Cmd+Qの扱いは未確認、Cmd+H/Cmd+Mの情報は見つからなかった。
- 入力欄の編集ショートカット（Win/Linux/Mac）: やり直しはCtrl+Y（Win）/Cmd+Shift+Z（Mac）で、多くのアプリはCtrl+Shift+Zも受ける。単語削除はCtrl+Backspace/Delete（Win）。Webの入力欄ではCtrl+Shift+Vが書式なし貼り付け。出典: https://en.wikipedia.org/wiki/Table_of_keyboard_shortcuts

## 本物のキーが届くかの確認キー一覧（Windows/Mac/Linuxの実機で手で確認する。未実施）
登録ダイアログ（フォームイベント欄「⌨ ホットキー ＋追加」）の入力欄でキーを押し、表示されるか（届く）を見る。さらに、そのキーで実行ウィンドウを動かし、標準動作（再読み込み・開発者ツール等）が一緒に出ないかを見る。
- F1〜F12（特に **F5、F11、F12**）、Escape
- Ctrl+S、Ctrl+D、Ctrl+Enter、Ctrl+Shift+S
- Ctrl+W、Ctrl+N、Ctrl+T、Ctrl+P、Ctrl+F、Ctrl+R、Ctrl+Tab、Ctrl+Shift+I（普通のブラウザで止められないキー。vjaで届くか）
- Mac: Cmd+S、Cmd+W、Cmd+N、Cmd+Q、Cmd+H、Cmd+M
結果は、このノートへ表で書き足す。結果が出るまで、F12等を登録不可には**していない**（実測してから決める）。

## テスト
- `bun test`: `src/shared/hotkey.test.ts`（キー表記・検証・キーイベント変換）、`src/bun/events-js.test.ts`（生成JSを偽のDOMで実行し、「こう押された」でホットキーが動くか・標準動作が止まるか・動かないケース・Mac）。
- 実機E2E: `bun run mcp/hotkey-dialog-e2e.ts`（登録ダイアログへの擬似キー押下17項目。`bridge.ts`のテスト専用窓口`testHotkeyKey`/`testHotkeyAdd`）。
- 未実施: 本物のキーボード入力。実行ウィンドウでの実際のキー押下（実行ウィンドウは別ウィンドウでテスト窓口が無い）。上の確認キー一覧を手で行う。
- `buildEventsJs`は`index.ts`から`events-js.ts`へ切り出した（`index.ts`は`electrobun/bun`を読むため`bun test`で直接importできない）。

## 未対応・保留
- 見た目の小さな課題: 「＋追加」ボタンが薄い、登録ダイアログの入力欄が暗いテーマの中で真っ白。
- ヘルプ・READMEへの記載: 済み（`help/02-event-editor.md`の本文「キー操作で動かす（ホットキー）」、README）。
- **ヘルプの振り分け（2026-12-02）**: 02の要約に「ショートカットキー（ホットキー）の登録、F5やCtrl+Sのキー操作で検索や保存の処理を動かす」を足した。「F5キーを押したら…」「ショートカットキーを登録するには？」「ホットキーを設定したい」「キー操作で処理を動かしたい」が02に届く（5点）。63問は51/57のまま。最初に足した「…を押したときに処理を動かす」の形では、「F5キーを押したら…」「ショートカットキーを登録するには？」が0点のままだった（要約は「押したとき」、質問は「登録するには」「実行したい」で言い回しがずれた）。「Ctrl+Sで保存できるようにしたい」は、プロジェクト保存のショートカットを書いた05が最高点で、02は5点（意味が2通りあるため、そのまま）。

## アプリ共通ホットキー（2026-12-05）
- どの画面でも効くホットキー。アプリイベント編集画面の「⌨ ＋追加」で登録し、`appEvents["HotKey:F1"]`（JS）/`["HotKey:F1_yaml"]`等に保存（`getEventField("appev", …)`）。タブはonStart/onExitの横に並び、ホットキーのタブには「🗑 削除」が出る。
- **実行は画面側**（フォームのホットキーと同じ）。onStart/onExitはBun側で`vja.db/session/log`しか無いが、共通ホットキーは`vja.form.navigate`等が使える。`buildEventsJs(form, allForms, appEvents)`が全フォームへ同じkeydown登録を埋め込む。**フォームが同じキーをJSありで登録していれば、フォーム側だけが動く**。
- AI生成・検証の「Bun側か画面側か」は、`wid==="appev"`を直接書かず`isBackAppEvent/isGlobalHotkeyEvent/isFormLikeEvent(wid, evName)`（vja-editor-utils.js）で判定する。共通ホットキーは`isAppEvent=false, isFormEvent=true`扱い。プロンプトには現在のフォームのウィジェット・フォーム定数を渡さず、「全画面共通。ウィジェット名を直接操作しない」と指示する。
- appEventsはイベント名（JS）と付随キー（`_yaml`等）が同居するため、列挙は`appEventNames`（event-fields.ts）を使う。
- 実行時エラー（2026-12-05修正）: フォームのイベント・共通ホットキーのエラーは`widgetName="form"`で届く（`_vjaRun("form",…)`を共用）。`openRuntimeErrorEvent`（vja-runtime-errors.js）が、`formName`のフォームに同名イベントのJSがあればフォームのイベントを、無ければアプリイベントの共通ホットキーを開く（AI修正の`wid`も同様。判定は`isBackAppEvent/isFormLikeEvent`）。それ以前は、フォーム自体のイベント全般（Load/KeyDown/フォームのホットキー等）も「ウィジェット「form」が見つかりません」で開けなかった。削除ボタンは、テスト窓口（testOpenModal の deleteAppHotkey）でF1の5種（JS/YAML/依頼文/解説/ハッシュ）が全て消え、他のホットキーとonStartが残ることを確認済み（2026-12-05）。
- **7Bの測定（2026-12-05、qwen2.5-coder-7b、温度0.3、3ケース×5回）**: `HotKey:F1`「TestForm画面へ遷移」5/5、`HotKey:Ctrl+Q`「ウィンドウを閉じる」5/5、`HotKey:F2`「保存しましたとトースト」5/5＝15/15（キー判定の混入0、ウィジェット操作0）。ただし画面遷移は、右パネルの「任意API」で**vja.formを有効にしないと**生成できない（既定は無効で、無効だと`vja.form.navigate`を使わず`showDialog`で代用して0/5。フォームイベントと同じ既存の仕様）。測定スクリプトは`.claudeWork/apphk-measure.ts`（apiOptOverridesのキーは`appev_HotKey:F1`）。
