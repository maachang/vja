<!-- CLAUDE.md から分離したノート（2026-09-29）。内容は分離前の記述をそのまま移したもの。 -->

# 学習履歴機能（AIプロンプト記憶）

- AIコード生成時の過去修正・注意事項を学習・蓄積する機能
- **保存スコープ・単位**: プロジェクト単位（`getProjectData().learnedFixes`）。`.vjaproj` ファイルに同梱保存される
- **スコープ階層**:
  - `wid_evName`: イベント個別ルール
  - `tag_<tagName>`: ウィジェットタグ共有ルール（同一タグで2回以上類似エラーが修正された場合に自動昇格）
  - `global`: プロジェクト全体共通ルール（手動追加・ピン留め可能）
- **プロンプト生成 (`buildLearnedFixesCtx`)**: AIコード生成時、該当イベントの個別学習、タグ共通注意点、プロジェクト共通ルールを統合しプロンプトに自動挿入
- **UI（学習ノウハウ管理）**: メニューバーの [表示] ➔ [学習ノウハウ…] (`openLearnedFixesModal`) から一覧確認・ピン留め（固定）・手動ルール追加・削除が可能
- **テスト**: `src/mainview/learned-fixes.test.ts` でユニットテスト実装・検証済み

# 画面デザイン自動生成機能 (AI Form Design & Templates)

- **概要**: ユーザーがYAML形式で記述した画面目的・項目・レイアウト指示から、AIがウィジェットの配置座標（x, y, w, h）を含んだJSONを生成・自動配置する機能
- **レイアウトテンプレート分離構造**: `src/mainview/form-design-templates.js` にテンプレート定義（`FORM_DESIGN_TEMPLATES`）を独立管理。検索一覧、登録フォーム、ダイアログ、マスタ保守、伝票・明細入力、ダッシュボード等に対応
- **テンプレート選択UI**: 「🤖 AIでフォーム設計」モーダル上から `openFormDesignTemplateModal()` を呼び出し、`modal-layer-1` を用いたダイアログ形式でテンプレートを選択。既存記述がある場合は `vja.app.showConfirm` で上書き確認を実施
- **レイアウト自動生成プロンプト & 整列エンジン**:
  - `prompt-def.js`: パターン（検索一覧、登録、ダイアログ等）および YAMLパラメータ（`カラム数`, `ラベル位置`, `ボタン位置`, `密度`）の明確な解釈ルールを記述
  - `vja-form-layout-fix.js` (`arrangeAiFormItems`、2026-09-30追加): `applyAiFormDesign`の冒頭で呼ばれる、AI出力座標の機械的な是正（DOM非依存の純粋関数、`vja-form-layout-fix.test.ts`でテスト）。①同じ行（yの差8px以内）にある複数ボタンを右端（右余白20px）から`gap: 10px`で詰め直す（幅不足時は均等に縮める。単独ボタンは触らない）②`label`の直後に出力された入力系ウィジェットをペアとみなし、同じ行ならラベルを入力の垂直中央へ揃える③重なったウィジェットを下方向のみへずらす（ペアは一体で移動、datagridは固定の障害物、ずらすとフォームから出る場合は動かさない）。数値でない要素は触らない
  - `vja-designer.js` (`applyAiFormDesign`): 上記の是正後に、4px単位のグリッドスナップ、フォーム内に収まるよう補正、同一行のラベル・入力コントロールの垂直中央揃えを実行
  - 注意: 以前のこのノートには「ボタンの右寄せ整列」「同一グループのラジオボタン整列を自動実行」と書かれていたが、2026-09-30にgit履歴を調べた結果、過去に実装された形跡は無く（記述だけが先行していた）、ボタン整列は上記`vja-form-layout-fix.js`で初めて実装した。ラジオボタンの整列は現在も未実装
- **テスト**: `src/mainview/form-design-templates.test.ts` でテンプレート取得ロジックのユニットテスト実装・検証済み
- **画面デザインYAMLドラフト生成（初心者導線）**: 「🤖 AIでフォーム設計」モーダルに **`✨ YAMLドラフト`** タブ（`fd-doc`）と **`📋 YAML`** タブ（`fd`）を用意し、以下の2段階フローで「YAML記法に不慣れな人」でも迷わず使えるようにしている
  1. **`✨ YAMLドラフト`タブ**: 「氏名・メールアドレス・部署の入力欄と保存ボタンが欲しい」のような、AIへの通常の指示と同じ感覚の普通の日本語文章を書く
  2. **`✨ YAMLドラフト生成`ボタン**（`formDesignTextToYamlGenerate()`）: 1の文章とプロジェクトのDBテーブル情報を元に、AIが `📋 YAML`タブへ画面デザインYAML（説明/フォームレイアウト/入力項目/参照テーブル/アクション項目）のドラフトを自動生成する
  3. 生成された `📋 YAML`タブの内容を必要に応じて手直しした上で、**`🤖 画面反映`ボタン**（`formDesignAiGenerate()`、既存のレイアウト自動生成プロンプト & 整列エンジンを利用）を押すと、実際のウィジェット配置に反映される
  - つまり「自然言語での指示 → AIによるYAMLドラフト化 → そのYAMLを土台に実装（画面レイアウト）へ進む」という導線であり、YAMLをいきなり手書きする必要はない
  - `formDesignDraft`/`formDesignDocDraft`は各フォーム（`getProjectData().forms[idx]`）ごとに保持され、他フォームの内容が混入しないよう`syncCurForm()`/`commitFormDesignDraft()`で同期・書き戻しされる
  - **`参照テーブル:`（YAML中の`tables:`）は必須項目**（2026-09-13明記）: 以前は「関係があれば含める」という任意扱いの文言だったため、フィールドはテーブルのカラムから正しく導出されているのに`tables:`が空のまま生成されるケースがあった。`tables:`が無いと、後工程（画面レイアウト生成・実際のウィジェット配置）で「その画面がどのテーブルを読み書きする入力画面なのか、単なるテーブル一覧表示なのか」の区別があいまいになる。`ENG_FORM_DESIGN_TEXT_TO_YAML_SYS_PROMPT`に`[What Goes In "tables"]`節を追加し、「fieldsのいずれかがテーブルのカラムに由来する場合、tablesにそのテーブル名を含めるのは必須（省略可能な飾りではない）」と明記した
  - プロンプト定義: `prompt-def.js` の `ENG_FORM_DESIGN_TEXT_TO_YAML_SYS_PROMPT` / `ENG_FORM_DESIGN_TEXT_TO_YAML_USER_PROMPT`
- **「🖼 レイアウト」タブ（レイアウトイメージ選択）を厳格なpx座標制約として反映**（2026-09-14）: 従来、選択したレイアウトパターン（`form-layout-patterns.js`の`FORM_LAYOUT_PATTERNS`）は「配置構造を言葉で説明した1文」をAIへの補足指示に足すだけで、実際の反映精度がAIの解釈に左右され「設定しても反映が微妙」という指摘があった。各パターンが元々持つ`boxes`（SVGダイアグラム描画用の0-100割合座標、役割=入力/表示/ボタン）を、`buildLayoutRegionsPromptText(patternId, formW, formH)`（`form-layout-patterns.js`）でフォーム実サイズのpx座標バウンディングボックスへ変換し、「この役割のウィジェットは必ずこの矩形内に収めよ」という具体的な数値制約として渡すよう変更した（UI手動操作版`formDesignAiGenerate()`・ウィザード版`_wizardGenerateFormLayout()`の両方に適用。ウィザード側は従来この指示自体を一切渡していなかった実装漏れもあわせて修正）。ローカルのllama-server（開発用LLMサーバー）の実LLMで検証し、全ウィジェットが指定領域内に正確に収まることを確認済み

# イベントYAMLドラフト自動生成機能 (Text to YAML)

- **概要**: ユーザーが「やりたいこと」を普通の一言日本語で入力するだけで、AIがフォーム内のウィジェットやDBテーブル情報を考慮し、イベント用YAML定義のドラフトを自動生成する機能。上記の画面デザインYAMLドラフトと同じ「初心者導線」の考え方（自然言語での指示 → AIによるYAMLドラフト化 → そのYAMLを土台に実装（JS生成）へ進む）をイベント側にも適用したもの
- **アクセス点**: イベントYAMLエディタの **`✨ YAMLドラフト`タブ**（`tab-prompt`、旧称「✨ 依頼」タブ）に日本語のやりたいこと文章を入力し、`textToYamlGenerate(wid, evName)`を実行すると `📋 YAML`タブへドラフトが生成される（旧仕様の別モーダルボタン`openTextToYamlModal`は現在は存在せず、エディタ内タブに統合済み）
- **プロンプト定義**: `prompt-def.js` の `ENG_TEXT_TO_YAML_SYS_PROMPT` / `ENG_TEXT_TO_YAML_USER_PROMPT`
- **テスト**: `src/mainview/text-to-yaml-prompt.test.ts` でユニットテスト実装・検証済み
- **生成後の後処理（`generateTextToYaml`、2026-10-27時点）**: 7Bは例やルールを足すと無関係な依頼が揺れるため、プロンプトを増やさず「検出して1回だけやり直す」形で直す。やり直しは、直った時だけ採用する（悪化させない）。①プレースホルダー流出（`_findLeakedPlaceholders`、`text-to-yaml.retry.user`）②依頼の要件の語の欠落（`_TEXT_TO_YAML_KEEP_WORDS`＝「トランザクション」、`text-to-yaml.retry-keyword.user`）③「全入力値」のウィジェット列挙（`_isAllInputsEnumerated`、`text-to-yaml.retry-allinputs.user`）④山括弧で囲まれた実名の機械除去（`_stripBracketsAroundKnownNames`、やり直しではなく書き換え）。やり直しの条件を足す時は、必ず全87依頼×2回（`mcp/js-gen-e2e.ts --from-text`、約35分）で確認する。経緯と数値は`mcp-test.md`
- **「利用テーブル」「利用帳票」の行の補完（`keepEnabledNamesInYaml`、2026-12-25）**: 本文が正（保存時に本文を書き換えない、2026-12-19）なので、7BがYAMLドラフトでこの行を書き忘れると、OFF扱いになってJS生成へ定義が渡らず、DBを使わないコード（ダミーデータ等）になる。生成前にONだった名前が抜けていれば、`generateTextToYaml`が補う（保存時の再同期は復活させない）。実測（7B、テーブルを使う25依頼×2回）: 32/50→46/50（当初48/50としたのは誤り。L2の判定が緩く、存在しない表を検索するコードを成功と数えていた）。修正前は、行がある32回は全てOK、行が無い18回は全てNG。残りはD5（YAMLが「表から該当行を削除する」と書き、DBから消さない）とL2。どちらも下の「繰り返しの例文」の変更で直った。帳票の補完も7Bで有効（2026-12-28、「利用帳票」の行は16回中16回落ち、すべて戻った）
- **JS→YAMLでの行の補完（`generateJsToYaml`、2026-12-26）**: こちらも行が抜けることがある（7B、16件×本文に行あり/なし: 32回中2回。抜けた2件は、JSを作り直すとDB操作が消えた）。ONのテーブル・帳票に加えて、JSのSQLに出てくる登録済みのテーブル（`findSqlTablesInCode`）も補う。修正後32/32
- **SQLの存在しないテーブルの検出（`_findUnknownSqlTables`、2026-12-26）**: 7Bは「testResultGridの全行を取得する」を「SELECT * FROM test_result_grid」と書く（L2）。プロジェクトに無い表なら指摘してやり直す。部品名と同じ綴り（大文字小文字と`_`の違いは無視）なら`vja.widget.get`を案内する。この時に「使えるテーブル」を並べると、一覧ではなくテーブルの全件を読むコードに直すので、並べない。AI生成・AI修正の経路だけで検査する
- **キーの確認漏れの検出（`findMissingKeyCheck`、2026-12-26）**: KeyDown/KeyUpで、YAMLの手順に「Escape キーが押された場合」とあるのに、7Bがどのキーでも実行するコードを書くことがある（YAMLの言い回しで決まり、出る時は毎回出る）。コードがキーを調べていなければ、指摘してやり直す（FE5: 5/5回直った）。「何かキーが」のようにキーを限らない手順は対象外
- **繰り返しの例文と、編集中の部品の印（2026-12-26）**: 例文が「status が「未処理」の場合」の1つだけだったため、7Bが「全行を更新」の依頼にも「未処理の場合」を足していた（L2）。例を「条件あり（amount が 1000 以上）」→「条件なし」の順の2つにした。あわせて、YAMLドラフトへ渡すウィジェット一覧の、編集中の部品の行に印を付ける（`markEditingWidget`。ボタン以外）。印が無いと、例文を変えた時にR1（行クリック）が「一覧」を`lstItems`と取り違えた（0/5）
  - 結果（7B、temp0、`--from-text`全87依頼×2回、自動判定）: **174/174**。繰り返しの依頼9種をSQLiteで実行して表の中身で判定（`.claudeWork/aigen/loop.ts`）: 4/9→7/9。datagridの5件は7/15で変わらず
  - やって悪化したこと（繰り返さない）: 例を「条件なし」だけにする→D5が0/4。例を「条件あり」だけにする→L2が0/4。編集中の部品を別の節（`[Event Being Edited]`）で伝える→T2が0/2
- **一覧に無い行まで更新する不具合（2026-12-27）**: 「一覧の各行について、名前の前に★を付けて更新」等で、7Bが一覧を読まずにテーブルの全件を`SELECT`していた。2つで直した
  - JSの検査`findUnreadGrids`（`vja-mock-check.js`）: YAMLに「（datagrid）の全行データを取得する」があるのに、JSがその部品を`vja.widget.get`で読んでいなければ、指摘して1回やり直す。依頼文に「一覧の〜行」等の言葉が無い時は対象外（「名前が一致する行を更新」「テーブルを全件取得」を、YAMLの方が一覧の行と書き違えることがあり、指摘すると正しいコードを悪化させる）。依頼文が空ならYAMLに従う
  - YAMLの補完`addTableNameToUpdateSteps`（`vja-yaml-editor.js`）: 利用テーブルが1つだけの時、テーブル名の無い「〜を〜に UPDATE する」へ「○○ テーブルの該当レコードの」を補う。無いと、検査のやり直しでテーブルの更新を落とし、一覧の表示だけを書き換えることがある（指摘文に「更新は残す」と足しても効かなかった）
  - 結果（7B、temp0）: 繰り返しの依頼9種 9/9（`.claudeWork/aigen/loop2.ts`。一覧に無い「A」の行を足し、偶然の成功を除いた判定）、`--from-text`全87依頼 86/87（A2は`COUNT`の書き方だけを正解とする判定の誤り）。利用テーブルが2つ以上の時は次の項目
- **利用テーブルが2つ以上の時の、一覧の行ごとの更新・削除（2026-12-28）**: 7Bで18/21だった。3つで直した
  - テーブル名の補完`addTableNameToUpdateSteps`を広げた: 更新する列（「分類」）を持つ利用テーブルが1つだけなら、その名前を補う。複数にある列（「名前」等）では補わない
  - 突き合わせの列を戻す`addMatchKeyToSteps`（`vja-yaml-editor.js`）: 依頼文の「同じid」がYAMLで「該当レコード」になると、7BはJSで`row.customerId`のような一覧に無い列を作り出し、1件も更新されない（「完了しました」は出る）。依頼文に「同じid」「idが同じ」とある時だけ、「id が同じレコード」に直す
    - **列名が違う突き合わせ（同日に修正）**: 最初の版は「一覧のcustomer_idと同じid」から「同じid」だけを拾い、「id が同じレコード」という別の行を更新・削除させる手順にしていた。今は、列の組を先に見て「id が一覧の customer_id と同じレコード」と書く。組が1つに決まらない時と、「と」の前が知らない名前（「得意先番号と同じid」）の時は補わない
    - 教訓: 依頼文の一部の語だけを拾って手順を書き換える処理は、その語の前後（何と比べているか）まで見る。テストには、似ているが意味の違う言い回しを必ず入れる
  - 検査`findInventedGridColumns`（`vja-mock-check.js`、AI生成・AI修正の経路だけ）: 一覧の行から、一覧の列・テーブルの列・依頼文・他のイベントのどこにも無い列を読んでいたら、指摘して1回やり直す。直らなければ、その行に警告が付く
  - **注意**: 突き合わせ方を書いていない依頼（「商品と得意先の両方から削除」）は、結果が揺れる。コードで`id`と決めると別のデータを消しかねないので、補わない。依頼文に「idが同じ」と書けば確実
  - 効かなかった案: 「一覧を読んでいない」の指摘文に、使える列名を足す（0/2。列を作り出すのは、突き合わせ方がYAMLに無いため）
  - 結果（7B、temp0）: 利用テーブル2つ 22/22、1つの繰り返し9/9、全87依頼 86/87（A2は判定の誤り）。過去の生成コード約2490件・YAML約1750件で誤検出・誤った書き換え0件。確認用: `.claudeWork/aigen/loopm.ts`
- **生成JSに混ざる中国語の字体を戻す（`src/shared/kanji-fix.ts`の`fixChineseGlyphs`、2026-12-27）**: 7Bは、YAMLに「処理済」と正しくあっても、JSの文字列に「处理済」と書くことがある（例文によらず出る。DBに誤った文字が入り、検索で見つからなくなる）。プロンプトではなくコードで戻す。対象はJSの文字列の中と列名のキー（後述）の漢字の連続だけで、その語が依頼文・YAML・追加指示に無く、日本の字体に直した語がそこにある時だけ置き換える（候補が1つに決まらない時は触らない）。呼び出しは`fixEventCodeGlyphs`（JS生成・自動修正・手動の修正依頼の3か所）
  - **列名のキーも直す（2026-12-28に仕様変更）**: `{ 单价: 1 }`・`row.单价`のような列名のキーも、字体だけ直す（かなは触らない）。直さないと、値が別の列名に入る。以前は「プロパティ名は対象外」だった。コメントは今も対象外
  - **かなの表記も戻す（2026-12-28）**: 依頼文の「りんご」を「リンゴ」、「ばなな」を「ばな나」（ハングルが混ざる）と書いた時、依頼文の語へ戻す。3文字以上の語で、候補が1つに決まる時だけ。YAMLドラフトには`fixTextGlyphs`（字体＋かな＋ハングル）を使う
  - 「单价列」のように字が続いて並び全体が見つからない時は、2文字以上の一部でも探す
  - 残る失敗: 「ばなな」→「バナana」（7Bで1回）。確実な直し方が無いため対象外
  - 確認: 過去の生成コード1355件で変化は16行、誤った置き換えは0件。全87依頼の結果は上の項目と同じ測定（両方の修正が入った状態）
- **直し方が1つに決まる誤りは、やり直しに頼らずコードで直す（`src/shared/event-code-fix.ts`、`fixEventCodeGlyphs`から呼ぶ、2026-12-28）**: やり直しは1回だけなので、別の誤りの指摘で使い切ると、やり直した結果に出た誤りが残る。①`fixAsyncForEach`: `rows.forEach(async …)`を`for...of`にする（終わりを待たず、明細が空のPDFや、更新前の「完了」になる。中に`return`があれば触らない）②`fixGridArrayAccess`: 表の値（配列）に付けた`.items`/`.rows`/`.data`を取り除く（1回だけ代入した変数に限る）③`fixBoundaryCompare`（2026-12-30）: 「200以上」を`> 200`と書く等、境目の値を含む・含まないの取り違えを直す。依頼文・YAML・追加指示から記号が1つに決まる数字だけが対象で、食い違う値、件数（「1件以上」）、漢数字の付く値（「1万円以上」）、入力欄の値との比較は触らない。両端を含む`BETWEEN`は、含まない端がある時だけ`> ? AND <= ?`等に直す（`NOT`付きは触らない）。手順の方の言い方は、`fixBoundaryWords`が依頼文に合わせる（`generateTextToYaml`で手順を作った直後だけ。人が書き直した手順には使わない）④帳票の直しは`report.md`。①②は、過去のコード約1940件で、変わったのは失敗していたコードだけ
- **YAMLにある更新がJSに無いことの検出（`findMissingDbWrites`、2026-12-28）**: 手順に「〜テーブル…を UPDATE/INSERT/DELETE する」とあるのに、コードがしていなければ指摘する。利用テーブルが無い時（表の部品への行の追加をINSERTと書く）と`vja.aws.*`は対象外
- **YAMLの抜けと写り込み（2026-12-28）**: 依頼文の「分類の入力欄と同じ」がYAMLから消えたら、要件の語の欠落と同じやり直しをする（`findDroppedInputs`）。例文の表名`orders`が、実在しないのに出たら、プレースホルダー流出として扱う（`findLeakedExampleTables`。例文の表名を変える時は必ず揃える）
- **帳票ONのイベントだけの処理（2026-12-29）**: 手順の型（`text-to-yaml.reports.eng.md`）、「説明」を依頼文にする、余分な手順の除去、差し込み・列の入れ忘れの検査。帳票を使わない依頼には働かない（2テーブル22/22、全87依頼86/87で悪化なし。A2は判定側の誤り）。詳細は`report.md`
- **表（datagrid）の依頼の失敗を直す（2026-12-28）**: 測定結果は`datagrid.md`
  - 依頼文の例の置き換え`generalizeCellChangeExample`（`vja-ai-gen-core.js`）: `CellChange`で、例「数量: 5」の「数量」を固定の文字として書く。AIへ渡す文だけ「{変更された列の名前}: {変更後の値}」に置き換える（保存する依頼文は変えない。YAMLにはこの書き方が出ることがある）。指摘してやり直す方式は、文を詳しくすると逆に悪化した（0/2）ので使わない
  - YAMLのやり直し`isSaveDialogSplit`: 「保存する」と「ダイアログを表示する」を別の手順に分けたら、1回だけ作り直す（`text-to-yaml.retry-savedialog.user.eng.md`）
  - JSの検査`findGridCodeIssues`（`vja-mock-check.js`）: ①`CellChange`で変更された列を見ていない ②保存ダイアログの依頼で`vja.io.saveJson/saveCsv`を使わない、`vja.file.write`や別のダイアログでも保存する、`saveJson`に文字列化済みのデータを渡す（中で`JSON.stringify`するので二重になる） ③表の値（配列）に無い関数（`addRow`等）を呼ぶ
  - 確認: 過去の生成コード約2430件・YAML約1700件で、誤った置換・誤検出とも0件
- **クリックの取り違えのやり直し（`_findWrongClickCalls`、2026-12-25）**: 依頼文の「ボタンを押したら…」を「〜のクリックを呼び出す」と書き、頼んだ処理を落とすことがある。相手が実在しない部品か自分自身なら、指摘して1回だけやり直し、解消した時だけ採用する
- **datagridの列名はJS生成だけに渡す（`_datagridColumnsCtx`、2026-12-25）**: 渡さないと、行データのキー名を推測して書く（「商品名」→`productName`）。YAMLドラフトの生成にも渡すと、「一覧」を別の部品と取り違えて2件が悪化した
- **YAMLドラフト→JS生成の周辺の現行仕様（2026-10-29時点、7B全87依頼×2回で174/174）**: 数値と経緯は`mcp-test.md`。要点だけ記す
  - プロンプト側（`text-to-yaml.sys.eng.md`）: 他ウィジェットのイベント呼び出し・キー入力の書き方ルールと例、通常ダイアログ（確認なし）の例、有効な任意APIの**サービス名だけ**を渡す（定義文は写り込むので渡さない）。`showConfirm`の説明には「通常のダイアログ表示は`showDialog`」の使い分けを入れた
  - コンテキスト側: `buildGenPromptContext`のウィジェット一覧は、YAML本文に名前が出るウィジェットがあればそれだけ、無ければ**全件**を渡す（判定を「編集中ウィジェットを足した後のsize」でしていたため常に1件に縮んでいた不具合を修正）。`buildTablesCtxText`は、DynamoDBが有効なイベントだけ「クラウドのテーブル名は依頼文の名前を使う」文言を出す（画面生成・ウィザードは元の`（テーブル未定義）`のまま）
  - 検証側（`vja-mock-check.js`）: ウィジェット名検証の対象APIに`show/hide/setVisible/enable/getValue`等を追加。禁止パターンに`vja.form.navigate`の第2引数が`{save}`以外（params渡しの誤用）を追加。モックの`vja.http.get`は配列を返す（`Array.isArray`で判定する生成コードがelseへ入る誤検知=H1を解消。`vja-mock-runtime.js`も同じ挙動に揃えた）
  - 教訓: 失敗の多くはモデルではなく、渡しているコンテキスト（一覧の縮み）・モックの戻り値・検証の網羅漏れが原因だった。7Bで落ちたら、まず該当依頼のプロンプト全文と検証ログを実物で確認する
- **条件分岐・繰り返しの見出し記法**（2026-09-11追加）: `アクション:`配下の`〇〇の場合:`/`それ以外の場合:`（if/else相当）、`〇〇に対して繰り返し:`（for/forEach相当）というYAML規約自体はJS変換プロンプト（`ENG_YAML_TO_JS_SYS_PROMPT`）側では以前から仕様化されていたが、ドラフト生成プロンプト（`ENG_TEXT_TO_YAML_SYS_PROMPT`）側には説明もFew-Shot例も無く、AIが条件分岐を使わずフラットな手順列挙しか生成しない問題があった。`docs/yaml-guide-engineer.md`の記法例をFew-Shotとして`ENG_TEXT_TO_YAML_SYS_PROMPT`にも追加し解消した

# イベントYAML/JSロールバック機能（スナップショット履歴）

- **概要**: AI再生成でイベントのYAML/JSコードが悪化した場合に、以前の「正常版」へユーザーが手動で戻せる機能（2026-09-11実装）
- **保存先**: `getProjectData().snapshotHistory["wid_evName"]`（`wid_evName`キー方式は`mockOverrides`等と同一、`OVERRIDE_MAP_NAMES`に追加済みでウィジェット/イベント削除時に自動クリーンアップされる）。`.vjaproj`へ永続化（`snapshot()`/`applyProjectData()`, `vja-modal.js`）
- **記録方式**: 「正常に実行できた」の自動判定はしない（既存の`manualMockCheck`等は静的検証＋浅いモック実行に過ぎず実運用の正常性を保証しないため）。イベントYAMLエディタの**`📌 記録`ボタン**を押した時のみ、その時点のYAML・JS・依頼文（`docCode`）を**常にセットで**（分離せず）記録する。JSはYAMLから生成される関係上、世代がズレる事故を防ぐための設計判断
- **上限・メモ**: 1イベントあたり新しい順で最大5件（超過分は自動間引き）。記録時に一言メモ（Gitのコミットメッセージ的なもの、`label`）を入力可能
- **UI**: `📌 記録`→メモ入力モーダル、`🕐 履歴`→世代一覧モーダル（`↩ 復元`/`🗑 削除`）。復元は直接プロジェクトデータへ反映せずエディタの3ペインを置き換えるのみで、確定は既存の保存ボタン経由。一覧の各行には、直前の記録と比べてYAML/JSどちらが変わったかを示す`[YAML]`/`[JS]`バッジを表示
- **対象範囲**: ウィジェットイベント（`openYaml`）・フォームイベント（`openFormYaml`）・アプリイベント（`openAppEvents`）の3種類すべてに対応
- 学習履歴機能と合わせて設計する、とされていた残課題だが、実装してみると両者はデータの性質（学習履歴＝軽量な文字列サマリ／スナップショット＝YAML+JS全文）が大きく異なるため、独立した機能として実装した

# AI生成コードの機械的な後処理（await漏れ補完・JS整形）

- **await漏れの自動補完**: `vja.app.showDialog`/`showConfirm`等、await必須のvja.*API呼び出しでawaitが抜けているケースを機械的に補完する。`findMissingAwaits()`（`vja-ai-gen-core.js`、ドキュメント`VJA_USE_FRONT_JS_INFO`/`VJA_USE_BACK_JS_INFO`から「await必須API集合」を自動抽出）と同一の判定基準で、`fixMissingAwaits(code, isAppEvent)`がその場でawaitを挿入する。AI生成直後・自動修正リトライ・手動モック実行・手動修正依頼の全経路に組み込み済み（2026-09-07実装）
- **JS整形（Prettier）**: ローカルLLM生成コードにありがちな「1行べた書き」「インデント幅の不揃い（2スペース等）」を、本物のJSフォーマッタ（Prettier）で整形する。正規表現ベースの機械的パッチでは構文木を正しく解釈できず事故りやすいため、Prettierをbun側にのみ依存追加（`package.json`）し、RPC（`formatJsRequest`、`src/shared/types.ts`にスキーマ定義）経由で整形結果を返す方式にした
  - webview側の呼び出し口: `window.vja.editor.formatJs(code, indentSize)`（`bridge.ts`）。`vja-ai-gen-core.js`の`formatJsCode(code)`がラップし、失敗時は整形前のコードをそのまま返す（整形はあくまで品質向上の後処理であり、検証フロー自体は止めない設計）
  - 適用タイミング: **AI生成時**（メイン生成・自動修正リトライ・手動修正依頼の各成功コールバック）と、**イベント保存時**（`saveYamlData`/`saveYaml`/`saveFormYaml`/`vja-app-config.js`の`saveAppEvent`、js-ta内容をPrettierで整形してから格納）。手動モック実行（`manualMockCheck`）単体では整形しない
  - インデント幅は`indentSize`引数で指定可能（デフォルト4）。Prettier本体は`copy-compile-assets.ts`の`COPY_BUILD_FILES`には含めない（VJA編集機能専用でコンパイル済みユーザーアプリには不要なため）
  - これに伴い、YAML→JS変換プロンプト（`ENG_YAML_TO_JS_SYS_PROMPT`）内にあった「インデント4スペース」「読みやすさのための改行」という生成時のコード整形指示は、最終的にPrettierで上書きされ無意味なため削除済み（2026-09-11）
  - テスト用API: `testFormatJs`/`vja_format_js`（`formatJsCode()`を直接呼び出し整形結果を確認できる）
- **画面レイアウトJSONの計算式是正**: 画面デザイン自動生成（`ENG_FORM_DESIGN_SYS_PROMPT`）で、x/y/w/h座標にAIが計算式をそのまま出力してしまう問題（例: `"x": 768 - 20 - 85`）が、プロンプト文言の念押し強化だけでは別のローカルLLMで再発した（2026-09-08にqwen2.5-coder-7bで発生・修正、2026-09-13にdeepseek-coder-v2で再発）。`parseFormDesignJson()`（`vja-form-design-ai.js`）に`_fixArithmeticInFormDesignJson()`を追加し、JSON.parse前にx/y/w/hの値が数式（数字・空白・四則演算子・丸カッコのみ）であれば安全に評価し整数へ機械的に是正するようにした（文字が混ざる値は対象外）。プロンプト文言の強化を重ねる対症療法ではなく、コード側の機械的な後処理で恒久対応する方針とした
- **画面デザインYAMLの参照テーブル欠落の機械的補完**（2026-09-20実装）: `ENG_FORM_DESIGN_TEXT_TO_YAML_SYS_PROMPT`には「fieldsがテーブル由来ならtablesに含めるのは必須」という明記とFew-Shot例が既にあるが、依頼文がボタン動作の説明中心（例:「〜を入力する。『戻る』ボタンで一覧に戻り、『保存』ボタンで保存する」）だと、`参照テーブル:`セクション自体が丸ごと欠落する不具合が実LLM検証（qwen2.5-coder-7b、temperature=0固定でも3/3再現＝サンプリングの揺らぎではなく決定論的な不具合）で確認された。なお同じ検証で、一覧画面のdatagrid欠落も一度観測されたが、これはtemperature=0では再現しなかったため`aiConfig.temperature`未設定によるサンプリングの揺らぎと判断し、対応不要とした。`vja-form-design-ai.js`に`deriveMissingFormDesignTables(yamlText, allTables)`を追加し、「参照テーブル:」が完全に欠落している場合のみ、「入力項目:」の各フィールド名がテーブルの列名(name/labelJa)と一致するかで該当テーブルを機械的に補完するようにした（`_fixArithmeticInFormDesignJson()`と同じ「コード側の機械的安全網」方針）。列名が重複する複数テーブル（例: `sales_data`/`sales_history`が同じ列を共有）で誤って両方候補になるのを避けるため、「fields全件をカバーし、かつ余分な列が最も少ない（＝形が最も近い）テーブル」を優先するスコアリングにしている。UI手動操作版（`formDesignTextToYamlGenerate()`）・ウィザードDOM非依存版（`wizardGenerateFormYaml()`）の両方に適用済み。AIが既に`参照テーブル:`を1件でも出力しているケースには一切介入しない
- **入力専用画面でのlayout_pattern誤選択（「編集」という語だけで表示エリアありパターンに反転する不具合）**（2026-09-20修正）: 同じ検証で、入力専用画面（表示・一覧要素なし）が誤って「表示エリアあり」のlayout_patternを選んでしまう事象も確認された。当初は温度依存の揺らぎと考えていたが、最小差分比較（他の条件をすべて揃え、docDraft文言だけを変える）で真因を特定した: 「〜を**入力する**。」は正しく「表示エリアなし」パターンを選ぶ一方、同じ文を「〜を**入力または編集する**。」に変えるだけで、temperature=0でも確定的に「表示エリアあり」パターンへ反転する。つまりモデルが「編集する」という言葉から「既存データを表示してから編集する＝表示エリアが要る」と連想してしまうことが原因で、サンプリングの揺らぎではなく決定論的な不具合だった。`ENG_FORM_DESIGN_TEXT_TO_YAML_SYS_PROMPT`の[Selection Guide]に「編集する/変更するという言葉があっても、実際に複数レコードを閲覧・検索する要素が無い限り表示エリアは不要」という明記と、正しい例/誤った例を対比させたFew-Shot Example 1bを追加して解消した（`prompt-def.js`）。既存の正常系（一覧+検索画面、actionsに「編集」を含むケース）への回帰が無いことも実LLMで確認済み
  - 検証用に、実LLM（ローカルLLM）へ実際に接続してAI接続設定（`aiConfig`のendpoint/model/temperature等）を差し替えるテスト用ハンドラ`_testSetAiConfig`/`testSetAiConfig`（`bridge.ts`/`src/bun/index.ts`）を追加した。既存の`_testSetAiMockQueue`（AI応答をモック化する方式）と異なり、こちらはモックを使わず実際のAI APIへ本当に接続して検証したい場合に使う
- **画面レイアウト生成で「入力項目の合計件数が少ないとdatagridが消える」不具合**（2026-09-20修正）: 上記2件の修正後、他の依頼パターンでも最終確認を行ったところ、YAMLに`一覧: datagrid`が明記されているのに、レイアウト生成（`ENG_FORM_DESIGN_SYS_PROMPT`）の出力にdatagridウィジェットが1つも含まれないケースを発見した。最小差分比較で調べた結果、テーブル名や列数ではなく**「`入力項目:`の合計エントリ数（datagrid自身を含む）が3件以下だとdatagridが消える」**という、fields件数のしきい値に依存する決定論的な不具合と判明した（4件以上では発生しない。temperature=0・複数の異なるテーブルで100%再現）。既存のFew-Shot例（horse_info、検索ワード+検索条件選択+検索結果表示枠=datagrid込み4エントリ）がこの最小構成をカバーしておらず、モデルが「シンプルな入力フォーム」の型に引きずられてdatagridを取りこぼすことが原因とみられる。`ENG_FORM_DESIGN_SYS_PROMPT`に「`入力項目:`の各エントリは件数によらず必ず1つずつウィジェットとして出力すること（datagridも例外ではない）」という明記と、datagrid+個別2フィールドという最小構成のFew-Shot例（正しい例/誤った例）を追加して解消した。既存の正常系（5列テーブル・4フィールドの一覧画面）への回帰が無いことも実LLMで確認済み

# DBテーブルAI生成機能

- **概要**: テーブル編集モーダル（`openTableEdit`）の「テーブル名」「説明」欄の下に依頼文入力欄＋「✨ AI生成」ボタンを配置。依頼文＋テーブル名/説明（入力済みなら）をAIへ渡し、カラム定義（name/type/notNull/pk/index/default）のJSON配列を生成、カラム一覧を置き換える
- **実装**: `vja-table-validation.js` の `tblAiGenerateSchema()`。既にカラム定義がある場合は上書き確認。AI生成結果は`SQLITE_TYPES`（TEXT/INTEGER/REAL/BLOB/NULL）でサニタイズし、PKは1件のみに強制補正
- **プロンプト定義**: `prompt-def.js` の `ENG_TABLE_SCHEMA_GEN_SYS_PROMPT` / `ENG_TABLE_SCHEMA_GEN_USER_PROMPT`

# 検証（バリデーション）AI生成機能

- **概要**: バリデーション編集モーダル（`openValidationEdit`）の「定義名」「説明」欄の下に依頼文入力欄＋「✨ AI生成」ボタンを配置。依頼文＋定義名/説明＋現在フォームの入力系ウィジェット名一覧（`inputtype`/`textarea`/`checkbox`/`radiobutton`/`selectBox`/`listbox`/`slider`）をAIへ渡し、ルール定義（対象ウィジェット名/type/not/arg1-3/message）のJSON配列を生成する
- **実装**: `vja-table-validation.js` の `validAiGenerateRules()`。AIが返したウィジェット名は**現在フォームに実在するものだけ**採用し（存在しない名前は破棄）、typeも`VALIDATION_TYPES`に無ければ`required`へ補正
- **プロンプト定義**: `prompt-def.js` の `ENG_VALIDATION_SCHEMA_GEN_SYS_PROMPT` / `ENG_VALIDATION_SCHEMA_GEN_USER_PROMPT`

# AI雛形生成機能 総覧（2026-08-08時点でカバーする主要対象）

vjaの中核コンセプトである「AIに雛形を作ってもらい、それを土台に人間が仕上げる」という導線が、アプリ開発に必要な主要な構成要素すべてに行き渡った状態（2026-08-08時点）。各詳細はこのファイル内の対応する節を参照。

| 対象 | 機能名 | アクセス点 |
|------|--------|-----------|
| 画面（フォームレイアウト） | 画面デザインYAMLドラフト生成 | 「🤖 AIでフォーム設計」モーダルの`✨ YAMLドラフト`タブ |
| イベント処理（YAML→JS） | イベントYAMLドラフト自動生成 + AI JSコード生成 | イベントYAMLエディタの`✨ YAMLドラフト`タブ |
| DBテーブル定義 | テーブルスキーマAI生成 | テーブル編集モーダルの「✨ AI生成」 |
| 検証（バリデーション）定義 | バリデーションルールAI生成 | バリデーション編集モーダルの「✨ AI生成」 |

いずれも「依頼文（自由記述の日本語） + 既に入力済みの関連情報（名前・説明・対象ウィジェット等）」をAIへのコンテキストとして渡し、JSON/YAML形式の雛形を生成 → 人間が確認・調整、という同じ設計パターンに統一されている。

- **AI接続設定のプリセット**: 「🤖 AI接続設定」モーダルの「💾 プリセット保存」で、AI接続設定（エンドポイント/モデル/APIキー等）を「📁 プロジェクト固有」（`.vjaproj`に同梱保存）または「🌐 プロジェクト共通」（`~/.vja-designer/ai-global-presets.json`、`loadAiGlobalPresetsRequest`/`saveAiGlobalPresetsRequest`経由、他プロジェクトからも選択可能）のどちらかに保存先を選んで保存できる。同名・同区分のプリセットへ保存すると上書き更新される
- **無限ループ対策**: AI生成コードが自分自身と同じウィジェット・同じイベントを`vja.trigger.*`で再度発火させる「自己再発火」を、AI生成直後の検証（`_findSelfTriggerRecursion`、生成時にAIへ再生成を促す）と、実行時ランタイム（`src/bun/index.ts`の`_vjaRun`内の`_vjaRunningKeys`による再入検知、検知時はエラーで処理を中断）の二段構えで防止している

# JSからYAML化（JS→イベントYAML、2026-10-08）

- イベントYAMLエディタのAI操作バーの**`📖 JSからYAML化`**ボタン。JSタブの内容から📋 YAMLタブへイベントYAMLを書き起こす（`jsToYamlGenerate`／DOM非依存本体`generateJsToYaml`、`vja-ai-gen-core.js`）。フォーム/ウィジェット/アプリイベント共通。既存YAMLがあれば上書き確認、依頼文(docCode)は空のときだけYAMLの「説明」で補う
- プロンプトは`prompts/js-to-yaml.{sys,user}.eng.md`。出力キーは英語指示→`_convertTextToYamlEngKeysToJp`で日本語化（text-to-yamlと同じ）。書き込みは共通の`_applyGeneratedEventYaml`
- コードで機械抽出したウィジェット名（`findWidgetNamesInCode`）をユーザープロンプトへ渡し、生成後にYAMLに無い名前があればトーストで警告（自動書き換えはしない）
- **既存不具合を修正**: `buildGenPromptContext()`が`allWidgetsCtx`/`tablesCtx`を返しておらず、「✨ YAMLドラフト生成」にウィジェット・テーブル情報が一度も渡っていなかった（初期実装から）。戻り値へ追加済み
- 実機測定（`mcp/js-to-yaml-e2e.ts`）: gpt-6-luna 9/9。qwen2.5-coder-7bは繰り返し・単純は5/5だが、条件分岐＋showLoading＋DB検索の長めのコードでウィジェット名を日本語へ言い換える（プロンプト文言の追加や名前一覧の受け渡しでは直らなかった。トースト警告で検知）
  - **原因の一部を特定（2026-10-22）**: `js-to-yaml.sys.eng.md`のルール行`Use the actual widget names (e.g. txtName, btnSearch, tblUsers)…`の例の名前が、実在の名前の言い換えを誘っていた。S1（条件分岐）の実プロンプトを直接LLM（temp0.3、各20回）へ送って1要素ずつ変えた切り分けで、この1行の削除により名前がそのまま出る回数が2/20→12/20（製品の`js-to-yaml-e2e`はS1 0/3→5/5）。
  - やって悪化したこと（繰り返さない）: 繰り返しの例（`tableView1`/`orders`）の削除はS1が17/20になるがS2（繰り返し）が14/20（製品測定0/5）へ悪化（JSの`vja.notify.toast(..)`がYAMLへ漏れる）。例の名前をプレースホルダー化しても効かない（7/20）。「names kept as-is」の例の削除は0/20（必要）。コードからshowLoading/hideLoadingを除くと16/20になる（長いコードほど言い換えやすい傾向）。
- 未確認: アプリイベント側の実機、YAML→JS再生成の往復

# Mockスモークテストの意図的Error誤検知の修正（2026-08-15）

- `src/mainview/vja-yaml-editor.js`の`_getMockWorkerUrl()`（Web Worker内でAI生成コードを1回実行するスモークテスト）は、生成コードが`try/catch`で例外を捕まえても、`console.error(e.message, e)`のようにErrorオブジェクトをログへ渡していれば「握りつぶされた本物のバグ」として失敗判定していた
- ログイン処理のように「わざと`throw new Error('パスワードが間違っています')`して自分でcatchし、ダイアログ表示する」書き方（`vja.app.showDialog`の使用例が推奨する書き方）が、Mockのダミーデータ（`vja.db.query`が常に`[{}]`を返す等）によって必ず異常系分岐を通るため、機械的に必ず失敗判定→AI再生成ループになっていた
- 修正: Worker内で生成コードを実行するスコープだけ`Error`をシャドーイングし、生成コードの`new Error(...)`を専用サブクラス`_VjaMockThrownError`へ置き換えた。`console.error`の捕捉判定は「本物の`TypeError`/`ReferenceError`等（`_VjaMockThrownError`ではないError）のみ失敗、生成コードが自分で`new Error()`したものは合格」。`try/catch`されずに外へ漏れた例外は、意図的な`Error`でも従来通り失敗扱い（投げっぱなしはバグとして検知を継続）
- 教訓: Mockでの誤検知に遭遇したら、まずMockのダミーデータが分岐をどちらに倒すか（今回は`db.query`の`[{}]`固定値）を疑う

# AIモデル接続まわりの制約と所感

- **OpenAI公式API（`hasApiKey`）の制約**（2026-08-07）: `runAiGenerate`（`vja-modal.js`）で`aiConfig.apiKey`設定時（`hasApiKey`フラグ＝OpenAI公式API利用と判定）、`max_tokens`（非サポート。`max_completion_tokens`を使えとエラーになる）と、デフォルト値(1)以外の`temperature`（0等）でHTTP 400になる。gpt-5系がchat completions APIの一部パラメータを制限しているため。対応は「`hasApiKey`の場合は`max_tokens`/`temperature`ともリクエストボディに含めない」（API側の既定値任せ）。ローカルLLM（Ollama等のOpenAI互換API）では従来通り送れる。他のパラメータでも同様の制約が出たら同じ`hasApiKey`分岐で対応する。モデル名がgpt-5系かどうかでの厳密な判定は見送っている
- **GPT-6 Luna（OpenAIの低コストモデル）の正式名称と料金**: 正しい名称は「GPT-6 Luna」（旧表記「GPT-5.6 Luna」は誤りで、README.md/docs/user-guide.mdは2026-09-25に訂正済み）。料金（2026-09-25時点）は入力$0.10/出力$0.50（いずれも100万トークンあたり）。プロンプトの実測（イベントJS自動生成）はフロントイベントでシステム約10,057字＋ユーザー約1,200字、バックエンドイベントでシステム約6,566字＋ユーザー約1,200字。この条件の試算では1イベントのコード生成あたり約0.1円、中規模アプリ全体でも数円程度（詳細はREADME.mdの「GPT-6 Lunaでのコスト試算」節）。コスト試算・モデル名に言及する際はこの表記・料金を使う。ソース中の`gpt-5.6-luna`は当時実際に使ったモデルIDの記録なので書き換えない
- **品質の所感**（2026-08-10）: イベントJS生成では、速度以外はローカルLLM（qwen2.5-coder等）と同等。SHA256を`vja.crypto.sha256`を使わず独自実装する、といったローカルLLMと同種の生成ミスも起きるため、モデル種別によらずコード生成後の自動検証（`_FORBIDDEN_PATTERNS`等、`vja-yaml-editor.js`）で拾う設計が引き続き重要
- **画面デザインYAMLドラフトでfields/actionsが空になる不具合（原因はモデルではなくプロンプト）**（2026-08-10）: OpenAI(gpt-5.6-luna)で`入力項目: []`/`アクション項目: []`になる事象は、モデルの限界ではなかった。OpenAI APIへ直接何十回もリクエストして条件を1つずつ切り分けた結果、真因は`[Existing Widgets On This Form]`（既存ウィジェット一覧）のコンテキストと「既存ウィジェットと重複させるな」というルールだった。同じフォームで画面反映を繰り返すと既存ウィジェットが配置済みになり、AIは指示通りfieldsを省略していた。YAMLドラフト生成は配置前の仕様書作成ステップで、重複回避は後工程の「🤖 画面反映」の責務のため、このプロンプトから既存ウィジェットのコンテキストを削除して解決（`ENG_FORM_DESIGN_TEXT_TO_YAML_SYS_PROMPT`、`formDesignTextToYamlGenerate()`）。修正後は同条件で10/10安定。教訓: 一部の機能・状況でだけ再現性が低い場合は、「モデルの限界」と結論する前に、実APIへの複数回リクエストで条件を1つずつ切り分け、プロンプトと渡しているコンテキストを疑う

# 実行時エラーのAI修正機能（構成と未確認事項）

- 構成（2026-10-07、コミット`b6b666e`）: 実行ウィンドウの`_vjaRun`（`src/bun/index.ts`、生成JSに`RUNTIME_ERROR_SNIPPET`を埋め込み）→`reportRuntimeErrorRequest`→`project-runner.ts`の`onRuntimeError`→`runtimeErrorReported`→`bridge.ts`（`normalizeRuntimeError`）→`vja-runtime-errors.js`（一覧とバッジ「⚠ 実行エラー(N)」）。一覧の「🤖 AIで修正」→`manualRetryAiFix(…, runtimeError)`→`retryAiFix`/`buildAiFixPrompt`（`vja-mock-check.js`）。結果はエディタ欄に入るだけで、保存は利用者が行う。エラー種別はthrown/swallowed。アプリイベント（Bun側OnStart/OnExit）は`widgetName="appev"`でthrownのみ（行補正3。フロントは補正2）。Bun側の握りつぶしは未対応
- テストは`mcp/runtime-error-fix-e2e.ts`（詳細と教訓は`mcp-test.md`の該当節）
- 未確認が3点: 実行ウィンドウ/OnStartから実際にデザイナーへ届くか、一覧ボタンのクリック操作、Windows(V8)/Macのエラー行番号。確認は`null.foo`を書いたプロジェクトを実行して行う。`bun run mcp`の前に旧プロセスが4570番ポートを握っていないか`ss -ltnp | grep 4570`で確認する

# YAMLドラフトタブでEnter/Backspaceが効かなかった不具合（Undo状態の遅延初期化）

- 症状（2026-09-25修正、コミット`db35898`）: 「YAMLドラフト」タブ（`prompt-ta`/`ta-fd-doc`）でEnterが常に効かず、Backspaceはカーソルが末尾にある時だけ効かなかった（「📋 YAML」「JS」タブは無事）
- 原因: `editorKeyHandler()`（`vja-editor-completion.js`）は、Enter押下時と末尾のBackspace押下時（AUTO_PAIRSのペア削除判定が末尾では`undefined === undefined`で誤成立する既存の境界バグ経由）に必ず`editorUndoPush(state, ...)`を呼ぶ。`state`は`prompt-ta`では`getEditorContext().pu`、`ta-fd-doc`では`FORMDESIGN_EDITOR.docUndo`だが、これらは`vja-defs.js`のCTX初期値に無く、モーダルを開く処理内の遅延初期化に依存していた。初期化前に`editorUndoPush`が呼ばれると`state.stack`で例外になり、`preventDefault()`は済んでいるため入力が完全に無効化されて見えた。`yu`/`ju`は最初から静的定義だったため影響を受けなかった
- 修正: `CTX._editor.pu`と`FORMDESIGN_EDITOR.docUndo`を`yu`/`ju`/`taUndo`と同じく静的初期化へ統一（`vja-defs.js`）。`vja-yaml-editor.js`/`vja-form-design-ai.js`の遅延初期化ガード行は削除
- 教訓: CTXやFORMDESIGN_EDITOR等の共有状態へ新しいUndo状態を足す時は、遅延初期化にせず最初から静的に定義する。「特定のUI操作だけキーが効かない」系は、静的読解（末尾Backspaceは数式上は無害に見えた）では原因を特定できなかった。`vja-defs.js`/`vja-editor-utils.js`/`vja-editor-completion.js`を結合してtextareaをスタブ化し、`editorKeyHandler`を直接実行する最小再現スクリプトで、修正前は例外・修正後は正常動作を確認した。実機でも確認済み

# イベントごとの設定キーとsnapshot/restore

- イベントごとの設定は`getProjectData()`配下の`apiOptOverrides["wid_evName"]`（任意APIカテゴリ）、`tableOptOverrides`、`validationOverrides`、`mockCheckOverrides`、`learnedFixes`、`mockOverrides`、`snapshotHistory`などに`wid_evName`キー方式で持つ
- `getProjectData()`配下に新しく持たせるデータは、`vja-modal.js`の`snapshot()`/`applyProjectData()`へ必ず登録する（漏れると保存・再読込で黙って失われる）。ウィジェット/イベント削除時の自動クリーンアップが必要なものは`OVERRIDE_MAP_NAMES`にも追加する

## 利用テーブル0件のとき vja.db.* を使ったコードはNGにする（2026-10-11）
- きっかけ: 画像ウィジェットの切り替えを依頼したところ、YAMLドラフトが「『領収書』という名前で保存する」と誤解し、JS生成がSQLを書いた（利用テーブルは未指定。フロントは利用テーブル0件ならvja.dbの説明をプロンプトに出さないが、AIが推測で書いた）
- 実装: `validateGeneratedJs(..., opts)`の`opts.checkNoTableDb`がtrueで、そのイベントの`tableOptOverrides["wid_evName"]`が空配列のとき、`_findUnknownApis`が`vja.db.*`を`reason:"noTable"`として検出する（フロント・アプリイベント共通）。検出すると既存のNG扱い（自動リトライ・警告バナー・行コメント）に乗る。状態が未初期化(undefined)なら判定しない
- 指定する経路は、AI生成(`yamlAiGenerate`)とAI修正(`retryAiFix`)のみ。人が書いたコードのモック実行（`manualMockCheck`）は指定しない（利用テーブル未指定でも正当に動くDB呼び出しがあり得るため）。`augmentWithMockCheck`の再検証にも`opts`を引き継ぐ
- 未対応: アプリイベントのプロンプトは、テーブル0件でも`vja.db.*`の説明を常に載せている（検証だけで対応）。YAMLドラフト生成（text-to-yaml）への画像名の連携と、ウィジェット名・画像名の優先順位（`Picture`→`picture`の小文字化）は別途検討中

## イベントYAMLドラフトの画像名連携・名前の扱い（2026-10-11）
- きっかけ: 「Pictureの画像を画像一覧の『領収書』に置き換えて」でドラフトが「picture の画像データを取得」「tblReceipts の imgColumn を更新」と誤解した（`Picture`が小文字化、「画像一覧」をDBテーブルと解釈、存在しないテーブル・カラムを創作）。「imgReceipt の画像を『領収書』に切り替えて」でも「『領収書』という名前で保存する」と誤解し、JS生成が`receiptImage`を作った
- 対応（`text-to-yaml.sys.eng.md`）: ①画像が登録されている時だけ`[Available Images Context]`を出し、「画像一覧=画像管理の一覧（DBテーブルではない）」「画像を変える時は`<ウィジェット名> の画像を「<画像名>」に切り替える`と書く」を教える（`TEXT_TO_YAML_SYS_PROMPT`の`imagesCtx`）。②ウィジェット名・画像名・テーブル名に一致する語は一般語として解釈せず、大文字小文字も含めてコンテキストどおりに書く。③コンテキストに無いテーブル・カラム名は書かない。テーブルが0件ならDB操作を書かない
- 機械的な後処理（`_fixWidgetNameCase`、`generateTextToYaml`）: ウィジェット名が種別名と大文字小文字しか違わない場合（既定名の`Picture`/`Button`等）、YAML中の小文字化された語を正しい名前へ戻す。対象はそのウィジェットだけ（それ以外の名前は書き換える根拠が無い）。前後が識別子文字の語（`isPicture`等）は触らない
- 画像0件のプロジェクトでも、②③のルールが増えるぶん、ドラフト生成のシステムプロンプトは従来と変わる（画像セクションだけが出ない）
- 検証（2026-10-11、qwen2.5-coder-7b・temp0.3・各10回、ウィジェットはPicture/imgReceipt＋画像「領収書」「ロゴ」・テーブル0件）: 判定は「ウィジェット名が大文字小文字まで一致」「DB/テーブル/SQL/保存の語が無い」「領収書への切り替えの意図」の3条件。修正前は`Picture/画像一覧`0/10、`「Picture」/切り替え`0/10、`「imgReceipt」/切り替え`2/10。修正後は3つとも10/10。修正後の測定には`_fixWidgetNameCase`相当の是正を含む（プロンプトだけの効果は未分離）。修正前は画像名一覧を渡していない。測定したのはドラフト生成まで（ドラフト→JS生成の段階は未測定）

# 📖 解説（JSコード→日本語の解説、2026-11-30。解説タブへ保存する形に変更、2026-12-04）

- イベントエディタの**「📖 解説」タブ**（編集できるテキスト欄）へ、イベントのJSコードの日本語解説を表示し、**保存する**。AIバーの「📖 解説」ボタンから生成（`pvRegister("yamlExplain", …)`をフォーム/ウィジェット/アプリイベントの3入口に登録）。**YAMLもJSも書き換えない**。タブの上に「AIによる推測です」の注記を出す
- **古さの判定**: 解説を作った時点のJS（`formatJsCode`済み・前後の空白を除く）のハッシュ（`hashText`、cyrb53）を一緒に保存し、今のJSのハッシュと違えば「JSが解説の作成後に変更されています」を出す（`explainStaleRefresh`）。ハッシュを更新するのはAIが解説を作った時だけ（手で編集しても更新しない）。ハッシュが無い（手で書いた）解説では出さない。再生成は自動では行わない
- **イベントの値（YAML・JS・依頼文・解説・ハッシュ）の保存は共通関数**（2026-12-04）: 保存キーの表は`src/shared/event-fields.ts`だけ（`bun test`あり。デザイナーは`window.vjaEventFields`、コンパイルは`events-js.ts`が同じものを使う）。デザイナーの呼び口は`vja-editor-utils.js`の`getEventField`/`setEventField`/`deleteEventFields`（`wid`は通常ウィジェットID/`"form"`/`"appev"`）。エディタへ渡す値は`getEventFieldsView`、エディタの内容の保存は`saveEventFieldsFromEditor`、エディタの開き直しは`reopenEventEditor`。**各所に`"_js_"+evName`等のキー組み立てを書かないこと**。種別を足す時は`EVENT_FIELD_KEYS`へ1行。以前はフォームイベントの削除が`_doc_`/`_explain_`を、ウィジェットの削除が`jsCode`/`docCode`/`explainCode`を消し忘れていた（削除は`deleteEventFields`で全種別を消す）。フォームの`f.events`はイベント名と付随キー（`_js_`等）が同居するため、列挙側は`isFormFieldKey`で除外する
- 実装: `generateCodeExplain`（本体）/`codeExplainGenerate`（ボタンの入口）、`vja-ai-gen-core.js`。プロンプトは`prompts/code-explain.{sys,user,retry.user}.eng.md`。出力は`description:`/`actions:`だけで、`_convertTextToYamlEngKeysToJp`で日本語キーへ変換する
- **`runAiGenerate`を使う**（ローディングのポップアップと経過秒数が出る。2026-12-04に`aiChatOnce`から変更。以前は「解説ボタンを押しても動いているか分からない」問題があった）。ローディングでエディタのDOMが消えるため、`generateJsToYaml`と同じく、先に`saveYamlData`で保存→`domOverride`でDOM値を確保→生成→データへ解説とハッシュを書く→`reopenEventEditor`でエディタを開き直して解説タブを表示、の順にする。失敗・キャンセル時もエディタは開き直す
- スナップショット（📌記録/🕐履歴）にも解説とハッシュを含める
- **専用プロンプトにした理由（2026-11-30、7B）**: 既存の「JSからYAML化」の出力は、構造は良い（分岐・繰り返し・名前保持）が、`on_success`/`on_error`にコードに無い内容を書いた（ログインで「トーストで完了を出力」、CSV出力で別の文言）。変数名（「rowsに格納」）の漏れ、`tables:`の欠落もあった。専用プロンプトで`description`と`actions`だけを出させたところ、5件のコードで作り話は出なかった
- **ウィジェット名の言い換え（既知の弱さ）と対応**: 7Bは`testSearchInput`を「検索ボックス」、`testResultGrid`を「結果グリッド」に言い換える（実機フローで再現。プロンプトで禁止しても守らない）。対応は`generateJsToYaml`と同じ方式で、`findWidgetNamesInCode`で欠けた名前を検出し、指摘して**1回だけ**やり直し、欠けが減った時だけ採用する。実機のケースA（検索）はNG→OK。ただし確認は各シナリオ1回（temperature 0）で、名前保持率の測定は未実施。検査対象は手順内の名前で、「説明:」の1文は言い換わることがある
- 実機確認（2026-11-30、実アプリ・実LLM 7B）: `bridge.ts`の`testExplainFull`（テスト専用）と、`.claudeWork/explain-e2e.ts`（Git管理外）で、ウィジェットClick/フォームLoad/アプリOnStart/JS空の4ケース。ボタン・解説欄・JS/YAML不変・空JS時に欄が動かないことを確認。見た目はvjaのウィンドウだけのスクリーンショット（`xwininfo`でID取得→`import -window <ID>`）で確認した（`-window root`は無関係なウィンドウも写るので使わない）。**撮影直後の画像が古いことがあるので、タブ切替などの直後は少し待ってから撮る**
- テスト用vjaの停止は、`ss -ltnp | grep :4570`のPIDと`vja-dev/bin/launcher`のPIDをkillする（`pkill -f`は自分のシェルを落とす）
- **名前保持の測定（2026-11-30〜12-01、実機フロー・7B・temperature 0）**: `js-gen-result.json`（js-gen-e2eの生成済みJS、run1）のうち固定フィクスチャのウィジェット名を含む11件を`testExplainFull`で解説させた。手順内の名前の保持は12個中11個（約92%）、全部保持したケースは10/11、やり直しが走ったのは1件（L1: `testResultGrid`が「テスト結果グリッド」のまま。やり直しでも直らなかった）。やり直しが効いた例は、先に確認したケースA（検索、名前3個）の1件のみ。標本が小さく（各ケース1回）、名前が複数あるコードの例が少ないため、「複数名で欠けやすい」傾向は断定できない。測定用スクリプトは`.claudeWork/explain-names.ts`（Git管理外。やり直しは`dev.log`の「解説でウィジェット名が欠けたため」の行数で検出する。`aiChatOnce`は`__vjaLastPrompt`を記録しないので、プロンプトからは検出できない）。追加測定をするなら、複数のウィジェットを組み合わせたコード（検索・登録・一覧更新）を十数件用意する
- **名前保持の追加測定（複数名のコード14件、2026-12-01、実機フロー・7B・temperature 0）**: 名前が2〜3個ある手書きのコード（検索・登録・クリア・分岐・繰り返し更新・表示切替・セッション・CSV出力など）で、手順内の名前の保持は34個中27個（約79%）、全部保持したケースは10/14。やり直しが走ったのは5件で、完全に直ったのは1件（M08）のみ（M02・M09・M10・M14は直らなかった）。単一名のコード（前項、92%）より、複数名のコードのほうが欠けやすい。欠け方は`testResultGrid`→「テスト結果グリッド」「データグリッド」、`testSearchInput`→「検索入力ボックス」「検索ボックス」の言い換えで、意味は合っている（誤った説明ではなく名前表記の問題）。スクリプトは`.claudeWork/explain-names2.ts`（Git管理外）
- **名前保持についての判断（2026-12-01）**: 現状のまま（注記「AIによる推測です」付き）。やり直しの効果は低く（5件中1件）、表示側の対応表（日本語↔ウィジェット名の機械対応）は誤対応と保守が増え、やり直しの強化は過去に「例やルールの追加が他を悪化させる」経緯があるため、利用者が名前の不一致で困ると分かってから検討する
- **名前の言い換え対策（2026-12-08）**: ユーザーのプロジェクト（`vja.trigger.click("tableViewButton")`の1行だけ）で、`tableViewButton`が「テーブルビューのボタン」と訳され、やり直しでも直らなかった（英単語を組み合わせた名前を7Bが訳す。プロンプトの渡し方は正しい）。直接LLMで切り分け: 規則に例を1行足す（`btnSave`を「保存ボタン」と訳さない例）と4コード中4つで名前が残った（現状2/4）。名前を「」で囲む案も4/4だが訳と併記になるため不採用。`code-explain.sys.eng.md`へ例を足し、やり直し文面にも同じ例を足した。実フロー: ユーザーの単純コード5件は5/5（やり直しなし）。複数名の14件は28/34（以前27/34）でほぼ変わらず、複数名のコードの欠けは別の課題として残る
- **解説でSQLを要約する時の例（2026-12-08）**: ユーザーの検索コード（`searchSelect`の値を列名に`LIKE '%…%'`）の解説が「SQLクエリを作成します」止まりで、列名の使い方が出なかった。`code-explain.sys.eng.md`へ「SQLは表・条件・各値の使い道を書く」例を足した（列名が出るようになった）。**部分一致（LIKE）はSQL文と`%…%`が別の変数だと出ない**（7Bの限界として残す）。SQL文と引数が別変数のパターンを含む例は、例の変数名`kw`が出力へ漏れ、別コードで列名が消えたため不採用。実フロー: 複数名の14件は名前34/34・全部保持14/14・やり直し3件（例の追加前28/34・10/14・6件）。SQLの登録/更新/削除の3コードに例の語の漏れなし（登録で「马名」と中国語が混じる出力が1件、更新は要約が粗い。例の影響かは未切り分け）
- **解説の規則3行（SQL動詞の統一・値の取得は利用者の操作でない・日本語のみ、2026-12-08）**: 24件（複数名の14件＋SQLの10件）を見ると、解説の欠陥は、先頭の「説明」1文の誤りが最多（10件中4件。SELECTを「更新します」、DELETEをずれた書き方、コードに無い語「レース馬」）。他に、値の取得を利用者の操作として書く（1件）、中国語の混入（1件「马名」）、SQL文の丸写し・変数名（1件）。条件の入れ子は欠陥ではない（手順が複数の分岐・ループでは入れ子、1手順は1行）。`code-explain.sys.eng.md`へ3行足した。実フロー: 10件の問題は6件→2件（残り: 「性別」でtable名`horse_info`が「马_info」になり説明も「更新」のまま、「削除確認」でshowConfirmの手順が落ちた）。複数名14件は名前34/34・やり直し1件。標本が小さく、直ったとは言い切らない。「马」は例に「馬」を書いても別の形で出た
- **操作の規則は肯定形のみに（2026-12-09）**: 上の3行のうち「値の取得は利用者の操作でない」の規則にある**否定形の例**（「選択します」と書くな）が、「確認する」の手順を落とし、「马_info」と説明の「更新」を誘っていた（直接LLM・各3回: 現状は3つとも3/3、規則を外すと0/3。動詞・日本語の規則を外しても変わらない）。肯定形のみ（`write "○○ の値を取得します"`）に書き換えた。10件の問題は現状3件→1件（tryの説明が「更新」）、14件は名前34/34・やり直し1件。**教訓: プロンプトの否定形の例は、近い正しい書き方まで抑える（7B）。例は肯定形で書く**
- **HTTPの戻りへのJSON.parseを型で包む後処理（2026-12-09）**: 7B全87依頼で落ちていたH1（`vja.http.get`の戻りに`JSON.parse`）の原因は、YAMLドラフトの手順「取得したJSONデータを解析する」に7Bが忠実なこと。HTTPの説明を否定形（「JSON.parseを呼ぶな」）から肯定形（解析済みの値をそのまま使う）にしても4回中1回しか直らず、手順が説明より優先される。そこで`vja-mock-check.js`の`guardHttpJsonParse`（`await vja.http.get/post/put/delete`の戻りを代入した変数への`JSON.parse(変数)`を`typeof 変数 === "string" ? JSON.parse(変数) : 変数`に置換）を、`stripWidgetValueAccess`と同じ5か所へ足した。意味は変えない（文字列なら従来どおり解析）。7B全87依頼×2回は170/174（H1が2/2、新規の失敗なし。残りはRP1×2・S2×1・FE6×1）。教訓: 手順（YAML）が指示した誤りは、説明文の書き換えでは直らない。意味を変えない機械的な後処理が確実
- **試して戻した: YAMLドラフトの「ほかのウィジェットのイベントを呼び出す」の例を、依頼文に語がある時だけ出す（2026-12-09）**: RP1（「クリックしたセル内容を…」）が、ドラフトの例「<ボタン名> のクリックを呼び出す」を真似て「編集ボタンのクリックを呼び出す」と書かれる。例を語（発火・クリックしたことに等。87依頼で必要な5件にだけ当たる）で出し分けるとRP1は2/2直るが、語が当たらない別の依頼（CL3:存在しないウィジェット名`lstItems`、T2:手順が崩れる）が落ち、7B全87依頼×2回は170→169/174。例を消すとドラフトのひな形が変わり、7Bの出力が動く。「例だけ常に出し規則だけ出し分け」はRP1が直らず、「規則だけ常に出し例だけ出し分け」は9依頼で3件→2件（差は揺れの範囲）。**元に戻し、RP1は7Bの限界として残す**。教訓: ドラフトの例は、他の依頼の出力を支えている。消すと別の依頼が崩れる（測るなら、全87依頼×2回で見る）

# Excelの表の貼り付け（vja.io.parseTsv / vja.util.readClipboard、2026-12-01）
- 仕様: Excelのコピーはタブ区切りテキスト。`vja.util.readClipboard()`（既存。AI向けAPI一覧には未掲載だった）で読み、`vja.io.parseTsv(text, headerOrCols)`で`parseCsv`と同じ形式（オブジェクトの配列）にし、`vja.widget.set`でdatagridへ渡す。`headerOrCols`: true=1行目が列名（既定）/ false=col1…/ 文字列配列=その名前を列名にして全行をデータ扱い。パーサ本体は`src/shared/csv-utils.ts`の`parseTsv`（引用符つきセルのセル内改行・タブ・`""`、CRLF、末尾の空行に対応。`bun test`あり）。
- 実行時のdatagridは表示専用（セル選択・編集・Ctrl+Vの受け口なし）。直接Ctrl+Vで貼る動作は未対応（セル選択と編集の機能が要り、規模が大きい）。貼り付け用のボタンを置く形。
- 7Bの生成確認（2026-12-01、temperature 0）: 「クリップボードのExcelの表を、テーブルに貼り付ける」の2通りのYAML×各5回で、`readClipboard`→`parseTsv`→datagridへセットが10/10。**条件: イベントエディタのAPI選択で「ユーティリティ(util)」と「ファイルI/O(io)」をONにする**（任意APIはON時のみAIへ渡す設計。OFFだとAIは`navigator.clipboard`で自己流に書く）。見出しなしの表では、AIは第2引数（列名配列）を使わず1行目を見出し扱いにする。
- 【測定の教訓】①`testYamlAiGenerate`はエディタを開かずに呼ぶとYAMLが入らない（mcp-test.mdの偽OKと同じ。`testOpenYamlEditor`→`testYamlAiGenerateFull`で生成し、ウィジェットの`jsCode`を取り出す。事前に`jsCode`を空にしないと古いコードを拾う）。②判定式は`vja.widget.set`と`setValue`の両方を許す（AIは`set`を使う）。1回目の0/5は①、2回目の0/5は②の測定ミスで、モデルの限界ではなかった。API選択は`apiOptOverrides["<wid>_<evName>"]=["util","io"]`で指定できる。
- ヘルプ: `17-file-exchange.md`へ「Excelの表を貼り付ける」節を追加。**要約の語の選び方で関係のない質問の振り分けが変わった**: 「、Excelからコピーした表をテーブル（datagrid）へ貼り付ける（クリップボード、vja.io.parseTsv）」や「…（クリップボード、vja.io.parseTsv）」を付けると「CSVファイルのデータをテーブルに取り込みたい」が17だけになり（期待は9・11）63問が50/57に悪化。「、Excelの表の貼り付け」だけなら51/57に戻る。原因（なぜその語で動くか）は未特定で、短い形が通ることを測っただけ。要約を変えたら必ず63問を測り直す。
- 未実施: 実アプリの実行ウィンドウでの、実際のExcelからの貼り付けの確認（ランタイム単体は`.claudeWork/tsv-rt.ts`で確認済み）。

# 入力付きダイアログ（vja.app.showPrompt、2026-12-01）
- 仕様: `await vja.app.showPrompt(message, defaultValue?)`。OKなら入力した文字列（空のままOKは空文字）、キャンセルなら`null`。実装は`src/mainview/bridge-common.ts`の`makeDialogHelpers`（`showDialog`/`showConfirm`と同じ場所。呼ぶ前にローディングを自動OFF）。ダイアログ部品は既存の`showVjaPrompt`（`vja-runtime.js`、デザイナーの画面名変更でも使用）を流用。
- **【教訓】** `showVjaPrompt`のキャンセルは、確認ダイアログと共通の`_onVjaDialogCancel`を通るため、コールバックへ`null`ではなく`false`が渡る。`makeDialogHelpers`側で「文字列以外はnull」に統一している（`bun test`あり）。
- AI向け: `vja-front-api-mandatory.eng.md`（毎回渡す一覧）に1行、`vja-front-api-full.ja.md`に節を追加。説明は`showConfirm`と同じ形（YAMLが入力を求めるときだけ使う、nullを確認してから使う）。`window.prompt`禁止の案内文（`vja-mock-check.js`・`yaml-to-js.rule-part.front.eng.md`）にも`showPrompt`を足した。モック2か所（`vja-mock-runtime.js`・`vja-mock-check.js`）にも追加。
- 7Bの生成確認（2026-12-01、temperature 0、エディタを開く経路）: 入力ダイアログを求めるYAML 2通り×各5回で、`await vja.app.showPrompt`＋`!== null`確認＋対象ウィジェットへ設定が10/10。誤用の確認として、確認ダイアログ（showConfirmのまま）と完了メッセージ（showDialogのまま）の各5回も、`showPrompt`は混ざらず10/10。測定スクリプトは`.claudeWork/prompt-ai.ts`（Git管理外。`tsv-ai.ts`の測定方法の教訓と同じく、エディタを開いて生成し、jsCodeを事前に空にする）。
- ヘルプ: `02-event-editor.md`の本文に「入力を受け取るダイアログ」を追加（summaryは変えていない。採点はsummaryだけで決まるため、振り分けへの影響は無い）。
- 未実施・未対応: 実アプリの実行ウィンドウで入力ダイアログを出す確認。Enterキーでの確定（既存のダイアログ部品に無い。確認・メッセージのダイアログも同様）。複数項目の入力、子ウィンドウ。

# 画面の基本の処理（登録・更新・削除・編集・戻る）の直し（`src/shared/event-step-fix.ts`、2027-01-02）
小さな業務アプリ（取引先・注文・請求書）を、利用者と同じ順番でテーブル作成からPDFまで作る「通しの確認」で見つけたもの。どれも**エラーも⚠も出ないまま**、違う行が消える・値が保存されない・アプリが終わる。依頼1件ずつの測定では見つからなかった。
- **手順の直し**（`generateTextToYaml`から呼ぶ）: `fixLabelAsInput`（見出しのラベルを読む→隣の入力欄）、`fixReturnStep`（「〜画面に戻る」が「画面を閉じる」→その画面を開く）、`addSaveColumns`（列の無いINSERT・UPDATEへ、画面の入力欄と対応する列を書き足す）、`fixReceivedId`（渡されたIDの受け取り方・表示の向き・抜けた欄）
- **JSの直し**（`fixEventCodeGlyphs`から呼ぶ）: `fixRowIndexAsId`（`getSelectedIndex`の番号をIDに使う→選んだ行の主キー）、`fixLabelAsInputInCode`、`addMissingReturn`（注意を出した後に続きへ進む）、`fixAwaitIndex`（`await query(…)[0]`）、`fixEmptyKeyInsert`（INTEGERの主キーへ空欄の`""`を入れる→`|| null`）
- **触らない条件が大事**: `addSaveColumns`は最初、「一覧の全行を登録」「CSVを取り込む」まで入力欄の値に変えた（過去の記録との照合で発見）。依頼文が列を決めている時・入力欄と関係のない登録・繰り返しの中は触らない
- **本体の不具合**: `vja.form.setParam`/`getParam`と`vja.form.back`は、画面を移るとHTMLが読み直されて値と履歴が消え、最初から効いていなかった。移る前にセッション（Bun側のメモリ、`__form_state__`）へ預け、次の画面が`_restoreState`で受け取る。Loadは`_vjaRun`が`_vjaFormReady`を待ってから動く。渡した値は**次の画面だけ**に届く（残すと、編集の後の新規登録で前のIDを上書きする）。`back`は、入力内容の復元→Loadの順。テストは`vja-form-state.test.ts`（画面ごとに実行環境を作り直す）。**モックの測定では、画面をまたぐ不具合は見つからない**
- **結果（7B、コードを読んで判定）**: 新しい依頼10件で3件→9件（1件はIDの欄の表示の抜けを直して測り直し）。取引先アプリは実行して、登録・編集・削除・検索・戻る・請求書まで確認。コンパイル後・Windows・Macは未確認
- **残っている制限**: 「IDがあれば更新、なければ追加」は、7Bが条件を取り違えることがある（3つの言い回しのうち2つで失敗）。「保存して一覧に戻る」で、不要な表示の1行と⚠が残ることがある。ウィザードの一覧画面は、検索欄が表に4px重なると表の下へ落ちる（`arrangeAiFormItems`）・メニューへ戻る/編集/削除のボタンが無い・自動で付くIDの入力欄ができる（未対応）

### 次の画面へIDを渡す処理の直し（2027-01-03、`src/shared/event-step-fix.ts`）

- **`fixRowIndexAsParam`**: 手順は「選択行の id を取得する」なのに、JSが行の番号（`getSelectedIndex`の値）をそのまま`vja.form.setParam`へ渡す誤りを、選んだ行のその列の値に直す。番号と同じIDのデータがあると別のデータが開く。`fixRowIndexAsId`はSQLの値だけが対象で、「利用テーブル」が無いイベント（編集ボタン）では働かない
  - 列は手順の「選択行の（列名）」から取る。列が1つに決まらない時、依頼・手順が行の番号を求めている時は変えない
- **`fixUnknownForm`**: JSが実在しない画面名（`CustomerMasterForm`）を開く時、依頼文にタイトルがある画面の名前に直す。同じタイトルの画面が2つある時は変えない
  - 「タイトル＋画面／へ戻る／を開く」の形だけを数える。タイトルが「一覧」のように短いと、「一覧を更新する」や「商品一覧」に反応したため（過去の記録との照合で発見）
- 確認: 4テーブルの題材で、商品の登録・検索・編集・更新・削除・戻る、顧客と在庫の編集を、デザイナーで作って実行し、DBの中身まで確かめた
- 実行の確認をする時は、複製の`projectWork/db/app.db`を前の題材と共有しないこと（古い表が残り、DBの初期化が止まる）
