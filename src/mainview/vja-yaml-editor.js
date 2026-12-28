/* ═══════════════════════════════════════════════════════════════
   vja-yaml-editor.js — YAML/JSエディタ本体
   ─────────────────────────────────────────────────────────────
   【読み込み順序】4番目（vja-modal.js の直後）。
   【依存】vja-defs.js, vja-designer.js, vja-modal.js（showModal/closeModal）
   【提供するもの】
     - openYaml() / openFormYaml() / saveYaml() / saveFormYaml()
     - deleteYaml() / deleteFormYaml()
     - openApiRef()（APIリファレンス表示）
     - buildYamlEditorHTML()（エディタモーダルのHTML生成）
     - yamlBuildRightPanel() と _rpBuildXxxSection() 系（通常YAML/JSエディタ
       右パネルの5セクション）
     - yamlBuildFormDesignRightPanel() / _rpBuildWidgetTagSection()（フォーム
       デザインエディタ専用の右パネル。定数・テーブル一覧・ウィジェット種別
       （FORM_DESIGN_TAGS）の3セクションを表示。buildYamlEditorHTML()の
       tabConfig.rightPanel==="formDesign" のときのみ有効化される）
     - openAiConfig() / yamlAiGenerate() / runAiGenerate()（AI生成）
     - buildTablesCtxText()（テーブルのカラム定義をAI向けテキスト化。
       yamlAiGenerate()とformDesignAiGenerate()で共有）
     - openFormDesignAi() / formDesignAiGenerate()（AIによる画面デザイン
       自動生成。ウィジェット構成JSON配列を生成しapplyAiFormDesign()
       ［vja-designer.js］へ渡して現在フォームに一括反映する）
     - validateGeneratedJs() / annotateUnknownApis() / manualRetryAiFix()
       （yamlAiGenerate()生成結果の検証。以下を検出する:
       1. 構文エラー
       2. 未知API（prompt-def.js の VJA_USE_FRONT_JS_INFO/VJA_USE_BACK_JS_INFO
          から自動抽出したホワイトリストに無い vja系/console系 の呼び出し）
       3. 禁止パターン（require/ヘルパー関数定義/.then/.catch/
          window.alert・confirm・prompt/window.location/new Promise/
          addEventListener 等）
       4. await漏れ（同ドキュメントで「await付き」と明記されているAPIが
          await無しで呼ばれている）
       5. 未知のウィジェット名（vja.widget.get/set等に、現在のフォームに
          存在しないウィジェット名が文字列リテラルで渡されている）
       フロント/バックエンドのAPI一覧は必ず分離して扱うこと＝混在させると
       誤検知の方向を誤る。
       上記1〜5は検証NGとして扱い、1回だけ自動修正を再試行、それでもNGなら
       生成は止めずに警告バナー［showAiValidationWarningBanner()］を表示して
       人間の判断に委ねる。
       別枠として styleWarnings（var/let/const の使い分けルール違反）も
       検出するが、こちらは検証NG・自動リトライの対象に含めない
       （生成コードは毎回新規スコープで実行されるため実害が無く、小型
       モデルは指摘してもvarに直しきれないことが多いため）。行コメントの
       挿入のみ行い、人間の目視修正に委ねる。）
     - _runMockSmokeTest() / augmentWithMockCheck()
       （モック実行スモークテスト。生成コードを vja-mock-runtime.js の
       ダミー実装と一緒に実際に1回実行し、構文・API・await漏れ等の
       静的チェックでは拾えない実行時例外を検出する。AI接続設定の
       「モック実行検証」がOFFの場合は実施しない。分岐(if/else)の全経路は
       検証できない点に注意（1回の実行では1パターンの値しか通らない）。
       実行はWeb Worker内（_getMockWorkerUrl()）で行い、_MOCK_SMOKE_TIMEOUT_MS
       を超えた場合はworker.terminate()で強制終了する（生成コードが無限ループを
       含んでいてもUIをフリーズさせないための対策。単純なsetTimeoutでは
       同期的な無限ループを止められないため、別スレッド実行＋terminate()が必須）。
       Worker内では vja-mock-runtime.js を importScripts で読み込めない
       （electrobunのカスタムスキームがWorkerからのネットワーク読み込みに
       対応しておらず NetworkError: Load failed になる）ため、そのロジックを
       _MOCK_WORKER_RUNTIME_SRC として複製・埋め込みしている。
       vja-mock-runtime.js側を変更した場合はこちらも同期して修正すること。
       拡張ランタイム関数は _buildExtRuntimeMock() でプロジェクトの
       extRuntime.docから動的にモック生成する）
     - editorKeyHandler() 等のエディタ内キー操作
   このファイルは vja-defs.js / vja-designer.js / vja-modal.js に依存する。
═══════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════
  YAML EDITOR
═══════════════════════════════════════════ */

// YAMLテキストからナビゲーション項目を解析
function parseApiRefNav(text) {
    const nav = []; // { type: 'category'|'func', label, anchor }
    let catIdx = 0, fnIdx = 0;
    text.split("\n").forEach(line => {
        if (/^##\s/.test(line)) {
            nav.push({ type: "category", label: line.replace(/^##\s*/, ""), anchor: "cat-" + catIdx++ });
        } else if (/^-\s*関数名:\s*/.test(line) || /^-\s*Function\s*(N|n)ame:\s*/.test(line)) {
            const label = line.replace(/^-\s*(関数名|Function\s*(N|n)ame):\s*/, "").trim();
            nav.push({ type: "func", label, anchor: "fn-" + fnIdx++ });
        }
    });
    return nav;
}

// APIリファレンスモーダルを開く
function openApiRef(isAppEvent) {
    const info = isAppEvent
        ? window._PROMPT_DEF.VJA_USE_BACK_JS_INFO
        : window._PROMPT_DEF.VJA_USE_FRONT_JS_INFO;
    const title = isAppEvent ? "📖 APIリファレンス（バックエンド）" : "📖 APIリファレンス（フロントエンド）";
    const nav = parseApiRefNav(info);

    // 左パネルのナビゲーションHTML生成（カテゴリのみ）
    const navHtml = nav.filter(item => item.type === "category").map(item => render("ye-tpl-api-ref-cat", {
        label: item.label,
        attr: evtAttr("onmousedown", "_apiRefJump(this.dataset.label)"),
    })).join("");

    showModal(
        mhdrHTML(title, "modal-layer-1") +
        render("ye-tpl-api-ref-body", {
            navHtml,
            attrSearch: evtAttr("oninput", "_apiRefFilter()"),
            bodyHtml: yamlTokenize(info),
        }) +
        mfootHTML([{ label: "閉じる", action: 'closeModal("modal-layer-1")' }]),
        "modal-api-ref", "modal-layer-1"
    );

    window._apiRefRaw = info;

    // カテゴリラベルのテキストで該当行を検索してスクロール
    window._apiRefJump = function (label) {
        const body = document.getElementById("api-ref-body");
        if (!body) return;
        // bodyのテキストノードを走査して##行を探す
        const spans = body.querySelectorAll("span");
        for (const span of spans) {
            if (span.textContent.includes(label)) {
                body.scrollTop = span.offsetTop - body.offsetTop - 8;
                return;
            }
        }
    };

    // 検索フィルター
    window._apiRefFilter = function () {
        const q = (document.getElementById("api-ref-search")?.value || "").toLowerCase();
        const body = document.getElementById("api-ref-body");
        if (!body) return;
        if (!q) {
            body.innerHTML = yamlTokenize(window._apiRefRaw);
            return;
        }
        const lines = window._apiRefRaw.split("\n");
        body.innerHTML = lines.map(line => {
            const matched = line.toLowerCase().includes(q);
            return render("ye-tpl-api-ref-line", {
                style: matched ? "background:var(--accent-dim,#2a3a6a);display:block" : "opacity:0.3;display:block",
                highlighted: yamlTokenize(line),
            });
        }).join("");
    };
}

function openYaml(wid, evName) {
    const w = getWidget(wid);
    if (!w) return;
    if (!w.events) w.events = {};
    const cur = getEventField(wid, evName, "yaml") ||
        // 空の場合はデフォルトのYAMLセット.
        _PROMPT_DEF.DEFAULT_YAML_VALUE(evName, w.name);
    const curJs = getEventField(wid, evName, "js");
    const aux = getEventFieldsView(wid, evName);
    const isAppEvent = (wid === "appev");
    pvRegister("yamlSave", () => saveYaml(wid, evName));
    pvRegister("yamlTextToYaml", () => textToYamlGenerate(wid, evName));
    pvRegister("yamlJsToYaml", () => jsToYamlGenerate(wid, evName));
    pvRegister("yamlExplain", () => codeExplainGenerate(wid, evName));
    pvRegister("yamlAiGen", () => yamlAiGenerate(wid, evName));
    pvRegister("yamlAiGenRandom", () => yamlAiGenerate(wid, evName, getBoostedTemperature()));
    pvRegister("yamlMockCheck", () => manualMockCheck(false, evName, getWidget(wid)?.tag, wid));
    pvRegister("yamlMockEdit", () => openMockOverrideEditor(wid, evName));
    pvRegister("yamlRecordSnapshot", () => yamlRecordSnapshot(wid, evName));
    pvRegister("yamlSnapshotHistory", () => openSnapshotHistoryModal(wid, evName));
    showModal(buildYamlEditorHTML(cur, curJs, true, mhdrHTML("📋 " + esc(w.name) + " — " + esc(evName)), "", null, isAppEvent, wid, evName, aux));
    initYamlEditorModal(cur, curJs, undefined, isAppEvent, aux);
}

/* ── YAMLエディタ 右パネル ── */

// 右パネルHTML生成
// ── 右パネル: 定数セクション ──
// グローバル定数＋現在フォームのフォーム定数を一覧表示する。
// 右パネル共通: rp-tbl-row（ヘッダー＋展開可能な明細テーブル）のラップ
function _rpRowWrap(headerInner, rowsHtml, headerStyle) {
    return render("ye-tpl-rp-row-wrap", {
        headerStyle: headerStyle || "",
        headerInner,
        expandBtn: rowsHtml ? render("ye-tpl-rp-expand-btn", {}) : "",
        cols: rowsHtml ? render("ye-tpl-rp-cols", { rows: rowsHtml }) : "",
    });
}

// ── 右パネル: 画像 ──
// 開閉しない見出し1行。押すとサムネイル付きの選択ポップアップが開き、選んだ画像名をエディタへ挿入する
// （vja.widget.set('ウィジェット名', '画像名') の画像名に使う）。
function _rpBuildImageEntry() {
    return render("ye-tpl-rp-image-pick", {
        n: (getProjectData().images || []).length,
        attr: evtAttr("onmousedown", "openImagePickerForInsert()"),
    });
}

function _rpBuildConstSection() {
    const curForm = getProjectData().forms[getProjectData().curFormIdx];
    const _formConsts = curForm?.constants || [];
    const _allConsts = [...getProjectData().constants, ..._formConsts];
    if (_allConsts.length === 0) return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>定数なし</div>";
    const rows = _allConsts.map(c => {
        const isForm = _formConsts.some(fc => fc.name === c.name);
        return render("ye-tpl-rp-const-row", { n: c.name, v: c.value, tag: isForm ? "[F]" : "[G]" });
    }).join("");
    return render("ye-tpl-rp-const-section", { rows });
}

// ── 右パネル: 画面一覧セクション ──
// 全フォームと、各フォームに含まれるウィジェット名を一覧表示する。
function _rpBuildFormSection() {
    return "<div>" + getProjectData().forms.map((f, fi) => {
        const isCur = fi === getProjectData().curFormIdx;
        const wids = (f.widgets || []).map(ww => render("ye-tpl-rp-tr", {
            insert: ww.name, cls1: "col-name", col1: ww.name, cls2: "col-type", col2: ww.tag, cls3: "", col3: "",
        })).join("");
        const headerInner = render("ye-tpl-rp-form-header-inner", {
            ft: f.cfg.name,
            nameStyle: isCur ? "color:var(--accent);font-weight:bold" : "",
            star: isCur ? "★ " : "",
        });
        return _rpRowWrap(headerInner, wids);
    }).join("") + "</div>";
}

// ── 右パネル: 現在フォームのウィジェット一覧セクション ──
// ウィジェット名・タグ・説明を表示し、種別によって展開可能な
// 追加行（グループ名・選択肢・カラム一覧）を持つ。
function _rpBuildWidgetSection() {
    return getProjectData().widgets.length > 0
        ? "<div>" + getProjectData().widgets.map(ww => {
            try {
                const tag = (ww.tag || "").toLowerCase();
                const desc = ww.props?.description || "";
                let extraRows = "";
                if (tag === "radio" && ww.props?.group) {
                    extraRows += render("ye-tpl-rp-tr", {
                        insert: ww.props.group, cls1: "col-name", col1: "groupName",
                        cls2: "col-type", col2: ww.props.group, cls3: "", col3: "",
                    });
                }
                if ((tag === "selectbox" || tag === "listbox") && ww.props?.items) {
                    const itemList = String(ww.props.items).split("\n").map(s => s.trim()).filter(Boolean);
                    extraRows += itemList.map(item => render("ye-tpl-rp-tr", {
                        insert: item, cls1: "col-name", col1: item, cls2: "col-type", col2: "", cls3: "", col3: "",
                    })).join("");
                }
                if (tag === "datagrid" && ww.props?.columns) {
                    const colStr = String(ww.props.columns);
                    const colItems = colStr.split(/[;\n]/).map(s => s.trim()).filter(Boolean);
                    extraRows += colItems.map(c => {
                        const label = c.split(":")[0].trim();
                        return render("ye-tpl-rp-tr", {
                            insert: label, cls1: "col-name", col1: label, cls2: "col-type", col2: "", cls3: "", col3: "",
                        });
                    }).join("");
                }
                const descSpan = desc ? render("ye-tpl-rp-desc-span", { desc }) : "";
                const headerInner = render("ye-tpl-rp-widget-header-inner", { n: ww.name, tag: ww.tag, descSpan });
                return _rpRowWrap(headerInner, extraRows);
            } catch (e) {
                return "<div class='rp-tbl-row'><div class='rp-tbl-header'>"
                    + "<span class='rp-tbl-name'>" + esc(ww.name || "?") + "</span>"
                    + "</div></div>";
            }
        }).join("") + "</div>"
        : "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>ウィジェットなし</div>";
}

// ── 右パネル: テーブル一覧セクション ──
// SQLiteテーブル定義のカラム一覧（PK/NOT NULL/DEFAULT/INDEXフラグ付き）を表示する。
function _rpBuildTableSection(wid, evName, curYaml) {
    if (getProjectData().tables.length === 0) {
        return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>テーブルなし</div>";
    }
    const hasCtx = !!(wid && evName);
    let enabledSet = new Set();
    if (hasCtx) {
        // 初期表示時（モーダルHTML構築中）はまだDOMにyaml-taが存在しないため、
        // 引数で渡されたYAML本文（curYaml）を使う。DOM経由の$("yaml-ta")には依存しない。
        enabledSet = new Set(ensureTableOptInitialized(wid, evName, curYaml || ""));
    }
    return "<div>" + getProjectData().tables.map((t) => {
        const cols = (t.columns || []).map(c => {
            const flags = [c.pk ? "PK" : "", c.notNull ? "NN" : "", c.useDefault ? "DEF" : "", c.index ? "IDX" : ""].filter(Boolean).join(" ");
            return render("ye-tpl-rp-tr", {
                insert: c.name, cls1: "col-name", col1: c.name, cls2: "col-type", col2: c.type, cls3: "col-flag", col3: flags,
            });
        }).join("");
        const toggleHtml = hasCtx
            ? render("ye-tpl-rp-table-toggle-wrap", {
                sel: makePvSel(
                    "tblopt-" + _sanitizeIdPart(wid) + "-" + _sanitizeIdPart(evName) + "-" + _sanitizeIdPart(t.name),
                    ["ON", "OFF"],
                    enabledSet.has(t.name) ? "ON" : "OFF",
                    "yamlSetTableOpt('" + wid + "','" + evName + "','" + t.name + "',{value})"
                ),
            })
            : "";
        const headerInner = render("ye-tpl-rp-table-header-inner", { toggleHtml, tn: t.name });
        return _rpRowWrap(headerInner, cols, "display:flex;align-items:center");
    }).join("") + "</div>";
}

// ── 右パネル: 帳票一覧セクション ──
// 帳票ごとにON/OFF（そのイベントで使う帳票）。展開すると、差し込みの名前と、表・列の名前を見られる。
function _rpBuildReportSection(wid, evName, curYaml) {
    const reports = getProjectData().reports || [];
    if (reports.length === 0) {
        return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>帳票なし</div>";
    }
    const hasCtx = !!(wid && evName);
    const enabledSet = hasCtx ? new Set(ensureReportOptInitialized(wid, evName, curYaml || "")) : new Set();
    return "<div>" + reports.map((r) => {
        const sc = window.REPORT_AI ? window.REPORT_AI.buildReportSchema(r) : { fields: [], tables: [] };
        const rows = sc.fields.map((f) => render("ye-tpl-rp-tr", { insert: f, cls1: "col-name", col1: f, cls2: "col-type", col2: "差し込み", cls3: "col-flag", col3: "" }))
            .concat(sc.tables.flatMap((t) => t.columns.map((c) => render("ye-tpl-rp-tr", { insert: c, cls1: "col-name", col1: t.name + "." + c, cls2: "col-type", col2: t.limit >= 0 ? t.limit + "行" : "一覧", cls3: "col-flag", col3: "" })))).join("");
        const toggleHtml = hasCtx
            ? render("ye-tpl-rp-table-toggle-wrap", {
                sel: makePvSel(
                    "rptopt-" + _sanitizeIdPart(wid) + "-" + _sanitizeIdPart(evName) + "-" + _sanitizeIdPart(r.name),
                    ["ON", "OFF"],
                    enabledSet.has(r.name) ? "ON" : "OFF",
                    "yamlSetReportOpt('" + wid + "','" + evName + "','" + r.name + "',{value})"
                ),
            })
            : "";
        const headerInner = render("ye-tpl-rp-table-header-inner", { toggleHtml, tn: r.name });
        return _rpRowWrap(headerInner, rows, "display:flex;align-items:center");
    }).join("") + "</div>";
}

// ── 右パネル: 検証（バリデーション定義）一覧セクション ──
// 単一選択（プルダウン）方式。選択内容はYAML本文には書かず、
// getProjectData().validationOverrides["wid_evName"]に保存する。
// 各定義名の下に、参考情報としてルール詳細を展開表示できる。
function _rpBuildValidationSection(wid, evName) {
    const curForm = getProjectData().forms[getProjectData().curFormIdx];
    const validations = curForm?.validations || [];
    if (validations.length === 0) {
        return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>検証定義なし</div>";
    }
    const hasCtx = !!(wid && evName);
    const current = hasCtx ? (getValidationOverride(wid, evName) || "（なし）") : "（なし）";
    const selectorHtml = hasCtx
        ? "<div style='padding:6px 10px'>" + makePvSel(
            "validsel-" + _sanitizeIdPart(wid) + "-" + _sanitizeIdPart(evName),
            ["（なし）", ...validations.map((v) => v.name)],
            current,
            "yamlSetValidationOpt('" + wid + "','" + evName + "',{value})"
        ) + "</div>"
        : "";
    const listHtml = "<div>" + validations.map(v => {
        const rules = (v.rules || []).filter(r => r.name && r.type);
        const ruleRows = rules.map(r => {
            const typeLabel = (VALIDATION_TYPES.find(t => t.value === r.type)?.label) || r.type;
            return render("ye-tpl-rp-validation-tr", { name: r.name, type: typeLabel, flag: r.not ? "NOT" : "" });
        }).join("");
        const headerInner = render("ye-tpl-rp-validation-header-inner", { vn: v.name });
        return _rpRowWrap(headerInner, ruleRows);
    }).join("") + "</div>";
    return selectorHtml + listHtml;
}

// ── 右パネル: ウィジェット種別セクション（フォームデザインエディタ専用） ──
// AIによる画面デザイン自動生成YAMLで指定可能なウィジェットタグ（FORM_DESIGN_TAGS）の
// 一覧を表示する。タグ名クリックでタグ名そのものを挿入。detail情報がある場合は
// 折りたたみを展開すると詳細選択肢（inputType等）が表示され、クリックでその値を挿入する。
function _rpBuildWidgetTagSection() {
    return "<div>" + FORM_DESIGN_TAGS.map(d => {
        const optRows = (d.options || []).map(o => render("ye-tpl-rp-tr", {
            insert: o, cls1: "col-name", col1: o, cls2: "col-type", col2: d.detailLabel || "", cls3: "", col3: "",
        })).join("");
        const noteRow = d.note ? render("ye-tpl-rp-widgettag-note-tr", { note: d.note }) : "";
        const headerInner = render("ye-tpl-rp-widgettag-header-inner", { tn: d.tag, label: d.label });
        return _rpRowWrap(headerInner, optRows + noteRow);
    }).join("") + "</div>";
}

// ── 任意API有効化: データ管理 ──
// getProjectData().apiOptOverrides["wid_evName"] = ["form","const","-session",...]
// （人が選んだ任意カテゴリの状態。"form"=ON、"-session"=OFF、どちらも無い=自動（YAMLと追加指示に語があればON）。未初期化＝undefined）
// 自動/ON/OFFの判定は src/shared/api-auto.ts（window.API_AUTO）。語の表は prompts/vja-front-api-when.md（_PROMPT_DEF.API_WHEN）
function _apiOptStorageKey(wid, evName) { return wid + "_" + evName; }
function getApiOptState(wid, evName) {
    const store = getProjectData().apiOptOverrides || (getProjectData().apiOptOverrides = {});
    return store[_apiOptStorageKey(wid, evName)];
}
// このイベントで有効な任意カテゴリのキー配列。hintText=YAML本文＋追加指示（undefinedなら自動は全てONとして扱う）
function resolveApiOptEnabledList(wid, evName, hintText) {
    const labels = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_LABELS || {};
    return Array.from(window.API_AUTO.resolveApiOptEnabled({
        state: getApiOptState(wid, evName),
        when: _PROMPT_DEF.API_WHEN || {},
        hint: hintText,
        keys: Object.keys(labels),
        locked: (key) => key === "event" && isEventCategoryLocked(evName),
        available: _isCloudApiCategoryAvailable,
    }));
}
// 「自動」の行に添える見込み表示のDOM ID
function _apiOptHintId(wid, evName, key) {
    return "apiopt-hint-" + _sanitizeIdPart(wid) + "-" + _sanitizeIdPart(evName) + "-" + key;
}
function _setApiOptState(wid, evName, enabledArr) {
    const store = getProjectData().apiOptOverrides || (getProjectData().apiOptOverrides = {});
    store[_apiOptStorageKey(wid, evName)] = enabledArr;
}

// 任意APIカテゴリの検出パターン（コード内で実際に使われているカテゴリを判定）
const _API_OPT_DETECT_PATTERNS = {
    event: /\bvja\.event\./,
    form: /\bvja\.form\./,
    session: /\bvja\.session\./,
    const: /\bvja\.const\./,
    util: /\bvja\.util\./,
    file: /\bvja\.file\./,
    io: /\bvja\.io\./,
    dir: /\bvja\.dir\./,
    os: /\bvja\.os\./,
    report: /\bvja\.report\./,
    http: /\bvja\.http\.|\bvja\.fetch\s*\(/,
    aws_s3: /\bvja\.aws\.s3\./,
    aws_dynamodb: /\bvja\.aws\.dynamodb\./,
    aws_sqs: /\bvja\.aws\.sqs\./,
    aws_sns: /\bvja\.aws\.sns\./,
    aws_lambda: /\bvja\.aws\.lambda\./,
    aws_ses: /\bvja\.aws\.ses\./,
    aws_sts: /\bvja\.aws\.sts\./,
    aws_secretsmanager: /\bvja\.aws\.secretsmanager\./,
    aws_cloudwatch: /\bvja\.aws\.cloudwatch\./,
    slack: /\bvja\.slack\./,
    chatwork: /\bvja\.chatwork\./,
    webhook: /\bvja\.webhook\./,
};
// クラウドのサービス用カテゴリ（キーは aws_ + サービス名）は、クラウド設定に登録済みで有効な場合だけ選択肢に出す
function _isCloudApiCategoryAvailable(key) {
    // キー → クラウド設定の（インフラ名, サービス名）。aws_xxx は AWS の xxx、slack は Slack の Webhook / Slack Web API
    const m = /^aws_(\w+)$/.exec(key);
    // slack は、サービス（Webhook / Slack Web API）のどちらかが登録・有効なら出す
    const _OTHER = {
        slack: { infra: "slack", services: ["webhook", "slack web api"] },
        chatwork: { infra: "chatwork", services: ["chatwork"] },
        webhook: { infra: "汎用webhook", services: ["post"] },
    };
    const target = m ? { infra: "aws", services: [m[1]] } : (_OTHER[key] || null);
    if (!target) return true; // クラウド用ではない通常のカテゴリは常に出す
    return (getProjectData().cloudInfras || []).some(c =>
        c.enabled && String(c.name || "").toLowerCase() === target.infra && target.services.includes(String(c.service || "").toLowerCase()));
}
// 「event」カテゴリを常時有効（OFFにできない）扱いにするイベント名。
// これらのイベントはvja.event.*（ev.type/getKey()等）を使わないと
// イベントの中身自体を判別できないため、実質「必須」として扱う。
const _EVENT_LOCKED_ON_EVENTS = new Set(["KeyDown", "KeyUp", "RowClick", "HeaderClick", "CellChange", "RowChange"]);
function isEventCategoryLocked(evName) {
    return _EVENT_LOCKED_ON_EVENTS.has(evName);
}
function _detectApiOptCategoriesFromCode(code) {
    const found = new Set();
    if (!code) return found;
    Object.entries(_API_OPT_DETECT_PATTERNS).forEach(([key, re]) => {
        if (re.test(code)) found.add(key);
    });
    return found;
}

// 未初期化（このイベントを一度も開いていない）の場合、既存の生成済みコードを
// 解析して実際に使われているカテゴリを自動でON状態にする。
// 新規イベント（コードが空）の場合は全OFFになる。
// ただし「event」カテゴリがロック対象のイベント（_EVENT_LOCKED_ON_EVENTS）の
// 場合は、検出結果に関わらず常にONを含める。
function _ensureApiOptInitialized(wid, evName, code) {
    let state = getApiOptState(wid, evName);
    if (state === undefined) {
        const detected = _detectApiOptCategoriesFromCode(code);
        if (isEventCategoryLocked(evName)) detected.add("event");
        state = Array.from(detected);
        _setApiOptState(wid, evName, state);
    }
    return state;
}

// カテゴリのON/OFF切り替え（pv-selのonPickCodeから呼ばれる）。
// 「event」カテゴリがロック対象のイベントの場合は、OFFへの変更を無視する
// （UI側でもプルダウン自体を出さないが、念のため二重に防御する）。
function yamlSetApiOpt(wid, evName, key, value) {
    if (key === "event" && value !== "ON" && isEventCategoryLocked(evName)) {
        window.vja?.log?.debug?.("[利用API] event はこのイベント(" + evName + ")では常時有効のため" + value + "にできません");
        return;
    }
    // value は "自動" / "ON" / "OFF"
    const newState = window.API_AUTO.setApiOptMode(getApiOptState(wid, evName), key, value);
    _setApiOptState(wid, evName, newState);
    window.vja?.log?.debug?.(
        "[利用API] 切替: wid=" + wid + " evName=" + evName + " key=" + key
        + " value=" + value + " → 保存後の状態=" + JSON.stringify(newState)
    );
    // 見込み表示の更新（自動のときだけ表示。YAML本文＋追加指示は現在のエディタの値）
    const hintEl = $(_apiOptHintId(wid, evName, key));
    if (hintEl) {
        if (value !== "自動") { hintEl.textContent = ""; return; }
        const hint = String($("yaml-ta")?.value || "") + "\n" + String($("ai-prompt-in")?.value || "");
        hintEl.textContent = resolveApiOptEnabledList(wid, evName, hint).includes(key) ? "→ ON見込み" : "→ OFF見込み";
    }
}

// vja.xxx.yyy 形式のAPI名から、任意カテゴリのキーを判定する。
// 該当しない（必須カテゴリ・console等）場合はnullを返す。
function apiOptCategoryOfApiName(api) {
    for (const [key, re] of Object.entries(_API_OPT_DETECT_PATTERNS)) {
        if (re.test(api + "(")) return key; // api文字列に"("を補って既存パターンと一致させる
    }
    return null;
}

// 「利用API」セクションを初期状態でオープン表示すべきか判定する。
// 既に何らかの任意カテゴリが有効化されている（≒既存コードで使用中）場合はtrue。
// ただし「event」がロック対象イベント（KeyDown/KeyUp/RowClick/HeaderClick/CellChange）で
// 常時有効固定されているだけの状態（ユーザーが操作できるカテゴリは0件）は、
// オープンにする理由にはならないため除外する。
function _hasEnabledApiOpts(wid, evName, ext = false) {
    const code = getEventField(wid, evName, "js");
    const enabled = _ensureApiOptInitialized(wid, evName, code);
    const locked = isEventCategoryLocked(evName);
    const extKeys = new Set(_PROMPT_DEF.VJA_FRONT_API_EXTENSION_KEYS || []);
    const meaningful = (enabled || []).filter(key => !key.startsWith("-") && !(key === "event" && locked) && extKeys.has(key) === ext);
    return meaningful.length > 0;
}

// DOM要素ID等に使うため、wid/evNameを安全な文字列に変換する共通ヘルパー
function _sanitizeIdPart(s) {
    return String(s).replace(/[^a-zA-Z0-9_-]/g, "_");
}

/* ── 利用テーブル・利用帳票（ON/OFF、YAML本文が唯一の情報源） ──
   保存先: getProjectData().tableOptOverrides["wid_evName"] = ["horse_info", ...]（帳票は reportOptOverrides）
   YAML本文の「利用テーブル:」「利用帳票:」ブロックが正で、この保存先は本文から読み取った写し
   （エディタを開く時・AI生成のプロンプトを組む時・トグル操作の時に、本文から読み直す）。
   トグル操作は、本文のブロックのうち該当の名前の1行だけを足し引きする（手書きのコメントや他の項目、1行形式は壊さない）。
   保存時に本文を作り直さない（2026-12-19: 保存のたびにブロックを作り直していたため、手書きの内容・コメント・
   AIが書いた利用テーブルが消えていた。判断材料は .claudeWork/yaml-save-loss-check.ts）。 */
function _getTableOptState(wid, evName) {
    return (getProjectData().tableOptOverrides || {})[wid + "_" + evName];
}
function _setTableOptState(wid, evName, arr) {
    if (!getProjectData().tableOptOverrides) getProjectData().tableOptOverrides = {};
    getProjectData().tableOptOverrides[wid + "_" + evName] = arr;
}
// 「label:」ブロックの範囲を探す。見出しは先頭から数えて最初の1つ（#でコメントアウトされた見出しは対象外）。
// 戻り値: {head, items:[{idx,name}], last}。head=見出しの行番号、last=見出しの行・項目行のうち最後の行番号、
// inline=見出しと同じ行に書かれた値（"[a, b]" 形式など。無ければ""）。見出しが無ければnull。
// 項目は「- 名前」の行（名前の後ろの # 以降はコメント）。ブロックの途中のコメント行は読み飛ばし、それ以外の行で終わる
function _findYamlBlock(lines, label) {
    const headerRe = new RegExp("^[ \\t]*" + label + "[ \\t]*:(.*)$");
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(headerRe);
        if (!m) continue;
        const items = [];
        let last = i;
        for (let j = i + 1; j < lines.length; j++) {
            if (/^[ \t]*-/.test(lines[j])) {
                const name = lines[j].replace(/^[ \t]*-[ \t]*/, "").replace(/#.*$/, "").trim();
                items.push({ idx: j, name });
                last = j;
            } else if (!/^[ \t]*#/.test(lines[j])) {
                break;
            }
        }
        return { head: i, items, last, inline: m[1].replace(/#.*$/, "").trim() };
    }
    return null;
}
// 1行形式（"[a, b]" または "a, b"）の値を名前の配列にする
function _splitInlineNames(inline) {
    return inline.replace(/^\[/, "").replace(/\]$/, "").split(",").map((s) => s.trim()).filter(Boolean);
}
// YAML本文中の「label:」ブロックに書かれた名前の配列を返す（ブロックが無ければ空）
function _readNamesFromYamlBlock(yamlText, label) {
    const blk = _findYamlBlock(String(yamlText || "").split(/\r?\n/), label);
    if (!blk) return [];
    if (blk.inline) return _splitInlineNames(blk.inline);
    return blk.items.map((it) => it.name).filter(Boolean);
}
// YAML本文の「label:」ブロックへ名前を1つ足す／消した本文を返す。該当の1行（1行形式なら値の1つ）だけを触り、
// 他の行は変えない。足す時にブロックが無ければ新しく作る（挿入位置: 1行目がコメント行なら2行目、それ以外は1行目）
function _toggleNameInYamlBlock(yamlText, label, name, on) {
    const lines = String(yamlText || "").split("\n");
    const blk = _findYamlBlock(lines, label);
    if (on) {
        if (!blk) {
            lines.splice((lines[0] || "").trim().startsWith("#") ? 1 : 0, 0, label + ":", "  - " + name);
        } else if (blk.inline) {
            const names = _splitInlineNames(blk.inline);
            if (!names.includes(name)) lines[blk.head] = label + ": [" + names.concat(name).join(", ") + "]";
        } else if (!blk.items.some((it) => it.name === name)) {
            const indent = blk.items.length > 0 ? lines[blk.items[0].idx].match(/^[ \t]*/)[0] : "  ";
            const lastItem = blk.items.length > 0 ? blk.items[blk.items.length - 1].idx : blk.head;
            lines.splice(lastItem + 1, 0, indent + "- " + name);
        }
        return lines.join("\n");
    }
    if (!blk) return lines.join("\n");
    if (blk.inline) {
        const rest = _splitInlineNames(blk.inline).filter((n) => n !== name);
        if (rest.length === 0) lines.splice(blk.head, 1);
        else lines[blk.head] = label + ": [" + rest.join(", ") + "]";
        return lines.join("\n");
    }
    const remove = blk.items.filter((it) => it.name === name).map((it) => it.idx);
    // 項目がすべて消える時は、見出しの行も消す（空の「label:」を残さない）
    const removeHead = blk.items.length > 0 && remove.length === blk.items.length;
    if (removeHead) remove.push(blk.head);
    remove.sort((a, b) => b - a).forEach((idx) => lines.splice(idx, 1));
    return lines.join("\n");
}
// 本文から名前の一覧を読み直して保存先へ写し、その一覧を返す。yamlTextが文字列で無ければ保存済みの写しをそのまま返す
function ensureTableOptInitialized(wid, evName, yamlText) {
    if (typeof yamlText === "string") _setTableOptState(wid, evName, _readNamesFromYamlBlock(yamlText, "利用テーブル"));
    return _getTableOptState(wid, evName) || [];
}
// トグル操作（onPickCodeから呼ばれる）。エディタ本文の「利用テーブル:」ブロックの該当1行を足し引きし、保存先へ写す。
function yamlSetTableOpt(wid, evName, tableName, value) {
    const ta = $("yaml-ta");
    if (!ta) return;
    const updated = _toggleNameInYamlBlock(ta.value, "利用テーブル", tableName, value === "ON");
    if (updated !== ta.value) {
        ta.value = updated;
        yamlHlUpdate();
        editorUpdateGutter("yaml-ta", "yaml-gutter");
    }
    _setTableOptState(wid, evName, _readNamesFromYamlBlock(updated, "利用テーブル"));
}

/* ── 利用帳票（イベント単位のON/OFF。「利用テーブル」と同じ作り） ──
   保存先: getProjectData().reportOptOverrides["wid_evName"] = ["請求書", ...]
   ONの帳票は、YAML本文の「利用帳票:」ブロックへ書き込まれ、AIへ帳票の定義（名前・説明・差し込み・表と列）が渡される。 */
function _getReportOptState(wid, evName) {
    return (getProjectData().reportOptOverrides || {})[wid + "_" + evName];
}
function _setReportOptState(wid, evName, arr) {
    if (!getProjectData().reportOptOverrides) getProjectData().reportOptOverrides = {};
    getProjectData().reportOptOverrides[wid + "_" + evName] = arr;
}
// 本文から帳票名の一覧を読み直して保存先へ写し、その一覧を返す（ensureTableOptInitializedと同じ）
function ensureReportOptInitialized(wid, evName, yamlText) {
    if (typeof yamlText === "string") _setReportOptState(wid, evName, _readNamesFromYamlBlock(yamlText, "利用帳票"));
    return _getReportOptState(wid, evName) || [];
}
function yamlSetReportOpt(wid, evName, reportName, value) {
    const ta = $("yaml-ta");
    if (!ta) return;
    const updated = _toggleNameInYamlBlock(ta.value, "利用帳票", reportName, value === "ON");
    if (updated !== ta.value) {
        ta.value = updated;
        yamlHlUpdate();
        editorUpdateGutter("yaml-ta", "yaml-gutter");
    }
    _setReportOptState(wid, evName, _readNamesFromYamlBlock(updated, "利用帳票"));
}

// AIが作り直したYAMLに、作る前にONだった利用テーブル・利用帳票の行が無ければ補って返す（他の行は変えない）。
// 7Bはこの行をよく書き忘れる。本文が正なので、抜けたままだとOFF扱いになり、JS生成へ定義が渡らずDBを使わないコードになる
function keepEnabledNamesInYaml(yamlText, tableNames, reportNames) {
    let result = yamlText;
    reportNames.forEach((n) => { result = _toggleNameInYamlBlock(result, "利用帳票", n, true); });
    tableNames.forEach((n) => { result = _toggleNameInYamlBlock(result, "利用テーブル", n, true); });
    return result;
}

// AIが作ったYAMLの手順「分類 を「B」に UPDATE する」のようにテーブル名の無い更新へ、「○○ テーブルの該当レコードの」を補って返す。
// テーブル名が無いと、7BはJSで一覧の表示だけを書き換えたり、テーブルの全件を読んだりする（2026-12-27）。
// 補うのは、その行にテーブルの話が無く、補う名前が1つに決まる時だけ。利用テーブルが2つ以上なら、更新する列（「分類」）を
// 持つものが1つだけの時（2026-12-28）。tables=テーブル定義の一覧（省略時は、利用テーブルが1つの時だけ補う）
function addTableNameToUpdateSteps(yamlText, tables) {
    const names = _readNamesFromYamlBlock(yamlText, "利用テーブル");
    const i = yamlText.search(/^アクション[ \t]*:/m);
    if (names.length === 0 || i < 0) return yamlText;
    const tableOf = (step) => {
        if (names.length === 1) return names[0];
        const col = step.split("を")[0].replace(/[「」"'\s]/g, "");
        const hit = (tables || []).filter((t) => names.includes(t.name) && (t.columns || []).some((c) => c.name === col || c.labelJa === col));
        return hit.length === 1 ? hit[0].name : "";
    };
    return yamlText.slice(0, i) + yamlText.slice(i).replace(/^([ \t]*- (?:[^:\n]*の場合:[ \t]*)?)([^:\n]+を[^:\n]+に[ \t]*UPDATE[ \t]*する)/gm,
        (m, head, step) => {
            const name = step.includes("テーブル") || names.some((n) => step.includes(n)) ? "" : tableOf(step);
            return name ? head + name + " テーブルの該当レコードの " + step : m;
        });
}

// 依頼文に「同じidの」「idが同じ」とあるのに、AIが作ったYAMLが「得意先テーブルの該当レコード」としか書いていない時、
// 「得意先テーブルの id が同じレコード」へ直して返す。何で突き合わせるかが消えると、7BはJSで row.customerId のような
// 一覧に無い列を作り出し、1件も更新されない（2026-12-28）。
// 依頼文に書いてある時だけ直す（書いていない突き合わせ方を決めると、別のデータを更新・削除しかねないため）。
// gridColumns=画面の表の列名。直すのは、突き合わせる列が1つに決まり、表とその手順のテーブルの両方にある時だけ
function addMatchKeyToSteps(yamlText, inputText, tables, gridColumns) {
    const used = _readNamesFromYamlBlock(yamlText, "利用テーブル");
    const defs = (tables || []).filter((t) => used.includes(t.name));
    const i = yamlText.search(/^アクション[ \t]*:/m);
    if (i < 0 || !/の全行データを取得/.test(yamlText.slice(i))) return yamlText;
    const hasCol = (t, k) => (t.columns || []).some((c) => c.name === k || c.labelJa === k);
    // 列名の一覧（長い順）と、依頼文の中の列名1つに当たる正規表現
    const all = [...new Set([...defs.flatMap((t) => (t.columns || []).flatMap((c) => [c.name, c.labelJa])), ...(gridColumns || [])].filter(Boolean))].sort((a, b) => b.length - a.length);
    if (all.length === 0) return yamlText;
    const col = "[「\"']?(?<![A-Za-z0-9_])(" + all.map(escapeRegExp).join("|") + ")(?![A-Za-z0-9_])[」\"']?";
    const find = (re) => [...String(inputText || "").matchAll(new RegExp(re, "g"))].map((m) => m.slice(1).filter(Boolean));
    // 列名が違う突き合わせ（「一覧のcustomer_idと同じid」「customer_idと、得意先テーブルのidが同じ」「idが一覧のcustomer_idと同じ」）。
    // これを先に見る。見ないと「同じid」だけを拾い、一覧のidで別のレコードを更新・削除させる手順になる
    const near = "[、,]?\\s*(?:[^、。\\n]{0,12}の\\s*)?";
    const pairs = [...find(col + "\\s*と" + near + "同じ\\s*" + col), ...find(col + "\\s*と" + near + col + "\\s*[がの]\\s*(?:同じ|一致)"), ...find(col + "\\s*[がは]" + near + col + "\\s*と\\s*(?:同じ|一致)")].filter(([a, b]) => a !== b);
    const keys = [...new Set(find("同じ\\s*" + col + "|" + col + "\\s*[がの]\\s*(?:同じ|一致)").flat())];
    if (pairs.length === 0 && keys.length !== 1) return yamlText;
    // 「○○と同じid」の○○が、一覧・テーブル・行のことでなければ、知らない列との比較かもしれないので触らない
    if (pairs.length === 0 && find("(?<!一覧|表|行|グリッド|テーブル|データ|レコード)([」\"']?\\s*と" + near + "(?:同じ\\s*" + col + "|" + col + "\\s*[がの]\\s*(?:同じ|一致)))").length > 0) return yamlText;
    // 画面の表の列名（gridColumns）に当たる名前。列名と日本語名のどちらで書いてあってもよい
    const gridHas = (k) => (gridColumns || []).some((g) => g === k || defs.some((t) => (t.columns || []).some((c) => (c.name === k || c.labelJa === k) && (c.name === g || c.labelJa === g))));
    return yamlText.slice(0, i) + yamlText.slice(i).replace(/^.*テーブルの\s*該当レコード.*$/gm, (line) => {
        const own = defs.filter((t) => line.includes(t.name) || (t.description && line.includes(t.description)));
        const has = (k) => (own.length ? own : defs).every((t) => hasCol(t, k));
        // [テーブル側の列, 一覧側の列] の組。1つに決まる時だけ直す
        const cand = pairs.length ? [...new Set(pairs.flatMap(([a, b]) => [[a, b], [b, a]]).filter(([t, g]) => has(t) && gridHas(g)).map((p) => p.join("\n")))].map((p) => p.split("\n"))
            : has(keys[0]) && gridHas(keys[0]) ? [[keys[0], keys[0]]] : [];
        if (cand.length !== 1) return line;
        const [t, g] = cand[0];
        return line.replace(/テーブルの\s*該当レコード/g, "テーブルの " + t + " が" + (t === g ? "" : "一覧の " + g + " と") + "同じレコード");
    });
}

/* ── 検証（バリデーション定義、単一選択・YAMLには書かない） ──
   保存先: getProjectData().validationOverrides["wid_evName"] = "定義名"（未選択は""） */
function getValidationOverride(wid, evName) {
    return (getProjectData().validationOverrides || {})[wid + "_" + evName] || "";
}
function _setValidationOverride(wid, evName, name) {
    if (!getProjectData().validationOverrides) getProjectData().validationOverrides = {};
    getProjectData().validationOverrides[wid + "_" + evName] = name || "";
}
function yamlSetValidationOpt(wid, evName, value) {
    _setValidationOverride(wid, evName, value === "（なし）" ? "" : value);
}

/* ── 自動モック検証（AI生成直後の自動検証）のイベント単位ON/OFF ──
   保存先: getProjectData().mockCheckOverrides["wid_evName"] = "on"|"off"
   （未設定はグローバル設定＝aiConfig.mockCheckEnabled に従う）。
   「🧪 モック実行」ボタンによる手動実行には適用しない（常に実行可能）。 */
function _getMockCheckOverride(wid, evName) {
    return (getProjectData().mockCheckOverrides || {})[wid + "_" + evName] || "既定";
}
function _setMockCheckOverride(wid, evName, value) {
    if (!getProjectData().mockCheckOverrides) getProjectData().mockCheckOverrides = {};
    const key = wid + "_" + evName;
    if (value === "既定") {
        delete getProjectData().mockCheckOverrides[key];
    } else {
        getProjectData().mockCheckOverrides[key] = value === "ON" ? "on" : "off";
    }
}
function yamlSetMockCheckOpt(wid, evName, value) {
    _setMockCheckOverride(wid, evName, value);
    window.vja?.log?.debug?.("[自動モック検証] wid=" + wid + " evName=" + evName + " → " + value);
}
// AI生成直後の自動検証で、モック実行を行うべきか判定する。
// イベント単位の設定があればそれを優先し、無ければグローバル設定に従う。
function isAutoMockCheckEnabled(wid, evName) {
    const ov = (getProjectData().mockCheckOverrides || {})[wid + "_" + evName];
    if (ov === "on") return true;
    if (ov === "off") return false;
    return getProjectData().aiConfig.mockCheckEnabled !== false;
}
// ── 右パネル: 自動モック検証セクション ──
function _rpBuildMockCheckSection(wid, evName) {
    if (!wid || !evName) return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>-</div>";
    const cur = _getMockCheckOverride(wid, evName);
    const selId = "mockchk-" + _sanitizeIdPart(wid) + "-" + _sanitizeIdPart(evName);
    const onPickCode = "yamlSetMockCheckOpt('" + wid + "','" + evName + "',{value})";
    return render("ye-tpl-mockcheck-section", { sel: makePvSel(selId, ["既定", "ON", "OFF"], cur, onPickCode) });
}


// ── 右パネル: 学習履歴（プロジェクト単位、たたき台版） ──
function _rpBuildLearnedFixesSection(wid, evName) {
    if (!wid || !evName) return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>-</div>";
    const list = getLearnedFixes(wid, evName);
    if (list.length === 0) {
        return "<div style='padding:8px 10px;font-size:11px;color:var(--text3)'>学習履歴なし（「もう一度AIに修正を依頼」が成功すると自動的に記録されます）</div>";
    }
    return "<div>" + list.map(e => render("ye-tpl-learned-row", {
        summary: e.mistakeSummary,
        disabled: e.pinned ? "disabled" : "",
        pinLabel: e.pinned ? "👍 固定済み" : "👍 役に立った",
        attrPin: evtAttr("onmousedown", "yamlPinLearnedFix('" + wid + "','" + evName + "','" + e.id + "');this.textContent='👍 固定済み';this.disabled=true;"),
        attrDel: evtAttr("onmousedown", "yamlDeleteLearnedFix('" + wid + "','" + evName + "','" + e.id + "');this.closest('.rp-learned-row').remove();"),
    })).join("") + "</div>";
}

// ── 右パネル: 利用API（任意カテゴリ）セクション ──
// フロントエンドイベントのみ表示。バックエンド（isAppEvent）では表示しない。
// ext=false: 「利用API」（vja本体のAPI）、ext=true: 「拡張API」（クラウド設定のサービス用）
function _rpBuildApiOptSection(wid, evName, ext = false, curYaml = "") {
    const code = getEventField(wid, evName, "js");
    const enabledArr = _ensureApiOptInitialized(wid, evName, code);
    const sp = window.API_AUTO.splitApiOptState(enabledArr);
    const locked = isEventCategoryLocked(evName);
    const labels = _PROMPT_DEF.VJA_FRONT_API_OPTIONAL_LABELS || {};
    const extKeys = new Set(_PROMPT_DEF.VJA_FRONT_API_EXTENSION_KEYS || []);
    // 「自動」の行に添える見込み（生成時と同じ判定。YAML本文＋追加指示）。パネル組み立て時とプルダウン変更時だけ更新する
    const autoEnabled = new Set(resolveApiOptEnabledList(wid, evName, String(curYaml || "") + "\n" + String($("ai-prompt-in")?.value || "")));
    const rows = Object.keys(labels).filter(k => extKeys.has(k) === ext).filter(_isCloudApiCategoryAvailable).map(key => {
        // 「event」カテゴリは、ロック対象イベント（KeyDown/KeyUp/RowClick/HeaderClick/CellChange）
        // では常時有効固定とし、ON/OFF切り替え自体を出さない（vja.dbの注記と同じ扱い）。
        if (key === "event" && locked) {
            return render("ye-tpl-apiopt-locked", { label: labels[key] });
        }
        const selId = "apiopt-" + String(wid).replace(/[^a-zA-Z0-9_-]/g, "_") + "-" + String(evName).replace(/[^a-zA-Z0-9_-]/g, "_") + "-" + key;
        const curVal = sp.on.has(key) ? "ON" : sp.off.has(key) ? "OFF" : "自動";
        const onPickCode = "yamlSetApiOpt('" + wid + "','" + evName + "','" + key + "',{value})";
        return render("ye-tpl-apiopt-row", {
            sel: makePvSel(selId, ["自動", "ON", "OFF"], curVal, onPickCode),
            label: labels[key],
            hintId: _apiOptHintId(wid, evName, key),
            hint: curVal === "自動" ? (autoEnabled.has(key) ? "→ ON見込み" : "→ OFF見込み") : "",
        });
    }).join("");
    // vja.dbの注記は「利用API」側だけに出す
    const dbNote = ext ? "" : render("ye-tpl-apiopt-dbnote", {});
    return "<div>" + rows + dbNote + "</div>";
}

// 「拡張API」セクションに出す行があるか（クラウド設定に登録・有効なサービスが1つも無ければセクションごと出さない）
function _rpHasExtApiRows() {
    return (_PROMPT_DEF.VJA_FRONT_API_EXTENSION_KEYS || []).some(_isCloudApiCategoryAvailable);
}

function yamlBuildRightPanel(showWidgets = true, wid = null, evName = null, isAppEvent = false, curYaml = "") {
    return [
        (!isAppEvent && wid && evName) ? yamlRpSection("🔌 利用API（任意）", _rpBuildApiOptSection(wid, evName, false, curYaml), _hasEnabledApiOpts(wid, evName, false)) : "",
        (!isAppEvent && wid && evName && _rpHasExtApiRows()) ? yamlRpSection("🧩 拡張API（任意）", _rpBuildApiOptSection(wid, evName, true, curYaml), _hasEnabledApiOpts(wid, evName, true)) : "",
        (!isAppEvent && wid && evName) ? yamlRpSection("🧪 自動モック検証", _rpBuildMockCheckSection(wid, evName), false) : "",
        (wid && evName) ? yamlRpSection("🧠 学習履歴", _rpBuildLearnedFixesSection(wid, evName), false) : "",
        yamlRpSection("📌 定数", _rpBuildConstSection(), false),
        !isAppEvent ? _rpBuildImageEntry() : "",
        yamlRpSection("📋 画面一覧", _rpBuildFormSection(), false),
        showWidgets ? yamlRpSection("🔲 現在フォームのウィジェット", _rpBuildWidgetSection(), true) : "",
        yamlRpSection("✅ 検証", _rpBuildValidationSection(wid, evName), true),
        yamlRpSection("🗄 テーブル一覧", _rpBuildTableSection(wid, evName, curYaml), true),
        // 帳票はフロントのイベントだけ（アプリイベントでは vja.report を使えない）
        (!isAppEvent && wid && evName) ? yamlRpSection("📄 帳票一覧", _rpBuildReportSection(wid, evName, curYaml), true) : "",
    ].join("");
}

// フォームデザインエディタ（AIでフォーム設計）専用の右パネル。
// 「定数」「テーブル一覧」に加え、AI画面デザイン生成YAML特有の
// 「ウィジェット種別」セクションを表示する。
function yamlBuildFormDesignRightPanel() {
    return [
        yamlRpSection("📌 定数", _rpBuildConstSection(), true),
        yamlRpSection("🗄 テーブル一覧", _rpBuildTableSection(), true),
        yamlRpSection("🧩 ウィジェット種別", _rpBuildWidgetTagSection(), true),
    ].join("");
}

// アコーディオンセクションHTML
function yamlRpSection(title, body, open = true) {
    return render("ye-tpl-rpanel-section", {
        open: open ? "open" : "",
        title,
        arrow: open ? "▼" : "▶",
        body,
    });
}

// アコーディオン開閉
function yamlToggleRpSection(hdr) {
    hdr.classList.toggle("open");
    const body = hdr.nextElementSibling;
    if (body) body.classList.toggle("open");
    const arrow = hdr.querySelector(".rp-arrow");
    if (arrow) arrow.textContent = hdr.classList.contains("open") ? "▼" : "▶";
}

// テーブルカラム展開
function yamlToggleTblCols(btn) {
    const cols = btn.parentElement?.nextElementSibling;
    if (!cols) return;
    const open = cols.classList.toggle("open");
    btn.textContent = open ? "▼" : "▶";
}

// 右パネルのイベントデリゲーション登録
function yamlInitRpanelEvents() {
    const rp = $("yaml-rpanel");
    if (!rp) return;
    // 既存ハンドラを削除してから再登録（多重登録防止）
    if (rp._rpHandler) rp.removeEventListener("click", rp._rpHandler);

    const handler = function (e) {
        // ① アコーディオンヘッダー（最優先）
        const hdr = e.target.closest(".yaml-rpanel-hdr");
        if (hdr) {
            // data-action付きは開閉せず、自身のonmousedownで動く見出し（画像）
            if (e.type === "click" && !hdr.dataset.action) yamlToggleRpSection(hdr);
            return;
        }
        if (e.type !== "click") return;

        // ② 挿入系（最後に判定）
        // 【注記】テーブルカラム展開ボタン（.rp-tbl-expand）は、以前ここでも
        // 判定していたが、ボタン自身がonmousedownで直接yamlToggleTblCols()を
        // 呼んでいるため二重発火（開いた直後に閉じてしまう不具合）していた。
        // ボタン自身のonmousedownハンドラのみに一本化し、ここでの判定は削除済み。
        const insEl = e.target.closest(".rp-insert");
        if (insEl && insEl.dataset.insert !== undefined) {
            e.stopPropagation();
            yamlInsert(insEl.dataset.insert);
            return;
        }
    };
    rp._rpHandler = handler;
    rp.addEventListener("click", handler);
}

// ドラッグリサイズ初期化
function yamlInitResize() {
    const handle = $("yaml-rhandle");
    const rPanel = $("yaml-rpanel");
    const layout = $("yaml-layout");
    if (!handle || !rPanel || !layout) return;
    let startX = 0, startW = 0;
    handle.addEventListener("mousedown", function (e) {
        startX = e.clientX;
        startW = rPanel.offsetWidth;
        handle.classList.add("dragging");
        function onMove(e) {
            const diff = startX - e.clientX;
            const newW = Math.max(140, Math.min(500, startW + diff));
            rPanel.style.width = newW + "px";
        }
        function onUp() {
            handle.classList.remove("dragging");
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
        }
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
        e.preventDefault();
    });
}

// YAMLエリアにテキストを挿入
// 通常のYAML/JSエディタ（yaml-ta / js-ta）に加えて、tabConfig構成のエディタ
// （フォームデザインエディタ ta-fd 等）のアクティブなペインにも対応する汎用実装。
// アクティブなペイン（.yaml-pane.active）内のテキストエリアを探して挿入する。
function yamlInsert(text) {
    const activePane = document.querySelector(".yaml-pane.active");
    const ta = activePane ? activePane.querySelector("textarea.yaml") : null;
    if (!ta) return;
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    ta.selectionStart = ta.selectionEnd = s + text.length;
    ta.focus();
    if (ta.id === "yaml-ta") yamlHlUpdate();
    else if (ta.id === "js-ta") jsHlUpdate();
    else if (ta.id.startsWith("ta-")) hlUpdate(ta.id, "hl-" + ta.id.slice(3), yamlTokenize);
}

// AI生成コアロジック（buildGenPromptContext/yamlAiGenerate/textToYamlGenerate等）は
// 2026-09-21にvja-ai-gen-core.jsへ切り出した。

// 画面デザインAI生成の中核（buildFormLayoutPickerHtml〜formDesignTextToYamlGenerate）は
// 2026-09-21にvja-form-design-ai.jsへ切り出した。

// AI接続設定モーダル一式（_initAiPresets含む）は
// 2026-09-21にvja-ai-config.jsへ切り出した（重複定義だった旧版はここで削除済み）。

// エディタ共通キーハンドラ・入力補完・対応括弧ハイライト（editorKeyHandler等）は
// 2026-09-21にvja-editor-completion.jsへ切り出した。


// 通常構成（✨ YAMLドラフト + 📋 YAML + 📜 JavaScript）
function buildYamlEditorHTML(cur, curJs, showWidgets = true, headerHTML = "", extraTabsHTML = "", tabConfig = null, isAppEvent = false, wid = null, evName = null, aux = {}) {
    const aiEnabled = getProjectData().aiConfig.enabled;

    // カスタムタブ構成
    if (tabConfig) {
        const tabs = tabConfig.tabs || [];
        const tabBar = tabs.map((t, idx) => render("ye-tpl-custom-tab-item", {
            active: idx === 0 ? "active" : "",
            id: t.id,
            attr: evtAttr("onmousedown", `yamlTabSwitch("${t.id}")`),
            label: t.label,
        })).join("");
        const panes = tabs.map((t, idx) => {
            const isDoc = t.type === "doc";
            const isJs = t.type === "js";
            const isLayout = t.type === "layout";
            if (isLayout) {
                // レイアウトイメージ選択タブ: エディタ(ガター/テキストエリア)ではなく、
                // 箱型ダイアグラムのカード一覧を表示する専用ペイン。
                return render("ye-tpl-custom-pane-layout", {
                    active: idx === 0 ? "active" : "",
                    id: t.id,
                    picker: buildFormLayoutPickerHtml(),
                });
            }
            const hlWrap = isJs ? "js-hl-wrap" : "yaml-hl-wrap";
            const hlBg = isJs ? "js-hl-bg" : "yaml-hl-bg";
            const styleAttr = isDoc
                ? `style='color:var(--text) !important;background:transparent;caret-color:var(--text);width:100%;height:100%;display:block;box-sizing:border-box;resize:none'`
                : `style='height:100%;min-height:300px'`;
            const attrPh = t.ph ? ` placeholder='${esc(t.ph)}'` : "";

            const mainInner = isDoc
                ? render("ye-tpl-custom-main-doc", {
                    id: t.id, styleAttr,
                    attrInput: evtAttr("oninput", `editorUpdateGutter("ta-${t.id}","gutter-${t.id}")`),
                    attrScroll: evtAttr("onscroll", `editorSyncGutter("ta-${t.id}","gutter-${t.id}")`),
                    attrPh, val: t.val || "",
                })
                : render("ye-tpl-custom-main-code", {
                    id: t.id, styleAttr, hlWrap, hlBg,
                    attrInput: evtAttr("oninput", `editorHlUpdate("ta-${t.id}")`),
                    attrScroll: evtAttr("onscroll", `hlSync("ta-${t.id}","hl-${t.id}");editorSyncGutter("ta-${t.id}","gutter-${t.id}")`),
                    attrPh, val: t.val || "",
                });

            return render("ye-tpl-custom-pane-editor", {
                active: idx === 0 ? "active" : "",
                id: t.id,
                mainInner,
            });
        }).join("");
        const aiBar = render("ye-tpl-ai-bar-wrap", { inner: tabConfig.aiBar || "" });
        const saveBtn = tabConfig.saveAction
            ? render("ye-tpl-save-btn", { attr: evtAttr("onmousedown", tabConfig.saveAction) })
            : "";
        const rightPanelHtml = tabConfig.rightPanel === "formDesign"
            ? render("ye-tpl-formdesign-right", { panel: yamlBuildFormDesignRightPanel() })
            : render("ye-tpl-no-right", {});
        return render("ye-tpl-custom-body", {
            headerHTML,
            tabBar,
            panes,
            aiBar,
            rightPanelHtml,
            footBtns: mfootHTML([{ label: "キャンセル", action: "closeModal()" }]),
            saveBtn,
        });
    }

    const tabBar = render("ye-tpl-default-tabbar", {
        attrYaml: evtAttr("onmousedown", "yamlTabSwitch(\"yaml\")"),
        attrPrompt: evtAttr("onmousedown", "yamlTabSwitch(\"prompt\")"),
        attrJs: evtAttr("onmousedown", "yamlTabSwitch(\"js\");jsHlUpdate();"),
        attrExplain: evtAttr("onmousedown", "yamlTabSwitch(\"explain\");editorUpdateGutter(\"explain-ta\",\"explain-gutter\");explainStaleRefresh()"),
        attrApiRef: evtAttr("onmousedown", "openApiRef(" + isAppEvent + ")"),
        attrMockCheck: evtAttr("onmousedown", "pvCall(\"yamlMockCheck\")"),
        attrMockEdit: evtAttr("onmousedown", "pvCall(\"yamlMockEdit\")"),
        attrSnapshotRecord: evtAttr("onmousedown", "pvCall(\"yamlRecordSnapshot\")"),
        attrSnapshotHistory: evtAttr("onmousedown", "pvCall(\"yamlSnapshotHistory\")"),
    });
    const paneYaml = render("ye-tpl-default-pane-yaml", {
        cur,
        attrInput: evtAttr("oninput", "yamlHlUpdate();editorUpdateGutter(\"yaml-ta\",\"yaml-gutter\")"),
        attrScroll: evtAttr("onscroll", "yamlHlSync();editorSyncGutter(\"yaml-ta\",\"yaml-gutter\")"),
    });
    const panePrompt = render("ye-tpl-default-pane-prompt", {
        curDoc: aux.doc || "",
        attrInput: evtAttr("oninput", "editorUpdateGutter(\"prompt-ta\",\"prompt-gutter\")"),
        attrScroll: evtAttr("onscroll", "editorSyncGutter(\"prompt-ta\",\"prompt-gutter\")"),
    });
    const paneJs = render("ye-tpl-default-pane-js", {
        curJs,
        attrInput: evtAttr("oninput", "jsHlUpdate();editorUpdateGutter(\"js-ta\",\"js-gutter\")"),
        attrScroll: evtAttr("onscroll", "jsHlSync();editorSyncGutter(\"js-ta\",\"js-gutter\")"),
    });
    const paneExplain = render("ye-tpl-default-pane-explain", {
        curExplain: aux.explain || "",
        explainHash: aux.explainHash || "",
        attrInput: evtAttr("oninput", "editorUpdateGutter(\"explain-ta\",\"explain-gutter\");explainStaleRefresh()"),
        attrScroll: evtAttr("onscroll", "editorSyncGutter(\"explain-ta\",\"explain-gutter\")"),
    });
    const aiBar = render("ye-tpl-default-ai-bar", {
        attrGenYaml: evtAttr("onmousedown", "pvCall(\"yamlTextToYaml\")"),
        attrJsToYaml: evtAttr("onmousedown", "pvCall(\"yamlJsToYaml\")"),
        attrExplain: evtAttr("onmousedown", "pvCall(\"yamlExplain\")"),
        attrGenRandom: evtAttr("onmousedown", "pvCall(\"yamlAiGenRandom\")"),
        attrGen: evtAttr("onmousedown", "pvCall(\"yamlAiGen\")"),
        genLabel: aiEnabled ? "🤖 JSコード生成" : "🤖 JSコード生成（設定要）",
        attrSearchEnter: evtAttr("onkeydown", "if(event.key===\"Enter\"){event.preventDefault();editorSearch();}"),
        attrSearchInput: evtAttr("oninput", "getEditorContext().searchLast={taId:null,word:\"\",pos:0}"),
        attrSearchClear: evtAttr("onmousedown", "event.preventDefault();$(\"editor-search-in\").value=\"\";$(\"editor-replace-in\").value=\"\";getEditorContext().searchLast={taId:null,word:\"\",pos:0}"),
        attrSearchGo: evtAttr("onmousedown", "event.preventDefault();editorSearch()"),
        attrReplaceEnter: evtAttr("onkeydown", "if(event.key===\"Enter\"){event.preventDefault();editorReplace();}"),
        attrReplace: evtAttr("onmousedown", "event.preventDefault();editorReplace()"),
        attrReplaceAll: evtAttr("onmousedown", "event.preventDefault();editorReplaceAll()"),
    });
    return render("ye-tpl-default-body", {
        headerHTML,
        extraTabs: extraTabsHTML ? render("ye-tpl-ev-tabs-wrap", { inner: extraTabsHTML }) : "",
        tabBar, paneYaml, panePrompt, paneJs, paneExplain, aiBar,
        rightPanel: yamlBuildRightPanel(showWidgets, wid, evName, isAppEvent, cur),
        footBtns: mfootHTML([{ label: "キャンセル", action: "closeModal()" }]),
        attrSave: evtAttr("onmousedown", "pvCall(\"yamlSave\")"),
    });
}

/* ── YAMLエディタ初期化（requestAnimationFrame内の共通処理） ── */
function initYamlEditorModal(cur, curJs, onAfterInit, isAppEvent = false, aux = {}) {
    const curDoc = aux.doc || "";
    getEditorContext().isAppEvent = isAppEvent;
    getEditorContext().completion = { active: false, list: [], sel: 0, wordStart: 0, wordEnd: 0, mode: "api" };
    requestAnimationFrame(() => {
        applyEditorConfig();
        yamlHlUpdate();
        editorUpdateGutter("yaml-ta", "yaml-gutter");
        jsHlUpdate();
        editorUpdateGutter("js-ta", "js-gutter");
        editorUpdateGutter("prompt-ta", "prompt-gutter");
        editorUpdateGutter("explain-ta", "explain-gutter");
        explainStaleRefresh();
        const pta = $("prompt-ta");
        const yta = $("yaml-ta");
        const jta = $("js-ta");
        if (pta) pta.addEventListener("keydown", editorKeyHandler);
        if (yta) yta.addEventListener("keydown", editorKeyHandler);
        if (jta) jta.addEventListener("keydown", editorKeyHandler);
        if (pta) pta.addEventListener("mousedown", editorMouseDownHandler2);
        if (yta) yta.addEventListener("mousedown", editorMouseDownHandler2);
        if (jta) jta.addEventListener("mousedown", editorMouseDownHandler2);
        if (pta) pta.addEventListener("dblclick", editorDblClickHandler);
        if (yta) yta.addEventListener("dblclick", editorDblClickHandler);
        if (jta) jta.addEventListener("dblclick", editorDblClickHandler);
        // JSペインの入力補完（vja API名/ウィジェット名）
        if (jta) jta.addEventListener("input", editorCompletionOnInput);
        if (jta) jta.addEventListener("blur", closeCompletionPopup);
        // 対応括弧のハイライト（入力だけでなく、クリック・カーソル移動キーでも再計算する）
        if (yta) yta.addEventListener("input", () => updateBracketMatch("yaml-ta"));
        if (yta) yta.addEventListener("keyup", () => updateBracketMatch("yaml-ta"));
        if (yta) yta.addEventListener("mouseup", () => updateBracketMatch("yaml-ta"));
        if (yta) yta.addEventListener("blur", clearBracketMatch);
        if (jta) jta.addEventListener("input", () => updateBracketMatch("js-ta"));
        if (jta) jta.addEventListener("keyup", () => updateBracketMatch("js-ta"));
        if (jta) jta.addEventListener("mouseup", () => updateBracketMatch("js-ta"));
        if (jta) jta.addEventListener("blur", clearBracketMatch);
        clearBracketMatch();
        editorUndoInit("prompt-ta", getEditorContext().pu, curDoc);
        editorUndoInit("yaml-ta", getEditorContext().yu, cur);
        editorUndoInit("js-ta", getEditorContext().ju, curJs);
        yamlInitResize();
        yamlInitRpanelEvents();
        rAfBind("#tab-yaml", "click", () => yamlTabSwitch("yaml"));
        rAfBind("#tab-js", "click", () => { yamlTabSwitch("js"); jsHlUpdate(); });
        rAfBind("#tab-prompt", "click", () => yamlTabSwitch("prompt"));
        jsHlUpdate();
        // 開いた直後から入力できるよう、最初にアクティブな📋YAMLタブへフォーカスする。
        // requestAnimationFrame直後だとWebViewがまだ描画/レイアウトを完了しておらず
        // focus()が効かないことがあるため、setTimeoutで1ティック遅らせて実行する
        setTimeout(() => yta?.focus(), 0);
        if (onAfterInit) onAfterInit();
    });
}

// 画面デザインAI生成の残り（saveFormDesignDraft〜formDesignAiGenerate）は
// 2026-09-21にvja-form-design-ai.jsへ切り出した。

// エディタ内検索・置換（editorSearch/editorReplace/editorReplaceAll）は
// 2026-09-21にvja-editor-search.jsへ切り出した。

// 学習ノウハウ管理モーダル（openLearnedFixesModal等）は
// 2026-09-21にvja-learned-fixes-ui.jsへ切り出した。

/* ═══════════════════════════════════════════
   window へのエクスポート（他ファイルから参照される関数のみ）
═══════════════════════════════════════════ */
Object.assign(window, {
    parseApiRefNav, openApiRef, openYaml,
    yamlBuildRightPanel, yamlBuildFormDesignRightPanel, yamlRpSection, yamlToggleRpSection, yamlToggleTblCols,
    yamlInitRpanelEvents, yamlInitResize, yamlInsert,
    buildYamlEditorHTML, initYamlEditorModal,
    yamlSetApiOpt,
    yamlSetTableOpt, yamlSetValidationOpt, ensureReportOptInitialized, yamlSetReportOpt,
    yamlSetMockCheckOpt,
    // vja-mock-check.js（検証・モック実行エンジン）から呼び出すため、
    // CLAUDE.mdの規約に従い`_`無しの名前でグローバル展開する。
    getApiOptState, resolveApiOptEnabledList, apiOptCategoryOfApiName,
    isEventCategoryLocked,
    // vja-ai-gen-core.js（AI生成コアロジック）から呼び出すため、
    // CLAUDE.mdの規約に従い`_`無しの名前でグローバル展開する。
    ensureTableOptInitialized, keepEnabledNamesInYaml, addTableNameToUpdateSteps, addMatchKeyToSteps, isAutoMockCheckEnabled, getValidationOverride,
});
