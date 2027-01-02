/**
 * vja-runtime.js
 * VJA共通ランタイムライブラリ
 * デザイナー・コンパイル済みアプリ両方で利用可能
 *
 * 前提: project-bridge.js が読み込まれ window.vja.* API が定義済み
 * console.log 等のRPC転送は project-bridge.js 側で行う
 */

// CSV1行のパースは src/shared/csv-utils.ts に統一（Bun側・
// project-bridge.tsと共通）。
import { parseCsvLine, parseTsv } from "../shared/csv-utils";

(function (global) {
    "use strict";

    const vja = global.vja || (global.vja = {});

    // ════════════════════════════════════════════════
    // 内部ユーティリティ
    // ════════════════════════════════════════════════

    // vja-table-validation.js（デザイナー画面）と共通で使用するため、
    // windowにも公開している（同一ウィンドウ内で読み込まれるため）。
    global.parseCsvLine = parseCsvLine;

    // ウィジェット名→DOM要素を取得
    const _getEl = (name) => {
        // vja のウィジェットは id="w{n}" だが、name属性で検索
        // data-vja-name: checkbox/radio等、実体のinputに付与される属性
        // （getAllInputs()と同じ探索対象）。ラベル等の外側要素が
        // 先にid/data-nameでヒットしてしまうケースがあるため最優先で検索する。
        const el = document.querySelector(`[data-vja-name="${name}"]`)
            || document.querySelector(`[data-name="${name}"]`)
            || document.querySelector(`#${name}`)
            || document.querySelector(`[name="${name}"]`);
        return el || null;
    };

    // ウィジェットのルートdiv（.widget-wrap）を取得
    const _getWidget = (name) => {
        return document.querySelector(`.widget-inner[data-name="${name}"]`)
            || _getEl(name);
    };

    // ════════════════════════════════════════════════
    // vja.widget.* — ウィジェットI/O
    // ════════════════════════════════════════════════
    vja.widget = {

        // 値の取得
        getValue(name) {
            const el = _getEl(name);
            if (!el) return null;
            const tag = el.tagName.toLowerCase();
            // datagrid: セットしたデータをそのまま返す
            if (el.dataset.columns !== undefined) {
                return (window._vjaDatagridStore || {})[name] || [];
            }
            // qrcode/markdown: 描画に使った生テキストを返す（レンダリング後のHTMLではない）
            if (el.dataset.qrText !== undefined) return el.dataset.qrText || "";
            if (el.dataset.mdText !== undefined) return el.dataset.mdText || "";
            if (tag === "input") {
                if (el.type === "checkbox" || el.type === "radio") return el.checked;
                return el.value;
            }
            if (tag === "select") return el.value;
            if (tag === "textarea") return el.value;
            if (tag === "span" || tag === "label") {
                // checkbox/radioは <label><input type="checkbox">テキスト</label> の構造で
                // 生成され、idはlabel側に付与されるため、labelがヒットした場合は
                // 内側のinputを本体として扱う（無ければ従来通りtextContentを返す）
                const innerCheck = el.querySelector('input[type="checkbox"], input[type="radio"]');
                if (innerCheck) return innerCheck.checked;
                return el.textContent;
            }
            if (tag === "div") {
                // picture: 中の<img>のsrcを返す（未設定ならnull）
                if (el.dataset.vjaType === "picture") {
                    const img = el.querySelector("img");
                    return img ? img.src : null;
                }
                // progressbar: data-val 属性から値を返す
                if (el.dataset.val !== undefined) return Number(el.dataset.val);
                return el.textContent;
            }
            return el.value ?? el.textContent ?? null;
        },
        // 値の取得(getValueと同じ)
        get(name) {
            return this.getValue(name);
        },

        // 値のセット
        setValue(name, value, options = {}) {
            const el = _getEl(name);
            if (!el) return;
            const tag = el.tagName.toLowerCase();
            // datagrid: setTableDataと同等
            if (el.dataset.columns !== undefined) {
                const fn = global[`${name}_setData`];
                if (typeof fn === "function") fn(value, options);
                return;
            }
            // qrcode: テキストを更新して再描画（window._vjaRenderQrはbun/index.tsが生成する
            // DOMContentLoaded内のinit処理で定義される）
            if (el.dataset.qrText !== undefined) {
                el.dataset.qrText = value ?? "";
                if (typeof window._vjaRenderQr === "function") window._vjaRenderQr(el);
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return;
            }
            // markdown: テキストを更新して再レンダリング（window._vjaRenderMdも同様）
            if (el.dataset.mdText !== undefined) {
                el.dataset.mdText = value ?? "";
                if (typeof window._vjaRenderMd === "function") window._vjaRenderMd(el);
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return;
            }
            if (tag === "input") {
                if (el.type === "checkbox" || el.type === "radio") {
                    el.checked = !!value;
                } else {
                    el.value = value ?? "";
                }
            } else if (tag === "select") {
                // 配列が渡された場合はsetItemsと同等
                if (Array.isArray(value)) {
                    const cur = el.value;
                    el.innerHTML = "";
                    value.forEach(item => {
                        const opt = document.createElement("option");
                        if (typeof item === "object") {
                            opt.value = item.value ?? item.label ?? item;
                            opt.textContent = item.label ?? item.value ?? item;
                        } else {
                            opt.value = opt.textContent = String(item);
                        }
                        el.appendChild(opt);
                    });
                    el.value = cur;
                } else {
                    el.value = value ?? "";
                }
            } else if (tag === "textarea") {
                el.value = value ?? "";
            } else if (tag === "span" || tag === "label") {
                // getValueと同様、label内にcheckbox/radioがあればそちらのcheckedを設定する
                // （無ければ従来通りtextContentを書き換える）
                const innerCheck = el.querySelector('input[type="checkbox"], input[type="radio"]');
                if (innerCheck) {
                    innerCheck.checked = !!value;
                } else {
                    el.textContent = value ?? "";
                }
            } else if (tag === "div") {
                if (el.dataset.vjaType === "picture") {
                    // picture: 中の<img>のsrcを差し替える。画像未設定の場合は
                    // <img>自体が無いため作る（bun/index.tsの描画時スタイルと揃える）
                    let img = el.querySelector("img");
                    if (!img) {
                        img = document.createElement("img");
                        img.style.maxWidth = "100%";
                        img.style.maxHeight = "100%";
                        img.style.objectFit = "contain";
                        el.appendChild(img);
                    }
                    // 値の判定: http:// https:// data:image/ はそのまま、それ以外は画像管理の画像名（vja.image.get）
                    const v = value ?? "";
                    img.src = /^(https?:\/\/|data:image\/)/i.test(v) ? v : (vja.image.get(v) ?? "");
                } else if (el.dataset.val !== undefined) {
                    // progressbar: data-val/data-min/data-max で管理
                    const min = Number(el.dataset.min ?? 0);
                    const max = Number(el.dataset.max ?? 100);
                    const val = Math.min(max, Math.max(min, Number(value ?? 0)));
                    el.dataset.val = val;
                    const bar = el.firstElementChild;
                    if (bar) bar.style.width = ((val - min) / (max - min) * 100) + "%";
                } else {
                    el.textContent = value ?? "";
                }
            }
            el.dispatchEvent(new Event("change", { bubbles: true }));
        },
        // 値のセット(setValueと同じ)
        set(name, value, options = {}) {
            this.setValue(name, value, options);
        },
        // setTableData: setValueのラッパー（後方互換）
        setTableData(name, rows, options = {}) {
            this.setValue(name, rows, options);
        },
        // setItems: setValueのラッパー（後方互換）
        setItems(name, items) {
            this.setValue(name, items);
        },
        // テキスト取得（label/text向け）
        getText(name) {
            return this.getValue(name);
        },
        setText(name, text) {
            this.setValue(name, text);
        },

        // 表示・非表示
        show(name) {
            const el = _getEl(name);
            if (el) el.style.visibility = "visible";
        },
        hide(name) {
            const el = _getEl(name);
            if (el) el.style.visibility = "hidden";
        },
        setVisible(name, visible) {
            visible ? this.show(name) : this.hide(name);
        },
        isVisible(name) {
            const el = _getEl(name);
            return el ? el.style.visibility !== "hidden" : false;
        },

        // 有効・無効
        enable(name) {
            const el = _getEl(name);
            if (el) el.disabled = false;
        },
        disable(name) {
            const el = _getEl(name);
            if (el) el.disabled = true;
        },

        //////////////////////////////////////
        // listBox / selectBox のアイテム設定
        //////////////////////////////////////
        // 選択インデックス
        getSelectedIndex(name) {
            const el = _getEl(name);
            if (!el) return -1;
            // datagrid: 選んだ行の、元データの添字の配列（選択なしは []）
            if (el.dataset.columns !== undefined) return el._vjaApi ? el._vjaApi.selRows() : [];
            return el.selectedIndex;
        },
        setSelectedIndex(name, idx) {
            const el = _getEl(name);
            if (el) el.selectedIndex = idx;
        },

        ///////////////////////////////////////
        // テーブル（datagrid）にデータをセット
        ///////////////////////////////////////

        // フォーム内の全入力値を取得 { name: value, ... }
        getAllInputs() {
            const result = {};
            document.querySelectorAll("[data-vja-name]").forEach(el => {
                const name = el.dataset.vjaName;
                if (!name) return;
                const tag = el.tagName.toLowerCase();
                if (tag === "input") {
                    result[name] = (el.type === "checkbox" || el.type === "radio")
                        ? el.checked : el.value;
                } else if (tag === "select" || tag === "textarea") {
                    result[name] = el.value;
                }
            });
            return result;
        },

        // フォーム内の全入力値をセット
        setAllInputs(data) {
            Object.entries(data || {}).forEach(([name, value]) => {
                this.setValue(name, value);
            });
        },

        // progressBar 操作
        setProgress(name, value) { this.setValue(name, value); },
        getProgress(name) { return this.getValue(name); },

        //////////////////////////////////////
        // テキストボックスのサジェスト機能
        //////////////////////////////////////
        // name のSuggestイベント処理内から呼び出し、候補一覧をドロップダウン表示する。
        // list: string[] または {label, value}[]。サジェスト未有効（HTML側に
        // suggestList用コンテナが存在しない）ウィジェットに対して呼ばれた場合は何もしない。
        setSuggestions(name, list) {
            const input = _getEl(name);
            const box = document.getElementById(`${name}__suggestList`);
            if (!input || !box) return;
            _wireSuggestOnce(input, box);
            const max = Number(input.dataset.suggestMax) || 3;
            const items = (Array.isArray(list) ? list : []).slice(0, max).map(item => {
                if (item && typeof item === "object") {
                    return { label: item.label ?? item.value ?? "", value: item.value ?? item.label ?? "" };
                }
                return { label: String(item), value: String(item) };
            });
            if (items.length === 0) { _hideSuggestBox(box); return; }
            box.innerHTML = "";
            items.forEach(it => {
                const row = document.createElement("div");
                row.className = "vja-suggest-item";
                row.dataset.value = it.value;
                row.textContent = it.label;
                row.style.cssText = "padding:3px 6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
                row.addEventListener("mouseenter", () => _highlightSuggestItem(box, row));
                // click だとinputのblurが先に発火してリストが閉じてしまうため、
                // blurより先に発火するmousedownで確定させる（preventDefaultでフォーカス維持）。
                row.addEventListener("mousedown", (e) => {
                    e.preventDefault();
                    this.setValue(name, it.value);
                    _hideSuggestBox(box);
                });
                box.appendChild(row);
            });
            box.style.display = "block";
        },
    };

    // サジェスト候補内のハイライト行を切り替える
    const _highlightSuggestItem = (box, row) => {
        box.querySelectorAll(".vja-suggest-item").forEach(el => { el.style.background = ""; });
        if (row) row.style.background = "#dbe6ff";
    };

    const _hideSuggestBox = (box) => {
        box.style.display = "none";
        box.innerHTML = "";
    };

    // input要素とサジェストコンテナに対するキーボード操作・クローズ処理を一度だけ配線する
    const _wireSuggestOnce = (input, box) => {
        if (input.dataset.vjaSuggestWired) return;
        input.dataset.vjaSuggestWired = "1";
        input.addEventListener("keydown", (e) => {
            if (box.style.display === "none") return;
            const items = Array.from(box.querySelectorAll(".vja-suggest-item"));
            if (items.length === 0) return;
            let idx = items.findIndex(el => el.style.background);
            if (e.key === "ArrowDown") {
                e.preventDefault();
                idx = (idx + 1) % items.length;
                _highlightSuggestItem(box, items[idx]);
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                idx = idx <= 0 ? items.length - 1 : idx - 1;
                _highlightSuggestItem(box, items[idx]);
            } else if (e.key === "Enter") {
                if (idx >= 0) {
                    e.preventDefault();
                    vja.widget.setValue(input.dataset.vjaName || input.id, items[idx].dataset.value);
                    _hideSuggestBox(box);
                }
            } else if (e.key === "Escape") {
                _hideSuggestBox(box);
            }
        });
        // フォーカスが外れたらリストを閉じる（サジェスト項目のmousedownはpreventDefaultで
        // フォーカスを維持しているため、通常のクリック選択より先にこのblurは発火しない）。
        input.addEventListener("blur", () => _hideSuggestBox(box));
    };

    // ════════════════════════════════════════════════
    // vja.image.* — 画像管理（デザイナーの「画像管理」に登録した画像）
    // ════════════════════════════════════════════════
    vja.image = {
        _images: {},

        // 初期化（各フォームHTMLの中でBun側が呼ぶ。引数は { 名前: data URI }）
        init(images) {
            this._images = images || {};
        },

        // 画像名からdata URIを取得（無ければnull）。vja.widget.set('imgX', '画像名') でも同じ画像を表示できる
        get(name) {
            return Object.prototype.hasOwnProperty.call(this._images, name) ? this._images[name] : null;
        },
    };

    // ════════════════════════════════════════════════
    // vja.const.* — 定数管理
    // ════════════════════════════════════════════════
    vja.const = {
        _global: {},
        _form: {},

        // 初期化（デザイナーまたはコンパイル済みから呼ぶ）
        init(globalConsts, formConsts) {
            this._global = {};
            this._form = {};
            (globalConsts || []).forEach(c => { this._global[c.name] = c.value; });
            (formConsts || []).forEach(c => { this._form[c.name] = c.value; });
        },

        // 取得（フォーム定数優先、なければグローバル）
        get(key, defaultVal = null) {
            if (key in this._form) return this._form[key];
            if (key in this._global) return this._global[key];
            return defaultVal;
        },

        // グローバル定数のみ取得
        getGlobal(key, defaultVal = null) {
            return key in this._global ? this._global[key] : defaultVal;
        },

        // フォーム定数のみ取得
        getForm(key, defaultVal = null) {
            return key in this._form ? this._form[key] : defaultVal;
        },

        // 全定数を取得 { key: value }
        getAll() {
            return { ...this._global, ...this._form };
        },
    };

    // ════════════════════════════════════════════════
    // vja.form.* — 画面遷移・状態管理
    // ════════════════════════════════════════════════

    // 【AIメモ】画面を移るとHTMLが読み直され、ここの変数は消える。渡す値と履歴は、移る前にセッション（Bun側のメモリ）へ預け、
    // 次の画面が _restoreState で受け取る。Loadイベントは受け取りが終わってから動く（events-js.ts の _vjaRun が _vjaFormReady を待つ）。
    // 以前は変数に置くだけで、setParam の値も back の履歴も、次の画面へ届いていなかった（2027-01-02）
    const _FORM_STATE_KEY = "__form_state__";
    const _formHistory = [];   // 画面履歴スタック { formName, inputs, params }
    const _formParams = {};   // 前の画面から受け取ったパラメータ
    const _nextParams = {};   // 次の画面へ渡すパラメータ（この画面で setParam したもの。次の画面だけに届く）
    const _formName = () => decodeURIComponent((location.pathname.split("/").pop() || "").replace(/\.html$/, ""));
    const _saveFormState = async (params, inputs) => {
        try { await vja.session?.set?.(_FORM_STATE_KEY, JSON.stringify({ params, inputs, history: _formHistory })); }
        catch (e) { console.warn("[vja.form] 画面間の値を渡せませんでした: " + e.message); }
    };

    vja.form = {

        // 画面遷移（現在の入力を保存してから遷移）
        async navigate(formName, options = {}) {
            const save = options.save !== false; // デフォルトtrue
            if (save) {
                _formHistory.push({ formName: _formName(), inputs: vja.widget.getAllInputs(), params: { ..._formParams } });
            }
            // RPC経由でBun側にフォーム切り替えを依頼
            if (vja.project?.navigate) {
                await _saveFormState(_nextParams, null);
                await vja.project.navigate(formName);
            } else {
                console.warn("[vja.form.navigate] vja.project.navigate が未定義です");
            }
        },

        // 前の画面に戻る（入力内容を復元）。この画面で setParam した値も、戻り先へ届く
        async back() {
            const prev = _formHistory.pop();
            if (!prev) { console.warn("[vja.form.back] 履歴がありません"); return; }
            if (vja.project?.navigate) {
                await _saveFormState({ ...prev.params, ..._nextParams }, prev.inputs);
                await vja.project.navigate(prev.formName);
            } else {
                console.warn("[vja.form.back] vja.project.navigate が未定義です");
            }
        },

        // 前の画面が預けた値・履歴・入力内容を受け取る（project-bridge.ts が、画面の読み込み時に1回だけ呼ぶ）
        async _restoreState() {
            const text = await vja.session.get(_FORM_STATE_KEY);
            if (!text) return;
            await vja.session.delete(_FORM_STATE_KEY);
            const st = JSON.parse(text);
            Object.assign(_formParams, st.params || {});
            _formHistory.push(...(st.history || []));
            if (!st.inputs) return;
            if (document.readyState === "loading") await new Promise((done) => document.addEventListener("DOMContentLoaded", () => setTimeout(done, 0)));
            vja.widget.setAllInputs(st.inputs);
        },

        // 履歴をクリア
        clearHistory() { _formHistory.length = 0; },

        // 画面間パラメータ
        setParam(key, value) { _nextParams[key] = value; },
        getParam(key, defaultVal = null) {
            const all = { ..._formParams, ..._nextParams };
            return key in all ? all[key] : defaultVal;
        },
        clearParams() { [_formParams, _nextParams].forEach((o) => Object.keys(o).forEach((k) => delete o[k])); },
        getAllParams() { return { ..._formParams, ..._nextParams }; },

        // 現在の入力内容を保存
        saveInputs() { return vja.widget.getAllInputs(); },

        // 入力内容を復元
        restoreInputs(data) { vja.widget.setAllInputs(data); },
    };

    // ════════════════════════════════════════════════
    // vja.session.* — セッション永続化（RPC経由）
    // ════════════════════════════════════════════════
    const _SESSION_PATH = ".vja-session.json";

    vja.session = {
        _cache: null,

        async _load() {
            if (this._cache) return this._cache;
            try {
                const r = await vja.file.read(_SESSION_PATH);
                this._cache = r.ok && r.content ? JSON.parse(r.content) : {};
            } catch (e) { console.debug("[vja] session cache parse failed:", e); this._cache = {}; }
            return this._cache;
        },

        async _save() {
            await vja.file.write(_SESSION_PATH, JSON.stringify(this._cache || {}));
        },

        async set(key, value) {
            const data = await this._load();
            data[key] = value;
            await this._save();
        },

        async get(key, defaultVal = null) {
            const data = await this._load();
            return key in data ? data[key] : defaultVal;
        },

        async clear() {
            this._cache = {};
            await this._save();
        },
    };

    // ════════════════════════════════════════════════
    // vja.trigger.* — イベントトリガー実行
    // 指定ウィジェットのDOMイベントを発火させる。
    // ════════════════════════════════════════════════
    vja.trigger = {

        _fire(name, eventName, options) {
            const el = document.getElementById(name);
            if (!el) return;
            el.dispatchEvent(new Event(eventName, options || { bubbles: true }));
        },

        // クリックを発火
        click(name) { const el = document.getElementById(name); if (el) el.click(); },

        // マウス操作を発火
        mouseDown(name) { vja.trigger._fire(name, "mousedown"); },
        mouseUp(name) { vja.trigger._fire(name, "mouseup"); },
        mouseEnter(name) { vja.trigger._fire(name, "mouseenter"); },
        mouseLeave(name) { vja.trigger._fire(name, "mouseleave"); },

        // フォーカス操作
        focus(name) { const el = document.getElementById(name); if (el) el.focus(); },
        blur(name) { const el = document.getElementById(name); if (el) el.blur(); },

        // 値変更イベントを発火
        change(name) { vja.trigger._fire(name, "change"); },

        // スクロールイベントを発火
        scroll(name) { vja.trigger._fire(name, "scroll"); },
    };

    // ════════════════════════════════════════════════
    // vja.event.* — イベント情報取得
    // get(): 全イベントで必ずオブジェクトを返す（nullにはならない）。
    //   RowClick/HeaderClick以外は _vjaRun() 側で自動的に
    //   {type: イベント名の先頭を小文字にしたもの} が設定される
    //   （例: KeyDown -> {type:'keyDown'}）。
    // getKey()/getKeyCode()/isEnter() 等: KeyDown/KeyUp イベント時のみ有効。
    //   それ以外のイベントでは null / false を返す。
    // ════════════════════════════════════════════════
    vja.event = {

        // イベントデータを取得（常にオブジェクトを返す。nullにはならない）
        // RowClick: {type:'rowClick', row:rowIndex, column:colIndex}
        // HeaderClick: {type:'headerClick', column:'colName'}
        // それ以外: {type: イベント名の先頭を小文字にしたもの}（例: {type:'keyDown'}）
        get() {
            return window._vjaCurrentEventData ?? null;
        },

        // キー名を取得（例: "Enter", "Escape", "ArrowUp"）
        getKey() {
            const e = window._vjaCurrentEvent;
            return (e && e.key) ? e.key : null;
        },

        // キーコードを取得（例: 13, 27, 38）
        getKeyCode() {
            const e = window._vjaCurrentEvent;
            return (e && e.keyCode) ? e.keyCode : null;
        },

        // Enterキーか
        isEnter() {
            const e = window._vjaCurrentEvent;
            return !!(e && e.key === "Enter");
        },

        // Escapeキーか
        isEscape() {
            const e = window._vjaCurrentEvent;
            return !!(e && (e.key === "Escape" || e.key === "Esc"));
        },

        // Shiftキーが押されているか
        isShift() {
            const e = window._vjaCurrentEvent;
            return !!(e && e.shiftKey);
        },

        // Ctrlキーが押されているか
        isCtrl() {
            const e = window._vjaCurrentEvent;
            return !!(e && e.ctrlKey);
        },
    };

    // ════════════════════════════════════════════════
    // vja.validate.* — バリデーション
    // ════════════════════════════════════════════════
    vja.validate = {

        required(value) {
            if (value === null || value === undefined) return false;
            return String(value).trim().length > 0;
        },

        isNumber(value) {
            return !isNaN(parseFloat(value)) && isFinite(value);
        },

        isInteger(value) {
            return Number.isInteger(Number(value));
        },

        minLength(value, min) {
            return String(value || "").length >= min;
        },

        maxLength(value, max) {
            return String(value || "").length <= max;
        },

        isEmail(value) {
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ""));
        },

        isDate(value) {
            return !isNaN(Date.parse(String(value || "")));
        },

        matches(value, pattern) {
            return new RegExp(pattern).test(String(value || ""));
        },

        // まとめてバリデーション
        // rules: { widgetName: { required, maxLength, ... } }
        // 戻り値: { valid: bool, errors: { widgetName: message } }
        check(rules) {
            const errors = {};
            Object.entries(rules || {}).forEach(([name, rule]) => {
                const val = vja.widget.getValue(name);
                if (rule.required && !this.required(val)) {
                    errors[name] = rule.requiredMsg || `${name}は必須です`;
                } else if (rule.maxLength && !this.maxLength(val, rule.maxLength)) {
                    errors[name] = rule.maxLengthMsg || `${name}は${rule.maxLength}文字以内で入力してください`;
                } else if (rule.minLength && !this.minLength(val, rule.minLength)) {
                    errors[name] = rule.minLengthMsg || `${name}は${rule.minLength}文字以上で入力してください`;
                } else if (rule.isNumber && !this.isNumber(val)) {
                    errors[name] = rule.isNumberMsg || `${name}は数値で入力してください`;
                } else if (rule.isEmail && !this.isEmail(val)) {
                    errors[name] = rule.isEmailMsg || `${name}はメールアドレス形式で入力してください`;
                }
            });
            return { valid: Object.keys(errors).length === 0, errors };
        },

        // ── runRules: バリデーション定義を実行する共通関数 ──────────
        // rules: [{ name, type, arg1, arg2, arg3, message }]
        // toastDuration: トースト表示時間（ms）省略時5000ms
        // 戻り値: true=全て合格, false=エラーあり（トースト表示）
        runRules(rules, toastDuration) {
            const dur = toastDuration ?? 5000;
            const PATTERNS = {
                email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
                tel: /^[0-9+\-() ]{7,20}$/,
                zipcode: /^\d{3}-?\d{4}$/,
                url: /^https?:\/\/.+/,
                date: /^\d{4}-\d{2}-\d{2}$/,
                alphanumeric: /^[a-zA-Z0-9]+$/,
                alpha: /^[a-zA-Z]+$/,
                hiragana: /^[぀-ゟ]+$/,
                katakana: /^[゠-ヿ]+$/,
            };
            for (const r of (rules || [])) {
                const el = document.getElementById(r.name) || document.querySelector(`[data-vja-name="${r.name}"]`);
                const val = el ? (el.type === "checkbox" ? el.checked : el.value) : "";
                const str = String(val ?? "").trim();
                let ok = true;
                switch (r.type) {
                    case "required": ok = str.length > 0; break;
                    case "maxLength": ok = str.length <= Number(r.arg1 || 0); break;
                    case "minLength": ok = str.length >= Number(r.arg1 || 0); break;
                    case "range": ok = Number(str) >= Number(r.arg1 || 0) && Number(str) <= Number(r.arg2 || 0); break;
                    case "numeric": ok = str !== "" && !isNaN(parseFloat(str)) && isFinite(str); break;
                    case "integer": ok = str !== "" && Number.isInteger(Number(str)); break;
                    case "pattern": ok = new RegExp(r.arg1 || "").test(str); break;
                    default:
                        if (PATTERNS[r.type]) ok = str === "" || PATTERNS[r.type].test(str);
                        break;
                }
                // NOT フラグが true の場合は結果を反転
                if (r.not) ok = !ok;
                if (!ok) {
                    const msg = r.message || `[${r.name}] ${r.type} チェックに失敗しました`;
                    vja.notify?.toast?.(msg, dur);
                    return false;
                }
            }
            return true;
        },

        // ── run: GUIで定義したバリデーションを実行する ──────────────
        // YAMLに「検証: 定義名」と記載するとJSコードの先頭に自動挿入される。
        // _vjaRunValidation は VJA が Form.html 生成時に静的埋め込みする内部関数。
        // 戻り値: true=合格 / false=エラー（エラー時はトーストを表示して処理中断）
        run(name) {
            return window._vjaRunValidation?.(name) ?? true;
        },
    };

    // ════════════════════════════════════════════════
    // vja.util.* — ユーティリティ
    // ════════════════════════════════════════════════
    vja.util = {

        // 現在日時
        now() { return new Date(); },
        nowIso() { return new Date().toISOString(); },
        today() { return new Date().toISOString().slice(0, 10); },

        // 日付フォーマット（dddは曜日。和暦(GGGG等)は非対応 — 元号切り替えの
        // 保守負担が大きいため、あえて対応していない）
        formatDate(date, format = "YYYY-MM-DD") {
            const d = date instanceof Date ? date : new Date(date);
            const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
            return format
                .replace("YYYY", d.getFullYear())
                .replace("MM", String(d.getMonth() + 1).padStart(2, "0"))
                .replace("DD", String(d.getDate()).padStart(2, "0"))
                .replace("HH", String(d.getHours()).padStart(2, "0"))
                .replace("mm", String(d.getMinutes()).padStart(2, "0"))
                .replace("ss", String(d.getSeconds()).padStart(2, "0"))
                .replace("ddd", WEEKDAYS[d.getDay()]);
        },

        // formatDate()の逆変換。formatに書かれた各トークンの出現位置と同じ
        // 位置・長さの部分文字列をstrから取り出して日付を組み立てる
        // （区切り文字部分は同じ長さで一致している前提。dddは解析対象外）。
        parseDate(str, format = "YYYY-MM-DD") {
            str = String(str ?? "");
            const pick = (token) => {
                const idx = format.indexOf(token);
                return idx === -1 ? null : str.substr(idx, token.length);
            };
            const yyyy = pick("YYYY");
            const mm = pick("MM");
            const dd = pick("DD");
            if (yyyy == null || mm == null || dd == null) return null;
            const hh = pick("HH") || "0";
            const mi = pick("mm") || "0";
            const ss = pick("ss") || "0";
            const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss));
            return isNaN(d.getTime()) ? null : d;
        },

        // UUID生成
        uuid() {
            return crypto.randomUUID
                ? crypto.randomUUID()
                : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
                    const r = Math.random() * 16 | 0;
                    return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
                });
        },

        // クリップボード
        async copyToClipboard(text) {
            try {
                await navigator.clipboard.writeText(String(text));
                return true;
            } catch (e) { console.debug("[vja] validation error:", e); return false; }
        },
        async readClipboard() {
            try { return await navigator.clipboard.readText(); }
            catch (e) { console.debug("[vja] error:", e); return null; }
        },

        // 数値フォーマット
        formatNumber(n, decimals = 0) {
            return Number(n).toLocaleString("ja-JP", {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            });
        },

        // formatNumber()の逆変換。カンマ区切りを取り除いてNumber化する
        parseNumber(str) {
            if (typeof str === "number") return isNaN(str) ? null : str;
            const cleaned = String(str ?? "").replace(/,/g, "").trim();
            if (cleaned === "") return null;
            const n = Number(cleaned);
            return isNaN(n) ? null : n;
        },

        // sleep
        sleep(ms) { return new Promise(r => setTimeout(r, ms)); },
    };

    // ════════════════════════════════════════════════
    // vja.io.* — ファイル選択・CSV/JSON入出力
    // ════════════════════════════════════════════════
    // ファイル選択のデフォルト実装（global.bunOpenFile経由）
    // project-bridge.ts で差し替えることでRPC経由になる
    vja._openFile = function (filter) {
        if (!global.bunOpenFile) return Promise.reject(new Error("bunOpenFile未定義"));
        return global.bunOpenFile({ filter, lastPath: null });
    };

    // ファイル保存のデフォルト実装（ブラウザの<a download>方式）
    // project-bridge.ts で差し替えることでネイティブ保存ダイアログ経由になる
    vja._saveFile = function (content, filename, ext) {
        const blob = new Blob([content]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
        return Promise.resolve({ ok: true, path: null, cancelled: false });
    };

    vja.io = {

        // ファイル選択ダイアログ（差し替え可能な内部関数に委譲）
        // project-bridge.ts側で vja._openFile を上書きすることでRPC経由に切り替わる
        openFile(filter = "vjaproj") {
            return vja._openFile(filter);
        },

        // CSVファイルを選択して読み込み → 行列の配列を返す
        async openCsv() {
            const result = await this.openFile("*");
            if (!result?.content) return null;
            return this._parseCsv(result.content);
        },

        // 既に取得済みのCSV文字列をパースする（ダイアログは開かない）。
        // 例: vja.http.get()やvja.file.read()等で取得したCSV文字列を
        // その場でパースしたい場合に使う。
        parseCsv(csvText, hasHeader = true) {
            if (typeof csvText !== "string") throw new Error("vja.io.parseCsv: csvTextは文字列である必要があります。");
            return this._parseCsv(csvText, hasHeader);
        },

        // Excel等からコピーしたタブ区切りテキスト（vja.util.readClipboard()の戻り値など）をパースする。
        // 戻り値はparseCsvと同じ形式（オブジェクトの配列）なので、そのままdatagridへvja.widget.setできる。
        // headerOrCols: true(既定)=1行目を列名にする / false=列名をcol1,col2,...にする /
        //               文字列の配列=その名前を列名にする（全行をデータとして扱う。datagridの列名を渡す使い方）
        parseTsv(tsvText, headerOrCols = true) {
            if (typeof tsvText !== "string") throw new Error("vja.io.parseTsv: tsvTextは文字列である必要があります。");
            let rows = parseTsv(tsvText).filter(r => r.some(v => v.trim() !== ""));
            if (rows.length === 0) return [];
            let names;
            if (Array.isArray(headerOrCols)) names = headerOrCols.map(String);
            else if (headerOrCols === false) names = rows[0].map((_, i) => "col" + (i + 1));
            else names = rows.shift().map(String);
            return rows.map(r => {
                const o = {};
                names.forEach((h, i) => { o[h] = r[i] ?? ""; });
                return o;
            });
        },

        // JSONファイルを選択して読み込み
        async openJson() {
            const result = await this.openFile("*");
            if (!result?.content) return null;
            try { return JSON.parse(result.content); }
            catch (e) { throw new Error("JSONの解析に失敗しました: " + e.message); }
        },

        // CSV文字列をパース → [{ col1: val, col2: val }, ...]
        // 他のvja.* API（vja.widget.setのdatagrid等）と形式を揃えるため、
        // hasHeader=falseの場合も配列オブジェクト形式で返す
        // （col1, col2, ... という自動採番のキー名を使う）。
        _parseCsv(text, hasHeader = true) {
            const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")
                .filter(l => l.trim());
            if (lines.length === 0) return [];
            const parse = parseCsvLine;
            if (!hasHeader) {
                return lines.map(line => {
                    const vals = parse(line);
                    const row = {};
                    vals.forEach((v, i) => { row["col" + (i + 1)] = v; });
                    return row;
                });
            }
            const headers = parse(lines[0]);
            return lines.slice(1).map(line => {
                const vals = parse(line);
                const row = {};
                headers.forEach((h, i) => { row[h] = vals[i] ?? ""; });
                return row;
            });
        },

        // 行データ配列をCSV文字列に変換する（ダウンロードはしない）。
        // rows: [{ key: value }, ...] または [[val, val, ...], ...]
        // vja.io.parseCsv()と対になるAPI。
        toCsv(rows, headers = null) {
            const toLine = arr => arr.map(v => {
                const s = String(v ?? "");
                return s.includes(",") || s.includes('"') || s.includes("\n")
                    ? `"${s.replace(/"/g, '""')}"` : s;
            }).join(",");

            if (rows.length === 0) return "";
            if (Array.isArray(rows[0])) {
                let csv = "";
                if (headers) csv = toLine(headers) + "\n";
                csv += rows.map(toLine).join("\n");
                return csv;
            }
            const keys = headers || Object.keys(rows[0]);
            let csv = toLine(keys) + "\n";
            csv += rows.map(r => toLine(keys.map(k => r[k] ?? ""))).join("\n");
            return csv;
        },

        // CSV保存（ダウンロード）
        // rows: [{ key: value }, ...] または [[val, val, ...], ...]
        // 戻り値（saveCsv/saveJson/saveText共通）: Promise<boolean>。保存できたらtrue、キャンセルならfalse。書き込みに失敗したらエラー
        saveCsv(rows, filename = "export.csv", headers = null) {
            const csv = this.toCsv(rows, headers);
            return this._download(csv, filename, "text/csv;charset=utf-8;");
        },

        // JSON保存（ダウンロード）
        saveJson(data, filename = "export.json") {
            const json = JSON.stringify(data, null, 2);
            return this._download(json, filename, "application/json");
        },

        // テキスト保存（ダウンロード）
        saveText(text, filename = "export.txt") {
            return this._download(text, filename, "text/plain;charset=utf-8;");
        },

        // ダウンロード共通処理（差し替え可能な vja._saveFile に委譲）
        // project-bridge.js側で vja._saveFile を上書きすることでネイティブ保存ダイアログに切り替わる
        async _download(content, filename, mimeType) {
            const bom = mimeType.includes("csv") ? "\uFEFF" : "";
            const ext = filename.includes(".") ? filename.split(".").pop() : "txt";
            const res = await vja._saveFile(bom + content, filename, ext);
            if (res.ok) return true;
            if (res.cancelled) return false;
            throw new Error("ファイルを保存できませんでした: " + (res.error || filename));
        },

        // 印刷
        print() { global.print(); },
        printElement(name) {
            const el = document.querySelector(`[data-name="${name}"]`);
            if (!el) return;
            const w = global.open("", "_blank");
            w.document.write(`<html><body>${el.outerHTML}</body></html>`);
            w.document.close();
            w.print();
            w.close();
        },
    };

    // ════════════════════════════════════════════════
    // vja.notify.* — 通知
    // ════════════════════════════════════════════════
    vja.notify = {

        // トースト通知
        toast(message, duration = 2500) {
            if (typeof global.showToast === "function") {
                global.showToast(message, duration);
                return;
            }
            // フォールバック: 自前実装
            let el = document.getElementById("_vja_toast");
            if (!el) {
                el = document.createElement("div");
                el.id = "_vja_toast";
                el.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);"
                    + "background:#333;color:#fff;padding:8px 20px;border-radius:20px;"
                    + "font-size:13px;z-index:99999;opacity:0;transition:opacity .3s;pointer-events:none";
                document.body.appendChild(el);
            }
            el.textContent = message;
            el.style.opacity = "1";
            clearTimeout(el._t);
            el._t = setTimeout(() => { el.style.opacity = "0"; }, duration);
        },
    };

    // ════════════════════════════════════════════════
    // vja.http.* — 外部API通信
    // ════════════════════════════════════════════════
    vja.http = {

        async get(url, headers = {}) {
            const res = await vja.fetch(url, { method: "GET", headers });
            if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`);
            const ct = res.headers["content-type"] || "";
            return ct.includes("application/json") ? res.json() : res.text();
        },

        async post(url, body, headers = {}) {
            const isJson = typeof body === "object" && !(body instanceof FormData);
            const res = await vja.fetch(url, {
                method: "POST",
                headers: {
                    ...(isJson ? { "Content-Type": "application/json" } : {}),
                    ...headers,
                },
                body: isJson ? JSON.stringify(body) : body,
            });
            if (!res.ok) throw new Error(`POST ${url} → HTTP ${res.status}`);
            const ct = res.headers["content-type"] || "";
            return ct.includes("application/json") ? res.json() : res.text();
        },

        async put(url, body, headers = {}) {
            const isJson = typeof body === "object";
            const res = await vja.fetch(url, {
                method: "PUT",
                headers: { ...(isJson ? { "Content-Type": "application/json" } : {}), ...headers },
                body: isJson ? JSON.stringify(body) : body,
            });
            if (!res.ok) throw new Error(`PUT ${url} → HTTP ${res.status}`);
            const ct = res.headers["content-type"] || "";
            return ct.includes("application/json") ? res.json() : res.text();
        },

        async delete(url, headers = {}) {
            const res = await vja.fetch(url, { method: "DELETE", headers });
            if (!res.ok) throw new Error(`DELETE ${url} → HTTP ${res.status}`);
            return res.ok;
        },
    };

    // ════════════════════════════════════════════════
    // vja.ui.* — UI操作
    // ════════════════════════════════════════════════
    vja.ui = {

        // ローディング表示
        loading(show, message = "処理中…") {
            let el = document.getElementById("_vja_loading");
            if (show) {
                if (!el) {
                    el = document.createElement("div");
                    el.id = "_vja_loading";
                    el.style.cssText = "position:fixed;inset:0;background:#0006;z-index:99998;"
                        + "display:flex;align-items:center;justify-content:center";
                    el.innerHTML = `<div style="background:#252535;color:#e0e0f0;padding:20px 32px;`
                        + `border-radius:8px;font-size:14px;border:1px solid #4a4a6a">`
                        + `⏳ ${message}</div>`;
                    document.body.appendChild(el);
                } else {
                    el.querySelector("div").textContent = "⏳ " + message;
                    el.style.display = "flex";
                }
            } else {
                if (el) el.style.display = "none";
            }
        },
    };

    // ════════════════════════════════════════════════
    // vja.crypto.* — 暗号化（Web Crypto API）
    // ════════════════════════════════════════════════
    vja.crypto = {

        // AES-GCM 暗号化 → Base64文字列
        async encrypt(text, key) {
            const k = await this._importKey(key);
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const enc = new TextEncoder();
            const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(text));
            const buf = new Uint8Array(iv.length + data.byteLength);
            buf.set(iv); buf.set(new Uint8Array(data), iv.length);
            return btoa(String.fromCharCode(...buf));
        },

        // AES-GCM 復号化
        async decrypt(b64, key) {
            const k = await this._importKey(key);
            const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const iv = buf.slice(0, 12);
            const data = buf.slice(12);
            const dec = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, data);
            return new TextDecoder().decode(dec);
        },

        // キーをインポート（文字列→CryptoKey）
        async _importKey(keyStr) {
            const raw = new TextEncoder().encode(keyStr.padEnd(32, "0").slice(0, 32));
            return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
        },

        // ハッシュ化（一方向・復号不可）→ 16進数文字列
        async sha1(text) { return vja.crypto._digestHex("SHA-1", text); },
        async sha256(text) { return vja.crypto._digestHex("SHA-256", text); },
        async sha512(text) { return vja.crypto._digestHex("SHA-512", text); },

        // ダイジェスト計算共通処理（アルゴリズム名→16進数文字列）
        async _digestHex(algo, text) {
            const enc = new TextEncoder();
            const buf = await crypto.subtle.digest(algo, enc.encode(text));
            return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
        },
    };

    // ════════════════════════════════════════════════
    // vja.cloud.* — クラウドインフラ連携
    // ════════════════════════════════════════════════
    vja.cloud = {

        // 有効なインフラのSDKを読み込む（onStartで呼ぶ）
        async loadAll() {
            const infras = await this.list();
            for (const inf of infras.filter(i => i.enabled && i.sdkUrl)) {
                await vja.app.loadScript(inf.sdkUrl).catch(e =>
                    console.warn("[vja.cloud] SDK load failed:", inf.name, e)
                );
            }
        },

        // 登録済みインフラ一覧を取得（クレデンシャルはマスク済み）
        async list() {
            return new Promise(resolve => {
                const handler = ({ infras }) => { resolve(infras); };
                vja._rpc?.on?.("getCloudInfrasResult", handler);
                vja._rpc?.send?.getCloudInfrasRequest?.({});
                setTimeout(() => resolve([]), 3000);
            });
        },

        // 指定インフラのクレデンシャル値を取得（Bun側で復号）
        async getCredential(infraId, key) {
            return new Promise((resolve, reject) => {
                const handler = ({ ok, value }) => {
                    ok ? resolve(value) : reject(new Error("credential not found"));
                };
                vja._rpc?.on?.("getDecryptedCredentialResult", handler);
                vja._rpc?.send?.getDecryptedCredentialRequest?.({ infraId, key });
                setTimeout(() => reject(new Error("timeout")), 5000);
            });
        },
    };

    // ════════════════════════════════════════════════
    // getCloudInfraCredential(infra, service?)
    // vja側クレデンシャル（最優先）+ アプリ側入力を統合して返す
    // 戻り値: { KEY: "value", ... } または null
    // ════════════════════════════════════════════════
    vja.getCloudInfraCredential = async function (infra, service) {
        // Bun側からインフラ一覧を取得（クレデンシャルは暗号化済み。復号は下で vja.cloud.getCredential を使う）
        const infras = await vja.cloud.list().catch(() => []);

        // infra名でフィルタ（大文字小文字無視）
        // 保存データのインフラ名は name（以前は存在しない infra を見ていたため1件も一致せず null になっていた）
        const matched = infras.filter(i =>
            i.enabled && i.name?.toLowerCase() === infra?.toLowerCase()
        );
        if (matched.length === 0) return null;

        // service指定がある場合はそのサービスを優先
        let target = matched[0];
        if (service) {
            const svc = matched.find(i =>
                i.service?.toLowerCase() === service?.toLowerCase()
            );
            if (svc) target = svc;
        }

        // vja側クレデンシャルを構築
        // appInput=OFF かつ 値が空でないものを使用
        const result = {};
        const creds = target.credentials || {};
        const appInput = target.appInput || {};
        // 保存されているクレデンシャルは credDefs の name（accessKeyId等）がキーのため、
        // 利用側が使う key（AWS_ACCESS_KEY_ID等）へ変換して返す（ドキュメントの戻り値と一致させる）
        const defs = target.credDefs || [];
        const keyOf = (name) => (defs.find(d => d.name === name)?.key) || name;

        for (const [k, v] of Object.entries(creds)) {
            if (!appInput[k]) {
                // vja側定義が優先。保存されている値は暗号化済みのため、Bun側で1項目ずつ復号して受け取る
                if (v) {
                    const plain = await vja.cloud.getCredential(target.id, k).catch(() => "");
                    if (plain) result[keyOf(k)] = plain;
                }
            }
        }

        // appInput=ON のキーはアプリ側入力ファイルから取得
        const appInputKeys = Object.entries(appInput)
            .filter(([k, v]) => v)
            .map(([k]) => k);

        if (appInputKeys.length > 0) {
            const appCreds = await _loadAppCredentials(infra);
            for (const k of appInputKeys) {
                if (appCreds && appCreds[k]) result[keyOf(k)] = appCreds[k];
            }
        }

        // 実際のクレデンシャルが1つも取れなかった場合（復号できない旧形式の保存値など）はnullを返す。
        // 既定値だけの結果を返すと、利用側の「取得できたか」の判定をすり抜けてしまうため、既定値の補完より前に判定する
        if (Object.keys(result).length === 0) return null;

        // 保存されていない項目は、選択肢の既定値(selected)で補う（リージョン等。画面では既定値が
        // 選択表示されるが、操作しないと値として保存されないため）
        for (const d of defs) {
            if (!d.select || result[d.key] || appInput[d.name]) continue;
            const sel = d.select.find(o => o.selected && o.value);
            if (sel) result[d.key] = sel.value;
        }

        return result;
    };

    // アプリ側入力ファイル（~/vja/credential.json or .yml/.yaml）を読み込む
    const _loadAppCredentials = async function (infra) {
        const home = await _getHomeDir();
        if (!home) return null;

        // json → yml → yaml の順で試みる
        const paths = [
            home + "/vja/credential.json",
            home + "/vja/credential.yml",
            home + "/vja/credential.yaml",
        ];

        let raw = null;
        for (const p of paths) {
            const exists = await vja.file.exists(p).catch(() => false);
            if (exists) {
                raw = await vja.file.read(p).catch(() => null);
                if (raw) { raw = { path: p, content: raw }; break; }
            }
        }
        if (!raw) return null;

        try {
            let data;
            if (raw.path.endsWith(".json")) {
                data = JSON.parse(raw.content);
            } else {
                // YAML: シンプルなパーサ（インデントベース）
                data = _parseSimpleYaml(raw.content);
            }
            // プロジェクト名のセクションを探す
            const projName = vja._projectName || "";
            const section = data[projName] || data["*"] || data;
            // infra名（小文字）のセクションを取得
            const infraSection = section[infra.toLowerCase()] || section[infra] || null;
            if (!infraSection) return null;
            // [{KEY: val}, ...] または {KEY: val} 形式に対応
            const result = {};
            if (Array.isArray(infraSection)) {
                for (const item of infraSection) {
                    Object.assign(result, item);
                }
            } else {
                Object.assign(result, infraSection);
            }
            return result;
        } catch (e) {
            console.error("[vja.cloud] credential file parse error:", e);
            return null;
        }
    };

    // ホームディレクトリを取得
    const _getHomeDir = async function () {
        try {
            const isWin = navigator.platform?.toLowerCase().includes("win");
            if (isWin) return await vja.session.get("__home__") || null;
            const r = await vja.file.read("/proc/self/environ").catch(() => null);
            if (r) {
                const match = r.split(" ").find(e => e.startsWith("HOME="));
                if (match) return match.slice(5);
            }
            return null;
        } catch { return null; }
    };

    // シンプルYAMLパーサ（ネスト・リスト対応）
    const _parseSimpleYaml = function (text) {
        const lines = text.split("\n");
        const root = {};
        const stack = [{ obj: root, indent: -1 }];
        let lastKey = null;
        let lastObj = root;

        for (const line of lines) {
            if (!line.trim() || line.trim().startsWith("#")) continue;
            const indent = line.search(/\S/);
            const trimmed = line.trim();

            // スタックを現在のインデントに合わせる
            while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
                stack.pop();
            }
            const parent = stack[stack.length - 1].obj;

            if (trimmed.startsWith("- ")) {
                // リスト要素
                const val = trimmed.slice(2).trim();
                const colonIdx = val.indexOf(":");
                if (colonIdx > 0) {
                    const k = val.slice(0, colonIdx).trim();
                    const v = val.slice(colonIdx + 1).trim();
                    if (!Array.isArray(parent[lastKey])) parent[lastKey] = [];
                    const item = {}; item[k] = v;
                    parent[lastKey].push(item);
                }
            } else {
                const colonIdx = trimmed.indexOf(":");
                if (colonIdx > 0) {
                    const k = trimmed.slice(0, colonIdx).trim();
                    const v = trimmed.slice(colonIdx + 1).trim();
                    if (v) {
                        parent[k] = v;
                    } else {
                        parent[k] = {};
                        stack.push({ obj: parent[k], indent });
                        lastKey = k;
                    }
                }
            }
        }
        return root;
    };

    // ════════════════════════════════════════════════
    // vja.app.loadScript — CDNスクリプト動的読み込み
    // ════════════════════════════════════════════════
    if (!vja.app) vja.app = {};
    const _origApp = vja.app;
    vja.app = {
        ..._origApp,
        loadScript(url) {
            return new Promise((resolve, reject) => {
                if (document.querySelector(`script[src="${url}"]`)) { resolve(); return; }
                const s = document.createElement("script");
                s.src = url;
                s.onload = () => resolve();
                s.onerror = () => reject(new Error("Script load failed: " + url));
                document.head.appendChild(s);
            });
        },
    };

    // ════════════════════════════════════════════════
    // グローバルエラーハンドラ（AIコード向け）
    // ════════════════════════════════════════════════
    // _vjaRun はフォームHTMLのbuildEventsJsで定義される

    // ════════════════════════════════════════════════
    // アプリライフサイクルフック
    // ════════════════════════════════════════════════

    // ライフサイクルイベント実行共通処理（OnStart/OnExit共用）
    async function _vjaRunLifecycle(code, label) {
        if (!code || !code.trim()) return;
        try {
            const fn = new Function("vja", "return (async()=>{" + code + "})()");
            await fn(vja);
        } catch (e) {
            console.error("[vja] " + label + "エラー:", e?.message || e);
        }
    }

    // 起動時イベント実行（vja-runtime ロード完了後に呼ばれる）
    global._vjaOnStart = function (code) { return _vjaRunLifecycle(code, "OnStart"); };

    // 終了時イベント実行（beforeunload で呼ばれる）
    global._vjaOnExit = function (code) { return _vjaRunLifecycle(code, "OnExit"); };

    // beforeunload フック登録
    window.addEventListener("beforeunload", (e) => {
        if (global._vjaOnExitCode) {
            _vjaOnExit(global._vjaOnExitCode);
        }
    });


    // ════════════════════════════════════════════════
    // vja.navigate — フォーム切り替え（RPC経由）
    // ════════════════════════════════════════════════
    vja.navigate = async function (formName) {
        try {
            await _saveFormState(_nextParams, null);
            const result = await vja.project.navigate(formName);
            if (!result.ok) {
                console.error("[vja] navigate error:", result.error);
            }
        } catch (e) {
            console.error("[vja] navigate failed:", e?.message || e);
        }
    };

    // ════════════════════════════════════════════════
    // vja ダイアログ共通実装
    // window.innerWidth/Height でビューポート中央に表示する
    // ════════════════════════════════════════════════

    let _dialogOkCallback = null;

    const _escHtml = (s) => String(s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const _showDialogRoot = (html) => {
        let root = document.getElementById("dialog-root");
        if (!root) return;
        root.style.left = "0";
        root.style.top = "0";
        root.style.width = window.innerWidth + "px";
        root.style.height = window.innerHeight + "px";
        root.innerHTML = html;
        root.classList.add("show");
    };

    const _hideDialogRoot = () => {
        const root = document.getElementById("dialog-root");
        if (root) { root.classList.remove("show"); root.innerHTML = ""; }
    };

    global.showVjaDialog = (msg, onOk) => {
        // テスト自動化用フック: window.__vjaTestAutoConfirmがbooleanで設定されている場合、
        // 実際のダイアログを表示せず即座にその値でresolveする。yamlAiGenerate等、
        // showConfirm()を経由する実際のボタン操作フロー全体（showLoadingModal呼び出しを
        // 含む）を自動テストで再現するために使う（既存のwindow.__vjaTestAiMockQueueと
        // 同じ設計パターン。通常起動時はこのフラグ自体をセットしないため無害）。
        if (typeof window.__vjaTestAutoConfirm === "boolean") {
            if (onOk) onOk(window.__vjaTestAutoConfirm);
            return;
        }
        _dialogOkCallback = onOk || null;
        _showDialogRoot(
            "<div class='box'>" +
            "<div class='icon'>❓</div>" +
            "<p>" + _escHtml(msg) + "</p>" +
            "<div class='btns'>" +
            "<button class='btn-ok' onmousedown='window._onVjaDialogOk()'>OK</button>" +
            "<button onmousedown='window._onVjaDialogCancel()'>キャンセル</button>" +
            "</div></div>"
        );
    };

    global.showVjaAlert = (msg, onOk) => {
        _dialogOkCallback = onOk || null;
        _showDialogRoot(
            "<div class='box'>" +
            "<div class='icon'>ℹ️</div>" +
            "<p>" + _escHtml(msg) + "</p>" +
            "<div class='btns'>" +
            "<button class='btn-ok' onmousedown='window._onVjaDialogOk()'>OK</button>" +
            "</div></div>"
        );
    };

    global.showVjaPrompt = (msg, defaultVal, onDone) => {
        _dialogOkCallback = onDone || null;
        _showDialogRoot(
            "<div class='box'>" +
            "<div class='icon'>✏️</div>" +
            "<p>" + _escHtml(msg) + "</p>" +
            "<input id='vja-prompt-input' style='width:100%;box-sizing:border-box;background:#3a3a5a;border:1px solid #444466;border-radius:4px;color:#e0e0f0;padding:6px 10px;font-size:13px;outline:none' value='" + _escHtml(defaultVal || "") + "'>" +
            "<div class='btns'>" +
            "<button class='btn-ok' onmousedown='window._onVjaPromptOk()'>OK</button>" +
            "<button onmousedown='window._onVjaDialogCancel()'>キャンセル</button>" +
            "</div></div>"
        );
        requestAnimationFrame(() => {
            const inp = document.getElementById("vja-prompt-input");
            if (inp) { inp.focus(); inp.select(); }
        });
    };

    global._onVjaDialogOk = () => {
        _hideDialogRoot();
        const cb = _dialogOkCallback; _dialogOkCallback = null;
        if (cb) cb(true);
    };
    global._onVjaDialogCancel = () => {
        _hideDialogRoot();
        const cb = _dialogOkCallback; _dialogOkCallback = null;
        if (cb) cb(false);
    };
    global._onVjaPromptOk = () => {
        const val = document.getElementById("vja-prompt-input")?.value ?? null;
        _hideDialogRoot();
        const cb = _dialogOkCallback; _dialogOkCallback = null;
        if (cb) cb(val);
    };

    // プロジェクト名をグローバルに保持（credential.jsonのセクション特定に使用）
    vja._projectName = window._INIT_PARAMS?.PROJECT_NAME || "";

    console.log("[vja-runtime] loaded ✓");

    //{{ext_runtime}}

})(window);
