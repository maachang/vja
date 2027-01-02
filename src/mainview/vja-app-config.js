/* ═══════════════════════════════════════════════════════════════
   vja-app-config.js — フォーム定数・アプリイベント・拡張ランタイム・
                       プロジェクト情報・クラウド設定・フォント設定
   ─────────────────────────────────────────────────────────────
   【読み込み順序】8番目（vja-table-validation.js の直後）。
   【依存】vja-defs.js, vja-designer.js, vja-modal.js, vja-yaml-editor.js,
           vja-table-validation.js（renderRowListModal等）
   【提供するもの】
     - openFormConstEditor()（フォーム定数。統合した定数モーダルのフォームタブを開く入口のみ）
     - openAppEvents() / saveAppEvent()（OnStart/OnExit）
     - openProjectInfo()（プロジェクト情報モーダル）
     - openExtRuntime()（拡張ランタイムJS）
     - openCloudInfraConfig() / cloudInfraRow() 系
       （クラウドインフラ設定、5関数に分割済み）
     - openColDefEditor() / openItemsDefEditor()（再掲・項目定義系）
     - openFontConfig()（フォント設定）
   このファイルは vja-defs.js / vja-designer.js / vja-modal.js /
   vja-yaml-editor.js / vja-table-validation.js に依存する。
═══════════════════════════════════════════════════════════════ */

// フォーム定数の編集は、全体の定数と1つのモーダルに統合した（vja-table-validation.js の openConstEditor）。
// ここは「フォームのタブを開いた状態で呼ぶ」入口だけを残す（テスト用の呼び出し一覧 bridge.ts が名前で参照するため）。
function openFormConstEditor() {
    openConstEditor("f");
}


/* ── アプリイベント（OnStart / OnExit） ── */
// APP_EV_TYPES（アプリイベント種類一覧）は init-params.js で window.APP_EV_TYPES として定義済み

function openAppEvents(evKey) {
    evKey = evKey || "onStart";
    APPEVENT_MODAL.curKey = evKey;
    const cur = getEventField("appev", evKey, "yaml") || "# アプリイベント: " + evKey + "\n# YAML形式でAIへの指示を記述します\n";
    // OnStart/OnExitはBun側でTypeScriptとして実行される。共通ホットキー（HotKey:...）は各フォームの画面側で動く
    const isBack = isBackAppEvent("appev", evKey);
    const _tsHint = !isBack
        ? "// アプリ共通ホットキー: どの画面でも動きます（画面側のJavaScript）\n// 画面によってウィジェットが違うため、ウィジェット名の直接操作は避けてください\n\n"
        : evKey === "onStart"
        ? "// ⚠️ このコードはBun側でTypeScriptとして実行されます\n// vja.db.query() / vja.session.get() 等が使用できます\n\n"
        : "// ⚠️ このコードはBun側でTypeScriptとして実行されます（アプリ終了時）\n// vja.db / vja.session 等が使用できます\n\n";
    const curJs = getEventField("appev", evKey, "js") || _tsHint;
    const aux = getEventFieldsView("appev", evKey);
    // 登録済みの共通ホットキーも、onStart/onExitと同じタブに並べる
    const hkKeys = window.vjaEventFields.appEventNames(getProjectData().projectInfo.appEvents)
        .filter(k => window.vjaHotkey.hotkeyOfEventName(k)).sort();
    const evTypes = [...APP_EV_TYPES, ...hkKeys.map(k => ({ key: k, label: "⌨ " + k.slice(window.vjaHotkey.HOTKEY_PREFIX.length) }))];
    const evTabs = evTypes.map(t => render("ac-tpl-appev-tab", {
        active: t.key === evKey ? "active" : "",
        key: t.key,
        label: t.label,
    })).join("");
    pvRegister("yamlSave", saveAppEvent);
    pvRegister("yamlTextToYaml", () => textToYamlGenerate("appev", evKey));
    pvRegister("yamlJsToYaml", () => jsToYamlGenerate("appev", evKey));
    pvRegister("yamlExplain", () => codeExplainGenerate("appev", evKey));
    pvRegister("yamlAiGen", () => yamlAiGenerate("appev", evKey));
    pvRegister("yamlAiGenRandom", () => yamlAiGenerate("appev", evKey, _getBoostedTemperature()));
    pvRegister("yamlMockCheck", () => manualMockCheck(isBack, evKey, undefined, "appev"));
    pvRegister("yamlMockEdit", () => openMockOverrideEditor("appev", evKey));
    pvRegister("yamlRecordSnapshot", () => yamlRecordSnapshot("appev", evKey));
    pvRegister("yamlSnapshotHistory", () => openSnapshotHistoryModal("appev", evKey));
    const appEvHeader = render("ac-tpl-appev-hdr", {
        evTabs,
        hotkeyAddBtn: render("ac-tpl-appev-hk-add", { attrAdd: evtAttr("onmousedown", "openHotkeyAddModal('appev')") }),
        hotkeyDelBtn: isBack ? "" : render("ac-tpl-appev-hk-del", { attrDel: evtAttr("onmousedown", "deleteAppHotkey('" + evKey + "')") }),
        attrClose: evtAttr("onmousedown", "closeModal()"),
    });
    showModal(buildYamlEditorHTML(cur, curJs, false, appEvHeader, "", null, isBack, "appev", evKey, aux));
    initYamlEditorModal(cur, curJs, () => {
        evTypes.forEach(t => {
            const tabEl = $("appev-tab-" + t.key);
            if (tabEl) tabEl.addEventListener("click", () => openAppEvents(t.key));
        });
    }, isBack, aux);
}

// アプリ共通ホットキーの削除（YAML・JS・依頼文・解説をすべて消す）
async function deleteAppHotkey(evName) {
    if (!(await vja.app.showConfirm("アプリ共通ホットキー「" + evName + "」を削除してよろしいですか？"))) return;
    deleteEventFields("appev", evName);
    purgeOverridesForKey("appev", evName);
    pushUndo();
    openAppEvents("onStart");
}

async function saveAppEvent() {
    saveEventFieldsFromEditor("appev", APPEVENT_MODAL.curKey, await formatJsCode($("js-ta")?.value || ""));
    closeModal();
    pushUndo();
    showToast("アプリイベントを保存しました");
}

// プロジェクト情報を保存した後に続ける処理（実行の時に名前が空だった場合）。メニューから開いた時は、前の分が残らないよう空にする
let _piOnSaved = null;
function openProjectInfo(onSaved) {
    _piOnSaved = typeof onSaved === "function" ? onSaved : null;
    showModal(
        mhdrHTML("📁 プロジェクト情報") +
        render("ac-tpl-project-info", {
            name: getProjectData().projectInfo.name,
            description: getProjectData().projectInfo.description,
            version: getProjectData().projectInfo.version,
            attrVerUp: evtAttr("onmousedown", "piVerStep(1)"),
            attrVerDown: evtAttr("onmousedown", "piVerStep(-1)"),
            author: getProjectData().projectInfo.author,
            company: getProjectData().projectInfo.company,
            // 未設定（古いプロジェクト）はON扱い
            clearAiKeyChecked: getProjectData().projectInfo.clearAiKeyOnCompile !== false ? "checked" : "",
            // 未設定はOFF扱い（認証情報を含める。従来どおりの動作）
            clearCloudCredChecked: getProjectData().projectInfo.clearCloudCredOnCompile === true ? "checked" : "",
            attrCancel: evtAttr("onmousedown", "piCancel()"),
        })
    );
    rAfBind("#pi-save-btn", "click", saveProjectInfo);
}
// プロジェクト情報モーダルのキャンセル。ウィザードから遷移中だった場合は、
// 保留していた次ステップへの継続コールバックも破棄し、ウィザードを中断する
function piCancel() {
    if (typeof WIZARD_STATE !== "undefined") WIZARD_STATE.resumeAfterProjectInfo = null;
    _piOnSaved = null;
    closeModal();
}

function piVerStep(dir) {
    const inp = $("pi-ver");
    if (!inp) return;
    const parts = inp.value.split(".");
    // 最後の数字をdir分増減
    const last = parseInt(parts[parts.length - 1]) || 0;
    const next = Math.max(0, last + dir);
    parts[parts.length - 1] = String(next);
    inp.value = parts.join(".");
}

function saveProjectInfo() {
    // 画面にない項目（アプリイベントappEvents等）を消さないよう、今の内容を引き継いで上書きする
    getProjectData().projectInfo = {
        ...getProjectData().projectInfo,
        name: $("pi-name")?.value || "",
        description: $("pi-desc")?.value || "",
        version: $("pi-ver")?.value || "1.0.0",
        author: $("pi-author")?.value || "",
        company: $("pi-company")?.value || "",
        clearAiKeyOnCompile: $("pi-clear-aikey")?.checked !== false,
        clearCloudCredOnCompile: $("pi-clear-cloudcred")?.checked === true,
    };
    applyProjectInfo();
    closeModal();
    pushUndo();
    showToast("プロジェクト情報を保存しました");
    // ウィザードからの遷移中であれば、保存完了を受けてウィザードの次ステップへ戻る
    if (typeof WIZARD_STATE !== "undefined" && WIZARD_STATE.resumeAfterProjectInfo) {
        const resume = WIZARD_STATE.resumeAfterProjectInfo;
        WIZARD_STATE.resumeAfterProjectInfo = null;
        resume();
    }
    const onSaved = _piOnSaved;
    _piOnSaved = null;
    if (onSaved) onSaved();
}

/* ── 拡張ランタイム ── */
// vja ランタイムに追加する JavaScript コードと AI向け説明（YAML）を管理する。
// getProjectData().extRuntime.js  : 実行時に注入されるカスタム JS コード
// getProjectData().extRuntime.doc : AI向けの関数説明（YAML形式）。runAiGenerate で自動生成可能。

// 拡張ランタイムダイアログを開く。
// JavaScript タブと AI向け説明タブの2タブ構成。
function openExtRuntime() {
    const tabConfig = {
        tabs: [
            { id: "extrt-js", label: "📜 JavaScript", type: "js", val: getProjectData().extRuntime.js || "" },
            { id: "extrt-doc", label: "📋 AI向け説明", type: "yaml", val: getProjectData().extRuntime.doc || "" },
        ],
        aiBar: render("ac-tpl-ai-bar", { attr: evtAttr("onmousedown", "extRtGenDoc()") }),
        saveAction: "saveExtRuntime()",
    };
    showModal(buildYamlEditorHTML("", "", false, mhdrHTML("⚡ 拡張ランタイム"), "", tabConfig));
    requestAnimationFrame(() => {
        applyEditorConfig();
        [
            { id: "ta-extrt-js", hlId: "hl-extrt-js", gutId: "gutter-extrt-js", tokenFn: jsTokenize, state: EXTRT_EDITOR.jsUndo },
            { id: "ta-extrt-doc", hlId: "hl-extrt-doc", gutId: "gutter-extrt-doc", tokenFn: yamlTokenize, state: EXTRT_EDITOR.docUndo },
        ].forEach(({ id, hlId, gutId, tokenFn, state }) => {
            const ta = $(id);
            if (!ta) return;
            hlUpdate(id, hlId, tokenFn);
            editorUpdateGutter(id, gutId);
            ta.addEventListener("keydown", editorKeyHandler);
            ta.addEventListener("mousedown", editorMouseDownHandler2);
            ta.addEventListener("dblclick", editorDblClickHandler);
            ta.addEventListener("input", () => { hlUpdate(id, hlId, tokenFn); editorUpdateGutter(id, gutId); });
            ta.addEventListener("scroll", () => hlSync(id, hlId));
            editorUndoInit(id, state, ta.value);
        });
        rAfBind("#tab-extrt-js", "click", () => {
            ["extrt-js", "extrt-doc"].forEach(t => {
                $("tab-" + t)?.classList.toggle("active", t === "extrt-js");
                $("pane-" + t)?.classList.toggle("active", t === "extrt-js");
            });
            editorHlUpdate("ta-extrt-js");
            // タブ切替直後は非表示(display:none)から表示に変わった直後でfocus()が効かないことがあるため1ティック遅らせる
            setTimeout(() => $("ta-extrt-js")?.focus(), 0);
        });
        rAfBind("#tab-extrt-doc", "click", () => {
            ["extrt-js", "extrt-doc"].forEach(t => {
                $("tab-" + t)?.classList.toggle("active", t === "extrt-doc");
                $("pane-" + t)?.classList.toggle("active", t === "extrt-doc");
            });
            editorHlUpdate("ta-extrt-doc");
            setTimeout(() => $("ta-extrt-doc")?.focus(), 0);
        });
        // 開いた直後から入力できるよう、最初にアクティブな📜JavaScriptタブへフォーカスする
        setTimeout(() => $("ta-extrt-js")?.focus(), 0);
    });
}

// 拡張ランタイムの内容を getProjectData().extRuntime 変数に保存して Undo に積む。
function saveExtRuntime() {
    getProjectData().extRuntime.js = $("ta-extrt-js")?.value || "";
    getProjectData().extRuntime.doc = $("ta-extrt-doc")?.value || "";
    closeModal();
    showToast("拡張ランタイムを保存しました");
    pushUndo();
}

// 拡張ランタイムの JavaScript コードを元に AI向け説明（YAML）を生成する。
// runAiGenerate を使用し、生成結果を getProjectData().extRuntime.doc にセットして再表示する。
// 拡張ランタイムJSコード → AI向け説明文（doc）生成のロジック本体（DOM非依存）。
// 自動テスト用（bridge.tsのtestExtRtGenDocハンドラ）に、DOM読み書きと分離してある。
// 戻り値: 生成されたdoc文字列（失敗時はnull）。
async function generateExtRuntimeDoc(js) {
    let result = null;
    await runAiGenerate({
        systemPrompt: _PROMPT_DEF.EXT_RUNTIME_JS_TO_YAML_SYS_PROMPT(),
        userPrompt: _PROMPT_DEF.EXT_RUNTIME_JS_TO_YAML_USER_PROMPT(js),
        onSuccess: async (generated) => { result = generated; },
        onCancel: async () => { },
        onError: async () => { },
    });
    return result;
}

async function extRtGenDoc() {
    if (!(await ensureAiEnabled())) return;
    const js = $("ta-extrt-js")?.value || "";
    if (!js.trim()) { showToast("JavaScriptコードを入力してください"); return; }
    const existsDoc = (getProjectData().extRuntime.doc || $("ta-extrt-doc")?.value || "").trim();
    const confirmMsg = existsDoc
        ? "既に内容が登録されています。\n上書きしますか？\n※実行前に現在の内容を保存します。"
        : "AI向け説明を生成しますか？\n※実行前に現在の内容を保存します。";
    if (!(await vja.app.showConfirm(confirmMsg))) return;
    // AI生成前に保存
    saveExtRuntime();
    const result = await generateExtRuntimeDoc(js);
    if (result === null) return;
    getProjectData().extRuntime.doc = result;
    openExtRuntime();
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const taDock = $("ta-extrt-doc");
        ["extrt-js", "extrt-doc"].forEach(t => {
            $("tab-" + t)?.classList.toggle("active", t === "extrt-doc");
            $("pane-" + t)?.classList.toggle("active", t === "extrt-doc");
        });
        const hlDoc = $("hl-extrt-doc");
        if (hlDoc) hlDoc.style.height = "";
        editorHlUpdate("ta-extrt-doc");
    }));
    showToast("AI生成完了");
}

function openDebugTools() {
    closeAllMenus();
    window.bunToggleDevTools?.();
}

async function openCloudInfraConfig() {
    closeAllMenus();
    // 画面側が持つクラウド設定のクレデンシャルは暗号化済みのため、Bun側で復号した値を編集用に表示する
    // （復号できない値＝旧版で平文のまま保存された値は空になるので、入れ直して保存し直す）
    const res = await window.bunGetCloudInfras(getProjectData().cloudInfras);
    CLOUD_MODAL.draft = (res?.infras || []).map(c => JSON.parse(JSON.stringify(c)));
    renderCloudModal();
}

// クラウドインフラ設定モーダルの内容を再描画する。
// CLOUD_MODAL.draft（編集中の一時データ）を元に表示を構築する。
function renderCloudModal() {
    const rows = CLOUD_MODAL.draft.map((inf, i) => cloudInfraRow(inf, i)).join("") ||
        "<div style='color:var(--text3);font-size:12px;padding:8px'>登録なし</div>";
    showModal(
        mhdrHTML("☁️ クラウドインフラ設定") +
        render("cm-tpl-body", { rows, attrAdd: evtAttr("onmousedown", "addCloudInfra()") }) +
        mfootHTML([
            { label: "保存", cls: "pri", action: "saveCloudInfraConfig()" },
            { label: "キャンセル", action: "closeModal()" },
        ]),
        "modal-cloud"
    );
}

function cloudSelId(prefix, i) { return prefix + "_" + i; }

// クラウド種別セレクトの選択肢HTML生成
function cloudOptsHtml(inf, csid, i) {
    return CLOUD_PRESETS.map(p => render("cm-tpl-sel-opt", {
        active: inf.name === p.name ? "active" : "",
        attr: evtAttr("onmousedown", "pvSelPick('" + csid + "','" + esc(p.name) + "',event);selectCloudPreset(" + i + ",'" + esc(p.name) + "')"),
        label: esc(p.name),
    })).join("");
}

// サービスセレクトの選択肢HTML生成
function cloudSvcOptsHtml(preset, curSvc, ssid, i) {
    return preset.services.map(s => render("cm-tpl-sel-opt", {
        active: curSvc === s.label ? "active" : "",
        attr: evtAttr("onmousedown", "pvSelPick('" + ssid + "','" + esc(s.label) + "',event);selectCloudService(" + i + ",'" + esc(s.label) + "')"),
        label: esc(s.label),
    })).join("");
}

// SDK URL入力欄HTML生成
// service の input:true の場合のみ編集可（カスタム等）。
// baseUrl がある場合は固定prefixとして表示し、続きのみ入力させる。
function cloudUrlFieldHtml(preset, curSvc, isCustomSvc, inf, i) {
    const curSvcDef = preset.services.find(s => s.label === curSvc);
    const urlEditable = curSvcDef ? curSvcDef.input : isCustomSvc;
    const baseUrl = curSvcDef?.url || "";
    const editVal = urlEditable && baseUrl && inf.sdkUrl?.startsWith(baseUrl)
        ? inf.sdkUrl.slice(baseUrl.length)
        : (urlEditable ? inf.sdkUrl || "" : inf.sdkUrl || "");
    if (!urlEditable) {
        return render("cm-tpl-url-readonly", { val: inf.sdkUrl || "" });
    }
    if (baseUrl) {
        return render("cm-tpl-url-prefixed", {
            baseUrl, editVal,
            attr: evtAttr("oninput", "updateCloudField(" + i + ",'sdkUrl','" + esc(baseUrl) + "'+this.value)"),
        });
    }
    return render("cm-tpl-url-plain", {
        val: inf.sdkUrl || "",
        attr: evtAttr("oninput", "updateCloudField(" + i + ",'sdkUrl',this.value)"),
    });
}

// クレデンシャル欄HTML生成
// カスタム×カスタムの場合はJSON一括入力欄、それ以外は credDefs の定義に従って
// テキスト入力・パスワード入力・セレクト形式のいずれかを生成する。
// credDefs の when（{ 他の項目名 または "$service"（選択中のサービス）: 値 }）を満たす場合だけ項目を表示する（サービスごとに不要な項目を出さないため）。
// 参照先の項目が未保存の場合は、その項目の選択肢の既定値(selected)で判定する
function _cloudCredVisible(inf, credDefs, cd) {
    if (typeof cd !== "object" || !cd.when) return true;
    return Object.entries(cd.when).every(([depName, want]) => {
        // "$service" は、選択中のサービス（AWSのS3等にあたる選択）で判定する
        if (depName === "$service") return Array.isArray(want) ? want.includes(inf.service) : inf.service === want;
        const dep = credDefs.find(d => typeof d === "object" && d.name === depName);
        let cur = (inf.credentials && depName in inf.credentials) ? inf.credentials[depName] : null;
        if (cur === null && dep && Array.isArray(dep.select)) {
            const sel = dep.select.find(o => o.selected) || dep.select[0];
            cur = sel ? (sel.value ?? sel.name ?? "") : "";
        }
        return Array.isArray(want) ? want.includes(cur) : cur === want;
    });
}

function cloudCredFieldsHtml(inf, credDefs, isCustomCloud, i) {
    if (isCustomCloud) {
        const jsonVal = inf.credentialsJson || JSON.stringify(inf.credentials || {});
        return render("cm-tpl-cred-json", {
            jsonVal,
            attr: evtAttr("oninput", "updateCloudCredsJson(" + i + ",this.value)"),
        });
    }
    return credDefs.filter(cd => _cloudCredVisible(inf, credDefs, cd)).map((cd, ci) => {
        const k = typeof cd === "string" ? cd : cd.name;
        // この項目の値で、他の項目の表示/非表示が変わる場合は、選択後に再描画する
        const controlsOthers = credDefs.some(o => typeof o === "object" && o.when && Object.prototype.hasOwnProperty.call(o.when, k));
        const isSecret = typeof cd === "object" && cd.secret;
        const appInput = !!(inf.appInput?.[k]);
        const selOpts = typeof cd === "object" && Array.isArray(cd.select) ? cd.select : null;
        const curVal = (inf.credentials && k in inf.credentials) ? inf.credentials[k] : null;
        let inputHtml;
        if (selOpts) {
            const selId = "cloud-cred-sel-" + i + "-" + ci;
            const selDef = selOpts.find(o => o.selected) || selOpts[0];
            // o.value が存在する場合は保存値として使い、o.name は表示名として使う
            const selDefVal = selDef ? (selDef.value ?? selDef.name ?? "") : "";
            // curVal が null（未設定）の場合のみデフォルト値を使う
            const selCur = curVal !== null ? curVal : selDefVal;
            const opts = selOpts.map(o => {
                const optVal = o.value ?? o.name ?? "";
                const optDisp = (o.name !== undefined && o.name !== "") ? o.name : "&nbsp;";
                const pickArg3 = optDisp === "&nbsp;" ? "" : esc(optDisp);
                return render("cm-tpl-sel-opt", {
                    active: (selCur === optVal || selCur === o.name) ? "active" : "",
                    attr: evtAttr("onmousedown", "pvSelPick('" + selId + "','" + esc(optVal) + "','" + pickArg3 + "',event);updateCloudCred(" + i + ",'" + esc(k) + "','" + esc(optVal) + "')" + (controlsOthers ? ";refreshCloudList()" : "")),
                    label: optDisp === "&nbsp;" ? "&nbsp;" : esc(optDisp),
                });
            }).join("");
            // ボタン表示は現在の保存値に対応する表示名を探す
            const selDispName = (selOpts.find(o => (o.value ?? o.name) === selCur || o.name === selCur) || {}).name ?? selCur;
            inputHtml = render("cm-tpl-cred-select", {
                selId,
                attrOpen: evtAttr("onmousedown", "pvSelOpen('" + selId + "',event)"),
                selDispName: esc(selDispName),
                opts,
            });
        } else {
            inputHtml = render("cm-tpl-cred-input", {
                type: isSecret ? "password" : "text",
                opacity: appInput ? "opacity:0.5" : "",
                placeholder: appInput ? "（アプリ側で入力）" : k,
                val: curVal ?? "",
                disabled: appInput ? "disabled" : "",
                attr: evtAttr("oninput", "updateCloudCred(" + i + ",'" + esc(k) + "',this.value)"),
            });
        }
        return render("cm-tpl-cred-row", {
            k, lockIcon: isSecret ? " 🔒" : "",
            inputHtml,
            checked: appInput ? "checked" : "",
            attrChange: evtAttr("onchange", "updateCloudAppInput(" + i + ",'" + esc(k) + "',this.checked)"),
        });
    }).join("");
}

function cloudInfraRow(inf, i) {
    const preset = CLOUD_PRESETS.find(p => p.name === inf.name) || CLOUD_PRESETS[CLOUD_PRESETS.length - 1];
    // creds は {name, key, secret} の配列
    const credDefs = inf.credDefs && inf.credDefs.length ? inf.credDefs
        : (preset.creds || []);
    const curSvc = inf.service || (preset.services[0]?.label || "");
    const isCustomCloud = inf.name === "カスタム";
    const isCustomSvc = curSvc === "カスタム";

    const csid = cloudSelId("cs", i);
    const ssid = cloudSelId("ss", i);

    const cloudOpts = cloudOptsHtml(inf, csid, i);
    const svcOpts = cloudSvcOptsHtml(preset, curSvc, ssid, i);
    const urlField = cloudUrlFieldHtml(preset, curSvc, isCustomSvc, inf, i);
    const credFields = cloudCredFieldsHtml(inf, credDefs, isCustomCloud, i);

    // 有効チェックボックスのラベル
    const enabledLabel = render("cm-tpl-enabled-label", {
        color: inf.enabled ? "var(--accent)" : "var(--text3)",
        label: inf.enabled ? "有効" : "無効",
    });

    return render("cm-tpl-row", {
        enabledChecked: inf.enabled ? "checked" : "",
        attrEnabled: evtAttr("onchange", "updateCloudField(" + i + ",'enabled',this.checked);refreshCloudList()"),
        enabledLabel,
        csid, ssid,
        attrCsOpen: evtAttr("onmousedown", "pvSelOpen('" + csid + "',event)"),
        cloudName: inf.name || "カスタム",
        cloudOpts,
        attrSsOpen: evtAttr("onmousedown", "pvSelOpen('" + ssid + "',event)"),
        curSvc,
        svcOpts,
        urlField,
        attrRemove: evtAttr("onmousedown", "removeCloudInfra(" + i + ")"),
        credFields,
    });
}

function addCloudInfra() {
    const preset = CLOUD_PRESETS[0] || { name: "カスタム", services: [{ label: "カスタム", url: "", input: true }], creds: [] };
    CLOUD_MODAL.draft.push({
        id: "ci_" + Date.now(), name: preset.name,
        service: preset.services[0].label, sdkUrl: preset.services[0].url,
        enabled: true, credDefs: preset.creds, credentials: {}, appInput: {},
    });
    refreshCloudList();
}
function removeCloudInfra(i) {
    CLOUD_MODAL.draft.splice(i, 1);
    refreshCloudList();
}
function updateCloudField(i, key, val) {
    if (CLOUD_MODAL.draft[i]) CLOUD_MODAL.draft[i][key] = val;
}
function updateCloudCred(i, key, val) {
    if (!CLOUD_MODAL.draft[i]) return;
    if (!CLOUD_MODAL.draft[i].credentials) CLOUD_MODAL.draft[i].credentials = {};
    CLOUD_MODAL.draft[i].credentials[key] = val;
}
function updateCloudCredsJson(i, jsonStr) {
    if (!CLOUD_MODAL.draft[i]) return;
    CLOUD_MODAL.draft[i].credentialsJson = jsonStr;
    try {
        CLOUD_MODAL.draft[i].credentials = JSON.parse(jsonStr);
    } catch (e) {
        console.debug("[vja] credentialsJson parse pending:", e.message);
    }
}
function updateCloudAppInput(i, key, checked) {
    if (!CLOUD_MODAL.draft[i]) return;
    if (!CLOUD_MODAL.draft[i].appInput) CLOUD_MODAL.draft[i].appInput = {};
    CLOUD_MODAL.draft[i].appInput[key] = checked;
    // 「アプリ側入力」にした項目は、画面に残っている値も消す（保存されないようにする）
    if (checked && CLOUD_MODAL.draft[i].credentials) delete CLOUD_MODAL.draft[i].credentials[key];
    refreshCloudList();
}
// インフラプリセット（AWS/GCP等）を選択し、サービス・クレデンシャル欄を更新する。
function selectCloudPreset(i, name) {
    if (!CLOUD_MODAL.draft[i]) return;
    const preset = CLOUD_PRESETS.find(p => p.name === name);
    if (!preset) return;
    CLOUD_MODAL.draft[i].name = name;
    CLOUD_MODAL.draft[i].service = preset.services[0].label;
    CLOUD_MODAL.draft[i].sdkUrl = preset.services[0].url;
    CLOUD_MODAL.draft[i].credDefs = preset.creds;
    CLOUD_MODAL.draft[i].credentials = {};
    CLOUD_MODAL.draft[i].appInput = {};
    refreshCloudList();
}
function selectCloudService(i, label) {
    if (!CLOUD_MODAL.draft[i]) return;
    const preset = CLOUD_PRESETS.find(p => p.name === CLOUD_MODAL.draft[i].name);
    if (!preset) return;
    const svc = preset.services.find(s => s.label === label);
    if (!svc) return;
    CLOUD_MODAL.draft[i].service = label;
    if (svc.url) CLOUD_MODAL.draft[i].sdkUrl = svc.url;
    refreshCloudList();
}
function refreshCloudList() {
    const el = $("cloud-list");
    if (!el) return;
    el.innerHTML = CLOUD_MODAL.draft.map((inf, i) => cloudInfraRow(inf, i)).join("") ||
        "<div style='color:var(--text3);font-size:12px;padding:8px'>登録なし</div>";
}
// クラウドインフラ設定を Bun 側に送信して暗号化保存する。
// AES-GCM 暗号化は Bun プロセス側（bunSaveCloudInfras）で行う。
async function saveCloudInfraConfig() {
    try {
        // Bun側で暗号化して保存
        const result = await window.bunSaveCloudInfras(CLOUD_MODAL.draft);
        if (!result?.ok) throw new Error(result?.error || "保存失敗");
        // フロント側にも反映する。Bun側で暗号化済みの一覧を保持する（保存ファイルにも暗号化済みの値が書かれる。
        // 以前は暗号化前の編集中データを反映していたため、保存ファイルに平文のクレデンシャルが残っていた）
        getProjectData().cloudInfras = (result.infras || []).map(c => JSON.parse(JSON.stringify(c)));
        closeModal();
        showToast("クラウドインフラ設定を保存しました");
        pushUndo();
    } catch (e) {
        showToast("保存エラー: " + e.message);
    }
}

/* ── フォント設定 ── */

// FONT_LIST / WIDGET_FONTS / EDITOR_FONTS は init-params.js で
// window.FONT_LIST / window.WIDGET_FONTS / window.EDITOR_FONTS として定義済み


function openFontConfig() {
    const curFont = getUiConfig().editorFontFamily;
    const curSize = getUiConfig().editorFontSize;
    const curUiSize = getUiConfig().uiFontSize;
    const curUiFont = getUiConfig().uiFontFamily;

    // pv-sel 用オプション：{value, label} 形式
    // value にフォントのCSS値を直接使用し、saveFontConfig で label→value 変換不要にする
    showModal(
        mhdrHTML("🔤 フォント設定") +
        render("ac-tpl-font-config", {
            curUiSize, curUiFont: curUiFont || "inherit", curSize, curFont,
            attrUfUp: evtAttr("onmousedown", "ufSizeStep(1)"),
            attrUfDown: evtAttr("onmousedown", "ufSizeStep(-1)"),
            ufFontSel: makePvSel("uf-font-sel", UI_FONT_LIST, curUiFont, "setTimeout(function(){updateFontPreview('ui',null)},0)"),
            attrEfUp: evtAttr("onmousedown", "efSizeStep(1)"),
            attrEfDown: evtAttr("onmousedown", "efSizeStep(-1)"),
            efFontSel: makePvSel("ef-font-sel", EDITOR_FONTS, curFont, "setTimeout(function(){updateFontPreview('editor',null)},0)"),
            footBtns: mfootHTML([{ label: "キャンセル", action: "closeModal()" }]),
        })
    );
    rAfBind("#ef-save-btn", "click", saveFontConfig);

    // サイズ直接入力時もプレビューを更新
    requestAnimationFrame(function () {
        var ufSize = $("uf-size");
        var efSize = $("ef-size");
        if (ufSize) ufSize.addEventListener("input", function () { updateFontPreview("ui", null); });
        if (efSize) efSize.addEventListener("input", function () { updateFontPreview("editor", null); });
    });
}

// フォントプレビューを即時更新する
// kind: "ui" → UIフォントプレビュー, "editor" → エディタプレビュー
// fontValue: CSS font-family 値。null の場合は現在のpv-sel-btnラベルから逆引き
function updateFontPreview(kind, fontValue) {
    if (kind === "ui") {
        var prev = $("uf-preview");
        var sizeIn = $("uf-size");
        if (!prev) return;
        var sz = parseInt(sizeIn?.value) || 13;
        if (fontValue === null) {
            var lbl = document.querySelector("#uf-font-sel .pv-sel-btn span:first-child")?.textContent || "";
            var f = UI_FONT_LIST.find(function (x) { return x.label === lbl; }) || UI_FONT_LIST[0];
            fontValue = f.value || "inherit";
        }
        prev.style.setProperty("font-size", sz + "px", "important");
        prev.style.setProperty("font-family", fontValue || "inherit", "important");
    } else {
        var prev2 = $("ef-preview");
        var sizeIn2 = $("ef-size");
        if (!prev2) return;
        var sz2 = parseInt(sizeIn2?.value) || 16;
        if (fontValue === null) {
            var lbl2 = document.querySelector("#ef-font-sel .pv-sel-btn span:first-child")?.textContent || "";
            var f2 = EDITOR_FONTS.find(function (x) { return x.label === lbl2; }) || EDITOR_FONTS[0];
            fontValue = f2.value;
        }
        prev2.style.setProperty("font-size", sz2 + "px", "important");
        prev2.style.setProperty("font-family", fontValue, "important");
    }
}

// フォントサイズ入力の▲▼ステップ共通処理（ステップ後プレビューも更新）
function fontSizeStep(id, dir, min, max, defaultVal) {
    var el = $(id);
    if (!el) return;
    el.value = Math.max(min, Math.min(max, (parseInt(el.value) || defaultVal) + dir));
}
function efSizeStep(dir) { fontSizeStep("ef-size", dir, 10, 32, 16); updateFontPreview("editor", null); }
function ufSizeStep(dir) { fontSizeStep("uf-size", dir, 10, 20, 13); updateFontPreview("ui", null); }

function saveFontConfig() {
    // エディタフォント: pv-sel-btn の表示ラベルから value を逆引き
    var editorSize = Math.max(10, Math.min(32, parseInt($("ef-size")?.value) || 16));
    var edLabel = document.querySelector("#ef-font-sel .pv-sel-btn span:first-child")?.textContent || "";
    var edFont = (EDITOR_FONTS.find(function (f) { return f.label === edLabel; }) || EDITOR_FONTS[0]).value;
    // UIフォント: pv-sel-btn の表示ラベルから value を逆引き
    var uiSize = Math.max(10, Math.min(20, parseInt($("uf-size")?.value) || 13));
    var uiLabel = document.querySelector("#uf-font-sel .pv-sel-btn span:first-child")?.textContent || "";
    var uiFont = (UI_FONT_LIST.find(function (f) { return f.label === uiLabel; }) || UI_FONT_LIST[0]).value;
    // uiConfigに統合して保存
    Object.assign(getUiConfig(), { editorFontSize: editorSize, editorFontFamily: edFont, uiFontSize: uiSize, uiFontFamily: uiFont });
    applyEditorConfig();
    applyUiConfig();
    window.bunSaveUiConfig?.(uiSize, uiFont, editorSize, edFont, getUiConfig().leftPanelW, getUiConfig().rightPanelW, getUiConfig().formPanelH);
    closeModal();
    pushUndo();
    showToast("フォント設定を保存しました");
}

/* ── カラム定義エディタ ── */
function openColDefEditor(wid) {
    const w = getWidget(wid);
    if (!w) return;
    const rows = (w.props.columns || "").split(/[;\n]/).filter(s => s.trim()).map((c) => {
        const parts = c.trim().split(":");
        return { label: parts[0] || "", width: parts[1] || "20", displayName: parts[2] || "", align: (parts[3] || "").trim(), format: (parts[4] || "").trim() };
    });
    if (rows.length === 0) rows.push({ label: "", width: "20", displayName: "", align: "", format: "" });
    COLDEF_MODAL.wid = wid;
    COLDEF_MODAL.rows = rows;
    renderColDefModal();
}
function renderColDefModal() {
    renderRowListModal({
        modalId: "coldef-modal",
        title: "📊 カラム定義エディタ",
        infoText: "カラム名と幅(%)を定義します。Noは自動採番。書式は表示だけを整えます（値は変わりません。数値の列に使います）。",
        rows: COLDEF_MODAL.rows,
        maxLen: 100,
        headerHtml: "<th style='width:36px'>No</th><th>カラム名</th><th>表示名</th><th style='width:80px'>幅(%)</th><th style='width:70px'>揃え</th><th style='width:110px'>書式</th><th style='width:56px'></th>",
        rowHtmlFn: (r, i) => render("ac-tpl-coldef-row", {
            no: i + 1,
            label: r.label,
            attrLabel: evtAttr("oninput", "coldefUpdate(" + i + ",'label',this.value)"),
            displayName: r.displayName || "",
            attrDisplayName: evtAttr("oninput", "coldefUpdate(" + i + ",'displayName',this.value)"),
            width: r.width,
            attrWidth: evtAttr("oninput", "coldefUpdate(" + i + ",'width',this.value)"),
            alignOpts: _coldefOptions([["", "既定"], ["左", "左"], ["中", "中"], ["右", "右"]], r.align),
            attrAlign: evtAttr("onchange", "coldefUpdate(" + i + ",'align',this.value)"),
            formatOpts: _coldefOptions([["", "なし"], ["#,##0", "#,##0"], ["#,##0.00", "#,##0.00"], ["0.00", "0.00"], ["0%", "0%"], ["0.0%", "0.0%"]], r.format),
            attrFormat: evtAttr("onchange", "coldefUpdate(" + i + ",'format',this.value)"),
            attrInsert: evtAttr("onmousedown", "coldefInsertRow(" + i + ")"),
            attrDel: evtAttr("onmousedown", "coldefDelRow(" + i + ")"),
        }),
        addAction: "coldefAddRow()",
        saveAction: "coldefSave()",
    });
}
// 列定義エディタの選択肢（optionのHTML）。定義に、一覧に無い値が手で書かれていた時も消さないよう、その値の選択肢を足す
function _coldefOptions(list, cur) {
    const items = list.some((o) => o[0] === (cur || "")) ? list : list.concat([[cur, cur]]);
    return items.map((o) => "<option value=\"" + esc(o[0]) + "\"" + (o[0] === (cur || "") ? " selected" : "") + ">" + esc(o[1]) + "</option>").join("");
}
function coldefUpdate(idx, key, val) {
    if (COLDEF_MODAL.rows) COLDEF_MODAL.rows[idx][key] = val;
}
function coldefAddRow() {
    rowAdd(() => COLDEF_MODAL.rows, () => ({ label: "", width: "20", displayName: "", align: "", format: "" }), renderColDefModal, 100);
}
function coldefInsertRow(idx) {
    rowInsert(() => COLDEF_MODAL.rows, idx, () => ({ label: "", width: "20", displayName: "", align: "", format: "" }), renderColDefModal, 100);
}
function coldefDelRow(idx) {
    rowDel(() => COLDEF_MODAL.rows, idx, () => ({ label: "", width: "80" }), renderColDefModal);
}
function coldefSave() {
    const wid = COLDEF_MODAL.wid;
    const w = getWidget(wid);
    if (!w) return;
    const valid = (COLDEF_MODAL.rows || []).filter(r => r.label.trim());
    if (valid.length === 0) { showVjaAlert("カラム名を1つ以上入力してください"); return; }
    // ラベル:幅:表示名:揃え:書式。末尾の空の項目は書かない（揃え・書式が無ければ、従来と同じ「ラベル:幅[:表示名]」になる）
    w.props.columns = valid.map(r => {
        const parts = [r.label.trim(), parseInt(r.width) || 20, (r.displayName || "").trim(), r.align || "", r.format || ""];
        while (parts.length > 2 && parts[parts.length - 1] === "") parts.pop();
        return parts.join(":");
    }).join("\n");
    closeModal();
    pushUndo();
    renderWidget(w, false);
    applyWPos($("w" + wid), w);
    renderProps();
}

/* ── 項目定義エディタ（SelectBox / ListBox） ── */

function openItemsDefEditor(wid) {
    const w = getWidget(wid);
    if (!w) return;
    const rows = (w.props.items || "").split("\n").filter(s => s.trim()).map(s => {
        const idx = s.indexOf("=");
        if (idx > 0) return { label: s.slice(0, idx).trim(), value: s.slice(idx + 1).trim() };
        return { label: s.trim(), value: "" };
    });
    if (rows.length === 0) rows.push({ label: "", value: "" });
    ITEMSDEF_EDITOR.wid = wid;
    ITEMSDEF_EDITOR.rows = rows;
    renderItemsDefModal();
}
function renderItemsDefModal() {
    renderRowListModal({
        modalId: "itemsdef-modal",
        title: "📋 項目定義エディタ",
        infoText: "選択肢を定義します。Value省略時は表示名が使われます。",
        rows: ITEMSDEF_EDITOR.rows,
        headerHtml: "<th style='width:36px'>No</th><th>表示名</th><th>Value（省略可）</th><th style='width:56px'></th>",
        rowHtmlFn: (r, i) => render("ac-tpl-itemsdef-row", {
            no: i + 1,
            label: r.label,
            attrLabel: evtAttr("oninput", "ITEMSDEF_EDITOR.rows[" + i + "].label=this.value"),
            value: r.value || "",
            attrValue: evtAttr("oninput", "ITEMSDEF_EDITOR.rows[" + i + "].value=this.value"),
            attrInsert: evtAttr("onmousedown", "itemsdefInsertRow(" + i + ")"),
            attrDel: evtAttr("onmousedown", "itemsdefDelRow(" + i + ")"),
        }),
        addAction: "itemsdefAddRow()",
        saveAction: "itemsdefSave()",
    });
}
function itemsdefAddRow() {
    rowAdd(() => ITEMSDEF_EDITOR.rows, () => ({ label: "", value: "" }), renderItemsDefModal);
}
function itemsdefInsertRow(idx) {
    rowInsert(() => ITEMSDEF_EDITOR.rows, idx, () => ({ label: "", value: "" }), renderItemsDefModal);
}
function itemsdefDelRow(idx) {
    rowDel(() => ITEMSDEF_EDITOR.rows, idx, () => ({ label: "", value: "" }), renderItemsDefModal);
}
function itemsdefSave() {
    const wid = ITEMSDEF_EDITOR.wid;
    const w = getWidget(wid);
    if (!w) return;
    const valid = (ITEMSDEF_EDITOR.rows || []).filter(r => r.label.trim());
    if (valid.length === 0) { showVjaAlert("表示名を1つ以上入力してください"); return; }
    w.props.items = valid.map(r => r.value?.trim() ? r.label.trim() + "=" + r.value.trim() : r.label.trim()).join("\n");
    closeModal();
    pushUndo();
    renderWidget(w, false);
    applyWPos($("w" + wid), w);
    renderProps();
}

function applyProjectInfo() {
    // ステータスバーにプロジェクト名を表示
    const nameEl = $("st-project-name");
    if (nameEl) {
        nameEl.textContent = getProjectData().projectInfo.name
            ? "📁 " + getProjectData().projectInfo.name + (getProjectData().projectInfo.version ? " v" + getProjectData().projectInfo.version : "")
            : "";
    }
    // タイトルバーにプロジェクト名を反映
    const titleEl = $("titlebar-title");
    if (titleEl) {
        titleEl.textContent = getProjectData().projectInfo.name
            ? "VJA Form Designer (" + getProjectData().projectInfo.name + ")"
            : "VJA Form Designer";
    }
}

// bridge.tsからのUI設定読み込み結果を受け取るハンドラー
window._onLoadUiConfigResult = function (cfg) {
    if (!cfg) return;
    Object.assign(getUiConfig(), {
        uiFontSize: cfg.uiFontSize || 13,
        uiFontFamily: cfg.uiFontFamily || "",
        editorFontSize: cfg.editorFontSize || 16,
        editorFontFamily: cfg.editorFontFamily || "'Courier New', Courier, monospace",
        leftPanelW: cfg.leftPanelW || 110,
        rightPanelW: cfg.rightPanelW || 420,
        formPanelH: cfg.formPanelH || 240,
    });
    applyUiConfig();
    applyEditorConfig();
    applyViewSettings();
};

function applyUiConfig() {
    document.documentElement.style.setProperty("--ui-font-size", getUiConfig().uiFontSize + "px");
    if (getUiConfig().uiFontFamily) {
        document.documentElement.style.setProperty("--font", getUiConfig().uiFontFamily);
    }
}

function applyEditorConfig() {
    const fs = getUiConfig().editorFontSize + "px";
    const ff = getUiConfig().editorFontFamily;
    // CSS変数を更新
    document.documentElement.style.setProperty("--editor-font-size", fs);
    document.documentElement.style.setProperty("--editor-font-family", ff);
    // 既に開いているエディタ要素に直接適用
    ["yaml-ta", "js-ta"].forEach(id => {
        const el = $(id);
        if (el) { el.style.fontSize = fs; el.style.fontFamily = ff; }
    });
    // ハイライトオーバーレイにも直接適用
    document.querySelectorAll(".yaml-hl-bg, #yaml-hl, #js-hl").forEach(el => {
        el.style.fontSize = fs;
        el.style.fontFamily = ff;
    });
}

// 画面一覧パネル（ツールボックスの下）の高さを、ツールボックス全体に収まる範囲へ丸める。
// 最小150px（2段の見出し・検索欄・一覧の数行分。見出しはボタンが折り返す狭い幅で最大になる）。ウィジェット一覧が最低でも約60px残るよう、最大も制限する。
function clampFormPanelH(h) {
    const MIN_H = 150, KEEP_TOOLS = 60, SPLITTER = 4;
    const tb = $("toolbox");
    let max = 600;
    if (tb && tb.clientHeight > 0) {
        const h3 = tb.querySelector("h3");
        max = tb.clientHeight - (h3 ? h3.offsetHeight : 0) - KEEP_TOOLS - SPLITTER;
    }
    return Math.max(MIN_H, Math.min(max, Math.round(h || 240)));
}

// 保存されている高さを画面一覧パネルへ反映する（起動時・ウィンドウサイズ変更時）
function applyFormPanelH() {
    const fp = $("form-panel");
    if (fp) fp.style.height = clampFormPanelH(getUiConfig().formPanelH || 240) + "px";
}

function applyViewSettings() {
    // パネル幅を復元
    const lw = getUiConfig().leftPanelW || 110;
    const rw = getUiConfig().rightPanelW || 420;
    document.documentElement.style.setProperty("--panel", lw + "px");
    document.documentElement.style.setProperty("--prop", rw + "px");
    const tb = $("toolbox"), pp = $("props-panel");
    if (tb) tb.style.width = lw + "px";
    if (pp) pp.style.width = rw + "px";
    applyFormPanelH();
    applyEditorConfig();
    applyProjectInfo();
    // グリッド
    fb().classList.toggle("show-grid", getDesignerState().showGrid);
    const stg = $("st-grid");
    if (stg) stg.innerHTML = render("st-tpl-grid", {
        color: getDesignerState().showGrid ? "var(--accent)" : "#ff6b6b",
        label: getDesignerState().showGrid ? "ON" : "OFF",
    });
    // スナップ
    const sts = $("st-snap");
    if (sts) sts.innerHTML = render("st-tpl-snap", {
        color: getDesignerState().snapOn ? "var(--accent)" : "#ff6b6b",
        label: getDesignerState().snapOn ? "ON" : "OFF",
    });
    // メニュー項目
    const mgrid = document.querySelector(".dd-item[onmousedown=\"toggleGrid()\"]");
    if (mgrid) mgrid.textContent = "グリッド表示切替（現在: " + (getDesignerState().showGrid ? "ON" : "OFF") + "）";
    const msnap = document.querySelector(".dd-item[onmousedown=\"toggleSnap()\"]");
    if (msnap) msnap.textContent = "スナップ切替（現在: " + (getDesignerState().snapOn ? "ON" : "OFF") + "）";
}

function toggleGrid() {
    getDesignerState().showGrid = !getDesignerState().showGrid;
    applyViewSettings();
    showToast("グリッド表示: " + (getDesignerState().showGrid ? "ON" : "OFF"));
}
function toggleSnap() {
    getDesignerState().snapOn = !getDesignerState().snapOn;
    applyViewSettings();
    showToast("スナップ: " + (getDesignerState().snapOn ? "ON" : "OFF"));
}
function updateCount() {
    $("st-cnt").innerHTML = render("st-tpl-cnt", { count: getProjectData().widgets.length });
}

function toggleMenu(id, e) {
    e.stopPropagation();
    const already = $(id).classList.contains("open");
    closeAllMenus();
    if (!already) $(id).classList.add("open");
}
function closeAllMenus() {
    document
        .querySelectorAll(".dropdown")
        .forEach((d) => d.classList.remove("open"));
}

/* ═══════════════════════════════════════════
   window へのエクスポート（他ファイルから参照される関数のみ）
═══════════════════════════════════════════ */
Object.assign(window, {
    // フォーム定数・アプリイベント・プロジェクト情報・拡張ランタイム
    openFormConstEditor,
    openAppEvents, saveAppEvent, deleteAppHotkey,
    openProjectInfo, piVerStep, saveProjectInfo, piCancel,
    openExtRuntime, saveExtRuntime, extRtGenDoc, generateExtRuntimeDoc,
    openDebugTools,
    // クラウドインフラ設定
    openCloudInfraConfig, renderCloudModal, cloudSelId,
    cloudOptsHtml, cloudSvcOptsHtml, cloudUrlFieldHtml, cloudCredFieldsHtml,
    cloudInfraRow, addCloudInfra, removeCloudInfra,
    updateCloudField, updateCloudCred, updateCloudCredsJson, updateCloudAppInput,
    selectCloudPreset, selectCloudService, refreshCloudList, saveCloudInfraConfig,
    // フォント設定
    openFontConfig, updateFontPreview, fontSizeStep, efSizeStep, ufSizeStep, saveFontConfig,
    // カラム定義・項目定義エディタ
    openColDefEditor, renderColDefModal,
    coldefUpdate, coldefAddRow, coldefInsertRow, coldefDelRow, coldefSave,
    openItemsDefEditor, renderItemsDefModal,
    itemsdefAddRow, itemsdefInsertRow, itemsdefDelRow, itemsdefSave,
    // 各種反映・トグル
    applyProjectInfo, applyUiConfig, applyEditorConfig, applyViewSettings, clampFormPanelH, applyFormPanelH,
    toggleGrid, toggleSnap, updateCount, toggleMenu, closeAllMenus,
});
