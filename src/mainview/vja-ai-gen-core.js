/* ═══════════════════════════════════════════════════════════════
   vja-ai-gen-core.js — イベントJS自動生成の中核ロジック
   2026-09-21にvja-yaml-editor.jsから分割した最後（7つ目）。分割方針の
   詳細は.claude/notes/refactoring.mdを参照。

   【重要: 本ファイルは2026-09-21に発生した実際の回帰事故の現場である】
   yamlAiGenerate()/textToYamlGenerate()を「テスト自動化のためDOM非依存の
   ロジック本体（generateEventJs/generateTextToYaml）とDOM読み書きに分離する」
   リファクタを行った際、runAiGenerate()（vja-modal.js）が実際のAPI呼び出し
   直前に呼ぶshowLoadingModal()（#modal-rootを丸ごとローディング表示へ
   差し替える＝YAMLエディタのDOMを破壊する）より「後」に、$("yaml-ta")等の
   DOM読み取りを誤って移動してしまい、依頼内容（YAML本文）が空のままAIに
   渡ってしまう回帰を発生させた。これを踏まえ、domOverride引数（呼び出し元が
   showLoadingModal()より前に確保した{yamlCur, addPrompt}を明示的に渡す仕組み）
   を導入して修正した。本ファイルを今後変更する際は、「DOM読み取りをこの
   ロジック本体の外（呼び出し元）へ出す・戻す」ような変更をする場合、
   必ず「呼び出し元のどのタイミングでDOM状態が変化しうるか
   （showLoadingModal/closeModal等）」を確認すること。DOM非依存版の
   テストハンドラ（generateEventJsを直接呼ぶ等）だけでは、この種の
   「呼び出し元のタイミング変化」由来の回帰は検出できない
   （実際にtestYamlAiGenerateFullとtestVerifyPromptIntegrityという、
   showLoadingModal()を経由する実際のボタン操作フロー全体を実行する
   テストハンドラを追加している）。

   【提供する機能】
   - AIへ渡すテーブル/API定義コンテキストの構築（buildTablesCtxText/
     getVjaApiWhitelist/narrowTablesByRequest/buildGenPromptContext）
   - AI生成コードの機械的な後処理（findMissingAwaits/fixMissingAwaits/
     findUnknownWidgetNames/formatJsCode/escapeRegExp/_unwrapAiFunctionWrapper）
   - イベントJS自動生成の本体（generateEventJs/yamlAiGenerate）
   - イベントYAMLドラフト自動生成の本体（generateTextToYaml/textToYamlGenerate）

   【依存関係（読み込み順に注意）】
   - vja-defs.js: getProjectData/getWidget等
   - vja-modal.js: showModal/closeModal/pushUndo/runAiGenerate
   - vja-html.js: render/evtAttr
   - prompt-def.js: ENG_YAML_TO_JS_SYS_PROMPT等のプロンプト定義
   - vja-mock-check.js: validateGeneratedJs/augmentWithMockCheck/
     formatValidationIssuesForLog/buildAiFixPrompt/trackLearnedFixRecurrence/
     buildLearnedFixesCtx/annotateUnknownApis
   - vja-yaml-editor.js: $/openYaml/openFormYaml/openAppEvents/saveYamlData/
     ensureTableOptInitialized/isEventCategoryLocked/getApiOptState/resolveApiOptEnabledList/
     apiOptCategoryOfApiName/yamlTabSwitch/editorUpdateGutter

   【切り出し時の検証方法】
   前回（vja-form-design-ai.js分割）で判明した「構文チェックだけでは
   Object.assign(window,{...})内の未定義識別子（実行時ReferenceError）を
   検出できない」という教訓を踏まえ、切り出し後は必ず
   `global.window={}; new Function('window',code)(window)` で両ファイルを
   実際に実行し、cross-file呼び出しの`_`外し忘れ（機械的な集合演算での
   全数チェック）と合わせて検証した。
═══════════════════════════════════════════════════════════════ */

// AI生成（llama-server 経由）
// YAML仕様からイベントの JavaScript コードを AI 生成する。
// プロジェクト情報・ウィジェット・テーブル定義をコンテキストとして渡す。
// 生成完了後に openYaml を再表示し、JS タブにコードをセットする。
// 指定テーブル一覧から、AIへ渡すカラム定義テキストを生成する
// （PK/NOT NULL/DEFAULT/INDEXフラグ付き）。yamlAiGenerate()と
// formDesignAiGenerate()の両方から共有される。
// excludeManaged: trueなら管理系カラム（managed=true。作成日時・更新日時・削除フラグ等）を除く。
// 画面生成（YAML・レイアウト・ウィザードの画面構成）用。イベントJS生成はINSERT/UPDATEで
// 管理系カラムも扱うため、省略（false）のまま全カラムを渡すこと。
// allowCloudTableNames: trueなら、テーブルが0件の時の文言へ「クラウド（DynamoDB等）のテーブル名は依頼文の名前を使う」を添える。
function buildTablesCtxText(targetTables, excludeManaged, allowCloudTableNames) {
    return targetTables.length > 0
        ? targetTables.map(t => {
            const cols = (t.columns || []).filter(c => !(excludeManaged && c.managed)).map(c => {
                let def = "    - " + c.name + (c.labelJa ? "（" + c.labelJa + "）" : "") + " (" + c.type + ")";
                if (c.pk) def += " PK";
                if (c.notNull) def += " NOT NULL";
                if (c.useDefault) {
                    const dv = (c.default && c.default.trim() !== "") ? c.default.trim() : defaultValueForType(c.type);
                    def += " DEFAULT " + dv;
                }
                if (c.index) def += " INDEX";
                return def;
            }).join("\n");
            const desc = t.description ? " // " + t.description : "";
            return "  " + t.name + desc + ":\n" + cols;
        }).join("\n")
        : (allowCloudTableNames
            // gpt-6-lunaがDynamoDB依頼を「テーブル定義が無い」と放棄するのを防ぐ（2026-10-26）。DynamoDBが有効なイベントだけに渡す
            ? "  （テーブル未定義。DynamoDB等のクラウドのテーブル名は、依頼文に書かれた名前を使う）"
            : "  （テーブル未定義）");
}

/* ═══════════════════════════════════════════
  生成JS検証（構文チェック・APIホワイトリスト検証）
  yamlAiGenerate() のAI生成結果に対し、明らかな問題
  （構文エラー・存在しないvja.*API呼び出し）を機械的に検出する。
  ホワイトリストは prompt-def.js の VJA_USE_FRONT_JS_INFO /
  VJA_USE_BACK_JS_INFO（AIに実際渡している説明文と同一ソース）
  から自動抽出するため、APIの追加・変更・削除があっても
  二重管理にならず自動的に追従する。
  フロント/バックエンドで利用可能なAPIが異なるため、
  ホワイトリストは絶対に混在させないこと（isAppEventで出し分ける）。
═══════════════════════════════════════════ */
// パース結果のキャッシュ（セッション中はprompt-def.jsの内容が変化しないため、
// 初回のみ正規表現抽出を行い、以降は再利用する）
let _vjaApiWhitelistCache = null; // { front: Set<string>, back: Set<string> }

// VJA_USE_FRONT_JS_INFO / VJA_USE_BACK_JS_INFO のテキストから
// "vja.xxx.yyy(" / "console.xxx(" のパターンを全て抽出しSetにする。
// 「関数名:」行だけでなく、説明文・使用例中に登場するものも含めて拾う
// （vja.trigger.click の説明文中にある vja.trigger.focus 等のバリエーションも
//   これにより自動的にホワイトリスト対象となる）。
function _extractVjaApiSet(text) {
    const set = new Set();
    const re = /\b((?:vja(?:\.\w+)+)|(?:console\.\w+))\s*\(/g;
    let m;
    while ((m = re.exec(text || "")) !== null) set.add(m[1]);
    return set;
}
// 他ファイル（vja-editor-completion.js）からも呼び出すため、CLAUDE.mdの規約に従い
// `_`無しの名前でグローバル展開する（`_`始まりはファイル内限定の意味のため）。
function getVjaApiWhitelist() {
    if (!_vjaApiWhitelistCache) {
        _vjaApiWhitelistCache = {
            front: _extractVjaApiSet(_PROMPT_DEF.VJA_USE_FRONT_JS_INFO),
            back: _extractVjaApiSet(_PROMPT_DEF.VJA_USE_BACK_JS_INFO),
        };
    }
    return _vjaApiWhitelistCache;
}

// JSペイン入力補完（_getCompletionPartial等）は
// 2026-09-21にvja-editor-completion.jsへ切り出した。

// VJA_USE_FRONT_JS_INFO / VJA_USE_BACK_JS_INFO 内で「await vja.xxx.yyy(」の
// ように "await " 付きで記載されているAPIを抽出する。
// ドキュメント側は「awaitが必須のAPIは必ずawait付きで記載する」運用のため、
// これも別途ホワイトリストを持たず、既存の説明文から自動抽出できる。
let _vjaAwaitRequiredCache = null; // { front: Set<string>, back: Set<string> }
function _extractAwaitRequiredApiSet(text) {
    const set = new Set();
    const re = /\bawait\s+((?:vja(?:\.\w+)+))\s*\(/g;
    let m;
    while ((m = re.exec(text || "")) !== null) set.add(m[1]);
    return set;
}
function _getVjaAwaitRequiredSet() {
    if (!_vjaAwaitRequiredCache) {
        _vjaAwaitRequiredCache = {
            front: _extractAwaitRequiredApiSet(_PROMPT_DEF.VJA_USE_FRONT_JS_INFO),
            back: _extractAwaitRequiredApiSet(_PROMPT_DEF.VJA_USE_BACK_JS_INFO),
        };
    }
    return _vjaAwaitRequiredCache;
}
// コード内で、await必須のAPIがawait無しで呼び出されている箇所を検出する。
// 戻り値: [{ line: 1-indexed行番号, api: "vja.xxx.yyy" }, ...]
function findMissingAwaits(code, isAppEvent) {
    const required = isAppEvent ? _getVjaAwaitRequiredSet().back : _getVjaAwaitRequiredSet().front;
    const found = [];
    const seen = new Set();
    const re = /(await\s+)?\b(vja(?:\.\w+)+)\s*\(/g;
    let m;
    while ((m = re.exec(code)) !== null) {
        const hasAwait = !!m[1];
        const api = m[2];
        if (!hasAwait && required.has(api)) {
            const line = code.slice(0, m.index).split("\n").length;
            const key = line + ":" + api;
            if (!seen.has(key)) {
                seen.add(key);
                found.push({ line, api });
            }
        }
    }
    return found;
}

// findMissingAwaits() で検出したawait漏れを機械的に補完する
// （awaitの付け忘れは小型ローカルLLMで頻出のミスであり、AIへの再修正依頼を
//   挟まず、その場でawaitを挿入するだけで解消できるため）。
// 判定ロジックは_findMissingAwaits()と同一の正規表現・必須APIセットを使う
// （検出と補完の判定基準がずれるとawait漏れの見逃し/誤挿入につながるため）。
function fixMissingAwaits(code, isAppEvent) {
    const required = isAppEvent ? _getVjaAwaitRequiredSet().back : _getVjaAwaitRequiredSet().front;
    const re = /(await\s+)?\b(vja(?:\.\w+)+)\s*\(/g;
    return code.replace(re, (match, hasAwait, api) => {
        if (hasAwait || !required.has(api)) return match;
        return "await " + match;
    });
}

// 変数宣言に付いたTypeScriptの型注釈・配列記号を取り除く（例: var params: any[] = [] → var params = []、
// var params[] = [] → var params = []）。実行・検証はJavaScriptとして行うため、型注釈は構文エラーになる。
// 一部のモデル（Foundry LocalのNPU版qwen2.5-coder-7b等）が、YAMLドラフト経由の生成で型注釈を出すことがあり、
// 原因を特定できていないため、生成直後に機械的に除去する。
// 対象は「var/let/const 名前 の直後」の形に限る（三項演算子・オブジェクトのキーには影響しない）。
function stripTsTypeAnnotations(code) {
    return code
        .replace(/\b(var|let|const)(\s+[A-Za-z_$][\w$]*)\s*:\s*[^=;\n]+?(\s*=)/g, "$1$2$3")
        .replace(/\b(var|let|const)(\s+[A-Za-z_$][\w$]*)\s*:\s*[\w.<>\[\]|, ]+?\s*;/g, "$1$2;")
        .replace(/\b(var|let|const)(\s+[A-Za-z_$][\w$]*)\s*\[\]\s*=/g, "$1$2 =");
}

// AIサーバーが、UTF-8の0x80以上のバイトを「U+FF00＋バイト値」の文字（例: ロ(E3 83 AD)→￣ﾃﾭ）として
// 返す文字化け（Foundry Local 0.11.0で確認）を、自動で検出して元の文字へ戻す。
// 対象は U+FF80〜U+FFF4（UTF-8に現れる0x80〜0xF4のバイト）の連続。連続の先頭から1文字(1〜4バイト)ずつ、
// UTF-8として正しく戻せる並びだけを戻し、戻せない文字（途中で壊れた・欠けたバイト等）はその文字だけ元のまま残す
// （連続の途中に不正なバイトが1つあっても、残りは戻す）。
// 半角カタカナ(U+FF66〜FF9F)だけの文字列は、先頭が継続バイト(0x80〜0xBF)になり戻せないので変換されない。
// 化けていない返答では何もしない。
function fixByteMojibake(text) {
    if (typeof text !== "string" || !/[\uFF80-\uFFF4]/.test(text)) return text;
    const dec = new TextDecoder("utf-8", { fatal: true });
    return text.replace(/[\uFF80-\uFFF4]+/g, (run) => {
        const chars = Array.from(run);
        const bytes = chars.map((c) => c.codePointAt(0) - 0xFF00);
        let out = "";
        for (let i = 0; i < chars.length;) {
            const lead = bytes[i];
            const len = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC2 ? 2 : 1;
            let done = false;
            if (len > 1 && i + len <= chars.length) {
                try { out += dec.decode(Uint8Array.from(bytes.slice(i, i + len))); i += len; done = true; } catch (e) { /* 戻せない */ }
            }
            if (!done) { out += chars[i]; i++; }
        }
        return out;
    });
}

// 手順とJSの基本の直し（src/shared/event-step-fix.ts）へ渡す、編集中の画面の部品・画面の一覧・他の画面が渡している名前
function _stepFixContext(pd) {
    const forms = (pd.forms || []).map((f) => ({ name: f.cfg?.name || "", title: f.cfg?.title || "" })), at = pd.curFormIdx;
    const strings = (o) => typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(strings) : [];
    const current = pd.formCfg?.name || forms[at]?.name || "";
    return {
        widgets: (pd.widgets || []).map((w) => ({ name: w.name, tag: w.tag, x: w.x, y: w.y, w: w.w, h: w.h, text: w.props?.text || "" })),
        forms, current, keys: window.EVENT_STEP_FIX.passedKeys((pd.forms || []).filter((_, i) => i !== at).flatMap(strings), current),
    };
}

// AIが生成したJSの文字列に混ざった中国語の字体（「处理済」等）を、このイベントの依頼文・YAML・追加指示にある語へ戻す
// （規則の詳細は src/shared/kanji-fix.ts）。
// 直し方が1つに決まる誤りも、ここで直す（src/shared/event-code-fix.ts、report-code-check.ts）
function fixEventCodeGlyphs(code, wid, evName, yamlText, addPrompt) {
    const source = [yamlText, addPrompt, getEventField(wid, evName, "doc")].join("\n");
    if (!isBackAppEvent(wid, evName)) {
        const S = window.EVENT_STEP_FIX, on = (getProjectData().tableOptOverrides || {})[wid + "_" + evName] || [];
        const used = (getProjectData().tables || []).filter((t) => on.includes(t.name)), ask = [getEventField(wid, evName, "doc"), addPrompt].join("\n");
        const ctx = _stepFixContext(getProjectData());
        code = S.fixUnknownForm(S.fixLabelAsInputInCode(code, ask, yamlText || "", ctx.widgets), ask, ctx.forms);
        code = S.addMissingReturn(S.fixEmptyKeyInsert(S.fixAwaitIndex(S.fixRowIndexAsParam(S.fixRowIndexAsId(code, used), yamlText || "", ask, getProjectData().tables || [])), used), yamlText || "");
    }
    const R = window.REPORT_AI, request = getEventField(wid, evName, "doc") || "", reports = getProjectData().reports || [];
    const grids = (getProjectData().widgets || []).filter((w) => w.tag === "datagrid").map((w) => w.name);
    const fixed = window.EVENT_CODE_FIX.fixGridArrayAccess(R.removeInventedReportFields(window.EVENT_CODE_FIX.fixLodashGroupBy(R.fixReportNames(window.KANJI_FIX.fixChineseGlyphs(code, source), reports, (getProjectData().reportOptOverrides || {})[wid + "_" + evName] || [])), source, request), grids);
    return window.EVENT_CODE_FIX.fixBoundaryCompare(window.EVENT_CODE_FIX.fixUnionCondition(window.EVENT_CODE_FIX.fixExtraSqlParams(window.EVENT_CODE_FIX.fixRowNoOfNewReport(window.EVENT_CODE_FIX.fixSkippedReportRows(window.EVENT_CODE_FIX.fixAsyncForEach(window.EVENT_CODE_FIX.fixFixedConditionInput(R.addMissingAmountCell(R.fixReportHeaderRows(R.fixFixedTaxClass(R.removeUnknownTotalFields(R.fixReportFieldNames(R.fixReportRowNumbers(fixed), reports, request), reports, request), reports, getProjectData().tables || [], request), reports, request), reports, request), request, yamlText)), request))), request), source);
}

// AI生成コード（1行べた書き・インデント不揃い等）をPrettier(bun側)で整形する。
// Prettierが構文エラー等で失敗した場合は、整形前のコードをそのまま返す
// （整形は品質向上のための後処理であり、失敗しても検証フロー自体は止めない）。
async function formatJsCode(code) {
    try {
        const res = await vja.editor.formatJs(code);
        return res?.ok ? res.code : code;
    } catch (e) {
        window.vja?.log?.debug?.("[JS整形] Prettier呼び出し失敗: " + e.message);
        return code;
    }
}

// 第1引数にウィジェット名（文字列リテラル）を取るAPIの一覧。
// ここに列挙したAPIについて、指定されたウィジェット名が現在のフォームに
// 実在するかを検証する。変数で渡されている場合（文字列リテラルでない場合）は
// 判定不能なため対象外とする。
const _WIDGET_NAME_ARG_APIS = [
    "vja.widget.get", "vja.widget.set", "vja.widget.setSuggestions",
    "vja.widget.getValue", "vja.widget.setValue", "vja.widget.setItems", "vja.widget.setTableData",
    "vja.widget.getText", "vja.widget.setText",
    "vja.widget.show", "vja.widget.hide", "vja.widget.setVisible", "vja.widget.isVisible",
    "vja.widget.enable", "vja.widget.disable",
    "vja.widget.getSelectedIndex", "vja.widget.setSelectedIndex",
];
// コード内で、上記API群に対して「現在のフォームに存在しないウィジェット名」が
// 文字列リテラルで渡されている箇所を検出する。vja.trigger.* も対象に含める
// （引数無し呼び出し＝全ウィジェット対象は除外）。
// 戻り値: [{ line, api, name }, ...]
function findUnknownWidgetNames(code) {
    const widgetNames = new Set((getProjectData().widgets || []).map((w) => w.name));
    const found = [];
    const seen = new Set();
    // vja.widget.get/set/setSuggestions（form.setParam/getParamの第1引数はパラメータ名なので対象外）
    _WIDGET_NAME_ARG_APIS.forEach((api) => {
        const re = new RegExp(api.replace(/\./g, "\\.") + "\\s*\\(\\s*['\"]([^'\"]+)['\"]", "g");
        let m;
        while ((m = re.exec(code)) !== null) {
            const name = m[1];
            if (!widgetNames.has(name)) {
                const line = code.slice(0, m.index).split("\n").length;
                const key = line + ":" + api + ":" + name;
                if (!seen.has(key)) {
                    seen.add(key);
                    found.push({ line, api, name });
                }
            }
        }
    });
    // vja.trigger.xxx('ウィジェット名') 形式
    {
        const re = /\bvja\.trigger\.\w+\s*\(\s*['"]([^'"]+)['"]/g;
        let m;
        while ((m = re.exec(code)) !== null) {
            const name = m[1];
            if (!widgetNames.has(name)) {
                const line = code.slice(0, m.index).split("\n").length;
                const key = line + ":vja.trigger:" + name;
                if (!seen.has(key)) {
                    seen.add(key);
                    found.push({ line, api: "vja.trigger.*", name });
                }
            }
        }
    }
    return found;
}

// 検証・モック実行エンジン・スナップショット履歴・学習履歴の記録は
// 2026-09-21にvja-mock-check.jsへ切り出した。

// 正規表現の特殊文字をエスケープする。
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// text（YAML定義本文＋追加指示）中に、ウィジェット名が単語境界つきで
// 文字として出現するものだけを機械的に抽出する。LLMに推測させるのではなく、
// 純粋な文字列マッチで「このイベントが触れていそうな対象（ウィジェット/定数等）」を
// 絞り込むための処理。items は { name: string, ... } の配列であれば何でも使える
// （ウィジェット一覧・グローバル定数・フォーム定数のいずれにも共通で使用する）。
// （前後が識別子文字[A-Za-z0-9_$]でないことを境界条件とする。日本語の助詞等は
//   識別子文字ではないため、"txtNameの値" のような埋め込みでも問題なくマッチする）
function _extractMentionedByName(text, items) {
    if (!text) return [];
    return items.filter((it) => {
        if (!it.name) return false;
        const re = new RegExp("(?<![A-Za-z0-9_$])" + escapeRegExp(it.name) + "(?![A-Za-z0-9_$])");
        return re.test(text);
    });
}

// テーブル一覧を、依頼文との関連度で絞り込む。
// - 依頼文にテーブル名そのものが出現するものがあれば、それらを採用。
// - 無ければ、各テーブル自身のカラム名が依頼文中に何件出現するかをスコアリングし、
//   最多スコアのテーブルのみ採用する（意味の重複した別テーブルが紛れ込むのを防ぐ。
//   例: 「id,task_name,priority,due_date,status」という依頼文に対し、
//   tasksテーブル(5件一致)を選び、一部カラムが被るだけのdeadlines(4件一致)等は除外する）。
// - どちらも0件なら絞り込まず全件を返す（絞り込みが原因で必要なテーブルが
//   消えてしまうより、無関係テーブルが混ざる方を安全側とする）。
function narrowTablesByRequest(text, allTables) {
    if (!text || allTables.length === 0) return allTables;
    const byName = _extractMentionedByName(text, allTables);
    if (byName.length > 0) return byName;
    const scored = allTables.map((t) => ({
        t,
        score: _extractMentionedByName(text, t.columns || []).length,
    })).filter((x) => x.score > 0);
    if (scored.length === 0) return allTables;
    const maxScore = Math.max(...scored.map((x) => x.score));
    return scored.filter((x) => x.score === maxScore).map((x) => x.t);
}

// AI生成・修正依頼で使うシステムプロンプト・ユーザープロンプトを、現在の
// プロジェクト状態（ウィジェット一覧・利用テーブル・利用API・検証定義の
// 選択状態等）から都度組み立てる。
// 【設計方針】ローカルLLM実行は高速・単体PCでの利用が前提のため、
// 過去に組み立てたプロンプトをキャッシュして使い回すことはせず、
// 必要になるたびに毎回この関数で最新の状態から組み立て直す。
// こうすることで「キャッシュが無いので機能が使えない」という特殊対応や、
// 「生成後に設定を変えたのに古いプロンプトのまま修正依頼してしまう」
// といった問題を、そもそも起こりようがない形にしている。
//
// narrowContext: true（既定）の場合、YAML本文＋追加指示に名前が出現する
// ウィジェット/定数のみに一覧を絞り込み、ローカルLLMに渡すコンテキストを削減する
// （小型モデルほど無関係な名前に惑わされやすいため）。
// 絞り込みが原因で生成コードが未知のウィジェット名を参照してしまった場合の
// 救済策として、AI自動修正リトライ時にはfalseを渡し、全件のまま再構築する
// （呼び出し側 yamlAiGenerate を参照）。
// ※定数側には「未知の定数キー検出」バリデーションが無いため、絞り込みで必要な
//   定数が漏れても自動検知はできない（マッチ0件時は全件表示にフォールバックする
//   ことで、大外しは防いでいる）。
// domOverride: { yamlCur, addPrompt } を渡すと、$("yaml-ta")/$("ai-prompt-in")を
// 読まずにこの値を使う。runAiGenerate()はAPIリクエスト中に#modal-root（YAMLエディタの
// モーダルもここに含まれる）をローディング表示へ差し替えるため、生成中（AI応答を
// 受け取ったonSuccessコールバック内、自動修正リトライ時のコンテキスト再構築等）に
// このDOM要素を読もうとすると、既に存在しない＝空文字列になってしまう
// （2026-09-21、yamlAiGenerateのリファクタで顕在化したuserPrompt欠落バグの原因）。
// DOM読み取りが安全なタイミング（モーダルがまだ生きている、showLoadingModal呼び出し前）
// で一度だけ読み取り、以降の呼び出しにはdomOverrideとして渡すことでこれを回避する。
function buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, narrowContext = true, domOverride = null) {
    const w = (isAppEvent || isFormEvent) ? null : getWidget(wid);
    const yamlCur = domOverride ? (domOverride.yamlCur || "") : ($("yaml-ta")?.value || "");

    // ── ⓪ 検証（バリデーション）定義の取得 ──
    // 以前はYAML本文の「検証:」行から正規表現で抽出していたが、
    // タイポ防止のため右パネルでの単一選択方式に変更した。
    // YAML自体には書き込まない。vja.validate.run('定義名') はonSuccess時に先頭挿入。
    const validationName = getValidationOverride(wid, evName) || null;
    const yamlForAi = yamlCur;

    const addPrompt = domOverride ? (domOverride.addPrompt || "") : ($("ai-prompt-in")?.value || "");
    const curForm = getProjectData().forms[getProjectData().curFormIdx];

    const scanText = yamlCur + "\n" + addPrompt;

    // ── ①② ウィジェット一覧の絞り込み ──
    // narrowContext=trueの場合、YAML本文＋追加指示に名前が出現するウィジェットのみに
    // 一覧を絞る（絞り込んだ結果0件＝手がかりが無い場合は絞り込まず全件のままにする）。
    // 現在編集中のウィジェット自身は、本文中で自分の名前を書かないケースが多いため、
    // マッチ結果に関わらず無条件で含める。
    // アプリ共通ホットキーは全フォームで動くため、現在のフォームのウィジェット・フォーム定数は渡さない
    const isGlobalHk = isGlobalHotkeyEvent(wid, evName);
    const allWidgetsFull = isGlobalHk ? [] : getProjectData().widgets;
    let widgetsForCtx = allWidgetsFull;
    if (narrowContext) {
        const mentioned = _extractMentionedByName(scanText, allWidgetsFull);
        const mentionedSet = new Set(mentioned.map(ww => ww.name));
        if (w?.name) mentionedSet.add(w.name);
        // 判定は「本文に名前が出たウィジェットがあるか」（mentioned）で行う。編集中のウィジェットを足した後の
        // mentionedSet.sizeで判定すると常に真になり、本文に名前が無い依頼（「名前の値」等）で一覧が自分1件に
        // 縮み、7Bが存在しない名前や自分自身（btnSave）を使う不具合になっていた（2026-10-26。CL12・リトライの大半）
        if (mentioned.length > 0) {
            widgetsForCtx = allWidgetsFull.filter(ww => mentionedSet.has(ww.name));
        }
    }
    window.vja?.log?.debug?.(
        "[AI生成] ウィジェット一覧の絞り込み: " + widgetsForCtx.length + "/" + allWidgetsFull.length + "件"
        + (narrowContext ? "" : "（絞り込み無効・全件使用）")
    );

    // ── ① 入力系ウィジェット一覧（フォームの入力パラメータ） ──
    const INPUT_TAGS = ["inputtype", "checkbox", "radiobutton", "listbox", "selectbox"];
    const inputWidgets = widgetsForCtx.filter(ww => INPUT_TAGS.includes(ww.tag.toLowerCase()));
    const inputParamsCtx = inputWidgets.length > 0
        ? inputWidgets.map(ww => {
            const desc = ww.props?.description ? " // " + ww.props.description : "";
            return "  - " + ww.name + " (" + ww.tag + ")" + desc;
        }).join("\n")
        : "  (none)";

    // ── ② 全ウィジェット一覧 ──
    const allWidgetsCtx = widgetsForCtx.map(ww => "  - " + ww.name + " (" + ww.tag + ")").join("\n") || "  (none)";
    // JS生成だけは、datagridの列名も渡す（YAMLドラフトの生成に渡すと、7Bが「一覧」を別の部品と取り違える。2026-12-25、2件が悪化）
    const jsWidgetsCtx = widgetsForCtx.map(ww => "  - " + ww.name + " (" + ww.tag + ")" + _datagridColumnsCtx(ww)).join("\n") || "  (none)";

    // ── ③ 画面一覧 ──
    const formsCtx = getProjectData().forms.map((f, i) => {
        const star = f.id === getProjectData().startFormId ? "★" : "";
        return "  - " + f.cfg.name + (star ? " [初期画面]" : "") + (f.cfg.description ? " // " + f.cfg.description : "");
    }).join("\n");

    // ── ④ 定数（グローバル＋フォーム単位） ──
    // ウィジェットと同様、YAML本文＋追加指示に名前が出現する定数のみに絞り込む
    // （定数自体が0件なら絞り込み判定不要でそのまま「なし」、1件以上ある場合のみ
    //   マッチ判定を行い、マッチ0件＝手がかりが無い場合は絞り込まず全件のままにする）。
    const globalConstsFull = getProjectData().constants;
    const globalConstsForCtx = (narrowContext && globalConstsFull.length > 0)
        ? (() => { const m = _extractMentionedByName(scanText, globalConstsFull); return m.length > 0 ? m : globalConstsFull; })()
        : globalConstsFull;
    const globalConstCtx = globalConstsForCtx.length > 0
        ? globalConstsForCtx.map(c => "  - " + c.name + " = " + c.value).join("\n")
        : "  (none)";
    const formConstsFull = isGlobalHk ? [] : (curForm?.constants || []);
    const formConstsForCtx = (narrowContext && formConstsFull.length > 0)
        ? (() => { const m = _extractMentionedByName(scanText, formConstsFull); return m.length > 0 ? m : formConstsFull; })()
        : formConstsFull;
    const formConstCtx = formConstsForCtx.length > 0
        ? formConstsForCtx.map(c => "  - " + c.name + " = " + c.value).join("\n")
        : "  (none)";

    // ── 画像管理の画像名（フロントのみ。アプリイベントにはimageウィジェットが無い） ──
    // 定数と同様、YAML本文＋追加指示に名前が出現する画像のみに絞り込む（マッチ0件なら全件）。
    // 画像データ本体は渡さず、名前だけを渡す（トークン削減）。0件なら空文字（プロンプトに何も足さない）。
    const imagesFull = isAppEvent ? [] : (getProjectData().images || []);
    const imagesForCtx = (narrowContext && imagesFull.length > 0)
        ? (() => { const m = _extractMentionedByName(scanText, imagesFull); return m.length > 0 ? m : imagesFull; })()
        : imagesFull;
    const imagesCtx = imagesForCtx.map(im => "  - " + im.name).join("\n");

    // ── ⑤ テーブル定義（利用テーブルのカラム情報） ──
    // 以前はYAML本文の「利用テーブル:」から正規表現で抽出していたが、
    // タイポ防止のため右パネルでのON/OFF方式に変更した
    // （ON/OFFの度にYAML本文へも自動反映されるため、YAML自体は変わらず
    //   唯一の情報源として保たれる。ここでは保存済みの状態を直接参照する）。
    const enabledTableNames = ensureTableOptInitialized(wid, evName, yamlCur);
    const targetTables = enabledTableNames.length > 0
        ? getProjectData().tables.filter(t => enabledTableNames.includes(t.name))
        : []; // 未指定の場合は何も渡さない

    // ── ⑤-2 任意API有効化: 有効カテゴリの判定・連動コンテキストのゲーティング ──
    // フロントエンドイベントのみ対象（バックエンドは全カテゴリ常時利用可能のため対象外）。
    // 自動/ON/OFFの判定（YAMLと追加指示に語が出たカテゴリは、人がOFFにしていなければ有効）。ロック対象イベントのeventは常に有効
    const enabledApiOpts = isAppEvent ? [] : resolveApiOptEnabledList(wid, evName, String(yamlForAi || "") + "\n" + String(addPrompt || ""));
    const enabledApiOptSet = new Set(enabledApiOpts);
    // ── ⑤-2b 利用帳票（イベントごとにONにした帳票の定義をAIへ渡す。テーブルと同じ作り） ──
    // 帳票の名前・説明・差し込み・表と列。ONの帳票があれば、帳票API(vja.report.*)の説明も自動で付く
    const enabledReportNames = isAppEvent ? [] : ensureReportOptInitialized(wid, evName, yamlCur);
    const targetReports = (getProjectData().reports || []).filter(r => enabledReportNames.includes(r.name));
    const reportsCtx = (targetReports.length > 0 && window.REPORT_AI) ? window.REPORT_AI.buildReportsCtxText(targetReports) : "";
    // DynamoDBが有効なイベントだけ、「テーブル未定義」にクラウドのテーブル名の扱いを添える（無関係な依頼のプロンプトを変えない。RP1の悪化対策、2026-10-26）
    const tablesCtx = buildTablesCtxText(targetTables, false, enabledApiOptSet.has("aws_dynamodb"));
    // vja.constが無効なら、定数一覧そのものを見せる意味が無いため空にする
    const globalConstCtxGated = (!isAppEvent && !enabledApiOptSet.has("const")) ? "  （vja.constは現在このイベントで無効化されています）" : globalConstCtx;
    const formConstCtxGated = (!isAppEvent && !enabledApiOptSet.has("const")) ? "  （vja.constは現在このイベントで無効化されています）" : formConstCtx;
    // vja.formが無効なら、画面一覧も見せる意味が無いため空にする
    const formsCtxGated = (!isAppEvent && !enabledApiOptSet.has("form")) ? "  （vja.formは現在このイベントで無効化されています）" : formsCtx;
    // 有効化された任意カテゴリ・利用テーブル指定時のvja.dbのAPI説明を、ユーザープロンプト側に追加する
    let optionalApiDocCtx = "";
    // 有効な任意カテゴリのサービス名（ラベルから「(vja.x.*)」の括弧を除いたもの）。YAMLドラフト生成（text-to-yaml）へ渡す用
    // （渡さないと、SNS/Lambda/SES等を使えることを知らないまま依頼文をYAMLにして、意図が落ちる）。
    // API定義文（vja.xxx: { args... }）は渡さない: YAMLへそのまま写って、API名・コード混じりのYAMLになる（2026-10-23、混入69/84）
    let optionalApiLabels = [];
    if (!isAppEvent) {
        const blocks = [];
        enabledApiOpts.forEach(key => {
            const label = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_LABELS?.[key];
            const doc = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_ENG?.[key];
            if (label && doc) {
                blocks.push("## " + label + "\n" + doc);
                optionalApiLabels.push(label.replace(/\s*\(.*\)\s*$/, "").trim());
            }
        });
        // 利用帳票があるのに「帳票」の任意APIがOFFでも、帳票APIの説明は付ける（重複させない）
        if (targetReports.length > 0 && !enabledApiOpts.includes("report")) {
            const rlabel = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_LABELS?.report;
            const rdoc = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_ENG?.report;
            if (rlabel && rdoc) blocks.push("## " + rlabel + "\n" + rdoc);
        }
        if (targetTables.length > 0 && _PROMPT_DEF.VJA_FRONT_API_DB_ENG) {
            blocks.push("## データベース (vja.db.*)\n" + _PROMPT_DEF.VJA_FRONT_API_DB_ENG);
        }
        optionalApiDocCtx = trimReportApiDoc(blocks.join("\n\n"), (getProjectData().reports || []).filter((r) => ((getProjectData().reportOptOverrides || {})[wid + "_" + evName] || []).includes(r.name)), getEventField(wid, evName, "doc") || "");
    }
    window.vja?.log?.debug?.(
        "[AI生成] 追加VJAランタイム(任意API) — 有効カテゴリ: "
        + (enabledApiOpts.length > 0 ? enabledApiOpts.join(", ") : "（なし）")
        + (targetTables.length > 0 ? " + db(利用テーブルあり)" : "")
        + "\n" + (optionalApiDocCtx || "（追加なし）")
    );

    // ── ⑤-3 プロジェクト単位の学習履歴（このイベントの過去の間違い） ──
    const learnedFixesCtx = buildLearnedFixesCtx(wid, evName);

    // ── ⑥ システムプロンプト ──
    const sysPrompt = _PROMPT_DEF.YAML_TO_JS_SYS_PROMPT(
        isAppEvent,
        {
            formName: curForm?.cfg?.name, eventName: evName,
            wname: w?.name, wtag: w?.tag, wdescription: w?.props?.description,
            inputParamsCtx: inputParamsCtx, allWidgetsCtx: jsWidgetsCtx,
            formsCtx: formsCtxGated, globalConstCtx: globalConstCtxGated,
            formConstCtx: formConstCtxGated, tablesCtx: tablesCtx,
            extRuntimeDoc: getProjectData().extRuntime.doc,
            yamlDef: yamlForAi,
            // フロントのSQL規則は、利用テーブルがある時だけ。必須APIは、YAMLと追加指示に語が出たものだけを見せる
            useDb: targetTables.length > 0,
            apiHintText: String(yamlForAi || "") + "\n" + String(addPrompt || ""),
        });

    // ── ⑦ ユーザープロンプト ──
    const userPrompt = _PROMPT_DEF.YAML_TO_JS_USER_PROMPT(
        isAppEvent, yamlForAi, addPrompt,
        {
            formName: curForm?.cfg?.name, eventName: evName,
            wname: w?.name, wtag: w?.tag, wdescription: w?.props?.description,
            inputParamsCtx: inputParamsCtx, allWidgetsCtx: jsWidgetsCtx,
            formsCtx: formsCtxGated, globalConstCtx: globalConstCtxGated,
            formConstCtx: formConstCtxGated, tablesCtx: tablesCtx,
            extRuntimeDoc: getProjectData().extRuntime.doc,
            isGlobalHotkey: isGlobalHk,
            optionalApiDocCtx: optionalApiDocCtx,
            reportsCtx: reportsCtx,
            learnedFixesCtx: learnedFixesCtx,
            imagesCtx: imagesCtx,
        }
    );

    return { sysPrompt, userPrompt, validationName, wtag: w?.tag, allWidgetsCtx, tablesCtx, imagesCtx, reportsCtx, optionalApiLabels, yamlCur, addPrompt };
}

// async function handleXxx() { ... } のラッパーを自動除去
// 3Bモデル等が関数ラッパーを生成してしまう場合の後処理
function _unwrapAiFunctionWrapper(code) {
    return code.replace(
        /^\s*async\s+function\s+\w+\s*\([^)]*\)\s*\{([\s\S]*)\}\s*$/,
        (_, inner) => inner.trim()
    );
}

// イベントJS自動生成（yamlAiGenerate）のロジック本体（DOM非依存）。
// 自動テスト用（bridge.tsのtestYamlAiGenerateハンドラ）に、DOM読み書き
// （ボタン活性制御・ステータステキスト・タブ切替・モーダル再描画）と
// 分離してある。1回検証NGなら自動修正リトライを1回だけ行う内部ロジックも
// 含む（元の実装と同一）。データモデル（イベントJS）への書き込み・
// モーダル描画（openFormYaml/openAppEvents/openYaml）の呼び出しは、
// 他の対応済み関数と同様、テスト時の副作用として許容する設計にした。
// domOverride: 呼び出し元（yamlAiGenerate）が、モーダルを破壊するrunAiGenerate()の
// showLoadingModal()呼び出しより前に取得した{yamlCur, addPrompt}。省略時は
// $("yaml-ta")等から直接読む（テストハンドラ等、モーダルの生死を気にしなくてよい
// 呼び出し元向け）。
// 戻り値: { finalCode, validation }（失敗時はnull）。
async function generateEventJs(wid, evName, isAppEvent, isFormEvent, temperatureOverride, domOverride = null) {
    const w = (isAppEvent || isFormEvent) ? null : getWidget(wid);
    const { sysPrompt, userPrompt, validationName, yamlCur, addPrompt } = buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, true, domOverride);
    const fixGlyphs = (code) => fixEventCodeGlyphs(code, wid, evName, yamlCur, addPrompt);
    // 検証へ渡すオプション。yamlTextはモーダルが生きているこの時点で読んだYAML（onSuccess内でDOMを読まないため）
    const validateOpts = { checkNoTableDb: true, yamlText: yamlCur };

    let result = null;
    await runAiGenerate({
        systemPrompt: sysPrompt,
        userPrompt: userPrompt,
        temperatureOverride: temperatureOverride,
        onSuccess: async (clean) => {
            let unwrapped = fixMissingAwaits(guardHttpJsonParse(stripWidgetValueAccess(stripTsTypeAnnotations(fixGlyphs(_unwrapAiFunctionWrapper(clean))))), isAppEvent);
            // 1行べた書き・インデント不揃いを、検証（行番号ベース）の前に整形しておく
            unwrapped = await formatJsCode(unwrapped);

            // ── 生成結果の自動検証（構文チェック・APIホワイトリスト） ──
            // 問題があれば1回だけAIに自動修正を依頼し、それでも解消しない場合は
            // 警告バナーで人間に判断を委ねる（生成自体は止めない）。
            // ※temperatureの自動引き上げは行わない（通常のtemperature設定を
            //   そのまま使う）。ランダム性を上げて試したい場合は、エディタの
            //   「🎲 ランダム性を上げて再生成」ボタンを使う。
            let validation = validateGeneratedJs(unwrapped, isAppEvent, evName, w?.tag, wid, validateOpts);
            if (isAutoMockCheckEnabled(wid, evName)) {
                validation = await augmentWithMockCheck(validation, unwrapped, isAppEvent, evName, w?.tag, wid, validateOpts);
                if (validation.code) unwrapped = validation.code;
            }
            if (!validation.ok) {
                const issueLog = formatValidationIssuesForLog(validation);
                window.vja?.log?.debug?.("[AI検証] 自動修正リトライを実行します。検出内容: " + issueLog);
                // 自動修正リトライ時は、ウィジェット一覧の絞り込みを解除した
                // userPromptを使う（絞り込みが原因で未知のウィジェット名を
                // 参照してしまった可能性の救済策。narrowContext=falseで再構築）。
                const wideCtx = buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, false, domOverride);
                const fixUserPrompt = buildAiFixPrompt(wideCtx.userPrompt, unwrapped, validation);
                let retryCode = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: fixUserPrompt,
                    loadingMsg: "検出した問題を自動修正中…",
                    temperatureOverride: temperatureOverride,
                    onSuccess: async (fixed) => {
                        retryCode = await formatJsCode(fixMissingAwaits(guardHttpJsonParse(stripWidgetValueAccess(stripTsTypeAnnotations(fixGlyphs(_unwrapAiFunctionWrapper(fixed))))), isAppEvent));
                    },
                    onCancel: async () => { },
                    onError: async () => { },
                });
                if (retryCode) {
                    unwrapped = retryCode;
                    validation = validateGeneratedJs(unwrapped, isAppEvent, evName, w?.tag, wid, validateOpts);
                    if (isAutoMockCheckEnabled(wid, evName)) {
                        validation = await augmentWithMockCheck(validation, unwrapped, isAppEvent, evName, w?.tag, wid, validateOpts);
                        if (validation.code) unwrapped = validation.code;
                    }
                    window.vja?.log?.debug?.(validation.ok
                        ? "[AI検証] 自動修正リトライで解消しました。"
                        : "[AI検証] 自動修正リトライ後も未解消: " + formatValidationIssuesForLog(validation));
                } else {
                    window.vja?.log?.debug?.("[AI検証] 自動修正リトライ自体が失敗しました（キャンセル/エラー）。");
                }
                // retryCodeがnull（リトライ自体が失敗）の場合も、元のunwrapped/validationのまま続行し
                // 後段の警告バナーでユーザーに通知する
            }

            // 検出された問題の行にのみ、指摘コメントを挿入する
            // （構文エラーは行特定の精度が低いため行コメント対象外。バナーでのみ通知）
            const codeForEditor = annotateUnknownApis(
                unwrapped, validation.unknownApis, validation.forbiddenPatterns,
                validation.missingAwaits, validation.unknownWidgets, validation.styleWarnings,
                validation.eventTypeMismatches
            );

            // バリデーション定義がある場合、JSの先頭に呼び出しを挿入
            // vja.validate.run('定義名') → false=エラー時はreturnで処理中断
            const finalCode = validationName
                ? "// 検証チェック処理(自動追加).\n" +
                `if (!await vja.validate.run(${JSON.stringify(validationName)})) return;\n\n${codeForEditor}`
                : codeForEditor;
            // モーダルを再表示してJSタブに切り替え
            // ウィジェット/フォーム/アプリイベントで「開き直す」関数が異なるため出し分ける
            if (!isFormEvent && !isAppEvent && !getWidget(wid)) return;
            setEventField(wid, evName, "js", finalCode);
            reopenEventEditor(wid, evName);
            if (!validation.ok) {
                trackLearnedFixRecurrence(wid, evName, formatValidationIssuesForLog(validation));
            }
            result = { ok: true, finalCode, validation };
        },
        onCancel: async () => { result = { ok: false, reason: "cancel" }; },
        onError: async () => { result = { ok: false, reason: "error" }; },
    });
    return result;
}

async function yamlAiGenerate(wid, evName, temperatureOverride) {
    const isAppEvent = isBackAppEvent(wid, evName);
    const isFormEvent = isFormLikeEvent(wid, evName);
    const w = (isAppEvent || isFormEvent) ? null : getWidget(wid);
    if (!isAppEvent && !isFormEvent && !w) return;
    if (!(await ensureAiEnabled())) return;

    // YAML本文が空のままAI生成を実行すると、依頼内容が丸ごとAIに渡らず
    // （ENG_YAML_TO_JS_USER_PROMPTは"[The Following YAML]"ブロック自体を省略する）、
    // 文脈の無い最小限のコードしか生成されない事故につながる。生成前に必ず検知して止める。
    const yamlTaEl = $("yaml-ta");
    if (!yamlTaEl?.value?.trim()) {
        showToast("YAML本文が空です。先に📋YAMLタブに内容を入力してください", 5000);
        return;
    }
    // この後のrunAiGenerate()（内部でshowLoadingModal()を呼び#modal-rootを
    // ローディング表示へ差し替える＝YAMLエディタのDOMがここで消える）より前に、
    // 必要なDOM値を確保しておく（詳細はgenerateEventJs()のAIメモ参照）。
    const domOverride = { yamlCur: yamlTaEl.value, addPrompt: $("ai-prompt-in")?.value || "" };

    const btn = $("ai-gen-btn");
    const randomBtn = $("ai-gen-random-btn");
    const status = $("ai-status");
    const aiStartTime = Date.now(); // AI実行開始時刻を記録

    // AI生成操作の前に現在のエディタ内容（依頼・YAML・JS）を即時保存
    await saveYamlData(wid, evName);

    // 確認ダイアログ
    const jsTaCur = $("js-ta")?.value || "";
    const jsTaHasCode = jsTaCur.split("\n")
        .some(l => l.trim() && !l.trim().startsWith("//"));
    const confirmMsg = jsTaHasCode
        ? "JavaScriptタブに既存のコードがあります。\nAI生成で上書きしますか？\n※実行前に現在の内容を保存します。"
        : "JavaScriptコードを生成しますか？\n※実行前に現在の内容を保存します。";
    if (!(await vja.app.showConfirm(confirmMsg))) {
        if (btn) btn.disabled = false;
        if (randomBtn) randomBtn.disabled = false;
        if (status) status.textContent = "";
        return;
    }
    if (btn) btn.disabled = true;
    if (randomBtn) randomBtn.disabled = true;
    if (status) status.textContent = "⏳ コンテキスト収集中…";
    showLoadingModal("AI生成中…");

    const result = await generateEventJs(wid, evName, isAppEvent, isFormEvent, temperatureOverride, domOverride);
    if (result?.ok) {
        const { finalCode, validation } = result;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const jsTa = $("js-ta");
            if (jsTa) jsTa.value = finalCode;
            if (typeof saveYamlData === "function") saveYamlData(wid, evName);
            yamlTabSwitch("js");
            jsHlUpdate();
            editorUpdateGutter("js-ta", "js-gutter");
            if (status) status.textContent = "✅ 生成完了 (JavaScriptタブを確認)";
            const elapsed = Math.round((Date.now() - aiStartTime) / 1000);
            showToast("✅ AI生成完了（" + elapsed + "秒）", 5000);
            if (!validation.ok) {
                showAiValidationWarningBanner(validation, wid, evName, isAppEvent, isFormEvent);
            }
        }));
    } else if (status) {
        status.textContent = result?.reason === "error" ? "❌ 生成エラー" : "";
    }
    if (btn) btn.disabled = false;
    if (randomBtn) randomBtn.disabled = false;
}

// 画面デザインテンプレート適用（insertFormDesignTemplate等）は
// 2026-09-21にvja-form-design-ai.jsへ切り出した。

// イベントYAMLドラフト生成AIへは、出力キー名を英語表記（description/tables/
// validation/actions/on_success/on_error）で指示している（日本語キー名だと
// 一部ローカルLLM＋llama-server環境で応答パースエラー(peg-native format)が
// 発生する事象が確認されたため）。ここでその英語キーを、VJAイベントYAMLの
// 正式仕様である日本語キー（説明/利用テーブル/入力チェック/アクション/
// 正常終了/エラー終了）へ変換する。日本語キーは「利用テーブル」連動機能
// （vja-yaml-editor.js内の正規表現抽出）やYAML→JS生成AIのプロンプトが
// 前提としているため、変換せず英語キーのまま使うと他機能が壊れる。
const _TEXT_TO_YAML_EN_TO_JP_KEYS = [
    ["description", "説明"],
    ["tables", "利用テーブル"],
    ["validation", "入力チェック"],
    ["actions", "アクション"],
    ["on_success", "正常終了"],
    ["on_error", "エラー終了"],
];
function _convertTextToYamlEngKeysToJp(yamlText) {
    let result = yamlText;
    _TEXT_TO_YAML_EN_TO_JP_KEYS.forEach(([en, jp]) => {
        result = result.replace(new RegExp("^([ \\t]*)" + en + "[ \\t]*:", "gm"), "$1" + jp + ":");
    });
    return result;
}

// datagridの列名（データのキー名）を、ウィジェット一覧の行の末尾に足す文字列。列名を渡さないと、
// AIが行データのキー名を推測して書く（「商品名」→productName。2026-12-25、7Bで0/3→列名を渡すと3/3）
function _datagridColumnsCtx(w) {
    const names = datagridColumnNames(w);
    return names.length > 0 ? " columns: " + names.join(", ") : "";
}
function datagridColumnNames(w) {
    if (w.tag !== "datagrid" || !w.props?.columns) return [];
    return String(w.props.columns).split(/[;\n]/).map(c => c.split(":")[0].trim()).filter(Boolean);
}

// 生成したイベントYAML（と依頼文）をデータモデルへ書き込み、エディタを開き直す。
// generateTextToYaml()とgenerateJsToYaml()で共用。docText===undefinedなら依頼文は変更しない。
function _applyGeneratedEventYaml(wid, evName, yamlText, docText) {
    setEventField(wid, evName, "yaml", yamlText);
    if (docText !== undefined) setEventField(wid, evName, "doc", docText);
    reopenEventEditor(wid, evName);
}

// イベントYAMLドラフト自動生成（Text to YAML）のロジック本体（DOM非依存）。
// 自動テスト用（bridge.tsのtestTextToYamlGenerateハンドラ）に、DOM読み書きと
// 分離してある。プロンプト生成→AI呼び出し→マークダウン除去・キー変換→
// データモデル（イベントYAML/依頼文）への書き込みまでを行う（モーダル描画である
// openFormYaml/openAppEvents/openYamlの呼び出しは、wizardDecomposeForms()等の
// 既存の自動テスト対応関数と同様、テスト時の副作用として許容する）。
// domOverride: 呼び出し元（textToYamlGenerate）が、モーダルを破壊するrunAiGenerate()の
// showLoadingModal()呼び出しより前に取得した{yamlCur, addPrompt}（詳細はgenerateEventJs()の
// AIメモ参照）。省略時は$("yaml-ta")等から直接読む。
// 戻り値: 生成されたYAML文字列（失敗時はnull）。
// ウィジェット名が種別名と大文字小文字しか違わない場合（既定名の Picture/Button 等）、
// AIが名前を種別名（picture/button）の小文字に崩して書くことがある（イベントYAMLドラフトで
// 「Pictureの画像を…」が「picture の画像を…」になった）。YAML中の該当の語を、
// ウィジェットの実際の名前へ機械的に戻す。対象は「名前と種別名が大文字小文字だけ違う」
// ウィジェットに限る（それ以外の名前は、一般語と衝突しにくく、書き換える根拠も無いため触らない）。
// 前後が識別子文字[A-Za-z0-9_$]でない語だけを対象にする（isImageなど別の語の一部は触らない）。
function _fixWidgetNameCase(text, widgets) {
    let result = text;
    (widgets || []).forEach((w) => {
        if (!w.name || !w.tag || w.name === w.tag || w.name.toLowerCase() !== String(w.tag).toLowerCase()) return;
        const re = new RegExp("(?<![A-Za-z0-9_$])" + escapeRegExp(w.name) + "(?![A-Za-z0-9_$])", "gi");
        result = result.replace(re, w.name);
    });
    return result;
}

// text-to-yaml.sys.eng.mdの例文で、実名を入れる場所に書いているプレースホルダー。AIがそのまま出力してしまう
// ことがある（2026-10-23、全83依頼で4/166回。CL3は実在しないウィジェットへ書くJSになった）。例文側と必ず揃えること
const _TEXT_TO_YAML_PLACEHOLDERS = ["<一覧ウィジェット名>", "<選択ボックス名>"];
// 依頼文にあるのにYAMLで落ちやすい要件の語（7Bは「1つのトランザクションで」を落とし、INSERTを2手順に分ける。
// 実測: 初回0/12、指摘してやり直すと12/12残る。2026-10-26）。語を足す時は全依頼の回帰で確認すること
const _TEXT_TO_YAML_KEEP_WORDS = ["トランザクション"];
function _findDroppedKeepWords(inputText, yamlText) {
    return _TEXT_TO_YAML_KEEP_WORDS.filter((w) => inputText.includes(w) && !yamlText.includes(w)).concat(findDroppedInputs(inputText, yamlText, getProjectData().widgets || []));
}
// 依頼文に「分類の入力欄と同じ分類の」とあるのに、YAMLが入力欄を1つも使っていない時、その部分を返す。落ちると、絞り込みの
// 無いコードになる（2026-12-28、7Bで2/2）。YAMLに入力の部品の名前か「入力」「選択」の語があれば、書いてあるとみなす
function findDroppedInputs(inputText, yamlText, widgets) {
    const m = inputText.match(/[^、。\n「」]*の(?:入力欄|選択ボックス)[^、。\n]*/);
    const steps = yamlText.slice(Math.max(0, yamlText.search(/^(?:アクション|actions)[ \t]*:/m)));
    if (!m || /入力|選択/.test(steps) || widgets.some((w) => !["button", "label", "datagrid"].includes(w.tag) && steps.includes(w.name))) return [];
    return [m[0].trim()];
}
// 依頼文が「画面の全入力値」を求めているのに、YAMLが入力ウィジェットを1つずつ「〜の値を取得する」と列挙している時に真。
// 7Bは全入力値を1手順にせず列挙し、JSが`getAllInputs`でなく`widget.get`の羅列になる（Z1。実測: 初回の列挙8/12、
// 指摘してやり直すと8/8直る。2026-10-27）。列挙の下限は3行
const _ALL_INPUTS_WORDS = ["全入力値", "全ての入力値", "すべての入力値"];
function _isAllInputsEnumerated(inputText, yamlText) {
    if (!_ALL_INPUTS_WORDS.some((w) => inputText.includes(w))) return false;
    return (yamlText.match(/の(値|状態|テキスト)を取得する/g) || []).length >= 3;
}
// YAMLの「〜のクリックを呼び出す」の相手が、実在しないウィジェットか、編集中のクリックイベント自身の時に、その相手の名前を返す。
// 7Bは依頼文の「ボタンを押したら…したい」を「「保存」ボタンのクリックを呼び出す」と取り違え、頼んだ処理を落とす（2026-12-25、3/3回）
function _findWrongClickCalls(yamlText, widgetNames, selfClickName) {
    const found = [];
    const re = /-\s*「?([^\s「」:]+?)」?\s*(?:ボタン)?の(?:クリック|Click)(?:イベント)?を呼び出す/g;
    let m;
    while ((m = re.exec(yamlText)) !== null) {
        if (m[1] === selfClickName || !widgetNames.includes(m[1])) found.push(m[1]);
    }
    return found;
}
// 依頼は「保存ダイアログから保存」なのに、YAMLが「〜とダイアログを表示する」「保存先を選択」等の別の手順に分けている時に真。
// 保存ダイアログは保存の関数が自分で出すため、分けるとJSが余分なダイアログを出す・別の方法で保存する（2026-12-28、7Bで5/6回）
function isSaveDialogSplit(inputText, yamlText) {
    if (!asksSaveDialog(inputText)) return false;
    return !/^\s*-.*保存ダイアログ(?:から|で|を使).*(?:保存|書き出|出力)/m.test(yamlText);
}
// CellChangeの依頼文の例（「数量: 5」「列名: 値」の形で／「単価を300に変更しました」のように）の列名と数値を、
// 「変更された列の名前」「変更後の値」へ置き換えて返す。7Bは例の列だけの処理だと取り違えるため（2026-12-28、修正前0/4回）。
// AIへ渡す文だけに使い、保存する依頼文は変えない。gridColumns=表の部品の列名
function generalizeCellChangeExample(evName, inputText, gridColumns) {
    if (evName !== "CellChange" || !asksChangedColumnName(inputText)) return inputText;
    return inputText.replace(/「([^」]*)」(?=の(?:形|よう)|みたい|という(?:形|感じ))/g, (all, ex) => {
        const col = [...gridColumns].sort((a, b) => b.length - a.length).find((c) => ex.includes(c)) || ex.match(/列の?名前?/)?.[0];
        if (!col) return all;
        return "「" + ex.replace(col, "{変更された列の名前}").replace(/[0-9０-９][0-9０-９,.]*|(?:変更後の|新しい)?値/, "{変更後の値}") + "」";
    });
}
function _findLeakedPlaceholders(yamlText) {
    return _TEXT_TO_YAML_PLACEHOLDERS.filter((p) => yamlText.includes(p)).concat(findLeakedExampleTables(yamlText, (getProjectData().tables || []).map((t) => t.name)));
}
// 例文（text-to-yaml.sys.eng.md）のテーブル名 orders が、実在しないのに写り込んだもの（2026-12-28。JSがその手順を飛ばす）
function findLeakedExampleTables(yamlText, tableNames) {
    return !tableNames.includes("orders") && /(?<![A-Za-z0-9_])orders\s*テーブル/.test(yamlText) ? ["orders テーブル"] : [];
}
// AIが実名を山括弧で囲んで書く（<testResultGrid>）ことがある（例文のプレースホルダー化の副作用。全83依頼で20/166回）。
// 山括弧の中身が、実在するウィジェット名・テーブル名・画像名に完全一致する時だけ、括弧を外す（それ以外は触らない）
function _stripBracketsAroundKnownNames(yamlText, names) {
    const known = new Set(names.filter(Boolean));
    return yamlText.replace(/<([^<>\n]+)>/g, (m, inner) => known.has(inner.trim()) ? inner.trim() : m);
}

// ウィジェット一覧の、編集中の部品の行に「このイベントを編集中」の印を付ける（YAMLドラフト用）。印が無いと、
// 行クリックの依頼の「一覧」を、クリックされた表ではなく別の部品と取り違えることがある（R1。2026-12-26、0/5→成功）。
// ボタンは、依頼文の「〜を押したら」で足りるので付けない（別の節で伝える書き方は、無関係な依頼T2が悪化したため不採用）
function markEditingWidget(widgetsCtx, w, evName) {
    if (!w || w.tag === "button") return widgetsCtx;
    const target = "  - " + w.name + " (" + w.tag + ")";
    return widgetsCtx.split("\n").map((l) => l === target ? l + " <- this YAML is for its " + evName + " event" : l).join("\n");
}

// 帳票の依頼文にある、7Bが手順を崩しやすい場合分け（2026-12-30）。該当する時だけ、手順の型をプロンプトへ足す（他の依頼のプロンプトは変わらない）。
// 条件・部品名は、7Bに埋めさせると外すため、依頼文と部品の一覧から決めて型に入れておく。戻り値: [{ name: プロンプト名, vars: 埋める値 }]
//  norows: 「ノートの注文がひとつも無い場合は」。型が無いと「数量が「0」」という列の条件に化ける
//  emptyinput: 「入力欄が空なら全商品」。型が無いと「id が「-1」」のような作り物の条件になる
function findReportCases(inputText, tables, widgets) {
    const cases = [];
    const none = inputText.match(/(?:^|[、。\s])([^\s、。]*)が(?:[^\s、。「」が]{0,5})(?:(?:無|な)(?:い(?:時|とき|場合|なら)|けれ|かった)|(?:ゼロ|[0０]件))/);
    if (none) {
        const cond = none[1].replace(/^(?:もし|まず)/, "").match(/^(.+)の[^の]{1,8}$/)?.[1] || "";
        // 「ノート」「山田商店」のような値だけの言葉。「数量が3以上」「対象」「入力欄の会社」等は、書かれた条件のまま入れる
        const value = cond.replace(/^「(.*)」$/, "$1");
        const plain = value && !/[がはの「」欄]|という|以上|以下|未満|^(?:対象|該当|条件|指定|選択|登録|今日|本日|昨日|今月|先月|今年)/.test(value);
        // 「分類がA」は、手順の決まりの形「category が「A」」にする（日本語の列名のままだと、固定の条件の直しfixFixedConditionInputが働かない）
        const col = (tables || []).flatMap((t) => t.columns || []).find((c) => c.labelJa && cond.startsWith(c.labelJa + "が"));
        const rest = col ? cond.slice(col.labelJa.length + 1).replace(/^「(.*)」$/, "$1") : "";
        const named = !col ? cond : col.name + " が" + (/[はの「」]|以上|以下|未満|より|以外|ない/.test(rest) ? " " + rest : "「" + rest + "」");
        cases.push({ name: "norows", vars: { getStep: !cond ? "(table) テーブルの全件を取得する" : "(table) テーブルから、" + (plain ? "(column) が「" + value + "」" : named) + "のレコードを取得する" } });
    }
    if (/空|未入力|入っていな|入力がな|入力が無|何もな|何も無/.test(inputText) && /全|すべて/.test(inputText)) {
        const label = inputText.match(/([^\s、。「」のにをがはで]+)の入力欄/)?.[1];
        const column = (tables || []).flatMap((t) => t.columns || []).find((c) => label && c.labelJa === label)?.name;
        // 列名を名前に含む入力の部品。複数ある時は、どれも「名前の入力欄」と読めるので、一覧の先頭を使う
        const widget = column && (widgets || []).find((w) => !["button", "label", "datagrid"].includes(w.tag) && w.name.toLowerCase().includes(column.toLowerCase()))?.name;
        if (widget) cases.push({ name: "emptyinput", vars: { widget, column, label } });
    }
    // PDFを分ける依頼（「取引先ごとに」「注文1件につき1枚」）。ほかの型は「全部で1枚」の形なので、この型だけを渡す
    const unit = window.REPORT_AI.separateUnit(inputText, (tables || []).flatMap((t) => t.columns || []));
    if (unit) return [unit.row ? { name: "eachrow", vars: {} } : { name: "eachgroup", vars: { column: unit.column } }];
    return cases;
}

// 「入力欄が空なら全商品」の型に部品名を入れて渡しても、7Bが「名前の入力欄」と書き戻すことがある。JSが別の欄を選ぶため、部品名へ直す
function fixEmptyInputName(yamlText, reportCases) {
    const c = reportCases.find((x) => x.name === "emptyinput");
    return c ? yamlText.replace(new RegExp("「?" + escapeRegExp(c.vars.label) + "」?の入力欄」?", "g"), c.vars.widget) : yamlText;
}

// 帳票を使うイベントのYAMLから、依頼文に無いのに7Bが手順の型を写して足したものを取り除く（2026-12-28）。
//  ① 並び順の言葉が無い依頼の「〜の順に」 ② 「全件」の依頼で、条件の言葉も無いのに付いた条件
//     （「請求先は「御中」」のような差し込みの値と、「1部だけ」のような個数は、条件の言葉と数えない。条件の値が依頼文の他の所にある時は残す）
//  ③ 依頼文に名前が無い差し込みを入れる手順（作成者に「管理者」等）。日付・件数は、正しい値が決まるので残す
//  ④ 値が空か「任意」の条件（「」「（任意の値）」）と、手順の型の仮の値のままの条件（「(値)」「(value)」）。「空の商品」等を頼まれた時の「」と、部品を指す「<取引先の入力欄>」は残す
// reportDefs=使う帳票の定義（差し込みの名前を知るため）
function removeUnaskedReportSteps(yamlText, inputText, reports, reportDefs = []) {
    if (!(reports || []).length) return yamlText;
    let out = yamlText;
    if (!/順|並|ソート|高い|低い|多い|少ない|新しい|古い|大きい|小さい/.test(inputText)) {
        out = out.replace(/^([ \t]*-.*(?:レコード|行|全件|データ)を)[ \t]*[^\s、。「」を]+[ \t]*の(?:昇|降)?順(?:番)?(?:に|で)[ \t]*(取得する)/gm, "$1$2");
    }
    const rest = _reportFields(reportDefs).reduce((t, f) => t.replace(new RegExp(escapeRegExp(f.key) + "」?(?:に|は|も|を)+(?:「[^」]*」|[^\\s、。「」]+)", "g"), ""), inputText).replace(/[0-9０-９一二三]+(?:つ|枚|部|回|件|通|ページ)(?:だけ|のみ)/g, "");
    const toAll = (head, tail) => head + "の全件を" + tail;
    if (/全件|すべて|全て|全部/.test(rest) && !/だけ|のみ|以上|以下|未満|より|場合|なら|以外|同じ|含む|[がは]「/.test(rest)) {
        out = out.replace(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)から、.*(?:レコード|行)を(.*取得する)/gm, (step, head, tail) => [...step.matchAll(/「([^」]+)」/g)].some((m) => rest.includes(m[1])) ? step : toAll(head, tail));
    }
    out = out.replace(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)から、[^\s、。「」]+[ \t]*[がは][ \t]*「([^」]*)」[ \t]*(?:と同じ|に一致する)?の?[ \t]*(?:レコード|行)を(.*取得する)/gm, (step, head, value, tail) =>
        (value.trim() ? /任意|^[（(]?(?:値|value)[）)]?$/.test(value) && !inputText.includes(value) : !/空|未入力|未設定|未登録|ない|無い|なし/.test(inputText)) ? toAll(head, tail) : step);
    return out.replace(/^[ \t]*-[ \t]*["']?(?:帳票「[^」]*」の)?差し込み「([^」]+)」に(.*)を入れる["']?[ \t]*(?:\n|$)/gm, (all, field, value) => inputText.includes(field) || /日|件数|行数/.test(field + value) ? all : "");
}
// 帳票の差し込みの項目（名前keyと説明desc）
function _reportFields(reportDefs) {
    return (reportDefs || []).flatMap((r) => r.pages || []).flatMap((p) => p.items || []).filter((it) => it.type === "field" && it.key);
}

// 依頼文に無い数字の条件（「id が「1」」）と税区分の条件を外す。規則は report-code-check.ts の removeInventedCondition・removeInventedTaxCondition
function removeInventedCondition(yamlText, inputText, reportDefs, usedTables) {
    if (!(reportDefs || []).length) return yamlText;
    const names = [...reportDefs.map((r) => r.name), ..._reportFields(reportDefs).map((f) => f.key), ...usedTables.flatMap((t) => [t.name, t.description])];
    const columns = usedTables.flatMap((t) => t.columns || []);
    return window.REPORT_AI.removeInventedCondition(window.REPORT_AI.removeInventedTaxCondition(yamlText, inputText, columns), inputText, columns, names);
}

// 手順の取得の条件の、数字の誤りを直す（列の取り違え・計算を列ごとに分けた条件・依頼に無い条件）。規則は report-code-check.ts
function _fixNumberConditions(yamlText, inputText, usedTables) {
    const R = window.REPORT_AI, columns = usedTables.flatMap((t) => t.columns || []), request = R.normalizeColumnWords(inputText, columns);
    return R.removeInventedNumberCondition(R.fixProductCondition(R.addDroppedNumberConditions(R.fixNumberConditionColumns(yamlText, request, usedTables), request, usedTables), request, columns), request, columns);
}

// 依頼文の条件の名前（「ノートの注文」のノート）が取引先か品名かをAIに1つずつ聞き、手順の取得の条件の列を直す（2026-12-31）。
// 規則は report-code-check.ts の conditionNames・fixNameConditionColumns。答えが読めない名前は、手順を変えない
async function fixNameConditions(yamlText, inputText, reportDefs, usedTables) {
    if (!(reportDefs || []).length) return yamlText;
    const names = [...reportDefs.map((r) => r.name), ..._reportFields(reportDefs).map((f) => f.key), ...usedTables.flatMap((t) => [t.name, t.description])];
    const columns = usedTables.flatMap((t) => t.columns || []), kinds = {}, found = window.REPORT_AI.conditionNames(inputText, columns, names);
    for (const { name, kind } of found) {
        if (kind) { kinds[name] = kind; continue; }
        await runAiGenerate({
            systemPrompt: _PROMPT_DEF.NAME_KIND_SYS_PROMPT(),
            userPrompt: name,
            loadingMsg: "条件の列を確認中…",
            onSuccess: async (answer) => {
                const hit = answer.trim().match(/^「?(取引先|品名)/);
                if (hit) kinds[name] = hit[1] === "品名" ? "item" : "party";
            },
            onCancel: async () => {},
            onError: async () => {},
        });
    }
    return window.REPORT_AI.fixNameConditionColumns(yamlText, inputText, columns, usedTables.map((t) => t.name), kinds, found.filter((n) => n.exclude).map((n) => n.name));
}

// 手順の「各行に対して以下を繰り返す」の中に入った「差し込みに入れる」「PDFを作成する」を、繰り返しの後へ出す（2026-12-30）。
// 中のままだと、JSが行ごとに帳票を作り、1枚にまとまらず1行ずつ別のPDFになるため。明細に入れる手順と条件は、中に残す。
// 取引先ごと・1件ずつ等、PDFを分ける依頼は変えない。PDFの後にメッセージ等の表示以外の手順（削除・更新）が続く時も、
// 行ごとの処理かもしれないので変えない
function movePdfOutOfLoop(yamlText, inputText) {
    if (window.REPORT_AI.asksSeparatePdfs(inputText)) return yamlText;
    const lines = yamlText.split("\n"), indent = (l) => l.length - l.trimStart().length;
    const pdfs = lines.flatMap((l, i) => (/^\s*-.*帳票「[^」]*」のPDFを作成する["']?\s*$/.test(l) ? [i] : []));
    const loop = lines.findIndex((l) => /^\s*-.*(?:行|件|レコード|データ|注文).*繰り返す["']?\s*:\s*$/.test(l));
    if (pdfs.length !== 1 || loop < 0 || pdfs[0] < loop) return yamlText;
    let end = loop + 1;
    while (end < lines.length && (!lines[end].trim() || indent(lines[end]) > indent(lines[loop]))) end++;
    const block = lines.slice(loop + 1, end), pdf = pdfs[0] - loop - 1;
    if (pdf >= block.length) return yamlText;
    let last = pdf + 1; // PDFの後に続く、同じ段の手順
    while (last < block.length && block[last].trim() && indent(block[last]) >= indent(block[pdf])) last++;
    const after = block.slice(pdf + 1, last), row = /^\s*-.*帳票「[^」]*」の表「[^」]*」に.*入れる/;
    if (!block.some((l) => row.test(l)) || after.some((l) => !/PDF|ダイアログ|トースト|メッセージ|表示する/.test(l))) return yamlText;
    const isField = (l, i) => i < pdf && /^\s*-.*差し込み「[^」]*」に.*入れる["']?\s*$/.test(l);
    const stay = block.filter((l, i) => !isField(l, i) && (i < pdf || i >= last)).map((l) => (row.test(l) ? l.replace(/取得した各行を/, "この行を").replace("1行ずつ", "1行") : l));
    const moved = [...block.filter(isField), ...block.slice(pdf, last)].map((l) => " ".repeat(Math.max(0, indent(lines[loop]) + (indent(l) > indent(block[pdf]) ? indent(l) - indent(block[pdf]) : 0))) + l.trimStart());
    return [...lines.slice(0, loop + 1), ...stay, ...moved, ...lines.slice(end)].join("\n");
}

// 「取引先ごとに並べて」「会社別に並べ替えて」の並び順の列を、取得の手順に入れる（2027-01-01）。7Bは「品名の順に」なら正しく書くが、
// この言い方だと、関係の無い列（qty の順に）にする。条件のある依頼では「注文一覧の全行データを取得する」と、画面に無い一覧の名前で
// 書いて並び順を落とすので、その形にも入れる（画面にある部品の一覧は変えない）。取得する手順が1つだけの時に限る。
// fixNameConditions が取得の手順を書き直すので、その後に呼ぶ。
// 7Bが、単位の言葉を値と取り違えた条件（「会社別に並べて、会社の中では」→「customer が「会社」」）は、1件も見つからなくなるので取り除く
function fixGatherOrder(yamlText, inputText, tables, widgets) {
    const gather = window.REPORT_AI.gatherOrder(inputText, (tables || []).flatMap((t) => t.columns || []));
    const step = /^([ \t]*-[ \t]*["']?(\S+?)[ \t]*(?:テーブル.*?(?:レコード|行|全件|データ)|の全行データ)を)[ \t]*(?:[^\s、。「」を]+[ \t]*の(?:昇|降)?順(?:番)?(?:に|で)[ \t]*)?(取得する)/gm;
    if (!gather) return yamlText;
    const plain = yamlText.replace(new RegExp(`^([ \\t]*-[ \\t]*["']?\\S+[ \\t]*テーブル)から、[^\\s、。「」]+[ \\t]*[がは][ \\t]*「${escapeRegExp(gather.unit)}」[ \\t]*の?[ \\t]*(?:レコード|行)を(.*取得する)`, "gm"), "$1の全件を$2");
    const found = [...plain.matchAll(step)];
    return found.length === 1 && !(widgets || []).some((w) => w.name === found[0][2]) ? plain.replace(step, `$1 ${gather.order}に$3`) : yamlText;
}

// PDFを分ける依頼（「取引先ごとに請求書を1枚ずつ」）なのに、手順が全部の行を1枚にまとめる形の時に、行・値ごとの繰り返しの形へ直す（2027-01-01）。
// 分ける型を渡しても、7Bが普段の型で書くことがある。手順に無いと、JSを作り直させても正しく分けられないため。
// 「取得した各行を…1行ずつ入れる」と「PDFを作成する」が同じ段に1つずつある時だけ
function splitReportSteps(yamlText, inputText, tables) {
    const unit = window.REPORT_AI.separateUnit(inputText, (tables || []).flatMap((t) => t.columns || []));
    if (!unit || /繰り返|新しく開始/.test(yamlText)) return yamlText;
    const lines = yamlText.split("\n"), indent = (l) => l.length - l.trimStart().length;
    const at = (re) => lines.flatMap((l, i) => (re.test(l) ? [i] : []));
    const rows = at(/^\s*-\s*["']?取得した各行を、?帳票「[^」]*」の表「[^」]*」に1行ずつ入れる/), pdfs = at(/^\s*-.*帳票「[^」]*」のPDFを作成する["']?\s*$/);
    if (rows.length !== 1 || pdfs.length !== 1 || pdfs[0] < rows[0]) return yamlText;
    const [row] = rows, depth = indent(lines[row]);
    if (indent(lines[pdfs[0]]) !== depth || lines.slice(row, pdfs[0]).some((l) => l.trim() && indent(l) < depth) || lines.slice(0, row).some((l) => /^\s*-.*(?:差し込み「|の表「)/.test(l))) return yamlText;
    let end = pdfs[0] + 1; // 作ったPDFを開く手順も、繰り返しの中へ
    while (end < lines.length && indent(lines[end]) === depth && /^\s*-.*PDF.*開く["']?\s*$/.test(lines[end])) end++;
    const pad = " ".repeat(depth), report = lines[row].match(/帳票「[^」]*」/)[0];
    const head = unit.row ? "取得した各行に対して以下を繰り返す:" : `取得した行を ${unit.column} の値ごとのグループに分け、グループごとに以下を繰り返す:`;
    const block = lines.slice(row, end).map((l, i) => "    " + (i > 0 ? l : unit.row ? l.replace("取得した各行を", "この行を").replace("に1行ずつ入れる", "の0行目に入れる") : l.replace("取得した各行を", "グループの各行を")));
    return [...lines.slice(0, row), `${pad}- ${head}`, `${pad}    - ${report}を新しく開始する`, ...block, ...lines.slice(end)].join("\n");
}

// 取得の条件の列の取り違え（「請求先は佐藤工業。明細は佐藤工業の注文」→「品名が「佐藤工業」」）を、正しい列へ直す（2026-12-29）。
// 明細が空の請求書が、エラーも無くできるため。条件の値が、依頼文で差し込み（請求先）に入れる値と同じで、その差し込みが指す列が
// 1つに決まる時に限る。指す列=日本語名が差し込みの名前・説明にある列。無ければ、どちらも相手先を表す言葉の列。
// 依頼文が「品名が佐藤工業」と、その列を名指ししている時は変えない。
// 先に、条件の値の敬称を外す（「山田商店の注文。請求先は山田商店様」→「山田商店様」で探して明細が空になる）。敬称の無い形が依頼文にある時だけ
function fixReportFilterColumn(yamlText, inputText, reportDefs, tables) {
    const party = /取引先|得意先|顧客|客先|請求先|宛先|宛名|納品先|会社|customer|client/i;
    const cols = (tables || []).flatMap((t) => t.columns || []).filter((c) => c.name);
    const plain = yamlText.replace(/^[ \t]*-.*取得する.*$/gm, (step) => step.replace(/「([^」]+?)(様|さま|御中|殿)」/g, (all, base, honor) => new RegExp(escapeRegExp(base) + "(?!" + honor + ")」?の").test(inputText) ? "「" + base + "」" : all));
    return plain.replace(/^([ \t]*-.*?(?:から|テーブル)[、 \t]*)([^\s、。「」]+?)([ \t]*[がは][ \t]*「([^」]+)」.*取得する)/gm, (step, head, name, tail, value) => {
        const now = cols.find((c) => c.name === name || c.labelJa === name);
        if (!now || [now.name, now.labelJa].some((n) => n && new RegExp(escapeRegExp(n) + "[ \\t]*[がは][ \\t]*「?" + escapeRegExp(value)).test(inputText))) return step;
        const field = _reportFields(reportDefs).find((f) => new RegExp(escapeRegExp(f.key) + "」?(?:に|は|も|を)+「?" + escapeRegExp(value)).test(inputText));
        if (!field) return step;
        const named = cols.filter((c) => c.labelJa && (field.key + " " + (field.desc || "")).includes(c.labelJa));
        const right = named.length > 0 ? named : party.test(field.key) ? cols.filter((c) => party.test(c.name + " " + (c.labelJa || ""))) : [];
        return right.length === 1 && right[0] !== now ? head + (name === now.name ? right[0].name : right[0].labelJa || right[0].name) + tail : step;
    });
}

// 取得の条件の税区分の値を、帳票に定義された税区分名へ直す（「標準税率以外の注文」→「tax_class が「標準」以外」→「標準10%」。2026-12-29）。
// 表の税区分の列には税区分名が入る決まりで、「標準」のままだと1行も当たらない（以外なら全件が載る）ため。
// 税区分の列（日本語名か列名で判断）で、名前の先頭か税率が合う税区分が1つに決まる時に限る。
// 依頼文が除く税区分（「軽減税率以外の注文」）と、手順の条件が食い違う時（両方を除く・軽減だけを取得する・標準を除く）は、
// 「「軽減8%」以外」にする
function fixTaxClassValue(yamlText, reportDefs, tables, inputText = "") {
    const names = [...new Set((reportDefs || []).flatMap((r) => r.pages || []).flatMap((p) => p.tables || []).flatMap((t) => (t.tax && t.tax.classes) || []).map((c) => c.name).filter(Boolean))];
    const cols = (tables || []).flatMap((t) => t.columns || []).filter((c) => /税区分|税率/.test(c.labelJa || "") || /tax/i.test(c.name || "")).flatMap((c) => [c.name, c.labelJa]).filter(Boolean);
    if (names.length === 0 || cols.length === 0) return yamlText;
    const head = "((?:" + cols.map(escapeRegExp).join("|") + ")[ \\t]*[がは][ \\t]*「)";
    const cond = new RegExp(head + "([^」]+)(?=」)", "g");
    const classOf = (value) => {
        const key = value.replace(/(?:税率|対象)+$/, "").replace("％", "%");
        const hit = key ? names.filter((n) => n === value || n.startsWith(key) || (/^\d+%?$/.test(key) && new RegExp("(?<!\\d)" + key + "(?!\\d)").test(n))) : [];
        return hit.length === 1 ? hit[0] : "";
    };
    // 依頼文が除く税区分（「軽減税率以外」「軽減税率でない」「軽減税率の注文を除いた／抜いた」）。1つに決まる時だけ
    const said = [...inputText.matchAll(/([^\s、。「」]+?)」?(?:の[^\s、。「」]{1,6})?(?:を除|を抜[いくき]|以外|でない|ではない)/g)].map((m) => classOf(m[1].replace(/^.*[がにはで]/, ""))).filter(Boolean);
    const excluded = new Set(said).size === 1 ? said[0] : "";
    const list = new RegExp(head + "([^」]+)」((?:[ \\t]*(?:または|および|及び|と|や|か|、|,)[ \\t]*「[^」]+」)*)[ \\t]*(のどちらでもない|でない|ではない|以外)?の?(?=[ \\t]*(?:レコード|行|データ|注文|明細|もの))", "g");
    return yamlText.replace(/^[ \t]*-.*取得する.*$/gm, (step) => step.replace(list, (all, head, first, rest, not) => {
        const listed = [first, ...[...rest.matchAll(/「([^」]+)」/g)].map((m) => m[1])].map(classOf);
        if (!excluded || listed.includes("")) return all;
        const kept = names.filter((n) => listed.includes(n) !== !!not);
        return !kept.includes(excluded) && kept.length === names.length - 1 ? all : head + excluded + "」以外の";
    }).replace(cond, (all, head, value) => (names.includes(value) || !classOf(value) ? all : head + classOf(value))));
}

// 帳票を使うイベントのYAMLの「説明」を、依頼文そのものにする（2026-12-28）。帳票の依頼では、7BがYAMLの手順から条件（絞り込み・
// 並べ替え・「一覧の内容」）を落とし、YAMLだけを見るJS生成では補えないため。YAMLに残すので、人が見て直せる
function keepRequestInDescription(yamlText, inputText, reports) {
    const text = (inputText || "").trim().replace(/\s*\n\s*/g, " ").replace(/:\s/g, "：").replace(/\s#/g, " ＃");
    if (!text || !(reports || []).length) return yamlText;
    return yamlText.replace(/^説明[ \t]*:.*$/m, () => "説明: " + text);
}

// 依頼文の「取引先の入力欄」に対し、YAMLが別の入力欄を使っている時に、正しい部品へ直す（2026-12-28。7Bがよその検索欄を選ぶ）。
// 「取引先」がテーブルの列customerの日本語名で、名前にcustomerを含む入力の部品が1つだけあり、YAMLの入力の部品も1つだけの時に限る
function fixNamedInputInYaml(yamlText, inputText, tables, widgets) {
    const asked = [...inputText.matchAll(/([^\s、。「」のにをがはで]+)の入力欄/g)].map((m) => m[1]);
    const inputs = (widgets || []).filter((w) => !["button", "label", "datagrid"].includes(w.tag)).map((w) => w.name);
    const used = inputs.filter((n) => new RegExp("(?<![A-Za-z0-9_])" + escapeRegExp(n) + "(?![A-Za-z0-9_])").test(yamlText));
    if (new Set(asked).size !== 1 || used.length !== 1) return yamlText;
    const cols = new Set((tables || []).flatMap((t) => t.columns || []).filter((c) => c.labelJa === asked[0]).map((c) => c.name.toLowerCase()));
    const right = cols.size === 1 ? inputs.filter((n) => n.toLowerCase().includes([...cols][0])) : [];
    if (right.length !== 1 || right[0] === used[0]) return yamlText;
    return yamlText.replace(new RegExp("(?<![A-Za-z0-9_])" + escapeRegExp(used[0]) + "(?![A-Za-z0-9_])", "g"), right[0]);
}

// 帳票APIの説明から、使う帳票に無い列（amount=金額、tax=税区分）の例と規則を除く。金額の列が無い帳票でも、7Bが例を写して
// doc.cell('明細', i, 'amount', x.price) と書き、実行時エラーになるため（2026-12-28、3/3回）。reports=使う帳票の定義（空なら変えない）
// 依頼文の計算が「数量×単価」だけで、表に数量・単価・金額の列がある時は、例もその形にする。元の例には単価の行が無く、金額に x.price を
// 入れているので、7Bが写して「単価」を飛ばし、金額に単価を入れるため（2027-01-01）。割引・税・定数を含む計算の時は、例を変えない
function trimReportApiDoc(doc, reports, request = "") {
    const tables = (reports || []).flatMap((r) => (r.pages || []).flatMap((p) => p.tables || []));
    if (tables.length === 0) return doc;
    // 税区分が1つの表は、税区分を渡すとエラーになるので、税の例は区分が2つ以上の時だけ残す
    const hasTax = tables.some((t) => (t.tax?.classes || []).length >= 2);
    let out = doc;
    if (!hasTax) out = out.replace(/ doc\.cell\('明細', i, 'tax', [^)]*\);/, "");
    if (!tables.some((t) => t.tax || (t.columns || []).some((c) => c.key === "amount"))) {
        out = out.replace(/ doc\.cell\('明細', i, 'amount', [^)]*\);/, "").replace(/ A table row key 'amount' is [^.]*\./, "");
    }
    const calc = (request.match(/金額[^、。\n]*/g) || []).find((c) => /[×＊*]|掛け|かけ[るた]|かける|(?<!見)積(?!書)/.test(c));
    if (calc && !/[0-9０-９+＋－\-÷/割引税]/.test(calc) && tables.some((t) => ["数量", "単価", "amount"].every((k) => (t.columns || []).some((c) => c.key === k)))) {
        out = out.replace("doc.cell('明細', i, 'amount', x.price);", "doc.cell('明細', i, '数量', x.qty); doc.cell('明細', i, '単価', x.price); doc.cell('明細', i, 'amount', x.qty * x.price);");
    }
    return out;
}

async function generateTextToYaml(wid, evName, inputText, domOverride = null) {
    const isAppEvent = isBackAppEvent(wid, evName);
    const isFormEvent = isFormLikeEvent(wid, evName);
    // YAMLドラフト生成時は依頼文にウィジェット名が出てこないケースが多いため、
    // 絞り込みを行わず常にフォーム全体のウィジェット一覧をAIへ渡す
    const { allWidgetsCtx, tablesCtx, imagesCtx, optionalApiLabels } = buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, false, domOverride);

    // 上でAIへ渡した、ONのテーブル・帳票の名前（作り直したYAMLから行が抜けた時に補う）
    const enabledTables = ensureTableOptInitialized(wid, evName);
    const enabledReports = isAppEvent ? [] : ensureReportOptInitialized(wid, evName);
    const reportsCtx = enabledReports.length > 0 ? window.REPORT_AI.buildReportsCtxText((getProjectData().reports || []).filter((r) => enabledReports.includes(r.name)), true) : "";

    // アプリイベントには画面が無いため、ウィジェット一覧は渡さず、環境の制約をプロンプトで伝える
    const editing = (isAppEvent || isFormEvent) ? null : getWidget(wid);
    const reportCases = enabledReports.length > 0 ? findReportCases(inputText, (getProjectData().tables || []).filter((t) => enabledTables.includes(t.name)), getProjectData().widgets) : [];
    const sysPrompt = _PROMPT_DEF.TEXT_TO_YAML_SYS_PROMPT({ widgetsCtx: isAppEvent ? "" : markEditingWidget(allWidgetsCtx, editing, evName), tablesCtx: tablesCtx, extRuntimeDoc: getProjectData().extRuntime?.doc, imagesCtx: imagesCtx, reportsCtx: reportsCtx, reportCases: reportCases, isAppEvent: isAppEvent, optionalApiServices: optionalApiLabels });
    const gridColumns = (getProjectData().widgets || []).flatMap(datagridColumnNames);
    const userPrompt = _PROMPT_DEF.TEXT_TO_YAML_USER_PROMPT(generalizeCellChangeExample(evName, inputText, gridColumns));

    let result = null;
    await runAiGenerate({
        systemPrompt: sysPrompt,
        userPrompt: userPrompt,
        loadingMsg: "YAMLドラフト作成中…",
        onSuccess: async (cleanYaml) => {
            // マークダウンコードブロック (```yaml) を除去
            const stripFence = (t) => t.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
            let stripped0 = stripFence(cleanYaml);
            // 例文のプレースホルダーがそのまま出力されたら、指摘して1回だけやり直す。やり直しで減った時だけ採用する（悪化させない）
            const leaked0 = _findLeakedPlaceholders(stripped0);
            if (leaked0.length > 0) {
                window.vja?.log?.debug?.("[AI検証] YAMLドラフトにプレースホルダーが残ったため、やり直します: " + leaked0.join(", "));
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.TEXT_TO_YAML_RETRY_USER_PROMPT(userPrompt, stripped0, leaked0),
                    loadingMsg: "プレースホルダーを実名に直して再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && _findLeakedPlaceholders(retryYaml).length < leaked0.length) stripped0 = retryYaml;
            }
            // クリックの呼び出しの相手が間違っていたら（依頼の取り違え）、指摘して1回だけやり直す。解消した時だけ採用する
            const widgetNames = (getProjectData().widgets || []).map((w) => w.name);
            const selfClickName = evName === "Click" ? getProjectData().widgets.find((w) => w.id === wid)?.name : null;
            const wrongCalls0 = isAppEvent ? [] : _findWrongClickCalls(stripped0, widgetNames, selfClickName);
            if (wrongCalls0.length > 0) {
                window.vja?.log?.debug?.("[AI検証] YAMLドラフトのクリックの呼び出し先が間違っているため、やり直します: " + wrongCalls0.join(", "));
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.TEXT_TO_YAML_RETRY_CLICKCALL_USER_PROMPT(userPrompt, stripped0, wrongCalls0),
                    loadingMsg: "依頼の処理を書き直して再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && _findWrongClickCalls(retryYaml, widgetNames, selfClickName).length === 0 && _findLeakedPlaceholders(retryYaml).length === 0) stripped0 = retryYaml;
            }
            // 依頼文の要件の語（トランザクション等）がYAMLで落ちたら、指摘して1回だけやり直す。減った時だけ採用する（悪化させない）
            const dropped0 = _findDroppedKeepWords(inputText, stripped0);
            if (dropped0.length > 0) {
                window.vja?.log?.debug?.("[AI検証] YAMLドラフトで依頼の要件が落ちたため、やり直します: " + dropped0.join(", "));
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.TEXT_TO_YAML_RETRY_KEYWORD_USER_PROMPT(userPrompt, stripped0, dropped0),
                    loadingMsg: "依頼の要件を反映して再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && _findDroppedKeepWords(inputText, retryYaml).length < dropped0.length && _findLeakedPlaceholders(retryYaml).length === 0) stripped0 = retryYaml;
            }
            // 依頼文が「全入力値」なのにYAMLがウィジェットを列挙していたら、1手順へまとめさせて1回だけやり直す。列挙が解消した時だけ採用する
            if (_isAllInputsEnumerated(inputText, stripped0)) {
                window.vja?.log?.debug?.("[AI検証] YAMLドラフトが全入力値をウィジェットごとに列挙したため、やり直します");
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.TEXT_TO_YAML_RETRY_ALLINPUTS_USER_PROMPT(userPrompt, stripped0),
                    loadingMsg: "全入力値を1手順にまとめて再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && !_isAllInputsEnumerated(inputText, retryYaml) && _findLeakedPlaceholders(retryYaml).length === 0 && _findDroppedKeepWords(inputText, retryYaml).length <= _findDroppedKeepWords(inputText, stripped0).length) stripped0 = retryYaml;
            }
            // 「保存ダイアログから保存」を別々の手順に分けていたら、1手順へまとめさせて1回だけやり直す。解消した時だけ採用する
            if (!isAppEvent && isSaveDialogSplit(inputText, stripped0)) {
                window.vja?.log?.debug?.("[AI検証] YAMLドラフトが保存ダイアログを別の手順に分けたため、やり直します");
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.TEXT_TO_YAML_RETRY_SAVEDIALOG_USER_PROMPT(userPrompt, stripped0),
                    loadingMsg: "保存ダイアログの手順を書き直して再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && !isSaveDialogSplit(inputText, retryYaml) && _findLeakedPlaceholders(retryYaml).length === 0 && _findDroppedKeepWords(inputText, retryYaml).length <= _findDroppedKeepWords(inputText, stripped0).length) stripped0 = retryYaml;
            }
            // AIへの出力キー指示は英語表記（description/tables等）にしているため
            // （日本語キーだと一部ローカルLLM＋サーバー環境で応答パースエラーが
            // 発生する事象への対策）、実際のVJAイベントYAML仕様（日本語キー）へ変換する
            // さらに、ウィジェット名が種別名と同じ綴り（例: Picture）のとき、AIが小文字（picture）へ
            // 崩した箇所を正しい名前へ機械的に戻す（詳細は_fixWidgetNameCase）
            const pd = getProjectData();
            const knownNames = [...(pd.widgets || []).map((w) => w.name), ...(pd.tables || []).map((t) => t.name), ...(pd.images || []).map((im) => im.name)];
            const converted = _stripBracketsAroundKnownNames(_fixWidgetNameCase(_convertTextToYamlEngKeysToJp(stripped0), pd.widgets), knownNames);
            // 依頼文の語の字体・仮名が変わっていたら戻す（「りんご」→「リンゴ」等）。実在の名前も根拠に含め、名前の方は変えない
            const fixedText = window.KANJI_FIX.fixTextGlyphs(converted, [inputText, ...knownNames, ...gridColumns].join("\n"));
            // 画面の基本の処理の直し（見出しのラベル→入力欄、「〜画面に戻る」）。アプリイベントには画面が無いので対象外（src/shared/event-step-fix.ts）
            const S = window.EVENT_STEP_FIX, screen = isAppEvent ? null : _stepFixContext(pd);
            const basic = screen ? S.fixReturnStep(S.fixLabelAsInput(fixedText, inputText, screen.widgets), inputText, screen.forms, screen.current, screen.widgets) : fixedText;
            const reportDefs = (pd.reports || []).filter((r) => enabledReports.includes(r.name));
            const usedTables = (pd.tables || []).filter((t) => enabledTables.includes(t.name));
            const drafted = keepRequestInDescription(splitReportSteps(movePdfOutOfLoop(removeInventedCondition(removeUnaskedReportSteps(fixTaxClassValue(fixReportFilterColumn(fixNamedInputInYaml(fixEmptyInputName(addMatchKeyToSteps(addTableNameToUpdateSteps(keepEnabledNamesInYaml(window.EVENT_CODE_FIX.fixBoundaryWords(basic, inputText), enabledTables, enabledReports), pd.tables), inputText, pd.tables, gridColumns), reportCases), inputText, pd.tables, pd.widgets), inputText, reportDefs, usedTables), reportDefs, usedTables, inputText), inputText, enabledReports, reportDefs), inputText, reportDefs, usedTables), inputText), inputText, usedTables), inputText, enabledReports);
            const tabled = enabledReports.length > 0 ? window.REPORT_AI.fixStepTableName(drafted, inputText, usedTables.map((t) => t.name), (pd.widgets || []).map((w) => w.name)) : drafted;
            const reportColumns = reportDefs.flatMap((r) => (r.pages || []).flatMap((p) => (p.tables || []).flatMap((t) => (t.columns || []).map((c) => c.key))));
            const possible = enabledReports.length > 0 ? window.REPORT_AI.removeImpossibleCondition(window.REPORT_AI.fixOrderCondition(tabled, usedTables.flatMap((t) => t.columns || [])), inputText, usedTables.flatMap((t) => t.columns || []), reportColumns, _reportFields(reportDefs).map((f) => f.key)) : tabled;
            const named = await fixNameConditions(enabledReports.length > 0 ? _fixNumberConditions(possible, inputText, usedTables) : possible, inputText, reportDefs, usedTables);
            // 依頼に無い数字の条件は、ほかの条件がある時だけ外す。名前の条件（「山田商店の注文」）を補って初めて2つになることがあるので、もう一度外す
            const columns = usedTables.flatMap((t) => t.columns || []);
            const asked = enabledReports.length > 0 ? window.REPORT_AI.removeInventedNumberCondition(named, window.REPORT_AI.normalizeColumnWords(inputText, columns), columns) : named;
            const ordered = enabledReports.length > 0 ? fixGatherOrder(asked, inputText, usedTables, pd.widgets) : asked;
            const stripped = reportDefs.length === 1 ? window.REPORT_AI.addMissingFieldSteps(ordered, inputText, reportDefs[0].name, _reportFields(reportDefs).map((f) => f.key)) : ordered;

            // モーダルを再表示する前にデータモデルに新YAMLと依頼テキストを書き込み
            const saved = screen ? S.fixReceivedId(S.addSaveColumns(stripped, inputText, usedTables, screen.widgets), inputText, usedTables, screen.widgets, screen.keys) : stripped;
            _applyGeneratedEventYaml(wid, evName, saved, inputText);
            result = saved;
        },
        onCancel: async () => {},
        onError: async () => {},
    });
    return result;
}

async function textToYamlGenerate(wid, evName) {
    if (!(await ensureAiEnabled())) return;

    const promptTa = $("prompt-ta");
    const aiPromptIn = $("ai-prompt-in");
    const inputText = promptTa?.value?.trim() || aiPromptIn?.value?.trim() || "";
    if (!inputText) {
        showToast("「✨ YAMLドラフト」タブまたはAI指示欄にやりたい内容を入力してください");
        if (promptTa) promptTa.focus();
        else if (aiPromptIn) aiPromptIn.focus();
        return;
    }

    // AI生成操作の前に現在のエディタ内容（依頼・YAML・JS）を即時保存
    await saveYamlData(wid, evName);

    const yamlTaCur = $("yaml-ta");
    if (yamlTaCur && yamlTaCur.value.trim().length > 0) {
        const ok = await vja.app.showConfirm(
            "YAMLエディタに既存の記述があります。\n" +
            "AIが作成するYAMLで上書きしますか？"
        );
        if (!ok) return;
    }

    // この後のrunAiGenerate()（内部でshowLoadingModal()を呼び#modal-rootを
    // ローディング表示へ差し替える＝YAMLエディタのDOMがここで消える）より前に、
    // 必要なDOM値を確保しておく（詳細はgenerateEventJs()のAIメモ参照）。
    const domOverride = { yamlCur: yamlTaCur?.value || "", addPrompt: $("ai-prompt-in")?.value || "" };

    showLoadingModal("YAMLドラフト作成中…");

    const stripped = await generateTextToYaml(wid, evName, inputText, domOverride);
    if (stripped === null) return;

    requestAnimationFrame(() => requestAnimationFrame(() => {
        const newYamlTa = $("yaml-ta");
        if (newYamlTa) {
            newYamlTa.value = stripped;
            yamlHlUpdate();
            editorUpdateGutter("yaml-ta", "yaml-gutter");
        }
        const newPromptTa = $("prompt-ta");
        if (newPromptTa) {
            newPromptTa.value = inputText;
            editorUpdateGutter("prompt-ta", "prompt-gutter");
        }
        if (typeof saveYamlData === "function") saveYamlData(wid, evName);
        yamlTabSwitch("yaml");
        showToast("✨ YAMLドラフトを作成・反映しました（📋 YAMLタブを確認）");
    }));
}

// 生成したイベントYAMLの「アクション:」に手順が1つも無いか（`アクション: []`や見出しだけ）を判定する。
function isYamlActionsEmpty(yamlText) {
    const lines = yamlText.split("\n");
    const i = lines.findIndex(l => /^アクション\s*:/.test(l));
    if (i < 0) return true;
    if (/^アクション\s*:\s*\S/.test(lines[i]) && !/^アクション\s*:\s*\[\s*\]\s*$/.test(lines[i])) return false;
    for (let j = i + 1; j < lines.length; j++) {
        if (/^\S/.test(lines[j])) break; // 次のトップレベルキー
        if (/^\s*-\s+\S/.test(lines[j])) return false;
    }
    return true;
}

// JSコード中に（識別子として）出現するウィジェット名を、コードで機械抽出する。
// 小さいモデルは名前を日本語へ言い換えてしまうため、AIには探させず確定した名前を渡す。
function findWidgetNamesInCode(code) {
    return getProjectData().widgets
        .map(ww => ww.name)
        .filter(name => name && new RegExp("(^|[^A-Za-z0-9_$])" + escapeRegExp(name) + "($|[^A-Za-z0-9_$])").test(code));
}

// イベントのJSコードからイベントYAMLを書き起こす（JS→YAML）のロジック本体（DOM非依存）。
// jsCode: 呼び出し元がrunAiGenerate()のshowLoadingModal()より前に取得したJS本文。
// 依頼文（docCode）は空の場合のみ、生成YAMLの「説明」で補う（既にあれば変更しない）。
// 戻り値: 生成されたYAML文字列（失敗時はnull）。
async function generateJsToYaml(wid, evName, jsCode, domOverride = null) {
    const isAppEvent = isBackAppEvent(wid, evName);
    const isFormEvent = isFormLikeEvent(wid, evName);
    // 全ウィジェット・全テーブルを渡す（コードに出てくる名前の絞り込みはAI任せ）
    const { allWidgetsCtx, tablesCtx } = buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, false, domOverride);

    // 作るYAMLから行が抜けた時に補う名前: ONのテーブル・帳票と、JSのSQLに出てくる登録済みのテーブル
    const tablesInCode = findSqlTablesInCode(jsCode).map((f) => f.name.toLowerCase());
    const enabledTables = ensureTableOptInitialized(wid, evName);
    const keepTables = enabledTables.concat((getProjectData().tables || []).map((t) => t.name).filter((n) => !enabledTables.includes(n) && tablesInCode.includes(n.toLowerCase())));
    const enabledReports = isAppEvent ? [] : ensureReportOptInitialized(wid, evName);

    const sysPrompt = _PROMPT_DEF.JS_TO_YAML_SYS_PROMPT({ widgetsCtx: allWidgetsCtx, tablesCtx: tablesCtx });
    const userPrompt = _PROMPT_DEF.JS_TO_YAML_USER_PROMPT(jsCode, findWidgetNamesInCode(jsCode));

    let result = null;
    await runAiGenerate({
        systemPrompt: sysPrompt,
        userPrompt: userPrompt,
        loadingMsg: "JSコードからYAML作成中…",
        onSuccess: async (cleanYaml) => {
            const stripFence = (t) => t.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
            let stripped0 = stripFence(cleanYaml);
            // コード中のウィジェット名がYAMLから欠けていたら（「分類の値」のような言い換え。プロンプト文言の調整では
            // 直らなかった）、欠けた名前を指摘して1回だけやり直す。やり直しで欠けが減った時だけ採用する（悪化させない）
            const namesInCode = findWidgetNamesInCode(jsCode);
            const missing0 = namesInCode.filter(n => !stripped0.includes(n));
            if (missing0.length > 0) {
                window.vja?.log?.debug?.("[AI検証] JS→YAMLでウィジェット名が欠けたため、やり直します: " + missing0.join(", "));
                let retryYaml = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.JS_TO_YAML_RETRY_USER_PROMPT(userPrompt, stripped0, missing0),
                    loadingMsg: "ウィジェット名を修正して再生成中…",
                    onSuccess: async (fixed) => { retryYaml = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                if (retryYaml && namesInCode.filter(n => !retryYaml.includes(n)).length < missing0.length) stripped0 = retryYaml;
            }
            const stripped = keepEnabledNamesInYaml(_convertTextToYamlEngKeysToJp(stripped0), keepTables, enabledReports);
            let docText;
            if (!getEventField(wid, evName, "doc").trim()) {
                const m = stripped.match(/^説明[ \t]*:[ \t]*(.+)$/m);
                if (m) docText = m[1].trim();
            }
            _applyGeneratedEventYaml(wid, evName, stripped, docText);
            result = stripped;
        },
        onCancel: async () => {},
        onError: async () => {},
    });
    return result;
}

async function jsToYamlGenerate(wid, evName) {
    if (!(await ensureAiEnabled())) return;

    const jsTa = $("js-ta");
    const jsCode = jsTa?.value?.trim() || "";
    if (!jsCode) {
        showToast("JSタブにコードがありません（先にJSコードを生成または記述してください）");
        return;
    }

    // AI生成操作の前に現在のエディタ内容（依頼・YAML・JS）を即時保存
    await saveYamlData(wid, evName);

    const yamlTaCur = $("yaml-ta");
    if (yamlTaCur && yamlTaCur.value.trim().length > 0) {
        const ok = await vja.app.showConfirm(
            "YAMLエディタに既存の記述があります。\n" +
            "JSコードから作成するYAMLで上書きしますか？\n" +
            "（上書き前に「📌 記録」しておくと、後で戻せます）"
        );
        if (!ok) return;
    }

    // showLoadingModal()でYAMLエディタのDOMが消える前に、必要なDOM値を確保する
    // （詳細はgenerateEventJs()のAIメモ参照）。
    const domOverride = { yamlCur: yamlTaCur?.value || "", addPrompt: $("ai-prompt-in")?.value || "" };

    showLoadingModal("JSコードからYAML作成中…");

    const stripped = await generateJsToYaml(wid, evName, jsCode, domOverride);
    if (stripped === null) return;

    requestAnimationFrame(() => requestAnimationFrame(() => {
        const newYamlTa = $("yaml-ta");
        if (newYamlTa) {
            newYamlTa.value = stripped;
            yamlHlUpdate();
            editorUpdateGutter("yaml-ta", "yaml-gutter");
        }
        if (typeof saveYamlData === "function") saveYamlData(wid, evName);
        yamlTabSwitch("yaml");
        // コードに出てくるウィジェット名がYAMLに無ければ警告する（自動書き換えはしない）
        const missing = findWidgetNamesInCode(jsCode).filter(name => !stripped.includes(name));
        if (isYamlActionsEmpty(stripped)) {
            showToast("📖 YAMLを作成しましたが、「アクション」が空です。内容を確認してください");
            return;
        }
        showToast(missing.length > 0
            ? "📖 YAMLを作成しましたが、ウィジェット名 " + missing.join(", ") + " がYAMLに出ていません。確認してください"
            : "📖 JSコードからYAMLを作成・反映しました（📋 YAMLタブを確認）");
    }));
}

// ── 📖 解説（JSコード→日本語の解説。解説タブへ保存する。YAMLやJSは書き換えない） ──
// 本体（DOM非依存）。jsCodeを日本語で解説した文字列（「説明:」「アクション:」の形）を返す。失敗・キャンセル時はnull。
// runAiGenerate（ローディング表示・経過秒数あり）を使う。ローディングでエディタのDOMが消えるため、
// 呼び出し元は事前にDOM値をdomOverrideで渡し、結果はデータへ書いてエディタを開き直すこと（generateJsToYamlと同じ方式）。
async function generateCodeExplain(wid, evName, jsCode, domOverride = null) {
    const isAppEvent = isBackAppEvent(wid, evName);
    const isFormEvent = isFormLikeEvent(wid, evName);
    const { allWidgetsCtx, tablesCtx } = buildGenPromptContext(wid, evName, isAppEvent, isFormEvent, false, domOverride);
    const sysPrompt = _PROMPT_DEF.CODE_EXPLAIN_SYS_PROMPT({ widgetsCtx: allWidgetsCtx, tablesCtx: tablesCtx });
    const userPrompt = _PROMPT_DEF.CODE_EXPLAIN_USER_PROMPT(jsCode, findWidgetNamesInCode(jsCode));
    const stripFence = (t) => t.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
    let result = null;
    await runAiGenerate({
        systemPrompt: sysPrompt,
        userPrompt: userPrompt,
        loadingMsg: "JSコードの解説を作成中…",
        onSuccess: async (raw) => {
            let text = stripFence(raw);
            // コード中のウィジェット名が解説から欠けていたら（「検索ボックス」のような言い換え）、欠けた名前を指摘して
            // 1回だけやり直す。やり直しで欠けが減った時だけ採用する（JS→YAML化のgenerateJsToYamlと同じ方式）
            const namesInCode = findWidgetNamesInCode(jsCode);
            const missing0 = namesInCode.filter(n => !text.includes(n));
            if (missing0.length > 0) {
                window.vja?.log?.debug?.("[AI検証] 解説でウィジェット名が欠けたため、やり直します: " + missing0.join(", "));
                let retry = null;
                await runAiGenerate({
                    systemPrompt: sysPrompt,
                    userPrompt: _PROMPT_DEF.CODE_EXPLAIN_RETRY_USER_PROMPT(userPrompt, text, missing0),
                    loadingMsg: "ウィジェット名を修正して再生成中…",
                    onSuccess: async (fixed) => { retry = stripFence(fixed); },
                    onCancel: async () => {},
                    onError: async () => {},
                });
                // やり直しの失敗は、最初の解説をそのまま使う（解説自体は得られているため）
                if (retry && namesInCode.filter(n => !retry.includes(n)).length < missing0.length) text = retry;
            }
            result = _convertTextToYamlEngKeysToJp(text);
        },
        onCancel: async () => {},
        onError: async () => {},
    });
    return result;
}

// 「📖 解説」ボタンの入口。JSタブのコードを解説し、解説（と作成時のJSのハッシュ）を保存して、解説タブを開く。
async function codeExplainGenerate(wid, evName) {
    if (!(await ensureAiEnabled())) return;
    const jsCode = $("js-ta")?.value?.trim() || "";
    if (!jsCode) {
        showToast("JSタブにコードがありません（先にJSコードを生成または記述してください）");
        return;
    }
    // AI生成操作の前に現在のエディタ内容（依頼・YAML・JS・解説）を即時保存
    await saveYamlData(wid, evName);
    // showLoadingModal()でYAMLエディタのDOMが消える前に、必要なDOM値を確保する（詳細はgenerateEventJs()のAIメモ参照）
    const domOverride = { yamlCur: $("yaml-ta")?.value || "", addPrompt: "" };
    const aiStartTime = Date.now();
    showLoadingModal("JSコードの解説を作成中…");
    const text = await generateCodeExplain(wid, evName, jsCode, domOverride);
    if (text !== null) {
        setEventField(wid, evName, "explain", text);
        // 保存されるJS（saveYamlDataでformatJsCode済み）と同じ形でハッシュを取る
        setEventField(wid, evName, "explainHash", hashText((await formatJsCode(jsCode)).trim()));
    }
    // 成功でも失敗でも、閉じられたエディタを開き直す（失敗時はAI生成エラーのトーストが出ている）
    reopenEventEditor(wid, evName);
    if (text === null) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
        yamlTabSwitch("explain");
        editorUpdateGutter("explain-ta", "explain-gutter");
        explainStaleRefresh();
        showToast("📖 解説を作成しました（" + Math.round((Date.now() - aiStartTime) / 1000) + "秒）。保存済みです（📖 解説タブ）", 5000);
    }));
}

Object.assign(window, {
    buildTablesCtxText, getVjaApiWhitelist, narrowTablesByRequest, buildGenPromptContext,
    findMissingAwaits, fixMissingAwaits, stripTsTypeAnnotations, fixByteMojibake, fixEventCodeGlyphs, isSaveDialogSplit, generalizeCellChangeExample, findDroppedInputs, findLeakedExampleTables, fixNamedInputInYaml, findReportCases, fixEmptyInputName, fixTaxClassValue, fixReportFilterColumn, removeUnaskedReportSteps, movePdfOutOfLoop, fixGatherOrder, splitReportSteps, keepRequestInDescription, trimReportApiDoc, datagridColumnNames, findUnknownWidgetNames, formatJsCode, escapeRegExp,
    generateEventJs, yamlAiGenerate,
    generateTextToYaml, markEditingWidget, textToYamlGenerate,
    generateJsToYaml, jsToYamlGenerate, generateCodeExplain, codeExplainGenerate, findWidgetNamesInCode, isYamlActionsEmpty,
});
