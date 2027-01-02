# デザイナーの画面構成（メニュー・ツールバー・画面一覧）と、定数・起動フォームの実行時連携（2026-10-09）

## 画面構成
- **2段表示**（`index.html`）: 1段目`#menu-row`（メニュー: ファイル／編集／表示／プロジェクト／設定／ヘルプ）、2段目`#toolbar`（よく使うボタンだけ: 新規・開く・保存｜元に戻す・やり直し｜実行・停止・エラー・コンパイル｜テーブル・検証(V)｜AI設定・ヘルプ）。以前は1行にメニューとボタンが全部並び、横幅が足りなくなった。
- **メニューの割り当て**: プロジェクト＝プロジェクト情報・アプリイベント・定数・テーブル管理・バリデーション定義・拡張ランタイム／設定＝AI接続設定・学習ノウハウ・クラウドインフラ設定・フォント設定／表示＝グリッド・スナップ・デバッグ表示／ヘルプ＝ヘルプ(F1)・バージョン情報。設定系ボタンをツールバーに戻さないこと（増えると同じ問題になる）。メニューに無いボタン行は、よく使うものだけ（新規・開く・保存・元に戻す・やり直し・実行・停止・エラー・コンパイル）。例外として、テーブル・検証(V)・AI設定・ヘルプは、メニューにもあるがボタンも残している（ユーザー要望）。
- **新しいメニュー項目を足す時**: `toggleMenu('id', event)`はクラス名で開閉するため、メニュー側は項目を足すだけでよい。ヘルプ・ユーザーガイド・`help/*.md`のsummary（AI検索のキーワード）にある操作説明（「ツールバーの○○」「メニュー［△△］→」）も直すこと。
- **画面一覧パネル**: 左側、ツールボックスの下（`#form-panel`、`vja-save.js`の`buildFormSelect`が一覧を作る。テンプレートは`templates/form-list.html`）。以前の「画面:」ドロップダウン（`fdd-*`）は廃止。件数が増えても使えるよう、検索欄・ドラッグ並べ替え・↑↓ボタン・ダブルクリックで名前変更を持つ。並べ替えは`forms`配列の並びを変える（`formMoveTo`）。選択中の画面は番号でなく`id`で追従し、Undo（スナップショットが`forms`と`curFormIdx`を含む）に対応。絞り込み中はドラッグ無効（並びの混乱防止）。
- **ツールボックスと画面一覧の境**: `#resize-form-panel`をドラッグして画面一覧の高さを変える（`startFormPanelResize`、`clampFormPanelH`）。最小150px（見出しが2段になったため）、ウィジェット一覧が約60px残る上限。画面一覧の見出しは、1行目=タイトル、2行目=ボタン（パネルが狭いと折り返す）。ウィジェット一覧（`.tool-grid`）が狭くなるとスクロール。高さは`ui-config.json`の`formPanelH`（既定240）に保存（`saveUiConfigRequest`/`loadUiConfigRequest`の引数にも追加）。
- **定数エディタ**: 全体（グローバル）とフォームの定数を1つのモーダルのタブで編集（`openConstEditor(tab)`、`vja-table-validation.js`）。両方の編集内容を`CONST_MODAL.rowsG/rowsF`に持ち、保存で一度に反映。フォームのタブでは全体と同名の行に注意を出す。`openFormConstEditor`は、`bridge.ts`のテスト用一覧が名前で参照するため、フォームのタブを開く入口として残している。

## 実行時に効いていなかった2つの不具合（最初のコミットから）
- **定数が`vja.const.get`で常に既定値(null)だった**: `vja.const.init()`を呼ぶ箇所がソースのどこにも無かった（履歴にも一度も無い）。AIは`vja.const.get('名前')`を使うコードを生成していたので、実行すると常にnullだった。修正: `buildFormHtml`（`bun/index.ts`）が各フォームのHTMLに`vja.const.init(全体の定数, そのフォームの定数)`を埋め込む（`bun-utils.ts`の`buildConstInitScript`。`</script>`等はエスケープ）。全体の定数は`_updateProjectData`で`_currentProjectConstants`に保持。コンパイルも同じ`buildFormHtml`を使うので両方に効く。
- **起動フォーム（★）が実行時に効かず、常に先頭のフォームだった**: `bun/index.ts`と`standalone-index.ts`が`forms[0]`を起動していた（`startFormId`はBun側に渡っていなかった）。修正: `pickStartForm`（`bun-utils.ts`）で★のフォームを選び、無ければ先頭。実行用データ（`_getProjectData`）に`startFormId`を追加。★を押したら画面一覧とプロパティパネル（「全体に反映/トップに合わせる」）が即時更新される。
- **教訓**: 「画面で設定できる」と「実行時に効く」は別。設定項目を足したら、保存→実行ウィンドウ→コンパイル後アプリまで、値が届くことを実機で通して確認する（どちらも、設定画面とAI生成のコードは動いていたため気づけなかった）。
  - 調べ方: 設定項目の値が実行時に届くかは、実行用データの経路（`_getProjectData`→Bun側の`_updateProjectData`→`buildFormHtml`）と、コンパイル後アプリ（`standalone-index.ts`）の両方を、呼び出し元の検索で追う。「呼ぶ所が最初から無い」可能性を疑い、ソース全体と履歴（`git log -S"文字列"`）で検索する。`vja-runtime.js`はNULバイトを含み、`grep`が無言で0件になるので`grep -a`か`Read`で裏取りする。

## 起動時の順番: DBの準備 → OnStart → 画面を開く（Load）（2026-12-28）
- `openProjectWindow`（`src/bun/project-runner.ts`）が、`prepareProjectDb` → `runOnStart` → ウィンドウ作成の順に待つ。デザイナーからの実行と、コンパイル後アプリで共通
- 以前は`OnStart`を、画面を開いた300ミリ秒後のタイマーで動かしていた。時間のかかる`OnStart`（CSVの取り込み等）では最初のフォームの`Load`が先に動き、`OnStart`で用意した値や行が無かった
- 再実行時は、前回の`OnExit`と後始末の完了（`_closing`）を待つ。待たないと、前回の`_session.clear()`が新しい`OnStart`の値を消す
- 代わりに、`OnStart`が終わるまで画面は出ない（終わらないコードなら開かない）。失敗した時は、エラーを報告して画面を開く
- 教訓: 処理の順番をタイマーの待ち時間で作らない。前の処理の完了を`await`で待つ
- 確認: Linuxの実行画面とコンパイル後アプリ。Windows・Macは未確認。順番は`project-runner.test.ts`の`openProjectWindow`のテストが固定する

## 起動時のテーブルの作り変え（2027-01-03）

- `initProjectDb`（`db-manager.ts`）は、テーブルを1つずつ作り変える。**1つ失敗しても残りは続け**、失敗したもの（`{table, reason}`）を返す。失敗したテーブルは元のデータのまま残し、`schema.json`を更新しない（次の起動でもう一度試す）
  - 以前は最初の失敗で止まり、後のテーブルが作られなかった。ログに出るだけなので、画面では「一覧が空」にしか見えなかった
- 失敗は`_showDbFailures`（`project-runner.ts`）が`Utils.showMessageBox`で知らせる（デザイナーからの実行・コンパイル後の両方）。この部品はOKを押すまでBun側の処理が止まるため、ウィンドウを開いた後に出す
- 今ある列を必須にした時は、DEFAULTがあれば値の無いデータだけを埋める（`COALESCE`）。DEFAULTが無ければ、勝手に埋めず失敗として知らせる
- 未確認: お知らせのOKを押した後の動き、コンパイル後のアプリでの表示

## プロジェクト名とDBの保存場所（2027-01-03）

- デザイナーから実行したアプリのDBは、`projectWork/（プロジェクト名）/db`。**名前だけで決まる**
- 名前が空のままでは実行しない。`actRunProject`がプロジェクト情報を開き、保存したらそのまま実行に進む（`openProjectInfo(onSaved)`）。以前は名前の無いアプリがすべて`projectWork/db`を使い、同じ名前のテーブルを作り変えて、定義に無い列のデータが消えていた
- 「DBデータクリア」は、画面で開いているプロジェクトの名前をBunへ渡して消す。Bun側の`_currentProjectDbDir`は最後に開いた・保存した・実行したプロジェクトのままなので、消す対象に使わない（「新規作成」の後に押すと、前のプロジェクトのデータが消えていた）
- **未対応**: 別のプロジェクトに同じ名前を付けると、DBを共有する。名前を変えると空のDBから始まる（元のDBは残る）。直すなら、プロジェクトごとの固有番号で保存場所を分ける（今あるDBの引き継ぎと「名前を付けて保存」の扱いを決める必要がある）

## コンパイル後のアプリのデータの置き場所（2027-01-03）

- DBとログは`~/.vja-apps/（プロジェクト名）/`の`db`・`logs`（`bun-utils.ts`の`appDataDir`）。**アプリ本体のフォルダ（`process.cwd()`）の中に置かない**。以前は`bin/db`にあり、インストールし直すとフォルダごと消えていた（Linuxで再現）
- 以前の場所にだけDBがある時は、起動時にコピーする（`adoptOldAppDb`。元は消さない）。ただし、新しい版のインストールで先に消えるため、以前のアプリの利用者は、更新の前に`bin/db`を控える必要がある
- インストール先は識別名（`com.vja.〜`）で決まる。英数字以外を含む名前には、名前のハッシュ8文字を足す（`appIdentifier`）。「-」に置き換えるだけだと、文字数が同じ日本語名のアプリが同じ場所に入る。英数字だけの名前は、インストール済みのアプリと変わらないよう、前のまま
- 確認はLinuxのみ。Windows・Macは未確認

## 未対応・既知
- 画面一覧の右クリックメニューと「画面の複製」は未実装（複製はイベントの記録・オーバーライドの扱いが絡むため別機能）。
- ウィザードで作ったフォームには`startFormId`が設定されない（★の印が出ない。実行時は先頭フォームから始まる）。
- `docs/images/screenshot.jpg`と`src/mainview/help/screenshot.jpg`は、2段ツールバー（画像ボタンあり）で撮り直し済み（2026-10-11、2つは同じ画像）。
- 実行ウィンドウ側の実機確認: 定数（全体・フォーム）・★はユーザーが動作確認済み（2026-10-09）。

## キャンバスのルーラーとスクロールバー（2026-10-10）
- 表示した直後に、キャンバス（`#canvas-wrap`）が縦横に5pxだけスクロールできる状態になる不具合があった。原因は、ルーラー（`#ruler-h`/`#ruler-v`、キャンバス内に`position:absolute`）の大きさを、外枠（`getBoundingClientRect()`、スクロールバーを含む）から決めていたこと。スクロールバーの太さ（`::-webkit-scrollbar`の5px）の分だけルーラーが中身の領域からはみ出し、そのはみ出しでスクロールバーが出て、出たままになる循環だった。修正: `drawRulers`（`vja-ui.js`）は`clientWidth`/`clientHeight`（スクロールバーを除いた中身の領域）から決める。
- `overflow:auto`の要素の中に`position:absolute`で置く要素の大きさは、外枠ではなく中身の領域から決める。はみ出しの調査は、`scrollHeight`と`clientHeight`の差と、要素の外枠ではなく中身の領域に対するはみ出しで見る（外枠の端と同じ位置の要素は、外枠基準では「はみ出していない」と見える）。

## AI設定が無効なときの共通の扱い（2026-10-09）
- 全てのAI機能（イベントのAI生成・テーブル・バリデーション・画面デザイン・拡張ランタイムのAI向け説明・ヘルプの質問）は、`ensureAiEnabled(resume?)`（`vja-ai-config.js`）で有効か確認する。無効なら「設定画面を開きますか？」→「はい」で、**今のモーダルを閉じずに**その上（`modal-layer-1`）へAI設定を重ねて開く（`openAiConfig({ overlay: true, resume })`）。反映・キャンセルで重ねた層だけを閉じるので、元の画面（入力中の内容を含む）にそのまま戻る。呼び出し側は、falseが返ったら処理を中断する。
- `resume`を渡すと反映後に1回だけ呼ばれる（キャンセルでは破棄）。ヘルプは、入力欄に残した質問を自動で実行する（`() => helpAsk()`）。他の機能は、AI生成を自動実行せず、元の画面に戻るだけ（生成は既存内容の上書きが絡むため）。
- 以前は、確認で「はい」を選ぶと`closeModal()`で元の画面を閉じてからAI設定を開いたため、反映後に元の画面へ戻れず、エディタに入力中の内容も失われる恐れがあった（ウィザードだけ`WIZARD_STATE.resumeAfterAiConfig`で戻る専用の仕組みがあった）。ウィザードは従来のまま（引数なしの`openAiConfig()`＋`resumeAfterAiConfig`）。
- AI設定画面の再描画（プリセットの切り替え・保存・削除）は`aiCfgRender()`を使う（層と続きの処理を保つ）。`openAiConfig()`を再描画に使うと、層がrootに戻るので使わないこと。
- 新しいAI機能を足す時は、`aiConfig.enabled`を自前で見ず、`if (!(await ensureAiEnabled())) return;`を使う。

## 画像管理（2026-10-11）
- メニュー［プロジェクト］→「画像管理…」と、2段目ツールバーの「画像」ボタン（テーブルと検証の間）（`vja-image-manager.js`、テンプレート`templates/image-manager.html`）。プロジェクトデータの`images: [{name, data}]`（`data`はdata URI）に保存する。1枚300KBまで、png/jpg/gif/webpのみ。大きな画像は外部URL（https）を`vja.widget.set`へ渡す方針（ユーザー決定）
- imageウィジェットの`props.src`には**画像名**を保存し、プロパティパネルは「選択…」ボタンで、サムネイル一覧のポップアップ（`openImagePicker`、名前で絞り込み・「（なし）」あり）から選ぶ（画像が増えても探しやすいよう、ドロップダウンではない）。デザイナーの描画は`resolveImageSrc`（`vja-defs.js`）、実行時HTMLは`resolvePictureSrc`（`bun-utils.ts`）で名前をdata URIへ解決する。旧形式（srcに直接data URI）は、`applyProjectData`から呼ぶ`migrateLegacyPictureSrc`が画像管理へ自動で移す（名前はimage1, image2…、同じデータは1つにまとめる）
- 実行時: 各フォームHTMLに`buildImageInitScript`で`vja.image.init({名前:data})`を埋め込む（定数の`buildConstInitScript`と同じ方式。全フォームHTMLに全画像が入る）。`vja.image.get(名前)`はdata URIかnullを返す。`vja.widget.set`のpictureは値を判定する（`http(s)://`/`data:image/`はそのまま、それ以外は画像名として`vja.image.get`で解決。ローカルLLMが`set(.., vja.image.get(..))`の入れ子で誤動作する恐れがあるため、AIプロンプトには`vja.image.get`を載せず`set("ウィジェット名", "画像名")`だけを教える）。保存・復元・実行用データは`snapshot()`/`applyProjectData()`/`_getProjectData()`の3か所に`images`を足してある
- `vja.widget.set/get`はpictureの`div`（`data-vja-type="picture"`）の中の`<img>`を差し替える。以前の`vja.widget.setSrc/getSrc`は、名前が付く外側の`div`に対して`tagName==="img"`を見ていたため動かず、廃止した
- 外部URLはサーバー側のReferer制限で表示できない場合がある（pixiv等。コードではなく配信元の制限）
- YAMLエディタの右パネルに「🖼️ 画像」セクション（`_rpBuildImageEntry`）。開閉しない見出し1行「🖼️ 画像（N件）…」（`data-action`付き。アコーディオンの開閉処理から除外）で、押すとピッカーと同じサムネイルのポップアップ（`openImagePickerForInsert`）を`modal-layer-1`へ重ねて開く（YAMLエディタは`modal-root`にあり、同じ層だと消えるため）。選ぶと`yamlInsert`で画像名をカーソル位置へ挿入。重ね表示中は「画像管理…」を出さない（画像が増えても、画像が見えない問題を避けるため）。AIのイベントJS生成には、画像名だけを`imagesCtx`として渡す（`buildGenPromptContext`→`ENG_YAML_TO_JS_USER_PROMPT`→`yaml-to-js.front-info.eng.md`の`{{imagesSection}}`）。定数と同じく、YAML本文＋追加指示に名前が出る画像に絞り込み（0件なら全件）、フロントのみ。画像が0件のプロジェクトのプロンプトは従来と一字一句同じ（確認済み）
- 既知: Undoスナップショット（最大60個）に`images`も含まれるため、画像を多く登録するとメモリを使う

## 2026-10-11〜14の不具合と教訓
- **テンプレートの置き場所を間違えた**: 「📖 JSからYAML化」ボタンが、`attrJsToYaml`を渡さないフォーム設計用バー（`ye-tpl-formdesign-ai-bar`）に入っており、「AIでフォーム設計」を開くと`attrJsToYaml is not defined`。正しい場所はイベント用バー（`ye-tpl-default-ai-bar`）。ボタンを足す時は、`render`に渡している値を持つテンプレートか確認する。
- **datagridのRowClick/HeaderClick**: 行（`tr`）/見出し（`th`）のクリック処理が`row`/`column`を付けて`_vjaRun`を呼ぶ。以前はこの2つをDOMの`click`としても登録していたため、行・見出し以外（0件時の空白）をクリックするとイベントデータ無しで実行され、`ev.column`が`undefined`になっていた。現在はdatagridの`RowClick`/`HeaderClick`はDOM登録しない（`src/bun/index.ts`のイベント登録部）。**0件のとき`RowClick`は動かない**（仕様）。`HeaderClick`はヘッダーがあれば0件でも動く。
- 調査に使えるログ: 実行ウィンドウのログは`build/dev-linux-x64/vja-dev/bin/logs/app.YYYY-MM-DD.log`（vja再起動で書き直される。再現後すぐ読む）。

## Visible=falseの表示（2026-10-17）
- デザイナー上では、Visible=falseのウィジェットを消さず、半透明（opacity .35）＋点線の枠＋左上の「非表示」バッジで表示する（以前は`visibility:hidden`で完全に見えなくなり、配置・選択の手がかりが無かった）。実装は`vja-designer.js`の`DESIGN_HIDDEN_STYLE`（プレビューの`vis`へ渡す）、`applyWPos`が付ける`vhid`クラス、`style.css`の`.widget.vhid::before`（バッジ）。datagridは`vja-defs.js`の`vis2`で同じ文字列を持つ（変えるときは両方）。実行時の非表示（`vja.widget.setVisible`等）は別で、この変更の対象外。実機で見た目を確認済み。

## フォームのウィジェットのコピー・貼り付け・複製（2026-12-06）
- Ctrl+C=コピー、Ctrl+V=貼り付け、Ctrl+D=複製（メニュー［編集］にもコピー・貼り付け）。実装は`vja-modal.js`の`actCopy`/`actPaste`/`actDuplicate`で、**3つとも`pasteWidgets(srcs, n)`の1つに集約**（`structuredClone`でディープコピーし、id・位置・名前だけ上書き。フィールドを手で列挙しない）。
- クリップボードはこの画面の中の変数（OSのクリップボードは使わない）。**画面（フォーム）を切り替えて貼れる**ので、フォーム間でウィジェットを移せる。続けて貼るたびに`SNAP*2`ずつ右下へずらす（コピーし直すと数え直す）。外接枠がフォームからはみ出さない範囲。
- 名前は貼り付け先のフォームで未使用の「元の名前_2」「_3」…（複製も同じ。以前は常に`_2`で、既にあると重なった）。
- `vja-ui.js`のキー処理: Ctrl+C/Vは**帳票モード中は何もしない**（帳票側`vja-report-canvas.js`のキー処理が使う。両方が反応しないようにするため）。入力欄の中では効かない。
- 注意: イベントコード・オーバーライド（モック値等）がウィジェットの名前や`id`を参照する場合の追従はしない（複製と同じ。`structuredClone`で持てるものだけがコピーされる）。
- `docs/user-guide.md`に`Ctrl+C`/`Ctrl+V`の記載はあったが、実装は無かった（今回実装して一致した）。

## YAML本文の手書きが保存で消える不具合（2026-12-19）
- 症状: YAMLタブへ手で書いた「利用テーブル:」「利用帳票:」（コメント付き項目・`[a, b]`の1行形式・コメントアウトした見出しを含む）が、保存で消える・壊れる。AIが書いた利用テーブルも、保存で生成前の内容に戻る。
- 原因: `saveYamlData`が保存のたびにON/OFFの保存先（`tableOptOverrides`/`reportOptOverrides`）からブロックを作り直して本文へ上書きしていた（保存先が正で、本文が従だった）。保存先は初めて開いた時に1回だけ本文から作られ、以降は本文を読み直さなかった。
- 現行: **本文が正**。保存先は本文から読み取った写しで、エディタを開く時・AI生成のプロンプトを組む時（`ensureTableOptInitialized`/`ensureReportOptInitialized`）に読み直す。トグル操作（`yamlSetTableOpt`/`yamlSetReportOpt`）は`_toggleNameInYamlBlock`で該当の1行だけを足し引きする。**保存時に本文を書き換えない**（手動でブロックを消した時に保存で補完する機能は廃止）。
- 制限: 手書きで本文を変えても、右パネルのトグル表示は次に開くかトグルを操作するまで古いまま。ONにした項目は押した順に末尾へ足される。
- 確認: `.claudeWork/yaml-save-loss-check.ts`（擬似DOM。実機の目視は未）。「YAMLドラフト作成」は既存のYAMLをAIへ渡さず全体を上書きする仕様（確認ダイアログあり）で、この不具合とは別。
