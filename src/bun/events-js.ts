// src/bun/events-js.ts
// フォームのイベント（ウィジェット・フォーム・ホットキー）を実行ウィンドウで動かすJSを生成する。
// index.ts（electrobun/bunを読み込むためbun testで直接importするとハングする）から、
// 純粋な文字列生成の部分だけを切り出したもの（2026-12-02）。bun test（events-js.test.ts）で、
// 生成したJSを偽のDOM上で実行し、イベントの登録・ホットキーの照合を確かめる。

import { RUNTIME_ERROR_SNIPPET } from "./runtime-error-snippet";
import { HOTKEY_PREFIX, HOTKEY_EVENT_JS, hotkeyOfEventName } from "../shared/hotkey";
import { getEventField, isFormFieldKey, appEventNames } from "../shared/event-fields";
import { createGridModel, parseTsvGrid, toTsvGrid } from "../shared/datagrid-model";
import { buildSortView } from "../shared/datagrid-sort";
import { buildFilterView, distinctValues } from "../shared/datagrid-filter";
import { parseColumnDefs, formatCellValue } from "../shared/datagrid-columns";
import { matchCellColor, parseColumnRules, validateCell, aggregateValues } from "../shared/datagrid-rules";

// ウィジェットのイベントJSを生成
// appEvents: アプリ共通ホットキー（"HotKey:F1"等）用。全フォームへ同じ登録を埋め込む（フォーム側の同じキーが優先）
export const buildEventsJs = (form: any, allForms: any[], appEvents: any = {}): string => {
    const lines: string[] = ["// ── ウィジェットイベント ──"];
    const pushJs = (src: string) => { for (const l of src.split("\n")) lines.push(l); }; // 複数行のJSをそのまま足す
    // タイトルバーのクローズボタン用: vja.app.closeWindow のラッパー
    lines.push('window._vjaClose = function() { window.vja?.app?.closeWindow?.(); };');
    // 実行時エラー報告（デザイナーの実行エラー一覧向け）。フォーム名と報告用関数を埋め込む
    lines.push('window._vjaFormName = ' + JSON.stringify(form.cfg.name || form.cfg.title || "") + ';');
    lines.push(RUNTIME_ERROR_SNIPPET);

    // ── バリデーション定義を静的埋め込み ──────────────────────────
    // フォームに定義されたバリデーションルールをJSに静的に埋め込む。
    // 実行時にAIが生成するのではなく、VJA側で自動的に挿入する。
    // 公開API: vja.validate.run('定義名') → _vjaRunValidation('定義名') を内部で呼び出す。
    // 呼び出し: vja.validate.run('定義名') → true=合格 / false=エラー
    const validations = Array.isArray(form.validations) ? form.validations : [];
    lines.push(`window._vjaValidations = ${JSON.stringify(validations)};`);
    lines.push('window._vjaRunValidation = function(name) {');
    lines.push('  const def = (window._vjaValidations || []).find(function(v) { return v.name === name; });');
    lines.push('  if (!def || !def.rules || !def.rules.length) return true;');
    lines.push('  return window.vja?.validate?.runRules?.(def.rules, def.toastDuration) ?? true;');
    lines.push('};');

    // ── _vjaB64: イベントコードをBase64で定義（デコードはしない） ──
    lines.push('const _vjaB64 = {};');
    // ── _vjaCache: 初回呼び出し時のみAsyncFunction化してキャッシュ ──
    lines.push('const _vjaCache = {};');
    // ── _vjaRunningKeys: 実行中の widgetName_eventName を保持（自己再発火＝無限ループの検知用） ──
    lines.push('const _vjaRunningKeys = {};');
    // ── _vjaRun: 共通実行関数（遅延初期化・キャッシュ・ログ・エラー補足） ──
    lines.push('const _vjaRun = async function(widgetName, eventName, event, eventData) {');
    lines.push('  const key = widgetName + "_" + eventName;');
    lines.push('  if (!_vjaB64[key]) return; // イベント未定義の場合はスキップ');
    lines.push('  const label = "[" + widgetName + "." + eventName + "]";');
    // 受け取りが済んだ後は待たない（待つと、キー操作の既定の動作を止める処理が間に合わなくなる）
    lines.push('  if (window._vjaFormReady) await window._vjaFormReady; // 前の画面から渡された値の受け取り（vja-runtime.js の _restoreState）');
    lines.push('  window._vjaLastError = null;');
    lines.push('  window._vjaCurrentEvent = event || null; // vja.event.*で参照するイベントオブジェクト');
    lines.push('  // vja.event.get()で参照するイベントデータ。');
    lines.push('  // eventDataが明示的に渡された場合はそれを使う（RowClick/HeaderClick等）。');
    lines.push('  // 渡されない場合は、{type: イベント名の先頭を小文字にしたもの} を自動生成する');
    lines.push('  // （例: KeyDown -> {type:"keyDown"}, TextChanged -> {type:"textChanged"}）。');
    lines.push('  // これによりvja.event.get()は全イベントで必ずオブジェクトを返し、nullにはならない。');
    lines.push('  window._vjaCurrentEventData = eventData !== undefined');
    lines.push('    ? eventData');
    lines.push('    : { type: eventName.charAt(0).toLowerCase() + eventName.slice(1) };');
    // 実行時エラー報告用に、実行するコード本文を先にデコードしておく（catch内でも参照するため）
    lines.push('  const decoded = decodeURIComponent(escape(atob(_vjaB64[key])));');
    lines.push('  try {');
    lines.push('    if (_vjaRunningKeys[key]) {');
    lines.push('      throw new Error("無限ループの可能性を検知したため処理を中断しました。" + label + " の実行中に、同じウィジェット・同じイベントが vja.trigger 等によって再度呼び出されました。イベントJS内の自己再発火（例: 自分自身と同じウィジェット名・同じイベントに対する vja.trigger 呼び出し）を見直してください。");');
    lines.push('    }');
    lines.push('    _vjaRunningKeys[key] = true;');
    lines.push('    if (!_vjaCache[key]) {');
    lines.push('      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;');
    lines.push('      const code = decoded;');
    lines.push('      _vjaCache[key] = new AsyncFunction("vja", "event", code + "\\n//# sourceURL=vja://" + key);');
    lines.push('    }');

    lines.push('    await _vjaCache[key](window.vja, event || null);');
    lines.push('    // 正常終了時: 握りつぶされたエラーがあればdebugで詳細出力');
    lines.push('    if (window._vjaLastError) {');
    lines.push('      window.vja?.log?.debug?.(_vjaErrDetail(label, key, window._vjaLastError));');
    lines.push('      window.vja?.log?.warn?.(label + " 実行失敗（エラーあり）");');
    lines.push('      window.vja?.app?.reportRuntimeError?.(_vjaBuildErrReport(widgetName, eventName, window._vjaLastError, "swallowed", decoded));');
    lines.push('    } else {');
    lines.push('');
    lines.push('    }');
    lines.push('  } catch(e) {');
    lines.push('    const msg = e?.message || String(e);');
    lines.push('    window.vja?.log?.error?.(label + " 実行エラー: " + msg);');
    lines.push('    // エラー終了時: スローエラーを優先してdebugで詳細出力');
    lines.push('    window.vja?.log?.debug?.(_vjaErrDetail(label, key, e));');
    lines.push('    window.vja?.app?.reportRuntimeError?.(_vjaBuildErrReport(widgetName, eventName, e, "thrown", decoded));');
    lines.push('    await window.vja?.app?.showDialog?.("イベントエラー:\\n" + msg)?.catch(() => {});');
    lines.push('  } finally {');
    lines.push('    delete _vjaRunningKeys[key];');
    lines.push('  }');
    lines.push('};');
    lines.push('// エラー詳細のdebug出力を生成する共通関数');
    lines.push('function _vjaErrDetail(label, key, e) {');
    lines.push('  try {');
    lines.push('    var decoded = decodeURIComponent(escape(atob(_vjaB64[key])));');
    lines.push('    var codeLines = decoded.split("\\n");');
    lines.push('    var errLine = (e && e.line) ? e.line - 2 : null; // AsyncFunctionが先頭に2行追加するためオフセット補正');
    lines.push('    var errCol = (e && e.column) ? e.column : null;');
    lines.push('    var start = errLine ? Math.max(0, errLine - 3) : 0;');
    lines.push('    var end = errLine ? Math.min(codeLines.length - 1, errLine + 1) : codeLines.length - 1;');
    lines.push('    var excerpt = codeLines.slice(start, end + 1).map(function(l, i) {');
    lines.push('      var lineNo = start + i + 1;');
    lines.push('      var marker = lineNo === errLine ? " >" : "  ";');
    lines.push('      return marker + " " + String(lineNo).padStart(3) + ": " + l;');
    lines.push('    }).join("\\n");');
    lines.push('    var location = errLine ? " (" + errLine + "行目" + (errCol ? " " + errCol + "列" : "") + ")" : "";');
    lines.push('    return label + " エラー詳細: " + (e && e.name ? e.name : "") + ": " + (e && e.message ? e.message : String(e)) + location + "\\n" + excerpt;');
    lines.push('  } catch(_) { return label + " エラー詳細取得失敗"; }');
    lines.push('}');

    lines.push("document.addEventListener('DOMContentLoaded', function() {");
    // datagrid共通HTML生成関数を定義（初期表示・setData共通）
    const hasDatagrid = (form.widgets || []).some((w: any) => w.tag === "datagrid");
    if (hasDatagrid) {
        lines.push(`  // ── datagrid 設計仕様 ──────────────────────────────────`);
        lines.push(`  // 1. ヘッダー・データは常に colDefs の定義順で生成する`);
        lines.push(`  // 2. カラム名が no/No/NO の場合：`);
        lines.push(`  //    DBに同名キーがあればその値、なければ行番号（i+1）を表示`);
        lines.push(`  // 3. カラム名がそれ以外の場合：`);
        lines.push(`  //    row[カラム名]（大文字小文字を区別しない）で値を取得`);
        lines.push(`  // 4. colDefs に No がない場合：No列は表示しない`);
        lines.push(`  // 5. 表示名が設定されている場合はヘッダーに表示名を使用、`);
        lines.push(`  //    省略時はカラム名を使用`);
        lines.push(`  // ────────────────────────────────────────────────────────`);
        // 書き込み可能モードの値のモデル（shared/datagrid-model.ts。外の変数に依存しない関数なので、本文をそのまま埋め込む）
        lines.push("  window._vjaCreateGridModel = " + createGridModel.toString() + ";");
        lines.push("  window._vjaParseTsvGrid = " + parseTsvGrid.toString() + ";");
        lines.push("  window._vjaToTsvGrid = " + toTsvGrid.toString() + ";");
        lines.push("  window._vjaBuildSortView = " + buildSortView.toString() + ";");
        lines.push("  window._vjaBuildFilterView = " + buildFilterView.toString() + ";");
        lines.push("  window._vjaDistinctValues = " + distinctValues.toString() + ";");
        lines.push("  window._vjaParseColumnDefs = " + parseColumnDefs.toString() + ";");
        lines.push("  window._vjaFormatCell = " + formatCellValue.toString() + ";");
        lines.push("  window._vjaParseColumnRules = " + parseColumnRules.toString() + ";");
        lines.push("  window._vjaValidateCell = " + validateCell.toString() + ";");
        lines.push("  window._vjaMatchCellColor = " + matchCellColor.toString() + ";");
        lines.push("  window._vjaAggregate = " + aggregateValues.toString() + ";");
        lines.push(`  window._buildDatagridHtml = function(el, rows, options) {`);
        lines.push(`    options = options || {};`);
        lines.push(`    const colDefs = window._vjaParseColumnDefs(el.dataset.columns || "");`);
        lines.push(`    const rules = window._vjaParseColumnRules(el.dataset.rules || "");`);
        lines.push(`    const bc = el.dataset.borderColor || "#cccccc";`);
        lines.push(`    const hbg = el.dataset.headerBg || "#4a4a6a";`);
        lines.push(`    const hfg = el.dataset.headerFg || "#ffffff";`);
        lines.push(`    const rowBg = el.dataset.rowBg || "#ffffff";`);
        lines.push(`    const rowAltBg = el.dataset.rowAltBg || "#f5f5f5";`);
        lines.push(`    const rowFg = el.dataset.rowFg || "#000000";`);
        // 行の高さは固定（仮想スクロールで、見える範囲の行だけを描くため）。全行をスクロールで見られる（2026-12-15）
        lines.push(`    const rowH = parseInt(el.dataset.rowHeight) || 24;`);
        lines.push(`    const headH = parseInt(el.dataset.headerHeight) || 28;`);
        lines.push(`    const allRows = rows || [];`);
        lines.push(`    // セットしたデータを保持（vja.widget.get()で取得可能にする）`);
        lines.push(`    window._vjaDatagridStore = window._vjaDatagridStore || {};`);
        lines.push(`    window._vjaDatagridStore[el.id] = allRows;`);
        // 書き込み可能モード（編集可=はい）: 値のモデルを作る。setData し直すたびに、選択・編集・履歴・変更の印をリセットする
        lines.push(`    const editable = el.dataset.editable === "1";`);
        lines.push(`    const model = editable ? window._vjaCreateGridModel(allRows) : null;`);
        lines.push(`    el._vjaModel = model; el._vjaSel = null; el._vjaAnchor = null; el._vjaSelTd = null; el._vjaDrag = false; el._vjaEdit = null; el._vjaExtra = 0; el._vjaTds = {}; el._vjaSelRow = null;`);
        lines.push(`    if (editable) { el.style.outline = "none"; }`);
        lines.push(`    const fontFamily = el.dataset.fontFamily || "";`);
        lines.push(`    const fontWeight = el.dataset.fontBold || "normal";`);
        lines.push(`    const fontStyle = (fontFamily ? "font-family:" + fontFamily + ";" : "") + "font-weight:" + fontWeight + ";";`);
        lines.push(`    const sortable = el.dataset.sortable === "1";`);
        lines.push(`    const resizable = el.dataset.resizable === "1";`);
        lines.push(`    const showCount = el.dataset.showCount === "1";`);
        // 先頭列の固定（左からN列。見出し・本文・集計行を position:sticky で固定し、最後の固定列の右に境目の影を出す）
        lines.push(`    const frozenN = Math.max(0, Math.min(parseInt(el.dataset.frozenCols) || 0, colDefs.length));`);
        lines.push(`    const csvExport = el.dataset.csvExport === "1";`);
        lines.push(`    const edgeSh = "3px 0 3px -2px rgba(0,0,0,.3)";`);
        lines.push(`    const filterable = el.dataset.filterable === "1";`);
        lines.push(`    el._vjaFilter = filterable ? (el._vjaFilter || { cols: {}, quick: "" }) : { cols: {}, quick: "" };`);
        lines.push(`    if (filterable) { el.style.outline = "none"; el.tabIndex = 0; }`);
        lines.push(`    el._vjaSort = sortable ? (el._vjaSort || []) : [];`);
        lines.push(`    const thStyle = "padding:3px 6px;border-style:solid;border-width:0 1px 1px 0;border-color:" + bc + ";text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:" + headH + "px;box-sizing:border-box;" + fontStyle;`);
        lines.push(`    const tdStyle = "padding:2px 6px;border-style:solid;border-width:0 1px 1px 0;border-color:" + bc + ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:" + rowH + "px;box-sizing:border-box;" + fontStyle;`);
        lines.push(`    // ── ヘッダー生成（colDefsの定義順） ──`);
        lines.push(`    const thead = el.querySelector("thead");`);
        lines.push(`    if (thead) {`);
        lines.push(`      const headerRow = document.createElement("tr");`);
        lines.push(`      headerRow.style.cssText = "background:" + hbg + ";color:" + hfg + ";position:sticky;top:0;z-index:3";`);
        lines.push(`      const ths = [];`);
        lines.push(`      colDefs.forEach(function(cd, ci) {`);
        lines.push(`        const th = document.createElement("th");`);
        lines.push(`        const fixedW = el._vjaColW && el._vjaColW[cd.label.toLowerCase()];`);
        lines.push(`        th.style.cssText = thStyle + (cd.align ? ";text-align:" + cd.align : "") + ";width:" + (fixedW ? fixedW + "px" : cd.width + "%");`);
        // 絞り込み可の時は、見出しを「文字(span)＋▾(span)」にする（▾のクリックは並べ替え・HeaderClickを出さない）
        lines.push(`        let lab = th, btn = null, hd = null;`);
        lines.push(`        if (!filterable && !resizable) th.textContent = cd.displayName || cd.label;`);
        lines.push(`        else {`);
        lines.push(`          lab = document.createElement("span"); lab.textContent = cd.displayName || cd.label; th.appendChild(lab);`);
        // 幅が足りない時は列名だけを省略し、▲▼と▾は常に見せる（最大幅は _vjaMarkSort が決める）
        lines.push(`          lab.style.cssText = "display:inline-block;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom";`);
        lines.push(`          if (filterable && cd.label.toLowerCase() !== "no") {`);
        lines.push(`            btn = document.createElement("span"); btn.textContent = "\u25BE"; btn.title = "絞り込み";`);
        lines.push(`            btn.style.cssText = "cursor:pointer;margin-left:6px;padding:0 3px";`);
        lines.push(`            (function(colName, b) { b.addEventListener("click", function(e) { e.stopPropagation(); if (el._vjaApi) el._vjaApi.openFilter(colName, b); }); })(cd.label, btn);`);
        lines.push(`            th.appendChild(btn);`);
        lines.push(`          }`);
        lines.push(`        }`);
        // 列幅変更可: 見出しの右端を掴んでドラッグ（見出しのクリック＝並べ替え・HeaderClickは出さない）
        lines.push(`        if (resizable) {`);
        lines.push(`          th.style.position = "relative";`);
        lines.push(`          hd = document.createElement("span");`);
        lines.push(`          hd.title = "ドラッグで列の幅を変える";`);
        lines.push(`          hd.style.cssText = "position:absolute;top:0;right:0;width:6px;height:100%;cursor:col-resize";`);
        lines.push(`          hd.addEventListener("click", function(e) { e.stopPropagation(); });`);
        lines.push(`          hd.addEventListener("dblclick", function(e) { e.preventDefault(); e.stopPropagation(); el._vjaAutoFit(cd.label.toLowerCase()); });`);
        lines.push(`          hd.addEventListener("mousedown", function(e) { el._vjaStartResize(e, cd.label.toLowerCase()); });`);
        lines.push(`          th.appendChild(hd);`);
        lines.push(`        }`);
        lines.push(`        ths.push({ th: th, cd: cd, lab: lab, btn: btn, hd: hd, mk: null });`);
        lines.push(`        th.style.cursor = "pointer";`);
        lines.push(`        if (ci < frozenN) { th.style.position = "sticky"; th.style.zIndex = "1"; th.style.background = "inherit"; if (ci === frozenN - 1) th.style.boxShadow = edgeSh; }`);
        lines.push(`        (function(colName) {`);
        lines.push(`          th.addEventListener("click", function(e) {`);
        lines.push(`            e.stopPropagation();`);
        lines.push(`            if (sortable && el._vjaApi) el._vjaApi.sortBy(colName, !!e.shiftKey);`);
        lines.push(`            const _hcEventData = { type: "headerClick", column: colName };`);
        lines.push(`            _vjaRun(el.id, "HeaderClick", e, _hcEventData);`);
        lines.push(`            _vjaRun(el.id, "Click", e, _hcEventData);`);
        lines.push(`          });`);
        lines.push(`        })(cd.label);`);
        lines.push(`        headerRow.appendChild(th);`);
        lines.push(`      });`);
        lines.push(`      thead.innerHTML = "";`);
        lines.push(`      thead.appendChild(headerRow);`);
        // 列幅のドラッグ変更。幅（px）は el._vjaColW に覚える（setDataをまたいで保つ。保存はしない＝再実行で定義値に戻る）。
        // 初めて掴んだ時に全列を今のpx幅に固定し、掴んだ列だけを増減する（表全体の幅が変わり、足りない分は横スクロール）
        lines.push(`      el._vjaApplyColW = function() {`);
        lines.push(`        const w = el._vjaColW, tbl = el.querySelector("table");`);
        lines.push(`        if (!w || !tbl) return;`);
        lines.push(`        let sum = 0;`);
        lines.push(`        ths.forEach(function(t) { const px = w[t.cd.label.toLowerCase()]; if (px) { t.th.style.width = px + "px"; sum += px; } });`);
        lines.push(`        tbl.style.width = sum + "px";`);
        lines.push(`        if (el._vjaApplyFrozen) el._vjaApplyFrozen();`);
        lines.push(`      };`);
        lines.push(`      el._vjaStartResize = function(e, key) {`);
        lines.push(`        e.preventDefault(); e.stopPropagation();`);
        lines.push(`        if (!el._vjaColW) { el._vjaColW = {}; ths.forEach(function(t) { el._vjaColW[t.cd.label.toLowerCase()] = t.th.getBoundingClientRect().width; }); }`);
        lines.push(`        const x0 = e.clientX, w0 = el._vjaColW[key];`);
        lines.push(`        const move = function(ev) { el._vjaColW[key] = Math.max(24, w0 + ev.clientX - x0); el._vjaApplyColW(); };`);
        lines.push(`        const up = function() { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); if (el._vjaPaint) el._vjaPaint(); };`);
        lines.push(`        document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);`);
        lines.push(`      };`);
        // 自動幅（つまみのダブルクリック）: 見出しと、今描いている行（と集計行）の文字幅の最大に合わせる。上限なし。
        // 全行は測らない（仮想スクロールのため、描いていない行はDOMに無い）。幅は _vjaColW に入れる（ドラッグと同じ扱い）
        lines.push(`      el._vjaAutoFit = function(key) {`);
        lines.push(`        const ti = ths.findIndex(function(t) { return t.cd.label.toLowerCase() === key; });`);
        lines.push(`        if (ti < 0) return;`);
        lines.push(`        if (!el._vjaColW) { el._vjaColW = {}; ths.forEach(function(t) { el._vjaColW[t.cd.label.toLowerCase()] = t.th.getBoundingClientRect().width; }); }`);
        lines.push(`        const probe = document.createElement("span");`);
        lines.push(`        probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0";`);
        lines.push(`        el.appendChild(probe);`);
        lines.push(`        let max = 0;`);
        lines.push(`        const grow = function(node, text, bold) {`);
        lines.push(`          const cs = getComputedStyle(node);`);
        lines.push(`          probe.style.fontFamily = cs.fontFamily; probe.style.fontSize = cs.fontSize; probe.style.fontStyle = cs.fontStyle;`);
        lines.push(`          probe.style.fontWeight = bold ? "bold" : cs.fontWeight;`);
        lines.push(`          probe.textContent = text;`);
        lines.push(`          max = Math.max(max, probe.getBoundingClientRect().width + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + 2);`);
        lines.push(`        };`);
        lines.push(`        const t0 = ths[ti];`);
        lines.push(`        grow(t0.th, t0.lab.textContent, false);`);
        lines.push(`        if (t0.btn) max += t0.btn.getBoundingClientRect().width + 6;`);
        lines.push(`        if (t0.mk) max += t0.mk.getBoundingClientRect().width + 4;`);
        lines.push(`        Array.from(el.querySelector("tbody").children).forEach(function(tr) { if (tr._di == null) return; const td = tr.children[ti]; if (td) grow(td, td.textContent, false); });`);
        lines.push(`        const tf = el.querySelector("tfoot");`);
        lines.push(`        if (tf && tf.rows[0] && tf.rows[0].cells[ti]) grow(tf.rows[0].cells[ti], tf.rows[0].cells[ti].textContent, true);`);
        lines.push(`        el.removeChild(probe);`);
        lines.push(`        el._vjaColW[key] = Math.max(24, Math.ceil(max));`);
        lines.push(`        el._vjaApplyColW();`);
        lines.push(`        if (el._vjaPaint) el._vjaPaint();`);
        lines.push(`      };`);
        lines.push(`      if (el._vjaColW) el._vjaApplyColW();`);
        // 並べ替えの印（▲昇順 ▼降順。複数列は番号付き）。見出しクリックのたびに付け替える
        lines.push(`      el._vjaMarkSort = function() {`);
        lines.push(`        ths.forEach(function(t) {`);
        lines.push(`          const base = t.cd.displayName || t.cd.label;`);
        lines.push(`          const k = el._vjaSort.findIndex(function(x) { return x.label.toLowerCase() === t.cd.label.toLowerCase(); });`);
        lines.push(`          const many = el._vjaSort.length > 1;`);
        lines.push(`          const mark = k < 0 ? "" : (el._vjaSort[k].dir > 0 ? "\u25B2" : "\u25BC") + (many ? (k + 1) : "");`);
        lines.push(`          if (t.lab === t.th) { t.lab.textContent = mark ? base + " " + mark : base; return; }`);
        lines.push(`          if (t.mk) { t.th.removeChild(t.mk); t.mk = null; }`);
        lines.push(`          if (mark) {`);
        lines.push(`            t.mk = document.createElement("span"); t.mk.textContent = mark; t.mk.style.cssText = "margin-left:4px";`);
        lines.push(`            t.th.insertBefore(t.mk, t.btn || t.hd);`);
        lines.push(`          }`);
        lines.push(`          // 記号の幅はフォントで変わるので、実際に測る（非表示の間は測れず0になるので、おおよその値を使う）`);
        lines.push(`          const wd = function(e, gap) { return e ? (e.getBoundingClientRect().width || 12) + gap : 0; };`);
        lines.push(`          t.lab.style.maxWidth = "calc(100% - " + Math.ceil(wd(t.btn, 6) + wd(t.mk, 4)) + "px)";`);
        lines.push(`        });`);
        lines.push(`      };`);
        lines.push(`      el._vjaMarkSort();`);
        // 絞り込み中の列は、▾の色を変える
        lines.push(`      el._vjaMarkFilter = function() {`);
        lines.push(`        ths.forEach(function(t) { if (t.btn) { const on = !!el._vjaFilter.cols[t.cd.label.toLowerCase()]; t.btn.style.color = on ? "#fbbf24" : ""; t.btn.style.fontWeight = on ? "bold" : "normal"; } });`);
        lines.push(`      };`);
        lines.push(`      el._vjaMarkFilter();`);
        lines.push(`    }`);
        pushJs(String.raw`
    // ── ボディ生成（colDefsの定義順。見える範囲の行だけ描く仮想スクロール。書き込み可能モードは範囲選択・編集・コピー・貼り付け・Undo・変更の印も扱う） ──
    const tbody = el.querySelector("tbody");
    if (tbody) {
      const OVER = 5;
      const isNoCol = function(ci) { return !!colDefs[ci] && colDefs[ci].label.toLowerCase() === "no"; };
      const editCols = colDefs.map(function(cd, ci) { return ci; }).filter(function(ci) { return !isNoCol(ci); });
      // 列の規則（datagrid-rules.ts）。編集不可の列は、打ち込み・貼り付け・削除から飛ばす（選択とコピーはできる）
      const ruleOf = function(ci) { return colDefs[ci] ? rules[colDefs[ci].label.toLowerCase()] : null; };
      const isLocked = function(ci) { const r = ruleOf(ci); return isNoCol(ci) || !!(r && r.readonly); };
      // 集計行（規則の「集計=」）。集計の列が1つでもあれば、表の最下部に1行（高さ rowH）を固定で出す
      const aggCols = colDefs.map(function(cd, ci) { return ci; }).filter(function(ci) { const r = ruleOf(ci); return !!r && !!r.agg && !isNoCol(ci); });
      const footH = aggCols.length ? rowH : 0;
      // チェック列（☑/☐。クリックかSpaceで切り替え、文字の編集には入らない）と、選択列（プルダウン）
      const isCheck = function(ci) { const r = ruleOf(ci); return !!model && !!r && !!r.check; };
      const choicesOf = function(ci) { const r = ruleOf(ci); return (model && r && r.choices && r.choices.length) ? r.choices : null; };
      // セルの検証（書き込み可能モードの時だけ）。全列が空の行は対象にしない（使っていない空行が、必須で全部エラーになるのを避ける）
      const rowUsed = function(di) { return colDefs.some(function(cd, ci) { return !isNoCol(ci) && String(model.get(di, cd.label)) !== ""; }); };
      const cellErr = function(di, ci) {
        if (!model || isNoCol(ci)) return "";
        const r = ruleOf(ci);
        if (!r || !rowUsed(di)) return "";
        return window._vjaValidateCell(model.get(di, colDefs[ci].label), r);
      };
      const firstCol = editCols.length ? editCols[0] : 0;
      const lastCol = editCols.length ? editCols[editCols.length - 1] : 0;
      // CellChange は、1回の操作（編集・貼り付け・削除・Undo/Redo）につき1回だけ出す。全部のセルは changes に入る（_vjaRun は同じイベントの連続発火を止めるため）
      const fire = function(changes0) {
        if (!changes0 || !changes0.length) return;
        // 検証エラーのセルには error（理由）を足す。モデルの履歴を汚さないよう、写しを作って足す
        const changes = changes0.map(function(c) {
          const ci = colDefs.findIndex(function(cd) { return cd.label.toLowerCase() === String(c.column).toLowerCase(); });
          const er = ci >= 0 ? cellErr(c.row, ci) : "";
          return er ? Object.assign({}, c, { error: er }) : c;
        });
        const c0 = changes[0];
        _vjaRun(el.id, "CellChange", null, { type: "cellChange", row: c0.row, column: c0.column, value: c0.value, oldValue: c0.oldValue, changes: changes });
      };
      // 並べ替え中は、表示する行の順（元データの添字の一覧 vis）を別に持つ。画面の行 s → 元データの行 dRow(s)。元データは動かさない
      let countEl = null;
      if (showCount) {
        if (!el._vjaCountEl) {
          const box = document.createElement("div");
          box.style.cssText = "position:sticky;bottom:0;left:0;z-index:3;height:0;overflow:visible;pointer-events:none";
          const sp = document.createElement("span");
          sp.style.cssText = "position:absolute;right:4px;bottom:" + (footH + 2) + "px;background:rgba(255,255,255,.88);color:#333;border:1px solid #ccc;font:11px sans-serif;padding:1px 6px;white-space:nowrap";
          sp.textContent = "";
          box.appendChild(sp);
          el.appendChild(box);
          el._vjaCountEl = box; el._vjaCountSp = sp;
        }
        countEl = el._vjaCountEl;
      }
      // CSV出力ボタン（左下。「N 件」と同じ作り）。押すと el._vjaExportCsv（setDataのたびに最新の関数へ付け替える）を呼ぶ
      if (csvExport && !el._vjaCsvBox) {
        const cbox = document.createElement("div");
        cbox.style.cssText = "position:sticky;bottom:0;left:0;z-index:3;height:0;overflow:visible;pointer-events:none";
        const cb = document.createElement("span");
        cb.textContent = "CSV"; cb.title = "表をCSVファイルに書き出す";
        cb.style.cssText = "position:absolute;left:4px;bottom:" + (footH + 2) + "px;background:rgba(255,255,255,.88);color:#333;border:1px solid #999;font:11px sans-serif;padding:1px 8px;cursor:pointer;pointer-events:auto;user-select:none";
        cb.addEventListener("click", function(e) { e.stopPropagation(); if (el._vjaExportCsv) el._vjaExportCsv(); });
        cb.addEventListener("mousedown", function(e) { e.stopPropagation(); });
        cbox.appendChild(cb);
        el.appendChild(cbox);
        el._vjaCsvBox = cbox;
      }
      let vis = null;
      // 絞り込み → 並べ替えの順に、表示する行を決める
      const makeVis = function() {
        const f = el._vjaFilter;
        const fcols = Object.keys(f.cols).map(function(k) { return f.cols[k]; });
        const base = (filterable && (fcols.length || f.quick)) ? window._vjaBuildFilterView(allRows, fcols, f.quick, colDefs.map(function(cd) { return cd.label; })) : null;
        vis = (sortable && el._vjaSort.length) ? window._vjaBuildSortView(allRows, el._vjaSort, base || undefined) : base;
      };
      makeVis();
      const dRow = function(s) { return vis ? vis[s] : s; };
      const dLen = function() { return vis ? vis.length : allRows.length; };
      const rowLimit = function() { return vis ? vis.length : (model ? model.MAX_ROWS : allRows.length); };
      const viewRowsNow = function() { return Math.max(1, Math.ceil(((el.clientHeight || 400) - headH) / rowH)); };
      const spacer = function(n) {
        const tr = document.createElement("tr");
        tr.style.height = (n * rowH) + "px";
        const td = document.createElement("td");
        td.colSpan = colDefs.length || 1;
        td.style.cssText = "padding:0;border:0";
        tr.appendChild(td);
        return tr;
      };
      const cellText = function(row, cd, i) {
        if (cd.label.toLowerCase() === "no") {
          const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === "no"; });
          const startNo = (options.startNo != null ? parseInt(options.startNo) : 1);
          return dbKey != null ? String(row[dbKey]) : String(startNo + i);
        }
        const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === cd.label.toLowerCase(); });
        const val = dbKey != null ? row[dbKey] : "";
        return val == null ? "" : String(val);
      };
      // 表示用の文字列（列に書式があれば、数値を整える。値は変えない）。編集を始める時・コピーは、cellTextの元の値
      const cellShow = function(row, cd, i) {
        const t = cellText(row, cd, i);
        // チェック列（書き込み可能モードの時だけ）: true は ☑、空は ☐。それ以外の値は、そのまま見せる（検証エラーの印と一緒に見える）
        const rl = model ? rules[cd.label.toLowerCase()] : null;
        if (rl && rl.check) return t === "true" ? "\u2611" : (t === "" ? "\u2610" : t);
        return (cd.format && cd.label.toLowerCase() !== "no") ? window._vjaFormatCell(t, cd.format) : t;
      };
      // ── 選択（基準 el._vjaAnchor と 現在位置 el._vjaSel の2点が作る長方形） ──
      const rng = function() {
        const a = el._vjaAnchor || el._vjaSel, s = el._vjaSel;
        if (!s) return null;
        return { r1: Math.min(a.r, s.r), r2: Math.max(a.r, s.r), c1: Math.min(a.c, s.c), c2: Math.max(a.c, s.c) };
      };
      const focusProxy = function() { if (el._vjaProxy) { try { el._vjaProxy.focus({ preventScroll: true }); } catch (x) { el._vjaProxy.focus(); } } };
      const paint = function() {
        const g = rng();
        let tipTd = null;
        Object.keys(el._vjaTds).forEach(function(key) {
          const td = el._vjaTds[key];
          const p = key.split("|"), r = Number(p[0]), c = Number(p[1]);
          const inR = !!g && r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
          const dirty = model.isDirty(dRow(r), colDefs[c].label);
          const inRow = !!g && r >= g.r1 && r <= g.r2;
          td.style.background = inR ? "#dbeafe" : (td._cc || (dirty ? "#fff3bf" : (inRow ? "#eff6ff" : (td._fz ? "inherit" : ""))));
          const act = !!el._vjaSel && el._vjaSel.r === r && el._vjaSel.c === c;
          td.style.outline = act ? "2px solid #3b82f6" : "";
          td.style.outlineOffset = act ? "-2px" : "";
          if (td._arrow) td._arrow.style.display = act ? "inline-block" : "none";
          if (act) {
            el._vjaSelTd = td;
            tipTd = td;
            if (el._vjaProxy && td.getBoundingClientRect) {
              // 見えない入力欄を、選択セルの位置へ置く（日本語入力の候補窓がセルの近くに出る）
              const tr0 = td.getBoundingClientRect(), er = el.getBoundingClientRect();
              el._vjaProxy.style.left = (tr0.left - er.left + el.scrollLeft) + "px";
              el._vjaProxy.style.top = (tr0.top - er.top + el.scrollTop) + "px";
            }
          }
        });
        // 選択中のセルが検証エラーなら、セルの下に理由の吹き出しを出す（行の高さは固定なので、行ごとの欄は取れない）
        const tip = el._vjaTip;
        if (tip) {
          if (tipTd && tipTd._err && !el._vjaEdit && !el._vjaListSt && tipTd.getBoundingClientRect) {   // 選択列のリストが開いている間は、リストに重なるので出さない
            const tr1 = tipTd.getBoundingClientRect(), er1 = el.getBoundingClientRect();
            tip.textContent = "\u26A0 " + tipTd._err;
            tip.style.left = (tr1.left - er1.left + el.scrollLeft) + "px";
            tip.style.top = (tr1.top - er1.top + el.scrollTop + rowH) + "px";
            tip.style.display = "block";
          } else tip.style.display = "none";
        }
      };
      el._vjaPaint = paint;
      const reveal = function(r) {
        const top = headH + r * rowH, bottom = top + rowH;
        if (top < el.scrollTop + headH) el.scrollTop = top - headH;
        else if (bottom > el.scrollTop + (el.clientHeight || 400) - footH) el.scrollTop = bottom - (el.clientHeight || 400) + footH;
      };
      const setSel = function(r, c, extend) {
        r = Math.max(0, Math.min(rowLimit() - 1, r));
        c = Math.max(firstCol, Math.min(lastCol, c));
        if (!extend || !el._vjaAnchor) el._vjaAnchor = { r: r, c: c };
        el._vjaSel = { r: r, c: c };
        reveal(r);
        paint();
      };
      const moveSel = function(dr, dc, extend) {
        const s = el._vjaSel || { r: 0, c: firstCol };
        setSel(s.r + dr, s.c + dc, extend);
      };
      // 行全体の選択。基準(anchor)の行 a から、現在位置の行 r まで。現在位置＝打ち始めの対象は、r の行の先頭の編集列
      const selRowsTo = function(a, r) {
        const lim = rowLimit() - 1;
        a = Math.max(0, Math.min(lim, a)); r = Math.max(0, Math.min(lim, r));
        el._vjaAnchor = { r: a, c: lastCol };
        el._vjaSel = { r: r, c: firstCol };
        reveal(r);
        paint();
      };
      const endEdit = function(save, move) {
        const ed = el._vjaEdit;
        if (!ed) return;
        el._vjaEdit = null;
        const res = save && model ? model.setMany([{ r: dRow(ed.r), label: colDefs[ed.c].label, v: ed.value }]) : [];
        renderBody();
        if (move === "down") moveSel(1, 0, false);
        else if (move === "right") moveSel(0, 1, false);
        else if (move === "left") moveSel(0, -1, false);
        focusProxy();
        fire(res);
      };
      const makeEditor = function(ed) {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = ed.value;
        inp.style.cssText = "width:100%;height:100%;box-sizing:border-box;border:2px solid #3b82f6;padding:0 4px;margin:0;font:inherit;outline:none";
        inp.addEventListener("input", function() { if (el._vjaEdit === ed) ed.value = inp.value; });
        inp.addEventListener("keydown", function(e) {
          e.stopPropagation();
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fillEdit(); }
          else if (e.key === "Enter") { e.preventDefault(); endEdit(true, "down"); }
          else if (e.key === "Tab") { e.preventDefault(); endEdit(true, e.shiftKey ? "left" : "right"); }
          else if (e.key === "Escape") { e.preventDefault(); endEdit(false); }
        });
        inp.addEventListener("blur", function() { if (el._vjaEdit === ed) endEdit(true); });
        return inp;
      };
      const startEdit = function(r, c, initial) {
        if (!model || el._vjaEdit || isLocked(c) || isCheck(c)) return;
        closeList();
        el._vjaSel = { r: r, c: c };
        if (!el._vjaAnchor) el._vjaAnchor = { r: r, c: c };
        el._vjaEdit = { r: r, c: c, value: initial };
        renderBody();
        const ed = el._vjaEdit;
        if (ed && ed.input) { ed.input.focus(); try { ed.input.setSelectionRange(ed.value.length, ed.value.length); } catch (x) {} }
      };
      // 行の挿入・削除（右クリックメニュー・キー）。並べ替え・絞り込み中（vis がある間）と、選択が無い時は使えない
      const rowsOpOk = function() { return !!model && !vis && !!el._vjaSel; };
      // RowChange: type は他のイベントと同じくイベント自身の種類（rowChange）。action が insert / delete、row は先頭の行、count は行数
      const fireRow = function(op) {
        _vjaRun(el.id, "RowChange", null, { type: "rowChange", action: op.type, row: op.at, count: op.count });
      };
      // kind: "above"（選択行の上へ）/ "below"（下へ）/ "delete"。対象は選択範囲の行すべて（挿入は、選択した行数ぶん足す）
      const doRows = function(kind) {
        if (!rowsOpOk()) return;
        if (el._vjaEdit) endEdit(true);
        const g = rng(), n = g.r2 - g.r1 + 1;
        const res = kind === "delete" ? model.deleteRows(g.r1, n) : model.insertRows(kind === "above" ? g.r1 : g.r2 + 1, n);
        if (!res) return;
        renderBody();
        if (res.type === "insert") {   // 足した行を選択する（同じ列の範囲）
          setSel(res.at, g.c1, false); el._vjaSel = { r: res.at + res.count - 1, c: g.c2 }; paint();
        } else setSel(Math.min(res.at, Math.max(0, allRows.length - 1)), g.c1, false);
        fireRow(res);
      };
      const undo = function() { const res = model.undo(); renderBody(); fire(res); if (res.rowOp) fireRow(res.rowOp); };
      const redo = function() { const res = model.redo(); renderBody(); fire(res); if (res.rowOp) fireRow(res.rowOp); };
      const discard = function() { model.discard(); renderBody(); };
      // 選択範囲を、文字列の二次元配列にする（コピー・切り取り用）
      const rangeMatrix = function() {
        const g = rng(); const m = [];
        if (!g) return m;
        for (let r = g.r1; r <= g.r2; r++) { const line = []; for (let c = g.c1; c <= g.c2; c++) line.push(String(model.get(dRow(r), colDefs[c].label))); m.push(line); }
        return m;
      };
      const clearRange = function() {
        const g = rng(); const list = [];
        if (!g) return;
        for (let r = g.r1; r <= Math.min(g.r2, dLen() - 1); r++) for (let c = g.c1; c <= g.c2; c++) if (!isLocked(c)) list.push({ r: dRow(r), label: colDefs[c].label, v: "" });
        const res = model.setMany(list);
        renderBody();
        fire(res);
      };
      // 下・右へのコピー（Ctrl+D / Ctrl+R）。範囲の先頭行（左端列）の値を、残りの行（列）へ入れる。範囲が1行（1列）だけなら、1つ上（左）の値を入れる
      const fillRange = function(dir) {
        const g = rng();
        if (!model || !g) return;
        const down = dir === "down", list = [];
        const single = down ? g.r1 === g.r2 : g.c1 === g.c2;
        const src = (down ? g.r1 : g.c1) - (single ? 1 : 0);
        if (src < (down ? 0 : firstCol)) return;   // 右コピーの元が、No列より左（編集列の外）になる時は何もしない
        for (let r = g.r1; r <= Math.min(g.r2, rowLimit() - 1); r++) for (let c = g.c1; c <= g.c2; c++) {
          if (isLocked(c) || (down ? r === src : c === src)) continue;
          const sr = down ? src : r, sc = down ? c : src;
          list.push({ r: dRow(r), label: colDefs[c].label, v: String(model.get(dRow(sr), colDefs[sc].label)) });
        }
        if (!list.length) return;
        const res = model.setMany(list);
        renderBody();
        fire(res);
      };
      // Ctrl+Enter（編集中）: 入力した値を、選択範囲の全セルへ入れて確定する。1セルだけなら普通のEnter（下へ移動）
      const fillEdit = function() {
        const ed = el._vjaEdit, g = rng();
        if (!ed) return;
        if (!g || (g.r1 === g.r2 && g.c1 === g.c2)) { endEdit(true, "down"); return; }
        el._vjaEdit = null;
        const list = [];
        for (let r = g.r1; r <= Math.min(g.r2, rowLimit() - 1); r++) for (let c = g.c1; c <= g.c2; c++) if (!isLocked(c) && !isCheck(c)) list.push({ r: dRow(r), label: colDefs[c].label, v: ed.value });
        const res = model.setMany(list);
        renderBody();
        focusProxy();
        fire(res);
      };
      const pasteText = function(text) {
        const s = el._vjaSel, g = rng();
        if (!s || !g) return;
        const m = window._vjaParseTsvGrid(text);
        if (!m.length) return;
        const r0 = g.r1, c0 = g.c1, list = [];
        let maxC = 0;
        m.forEach(function(line, i) { line.forEach(function(v, j) {
          const c = c0 + j;
          if (c > lastCol || isLocked(c) || r0 + i >= rowLimit()) return;   // 並べ替え中は、既存の行からはみ出した分を切り捨てる
          list.push({ r: dRow(r0 + i), label: colDefs[c].label, v: v });
          if (j > maxC) maxC = j;
        }); });
        const res = model.setMany(list);
        el._vjaAnchor = { r: r0, c: c0 };
        el._vjaSel = { r: Math.min(rowLimit() - 1, r0 + m.length - 1), c: Math.min(lastCol, c0 + maxC) };
        renderBody();
        fire(res);
      };
      const closeMenu = function() { if (el._vjaMenu && el._vjaMenu.parentNode) el._vjaMenu.parentNode.removeChild(el._vjaMenu); el._vjaMenu = null; };
      // 選択列のリスト（Enter/F2/ダブルクリック/▾で開く。↑↓で動かし、Enterかクリックで確定、Escで閉じる。キーは見えない入力欄が受ける）
      const closeList = function() {
        const had = !!el._vjaList;
        if (el._vjaList && el._vjaList.parentNode) el._vjaList.parentNode.removeChild(el._vjaList);
        el._vjaList = null; el._vjaListSt = null;
        if (had) paint();   // 隠していたエラーの吹き出しを戻す
      };
      const paintList = function() {
        const st = el._vjaListSt;
        if (!st || !el._vjaList) return;
        Array.from(el._vjaList.children).forEach(function(d, k) { d.style.background = k === st.idx ? "#dbeafe" : ""; });
      };
      const commitList = function(v) {
        const st = el._vjaListSt;
        if (!st) return;
        closeList();
        const res = model.setMany([{ r: dRow(st.r), label: colDefs[st.c].label, v: v }]);
        renderBody();
        focusProxy();
        fire(res);
      };
      const openList = function(r, c) {
        const ch = choicesOf(c);
        if (!ch || isLocked(c)) return;
        closeList();
        const td = el._vjaTds[r + "|" + c];
        const rc = td && td.getBoundingClientRect ? td.getBoundingClientRect() : { left: 0, bottom: 0 };
        const cur = String(model.get(dRow(r), colDefs[c].label));
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:" + (rc.left || 0) + "px;top:" + (rc.bottom || 0) + "px;z-index:99999;background:#fff;color:#000;border:1px solid #999;box-shadow:2px 2px 6px rgba(0,0,0,.3);font:12px sans-serif;min-width:90px;max-height:240px;overflow:auto";
        ch.forEach(function(v) {
          const d = document.createElement("div");
          d.textContent = v;
          d.style.cssText = "padding:3px 12px;cursor:pointer;white-space:nowrap";
          d.addEventListener("mousedown", function(ev) { ev.preventDefault(); ev.stopPropagation(); commitList(v); });
          box.appendChild(d);
        });
        document.body.appendChild(box);
        el._vjaList = box;
        el._vjaListSt = { r: r, c: c, ch: ch, idx: ch.indexOf(cur) };
        paintList();
        paint();   // エラーの吹き出しを隠す
        setTimeout(function() { document.addEventListener("mousedown", closeList, { once: true }); }, 0);
      };
      // チェックの切り替え（true ⇄ 空）。1セル（記号のクリック）と、選択範囲（Space。範囲の左上のチェックセルの反転値に、範囲内のチェックセルを揃える）
      const toggleCell = function(i, ci) {
        if (isLocked(ci)) return;
        const label = colDefs[ci].label, di = dRow(i);
        const res = model.setMany([{ r: di, label: label, v: String(model.get(di, label)) === "true" ? "" : "true" }]);
        renderBody();
        fire(res);
      };
      const toggleRange = function() {
        const g = rng(); const cells = [];
        if (!g) return;
        for (let r = g.r1; r <= Math.min(g.r2, rowLimit() - 1); r++) for (let c = g.c1; c <= g.c2; c++) if (isCheck(c) && !isLocked(c)) cells.push({ r: dRow(r), label: colDefs[c].label });
        if (!cells.length) return;
        const v = String(model.get(cells[0].r, cells[0].label)) === "true" ? "" : "true";
        const res = model.setMany(cells.map(function(x) { return { r: x.r, label: x.label, v: v }; }));
        renderBody();
        fire(res);
      };
      const menu = function(x, y, target) {
        closeMenu();
        // 右クリックしたセルが今の選択の外なら、そのセルを選び直す（意図しない行への挿入・削除を避ける）
        const rtd = target && target.closest ? target.closest("td") : null;
        if (rtd && rtd._r != null) {
          const g0 = rng();
          if (!(g0 && rtd._r >= g0.r1 && rtd._r <= g0.r2 && rtd._c >= g0.c1 && rtd._c <= g0.c2)) setSel(rtd._r, rtd._c, false);
        }
        else if (rtd && rtd._nr != null) {
          // No列を右クリックした行が、今の選択の行の外なら、その行を選び直す
          const g1 = rng();
          if (!(g1 && rtd._nr >= g1.r1 && rtd._nr <= g1.r2)) selRowsTo(rtd._nr, rtd._nr);
        }
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:" + x + "px;top:" + y + "px;z-index:99999;background:#fff;color:#000;border:1px solid #999;box-shadow:2px 2px 6px rgba(0,0,0,.3);font:12px sans-serif;min-width:150px";
        const items = [["元に戻す  (Ctrl+Z)", model.canUndo(), undo], ["やり直す  (Ctrl+Y)", model.canRedo(), redo], ["変更をすべて破棄", model.hasChanges(), discard], null,
          ["上に行を挿入  (Ctrl+Shift++)", rowsOpOk(), function() { doRows("above"); }], ["下に行を挿入", rowsOpOk(), function() { doRows("below"); }], ["選択行を削除  (Ctrl+-)", rowsOpOk(), function() { doRows("delete"); }]];
        items.forEach(function(it) {
          if (!it) { const sp = document.createElement("div"); sp.style.cssText = "border-top:1px solid #ddd;margin:2px 0"; box.appendChild(sp); return; }
          const d = document.createElement("div");
          d.textContent = it[0];
          d.style.cssText = "padding:5px 12px;" + (it[1] ? "cursor:pointer" : "color:#aaa");
          if (it[1]) d.addEventListener("mousedown", function(ev) { ev.preventDefault(); ev.stopPropagation(); closeMenu(); it[2](); });
          box.appendChild(d);
        });
        if (!rowsOpOk()) {
          const nt = document.createElement("div");
          nt.textContent = "\u203B並べ替え・絞り込みを解除すると、行の挿入・削除が使えます";
          nt.style.cssText = "padding:3px 12px;font-size:11px;color:#888";
          box.appendChild(nt);
        }
        document.body.appendChild(box);
        el._vjaMenu = box;
        setTimeout(function() { document.addEventListener("mousedown", closeMenu, { once: true }); }, 0);
      };
      let tfoot = null;
      if (footH) { const tbl = tbody.parentNode; tfoot = tbl.querySelector("tfoot") || tbl.appendChild(document.createElement("tfoot")); }
      // 集計行: 絞り込み後に見えている全行が対象（編集すると renderBody のたびに再計算）。ラベルは、集計の無い先頭の列（No列は除く）に出す
      const renderFoot = function() {
        if (!tfoot) return;
        const kinds = aggCols.map(function(ci) { return ruleOf(ci).agg; });
        const mixed = kinds.some(function(k) { return k !== kinds[0]; });
        const labelCi = colDefs.findIndex(function(cd, ci) { return !isNoCol(ci) && aggCols.indexOf(ci) < 0; });
        const n = dLen();
        const tr = document.createElement("tr");
        colDefs.forEach(function(cd, ci) {
          const td = document.createElement("td");
          td.style.cssText = tdStyle + "position:sticky;bottom:0;z-index:1;background:#e5e7eb;color:#000;font-weight:bold;" + (cd.align ? "text-align:" + cd.align + ";" : "");
          if (aggCols.indexOf(ci) >= 0) {
            const kind = ruleOf(ci).agg, vals = [];
            for (let s = 0; s < n; s++) vals.push(cellText(allRows[dRow(s)] || {}, cd, s));
            const v = window._vjaAggregate(vals, kind);
            td.textContent = (cd.format && kind !== "件数") ? window._vjaFormatCell(v, cd.format) : v;
          } else if (ci === labelCi) td.textContent = mixed ? "集計" : kinds[0];
          td.title = td.textContent;
          if (ci < frozenN) { td.style.zIndex = "2"; if (ci === frozenN - 1) td.style.boxShadow = edgeSh; }
          tr.appendChild(td);
        });
        tfoot.innerHTML = ""; tfoot.appendChild(tr);
      };
      // CSV書き出し（既存の vja.io.saveCsv を使う。ネイティブの保存ダイアログ・BOM付きUTF-8）。
      // 範囲選択が2セル以上ならその範囲、それ以外は全体。今の並び・絞り込みのまま、値は書式を掛けない元の文字列。0件でも見出しだけは出す
      const exportCsv = function() {
        const g = model ? rng() : null;
        const multi = !!g && ((g.r2 - g.r1) + (g.c2 - g.c1)) > 0;
        const c1 = multi ? g.c1 : 0, c2 = multi ? g.c2 : colDefs.length - 1;
        const r1 = multi ? g.r1 : 0, r2 = multi ? Math.min(g.r2, dLen() - 1) : dLen() - 1;
        const head = [], body = [];
        for (let ci = c1; ci <= c2; ci++) head.push(colDefs[ci].displayName || colDefs[ci].label);
        for (let s = r1; s <= r2; s++) {
          const row = allRows[dRow(s)] || {}, line = [];
          for (let ci = c1; ci <= c2; ci++) line.push(cellText(row, colDefs[ci], s));
          body.push(line);
        }
        if (window.vja && vja.io && vja.io.saveCsv) {
          const saving = body.length ? vja.io.saveCsv(body, (el.id || "grid") + ".csv", head) : vja.io.saveCsv([head], (el.id || "grid") + ".csv");
          // 書き込みに失敗した時だけ知らせる（保存できた時・キャンセルした時は何も出さない）
          Promise.resolve(saving).catch(function(e) { vja.app.showDialog(e.message); });
        }
      };
      el._vjaExportCsv = exportCsv;
      // 固定列の左端 left を、見出しの実測幅の累積で決めて、見出し・描いている本文の行・集計行のセルへ付ける
      const applyFrozen = function() {
        if (!frozenN) return;
        const hr = thead && thead.children[0];
        if (!hr) return;
        const fr = tfoot && tfoot.children[0];
        const rows = Array.from(tbody.children).filter(function(t) { return t._di != null; });
        let x = 0;
        for (let ci = 0; ci < frozenN; ci++) {
          const th = hr.children[ci];
          if (!th) break;
          th.style.left = x + "px";
          if (fr && fr.children[ci]) fr.children[ci].style.left = x + "px";
          rows.forEach(function(t) { if (t.children[ci]) t.children[ci].style.left = x + "px"; });
          x += th.getBoundingClientRect().width;
        }
      };
      el._vjaApplyFrozen = applyFrozen;
      const renderBody = function(scrollOnly) {
        closeList();
        const viewH = el.clientHeight || 400;
        const total = vis ? vis.length : (model ? model.extent(viewRowsNow(), el._vjaExtra) : allRows.length);
        const first = Math.max(0, Math.floor((el.scrollTop - headH) / rowH) - OVER);
        const last = Math.min(total, Math.ceil((el.scrollTop + viewH - headH) / rowH) + OVER);
        el._vjaTds = {};
        tbody.innerHTML = "";
        if (first > 0) tbody.appendChild(spacer(first));
        for (let i = first; i < last; i++) {
          const di = dRow(i);
          const row = allRows[di] || {};
          const tr = document.createElement("tr");
          // 読み取り専用では、クリックした行（元データの行 di）を薄い青で強調する（編集可は、セルの選択が強調を担う）
          tr._di = di; tr._base = i % 2 === 0 ? rowBg : rowAltBg;
          tr.style.background = (!model && el._vjaSelRow === di) ? "#dbeafe" : tr._base;
          tr.style.color = rowFg;
          tr.style.cursor = "pointer";
          (function(rowIdx) {
            tr.addEventListener("click", function(e) {
              e.stopPropagation();
              if (!model) {
                el._vjaSelRow = dRow(rowIdx);
                Array.from(tbody.children).forEach(function(t) { if (t._di != null) t.style.background = el._vjaSelRow === t._di ? "#dbeafe" : t._base; });
              }
              const td = e.target.closest("td");
              const colIdx = td ? Array.from(td.parentNode.children).indexOf(td) : 0;
              const _rcEventData = { type: "rowClick", row: dRow(rowIdx), column: colDefs[colIdx] ? colDefs[colIdx].label : colIdx };
              _vjaRun(el.id, "RowClick", e, _rcEventData);
              _vjaRun(el.id, "Click", e, _rcEventData);
            });
          })(i);
          colDefs.forEach(function(cd, ci) {
            const td = document.createElement("td");
            td.style.cssText = tdStyle + (isCheck(ci) ? "text-align:center;" : (cd.align ? "text-align:" + cd.align + ";" : ""));
            // 固定列: 背景は行の色を引き継ぐ（透明だと、横スクロールで後ろの列が透ける）。left は applyFrozen が付ける
            if (ci < frozenN) { td.style.position = "sticky"; td.style.zIndex = "1"; td.style.background = "inherit"; td._fz = true; if (ci === frozenN - 1) td.style.boxShadow = edgeSh; }
            // 値による背景色（列の規則の「色=」）。編集可は、paint が重ね順（選択 > 条件色 > 変更の印 > 行の強調）で使う。読み取り専用は、ここで直接塗る
            const rlc = rules[cd.label.toLowerCase()];
            td._cc = (rlc && rlc.colors && rlc.colors.length && !isNoCol(ci)) ? window._vjaMatchCellColor(cellText(row, cd, i), rlc) : "";
            if (!model && td._cc) td.style.background = td._cc;
            td.textContent = cellShow(row, cd, i);
            td.title = td.textContent;
            if (model && !isNoCol(ci)) {
              td._r = i; td._c = ci;
              el._vjaTds[i + "|" + ci] = td;
              // 検証エラー: 赤い枠と、理由のツールチップ（値はそのまま受け入れる）
              const er = cellErr(di, ci);
              td._err = er;
              if (er) { td.style.boxShadow = "inset 0 0 0 2px #dc2626" + (ci === frozenN - 1 ? ", " + edgeSh : ""); td.title = "\u26A0 " + er + "\n" + td.title; }
              td.addEventListener("dblclick", function() { if (isCheck(ci)) return; if (choicesOf(ci)) openList(i, ci); else startEdit(i, ci, cellText(row, cd, i)); });
              const ed = el._vjaEdit;
              if (ed && ed.r === i && ed.c === ci) { td.textContent = ""; td.style.padding = "0"; ed.input = makeEditor(ed); td.appendChild(ed.input); }
              else if (isCheck(ci) && !isLocked(ci)) {
                // 記号（☑/☐）だけがクリックに反応する（セルの余白のクリックは、選択だけ）。クリックはRowClickを出さない
                const sp = document.createElement("span");
                sp.textContent = td.textContent;
                sp.style.cssText = "cursor:pointer;padding:0 8px;user-select:none";
                sp.addEventListener("click", function(ev) { ev.stopPropagation(); toggleCell(i, ci); });
                td.textContent = "";
                td.appendChild(sp);
              } else if (choicesOf(ci) && !isLocked(ci)) {
                // ▾ は、選択中のセルだけに出す（paintが出し入れする）
                td.style.position = "relative";
                const ar = document.createElement("span");
                ar.textContent = "\u25BE";
                ar.style.cssText = "position:absolute;right:2px;top:0;line-height:" + rowH + "px;padding:0 4px;font-size:10px;color:#555;background:#e5e7eb;cursor:pointer;display:none";
                ar.addEventListener("mousedown", function(ev) { ev.stopPropagation(); });
                ar.addEventListener("click", function(ev) { ev.stopPropagation(); openList(i, ci); });
                td._arrow = ar;
                td.appendChild(ar);
              }
            }
            // No列のセルは、クリックで行全体を選ぶ（_nr＝表示上の行番号。書き込み可能モードの時だけ）
            if (model && isNoCol(ci)) { td._nr = i; td.style.cursor = "pointer"; }
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        }
        if (last < total) tbody.appendChild(spacer(total - last));
        if (model) paint();
        if (countEl) {
          const n = dLen(), all = allRows.length;
          el._vjaCountSp.textContent = (n === all ? all : n + " / " + all) + " 件";
        }
        if (!scrollOnly) renderFoot();   // スクロールだけの時は、集計を取り直さない（行が多い時の負荷を避ける）
        applyFrozen();
      };
      // 絞り込みの反映: 選択を解除して先頭へ戻し、見出しの印と件数を更新する
      const applyFilter = function() {
        if (el._vjaEdit) endEdit(true);
        makeVis();
        el._vjaSel = null; el._vjaAnchor = null; el._vjaSelTd = null;
        el.scrollTop = 0;
        if (el._vjaMarkFilter) el._vjaMarkFilter();
        renderBody();
      };
      const setColFilter = function(label, vals) {
        const ls = label.toLowerCase();
        if (vals == null) delete el._vjaFilter.cols[ls]; else el._vjaFilter.cols[ls] = { label: label, vals: vals };
        applyFilter();
      };
      const setQuick = function(text) { el._vjaFilter.quick = String(text || ""); applyFilter(); };
      const closePanel = function() { if (el._vjaPanel && el._vjaPanel.parentNode) el._vjaPanel.parentNode.removeChild(el._vjaPanel); el._vjaPanel = null; };
      // 列の絞り込みパネル（Excel式: 検索欄・すべて選択/解除・値のチェック・OK/クリア/キャンセル）。値の表示は1000件まで、超えた分は検索で探す
      const openFilter = function(label, anchor) {
        closePanel();
        const LIMIT = 1000;
        const dv = window._vjaDistinctValues(allRows, label);
        const all = (dv.hasBlank ? [""] : []).concat(dv.values);
        const cur = el._vjaFilter.cols[label.toLowerCase()];
        const sel = new Set(cur ? cur.vals : all);
        let q = "";
        const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 0, bottom: 0 };
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:" + Math.max(0, Math.min(r.left, (window.innerWidth || 800) - 240)) + "px;top:" + (r.bottom || 0) + "px;z-index:99999;width:230px;background:#fff;color:#000;border:1px solid #999;box-shadow:2px 2px 6px rgba(0,0,0,.3);font:12px sans-serif;padding:6px";
        const search = document.createElement("input");
        search.type = "text"; search.placeholder = "検索";
        search.style.cssText = "width:100%;box-sizing:border-box;margin-bottom:4px;font:inherit";
        const bar = document.createElement("div");
        bar.style.cssText = "margin-bottom:4px";
        const list = document.createElement("div");
        list.style.cssText = "max-height:220px;overflow:auto;border:1px solid #ddd;padding:2px";
        const note = document.createElement("div");
        note.style.cssText = "color:#666;font-size:11px;margin-top:2px";
        const shown = function() { const lq = q.toLowerCase(); return all.filter(function(v) { return lq === "" || (v === "" ? "(空白)" : v).toLowerCase().indexOf(lq) >= 0; }); };
        const renderList = function() {
          list.innerHTML = "";
          const items = shown();
          items.slice(0, LIMIT).forEach(function(v) {
            const lb = document.createElement("label");
            lb.style.cssText = "display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer";
            const cb = document.createElement("input");
            cb.type = "checkbox"; cb.checked = sel.has(v);
            cb.addEventListener("change", function() { if (cb.checked) sel.add(v); else sel.delete(v); });
            const tx = document.createElement("span");
            tx.textContent = " " + (v === "" ? "(空白)" : v);
            lb.appendChild(cb); lb.appendChild(tx);
            list.appendChild(lb);
          });
          note.textContent = items.length > LIMIT ? "ほか " + (items.length - LIMIT) + " 件は、検索で絞り込むと選べます" : "";
        };
        search.addEventListener("input", function() { q = search.value; renderList(); });
        search.addEventListener("keydown", function(e) { e.stopPropagation(); if (e.key === "Escape") closePanel(); });
        const mk = function(text, fn) {
          const b = document.createElement("button");
          b.textContent = text; b.style.cssText = "font:inherit;margin-right:4px;padding:1px 8px;cursor:pointer";
          b.addEventListener("click", function(e) { e.stopPropagation(); fn(); });
          return b;
        };
        bar.appendChild(mk("すべて選択", function() { shown().forEach(function(v) { sel.add(v); }); renderList(); }));
        bar.appendChild(mk("すべて解除", function() { shown().forEach(function(v) { sel.delete(v); }); renderList(); }));
        const btns = document.createElement("div");
        btns.style.cssText = "margin-top:6px;text-align:right";
        btns.appendChild(mk("OK", function() {
          closePanel();
          // 全部選んでいる時は、絞り込みを外す
          if (all.every(function(v) { return sel.has(v); })) setColFilter(label, null); else setColFilter(label, Array.from(sel));
        }));
        btns.appendChild(mk("クリア", function() { closePanel(); setColFilter(label, null); }));
        btns.appendChild(mk("キャンセル", closePanel));
        box.appendChild(search); box.appendChild(bar); box.appendChild(list); box.appendChild(note); box.appendChild(btns);
        renderList();
        document.body.appendChild(box);
        el._vjaPanel = box;
        if (search.focus) search.focus();
      };
      // 簡易検索（Ctrl+F。全列の部分一致。入力しながら絞る。Escか✕で閉じて、検索語を消す）
      const openQuick = function() {
        if (!filterable) return;
        if (!el._vjaQuickBox) {
          const box = document.createElement("div");
          box.style.cssText = "position:sticky;top:" + (headH + 2) + "px;left:0;height:0;overflow:visible;z-index:2;display:none";
          const inner = document.createElement("div");
          inner.style.cssText = "position:absolute;right:4px;top:0;background:#fff;color:#000;border:1px solid #999;box-shadow:1px 1px 4px rgba(0,0,0,.3);padding:2px 4px;font:12px sans-serif;white-space:nowrap";
          const inp = document.createElement("input");
          inp.type = "text"; inp.placeholder = "全列を検索";
          inp.style.cssText = "width:150px;font:inherit";
          inp.addEventListener("input", function() { if (el._vjaApi) el._vjaApi.setQuick(inp.value); });
          inp.addEventListener("keydown", function(e) { e.stopPropagation(); if (e.key === "Escape" && el._vjaApi) el._vjaApi.closeQuick(); });
          const x = document.createElement("span");
          x.textContent = " \u2715"; x.style.cssText = "cursor:pointer;margin-left:4px";
          x.addEventListener("click", function() { if (el._vjaApi) el._vjaApi.closeQuick(); });
          inner.appendChild(inp); inner.appendChild(x); box.appendChild(inner);
          el.insertBefore(box, el.firstChild);
          el._vjaQuickBox = box; el._vjaQuickInput = inp;
        }
        el._vjaQuickBox.style.display = "block";
        el._vjaQuickInput.value = el._vjaFilter.quick;
        el._vjaQuickInput.focus();
        if (el._vjaQuickInput.select) el._vjaQuickInput.select();
      };
      const closeQuick = function() {
        if (el._vjaQuickBox) el._vjaQuickBox.style.display = "none";
        if (el._vjaFilter.quick) setQuick("");
        focusProxy();
      };
      // 検索と置換（Ctrl+H。書き込み可能モードのみ。部分一致・大文字小文字は区別しない）。範囲は、開いた時点の選択（複数セルならその範囲、1セルなら表全体）
      const repHas = function(s, q) { return s.toLowerCase().indexOf(q.toLowerCase()) >= 0; };
      const repSub = function(s, q, t) {
        const ls = s.toLowerCase(), lq = q.toLowerCase();
        let out = "", i = 0, j;
        while ((j = ls.indexOf(lq, i)) >= 0) { out += s.slice(i, j) + t; i = j + q.length; }
        return out + s.slice(i);
      };
      const repRange = function() {
        const g = el._vjaRepG, last = dLen() - 1;
        return g ? { r1: g.r1, r2: Math.min(g.r2, last), c1: g.c1, c2: g.c2 } : { r1: 0, r2: last, c1: firstCol, c2: lastCol };
      };
      const repMsg = function(t) { if (el._vjaRepMsg) el._vjaRepMsg.textContent = t; };
      // 次を検索: 現在のセルの次から、行優先で範囲内を探す（末尾まで行ったら先頭へ戻る）。見つかったセルを選ぶ
      const repNext = function() {
        const q = el._vjaRepF.value;
        if (!q) { repMsg("検索する文字を入れてください"); return false; }
        const g = repRange(), s = el._vjaSel;
        const w = g.c2 - g.c1 + 1, n = (g.r2 - g.r1 + 1) * w;
        const k0 = s && s.r >= g.r1 && s.r <= g.r2 && s.c >= g.c1 && s.c <= g.c2 ? (s.r - g.r1) * w + (s.c - g.c1) + 1 : 0;
        for (let i = 0; i < n; i++) {
          const k = (k0 + i) % n, r = g.r1 + Math.floor(k / w), c = g.c1 + k % w;
          if (repHas(String(model.get(dRow(r), colDefs[c].label)), q)) { setSel(r, c, false); repMsg((r + 1) + " 行目に見つかりました"); return true; }
        }
        repMsg("見つかりません");
        return false;
      };
      // 置換: 現在のセルが検索語を含めば、そのセルの中をすべて置換してから、次を検索する。含まなければ、次を検索するだけ
      const repOne = function() {
        const q = el._vjaRepF.value, s = el._vjaSel;
        if (!q) { repMsg("検索する文字を入れてください"); return; }
        if (s) {
          const cur = String(model.get(dRow(s.r), colDefs[s.c].label));
          if (repHas(cur, q)) {
            if (isLocked(s.c) || isCheck(s.c)) { repNext(); repMsg("このセルは置換できません。" + el._vjaRepMsg.textContent); return; }
            const res = model.setMany([{ r: dRow(s.r), label: colDefs[s.c].label, v: repSub(cur, q, el._vjaRepT.value) }]);
            renderBody();
            fire(res);
          }
        }
        repNext();
      };
      const repAllCells = function() {
        const q = el._vjaRepF.value, t = el._vjaRepT.value;
        if (!q) { repMsg("検索する文字を入れてください"); return; }
        const g = repRange(), list = [];
        let skip = 0;
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
          const cur = String(model.get(dRow(r), colDefs[c].label));
          if (!repHas(cur, q)) continue;
          if (isLocked(c) || isCheck(c)) { skip++; continue; }
          list.push({ r: dRow(r), label: colDefs[c].label, v: repSub(cur, q, t) });
        }
        if (list.length) { const res = model.setMany(list); renderBody(); fire(res); }
        repMsg(list.length + " セルを置換しました" + (skip ? "（置換できないセル " + skip + " 件）" : ""));
      };
      const closeReplace = function() {
        if (el._vjaRepBox) el._vjaRepBox.style.display = "none";
        focusProxy();
      };
      const openReplace = function() {
        if (!model) return;
        if (el._vjaEdit) endEdit(true);
        const g = rng();
        el._vjaRepG = g && (g.r1 !== g.r2 || g.c1 !== g.c2) ? { r1: g.r1, r2: g.r2, c1: g.c1, c2: g.c2 } : null;
        if (!el._vjaRepBox) {
          const box = document.createElement("div");
          box.style.cssText = "position:sticky;top:" + (headH + 2) + "px;left:0;height:0;overflow:visible;z-index:3;display:none";
          const inner = document.createElement("div");
          inner.style.cssText = "position:absolute;right:4px;top:0;background:#fff;color:#000;border:1px solid #999;box-shadow:1px 1px 4px rgba(0,0,0,.3);padding:4px 6px;font:12px sans-serif;white-space:nowrap";
          // ボタンを押した後は、フォーカスがボタンに残る。その間も、Escで閉じ、Ctrl+Z / Ctrl+Y で元に戻す・やり直す（入力欄のキーは、入力欄側で止まる）
          inner.addEventListener("keydown", function(e) {
            if (!el._vjaApi) return;
            const m = e.ctrlKey || e.metaKey, k = String(e.key).toLowerCase();
            if (e.key === "Escape") { e.preventDefault(); el._vjaApi.closeReplace(); }
            else if (m && k === "z" && !e.shiftKey) { e.preventDefault(); el._vjaApi.undo(); }
            else if (m && (k === "y" || k === "z")) { e.preventDefault(); el._vjaApi.redo(); }
          });
          const mkIn = function(ph) {
            const inp = document.createElement("input");
            inp.type = "text"; inp.placeholder = ph; inp.style.cssText = "width:150px;font:inherit;display:block;margin-bottom:3px";
            inp.addEventListener("keydown", function(e) {
              e.stopPropagation();
              if (!el._vjaApi) return;
              if (e.key === "Escape") el._vjaApi.closeReplace();
              else if (e.key === "Enter") { e.preventDefault(); el._vjaApi.repNext(); }
            });
            return inp;
          };
          const fi = mkIn("検索する文字"), ri = mkIn("置換後の文字");
          const row = document.createElement("div");
          const mkBtn = function(label, fn) {
            const b = document.createElement("button");
            b.textContent = label; b.style.cssText = "font:inherit;margin-right:3px;cursor:pointer";
            b.addEventListener("click", function() { if (el._vjaApi) el._vjaApi[fn](); });   // setData で作り直された最新の処理を呼ぶ（古い表を触らない）
            return b;
          };
          const bn = mkBtn("次を検索", "repNext"), bo = mkBtn("置換", "repOne"), ba = mkBtn("すべて置換", "repAllCells"), bx = mkBtn("\u2715", "closeReplace");
          [bn, bo, ba, bx].forEach(function(b) { row.appendChild(b); });
          const msg = document.createElement("div");
          msg.style.cssText = "margin-top:3px;color:#555;max-width:260px;white-space:normal";
          inner.appendChild(fi); inner.appendChild(ri); inner.appendChild(row); inner.appendChild(msg); box.appendChild(inner);
          el.insertBefore(box, el.firstChild);
          el._vjaRepBox = box; el._vjaRepF = fi; el._vjaRepT = ri; el._vjaRepMsg = msg; el._vjaRepBtn = { next: bn, one: bo, all: ba, close: bx };
        }
        el._vjaRepBox.style.display = "block";
        repMsg(el._vjaRepG ? "範囲: 選択範囲" : "範囲: 表全体");
        el._vjaRepF.focus();
        if (el._vjaRepF.select) el._vjaRepF.select();
      };
      const onFindKey = function(e) {
        if (filterable && (e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F")) { e.preventDefault(); openQuick(); }
        if (model && e.ctrlKey && !e.metaKey && (e.key === "h" || e.key === "H")) { e.preventDefault(); openReplace(); }
      };
      // 並べ替え: 昇順→降順→解除（Shiftで複数列）。選択は解除し、先頭へ戻す。HeaderClick の発火は、呼び出し元（見出しのクリック）が後で行う
      const sortBy = function(label, multi) {
        if (el._vjaEdit) endEdit(true);
        const ls = label.toLowerCase();
        const k = el._vjaSort.findIndex(function(x) { return x.label.toLowerCase() === ls; });
        const cur = k < 0 ? 0 : el._vjaSort[k].dir;
        const next = cur === 0 ? 1 : (cur === 1 ? -1 : 0);
        if (multi) {
          if (k < 0) el._vjaSort.push({ label: label, dir: next });
          else if (next === 0) el._vjaSort.splice(k, 1);
          else el._vjaSort[k].dir = next;
        } else {
          el._vjaSort = next === 0 ? [] : [{ label: label, dir: next }];
        }
        makeVis();
        el._vjaSel = null; el._vjaAnchor = null; el._vjaSelTd = null;
        el.scrollTop = 0;
        if (el._vjaMarkSort) el._vjaMarkSort();
        renderBody();
      };
      // スクロール: 編集中なら確定してから描き直す。書き込み可能モードは、下端が近づくたびに表示行を1画面ぶん足す（上限104万行）
      const onScroll = function() {
        if (el._vjaEdit) { endEdit(true); return; }
        if (model && !vis && el.scrollTop + el.clientHeight >= el.scrollHeight - rowH * 2 && model.extent(viewRowsNow(), el._vjaExtra) < model.MAX_ROWS) el._vjaExtra += viewRowsNow();
        renderBody(true);
      };
      // キー（見えない入力欄が受ける）。編集中は編集欄が受けるのでここは動かない
      const onKey = function(e) {
        if (!model || el._vjaEdit) return;
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key;
        const sh = !!e.shiftKey;
        if (e.isComposing || k === "Process") return;   // 日本語入力の変換中は、確定（compositionend）を待つ
        // 選択列のリストが開いている間: ↑↓で動かし、Enterで確定、Escで閉じる。他のキーはリストを閉じて、通常どおり動かす
        if (el._vjaListSt) {
          const st = el._vjaListSt;
          if (k === "ArrowDown" || k === "ArrowUp") {
            e.preventDefault();
            st.idx = st.idx < 0 ? (k === "ArrowDown" ? 0 : st.ch.length - 1) : Math.max(0, Math.min(st.ch.length - 1, st.idx + (k === "ArrowDown" ? 1 : -1)));
            paintList();
            return;
          }
          if (k === "Enter") { e.preventDefault(); if (st.idx >= 0) commitList(st.ch[st.idx]); else closeList(); return; }
          if (k === "Escape") { e.preventDefault(); closeList(); return; }
          closeList();
        }
        if (mod && (k === "z" || k === "Z") && !sh) { e.preventDefault(); undo(); }
        else if (mod && (k === "y" || k === "Y" || ((k === "z" || k === "Z") && sh))) { e.preventDefault(); redo(); }
        else if (mod && sh && (k === "+" || k === "=") && rowsOpOk()) { e.preventDefault(); doRows("above"); }
        else if (mod && !sh && k === "-" && rowsOpOk()) { e.preventDefault(); doRows("delete"); }
        else if (mod && (k === "a" || k === "A")) {
          e.preventDefault();
          el._vjaAnchor = { r: 0, c: firstCol };
          el._vjaSel = { r: Math.max(0, dLen() - 1), c: lastCol };
          paint();
        }
        else if (mod && !sh && (k === "d" || k === "D")) { e.preventDefault(); fillRange("down"); }
        else if (mod && !sh && (k === "r" || k === "R")) { e.preventDefault(); fillRange("right"); }
        else if (mod && (k === "c" || k === "C" || k === "x" || k === "X" || k === "v" || k === "V")) { /* コピー・切り取り・貼り付けは、copy/cut/paste イベントで扱う */ }
        else if (mod && k === "Home") { e.preventDefault(); setSel(0, firstCol, sh); }
        else if (mod && k === "End") { e.preventDefault(); setSel(Math.max(0, dLen() - 1), lastCol, sh); }
        else if (k === "ArrowUp") { e.preventDefault(); moveSel(-1, 0, sh); }
        else if (k === "ArrowDown") { e.preventDefault(); moveSel(1, 0, sh); }
        else if (k === "ArrowLeft") { e.preventDefault(); moveSel(0, -1, sh); }
        else if (k === "ArrowRight") { e.preventDefault(); moveSel(0, 1, sh); }
        else if (k === "Tab") { e.preventDefault(); moveSel(0, sh ? -1 : 1, false); }
        else if (k === "Home") { e.preventDefault(); setSel((el._vjaSel || { r: 0 }).r, firstCol, sh); }
        else if (k === "End") { e.preventDefault(); setSel((el._vjaSel || { r: 0 }).r, lastCol, sh); }
        else if (k === "PageUp") { e.preventDefault(); moveSel(-viewRowsNow(), 0, sh); }
        else if (k === "PageDown") { e.preventDefault(); moveSel(viewRowsNow(), 0, sh); }
        else if (el._vjaSel && (k === "F2" || k === "Enter")) {
          e.preventDefault();
          const sc = el._vjaSel.c;
          if (isCheck(sc)) { /* チェック列は、文字の編集に入らない */ }
          else if (choicesOf(sc)) openList(el._vjaSel.r, sc);
          else startEdit(el._vjaSel.r, sc, String(model.get(dRow(el._vjaSel.r), colDefs[sc].label)));
        }
        else if (k === " " && el._vjaSel && sh !== mod) {
          // Shift+Space＝行全体、Ctrl+Space＝列全体（Excelと同じ）。修飾キー付きのSpaceは、チェック列の切り替えに使わない
          e.preventDefault();
          const s = el._vjaSel, a = el._vjaAnchor || s;
          if (sh) { el._vjaAnchor = { r: a.r, c: lastCol }; el._vjaSel = { r: s.r, c: firstCol }; }
          else { el._vjaAnchor = { r: Math.max(0, dLen() - 1), c: a.c }; el._vjaSel = { r: 0, c: s.c }; }
          paint();
        }
        else if (k === " " && el._vjaSel && isCheck(el._vjaSel.c)) { e.preventDefault(); toggleRange(); }
        else if (k === "Delete" || k === "Backspace") { e.preventDefault(); clearRange(); }
      };
      // 打ち始めの変換中だけ、見えない入力欄をセルの大きさで見せる（入力中の文字を見せる。見た目は編集欄に合わせる）。
      // 編集できない列・チェック列は、確定しても編集に入らないため見せない
      const showComp = function(on) {
        const p = el._vjaProxy, s = el._vjaSel, td = on && s && !el._vjaEdit && !isLocked(s.c) && !isCheck(s.c) ? el._vjaTds[s.r + "|" + s.c] : null;
        if (!p) return;
        p.style.width = td ? td.getBoundingClientRect().width + "px" : "1px";
        p.style.height = td ? rowH + "px" : "1px";
        p.style.lineHeight = td ? (rowH - 4) + "px" : "";
        p.style.border = td ? "2px solid #3b82f6" : "0";
        p.style.padding = td ? "0 4px" : "0";
        p.style.opacity = td ? "1" : "0";
        p.style.zIndex = td ? "1" : "";   // 固定列・集計行と同じ層（後ろにあるので手前に出る）。見出し・置換パネルよりは下
      };
      // 打ち始め: 見えない入力欄に入った文字（日本語入力は、確定した文字）で、編集を始める
      const onProxyInput = function(e) {
        const p = el._vjaProxy;
        if (!p || e.isComposing) return;
        const t = p.value;
        p.value = "";
        if (e.inputType === "insertFromPaste") { if (t && !el._vjaEdit) pasteText(t); return; }
        // 日本語入力がオンの時のSpaceは、キー名が届かず、変換を始めないまま空白だけが確定文字として入る。
        // Shift+Space（行全体の選択）とチェック列の切り替えは、通常のSpaceキーと同じ処理へ回す
        if (e.direct && (t === " " || t === "\u3000") && el._vjaSel && !el._vjaEdit && (el._vjaShift || isCheck(el._vjaSel.c))) {
          onKey({ key: " ", ctrlKey: false, metaKey: false, shiftKey: !!el._vjaShift, preventDefault: function() {} });
          return;
        }
        if (t && el._vjaSel && !el._vjaEdit) startEdit(el._vjaSel.r, el._vjaSel.c, t);
      };
      const onCopy = function(e, cut) {
        if (!model || el._vjaEdit) return;
        const m = rangeMatrix();
        if (!m.length) return;
        e.preventDefault();
        e.clipboardData.setData("text/plain", window._vjaToTsvGrid(m));
        if (cut) clearRange();
      };
      const onPaste = function(e) {
        if (!model || el._vjaEdit) return;
        // クリップボードに画像も入っていると（表計算ソフトのコピーなど）、文字があっても空で返る（WebKitGTK）。
        // その時は標準の貼り付けに任せ、見えない入力欄に入った文字を onProxyInput（insertFromPaste）で表へ展開する
        const t = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
        if (!t) return;
        e.preventDefault();
        pasteText(t);
      };
      // マウスでの選択（クリック・Shift+クリック・ドラッグ）。タグの付け替えを避けるため、DOMは作り直さず色だけ塗り替える
      const cellOf = function(e) { const td = e.target && e.target.closest ? e.target.closest("td") : null; return td && td._r != null ? td : null; };
      const onMouseDown = function(e) {
        if (!model || e.button) return;
        const nt = e.target && e.target.closest ? e.target.closest("td") : null;
        if (nt && nt._nr != null) {
          const a = e.shiftKey && el._vjaAnchor ? el._vjaAnchor.r : nt._nr;
          el._vjaRowA = a;
          selRowsTo(a, nt._nr);
          el._vjaDrag = "row";
          setTimeout(focusProxy, 0);
          return;
        }
        const td = cellOf(e);
        if (!td) return;
        setSel(td._r, td._c, !!e.shiftKey);
        el._vjaDrag = true;
        setTimeout(focusProxy, 0);
      };
      const onMouseOver = function(e) {
        if (!model || !el._vjaDrag) return;
        if (el._vjaDrag === "row") {
          const t = e.target && e.target.closest ? e.target.closest("td") : null;
          const r = t ? (t._nr != null ? t._nr : t._r) : null;
          if (r != null) selRowsTo(el._vjaRowA, r);
          return;
        }
        const td = cellOf(e);
        if (td) setSel(td._r, td._c, true);
      };
      // 選択範囲の行を、元データの添字の昇順で返す（並べ替え・絞り込み中でも元データの座標）。
      // 書き込み可能＝範囲の行すべて、読み取り専用＝クリックした行、選択なしは []
      const selRows = function() {
        if (!model) return el._vjaSelRow == null ? [] : [el._vjaSelRow];
        const g = rng();
        if (!g) return [];
        const out = [];
        for (let r = g.r1; r <= g.r2; r++) out.push(dRow(r));
        return out.sort(function(a, b) { return a - b; });
      };
      // setData のたびに最新のクロージャへ差し替え、イベントの登録は1回だけにする
      el._vjaApi = { selRows: selRows, undo: undo, redo: redo, openReplace: openReplace, closeReplace: closeReplace, repNext: repNext, repOne: repOne, repAllCells: repAllCells, openFilter: openFilter, closePanel: closePanel, setColFilter: setColFilter, setQuick: setQuick, closeQuick: closeQuick, onFindKey: onFindKey, sortBy: sortBy, render: renderBody, onScroll: onScroll, onKey: onKey, menu: menu, showComp: showComp, onProxyInput: onProxyInput, onCopy: onCopy, onPaste: onPaste, onMouseDown: onMouseDown, onMouseOver: onMouseOver };
      el._vjaRenderBody = renderBody;
      if (!el._vjaScrollBound) {
        el._vjaScrollBound = true;
        el.addEventListener("scroll", function() { if (el._vjaApi) el._vjaApi.onScroll(); });
        el.addEventListener("keydown", function(e) { if (el._vjaApi) el._vjaApi.onFindKey(e); });
        document.addEventListener("mousedown", function(e) { if (el._vjaPanel && el._vjaPanel.contains && !el._vjaPanel.contains(e.target) && el._vjaApi) el._vjaApi.closePanel(); });
        el.addEventListener("contextmenu", function(e) { if (el._vjaModel && el._vjaApi) { e.preventDefault(); el._vjaApi.menu(e.clientX, e.clientY, e.target); } });
        tbody.addEventListener("mousedown", function(e) { if (el._vjaApi) el._vjaApi.onMouseDown(e); });
        tbody.addEventListener("mouseover", function(e) { if (el._vjaApi) el._vjaApi.onMouseOver(e); });
        document.addEventListener("mouseup", function() { el._vjaDrag = false; });
      }
      // 見えない入力欄（キー・日本語入力・コピー・貼り付けを受ける。書き込み可能モードの時だけ作る）
      if (model && !el._vjaProxy) {
        const p = document.createElement("textarea");
        p.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0;margin:0;resize:none;overflow:hidden;pointer-events:none;box-sizing:border-box;white-space:pre;font:inherit;background:#fff;color:#000;outline:none";
        p.setAttribute("aria-hidden", "true");
        p.tabIndex = -1;
        p.addEventListener("keydown", function(e) { if (el._vjaApi) el._vjaApi.onKey(e); });
        p.addEventListener("input", function(e) { if (el._vjaApi) el._vjaApi.onProxyInput(e); });
        // 変換を始めずに確定した文字（日本語入力オンのSpaceなど）を direct で見分ける。その時のkeydownはShiftの状態も持たないため、Shiftキー自体で覚える
        p.addEventListener("compositionstart", function() { el._vjaComp = true; if (el._vjaApi) el._vjaApi.showComp(true); });
        p.addEventListener("compositionend", function(e) { const d = !el._vjaComp; el._vjaComp = false; if (el._vjaApi) { el._vjaApi.showComp(false); el._vjaApi.onProxyInput({ isComposing: false, direct: d }); } });
        p.addEventListener("keydown", function(e) { if (e.key === "Shift") el._vjaShift = true; });
        p.addEventListener("keyup", function(e) { if (e.key === "Shift") el._vjaShift = false; });
        p.addEventListener("blur", function() { el._vjaShift = false; el._vjaComp = false; if (el._vjaApi) el._vjaApi.showComp(false); });
        p.addEventListener("copy", function(e) { if (el._vjaApi) el._vjaApi.onCopy(e, false); });
        p.addEventListener("cut", function(e) { if (el._vjaApi) el._vjaApi.onCopy(e, true); });
        p.addEventListener("paste", function(e) { if (el._vjaApi) el._vjaApi.onPaste(e); });
        el.appendChild(p);
        el._vjaProxy = p;
      }
      // 検証エラーの吹き出し（選択中のセルの下に出す）
      if (model && !el._vjaTip) {
        const tp = document.createElement("div");
        tp.style.cssText = "position:absolute;left:0;top:0;display:none;z-index:3;background:#fef2f2;color:#b91c1c;border:1px solid #dc2626;font:11px sans-serif;padding:1px 6px;white-space:nowrap;pointer-events:none";
        el.appendChild(tp);
        el._vjaTip = tp;
      }
      renderBody();
    }
  };`);
        // 各datagridの初期表示とsetData登録
        for (const w of (form.widgets || [])) {
            if (w.tag !== "datagrid") continue;
            lines.push(`  // ${w.name} 初期表示`);
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._buildDatagridHtml(el, []);`);
            lines.push(`  })();`);
            lines.push(`  // ${w.name}.setData`);
            lines.push(`  window[${JSON.stringify(w.name + "_setData")}] = function(rows, options) {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._buildDatagridHtml(el, rows, options);`);
            lines.push(`  };`);
        }
    }
    // qrcode/markdown: 描画関数を定義し、対象ウィジェットへ初回描画を行う
    // （setValue()からも同じ関数を呼び再描画するため、vja-runtime.jsから参照できる
    //   window._vjaRenderQr/window._vjaRenderMd としてグローバルに公開する）。
    const hasQrcode = (form.widgets || []).some((w: any) => w.tag === "qrcode");
    if (hasQrcode) {
        lines.push(`  window._vjaRenderQr = function(el) {`);
        lines.push(`    el.innerHTML = "";`);
        lines.push(`    const text = el.dataset.qrText || "";`);
        // SVGで描く（背景はウィジェットのBackColor）。入りきらない長さは文字で知らせる
        lines.push(`    if (text && window.VJA_QR_SVG) {`);
        lines.push(`      try { el.innerHTML = window.VJA_QR_SVG(text); } catch (e) { el.textContent = "QR: " + e.message; }`);
        lines.push(`    }`);
        lines.push(`  };`);
        for (const w of (form.widgets || [])) {
            if (w.tag !== "qrcode") continue;
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._vjaRenderQr(el);`);
            lines.push(`  })();`);
        }
    }
    const hasMarkdown = (form.widgets || []).some((w: any) => w.tag === "markdown");
    if (hasMarkdown) {
        lines.push(`  window._vjaRenderMd = function(el) {`);
        lines.push(`    const text = el.dataset.mdText || "";`);
        lines.push(`    el.innerHTML = window.marked ? window.marked.parse(text) : text;`);
        lines.push(`  };`);
        for (const w of (form.widgets || [])) {
            if (w.tag !== "markdown") continue;
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._vjaRenderMd(el);`);
            lines.push(`  })();`);
        }
    }
    for (const w of (form.widgets || [])) {
        const evs = w.events || {};
        for (const [evName, yaml] of Object.entries(evs)) {
            if (isFormFieldKey(evName)) continue;
            const js = getEventField({ type: "widget", widget: w }, evName, "js").trim();
            if (!js) continue;
            const b64 = Buffer.from(js, "utf-8").toString("base64");
            const key = `${w.name}_${evName}`;
            lines.push(`  // ${w.name}.${evName}`);
            lines.push(`  (function() {`);
            lines.push(`    var el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (!el) return;`);
            lines.push(`    _vjaB64[${JSON.stringify(key)}] = ${JSON.stringify(b64)};`);
            if (evName === "Load") {
                // ウィジェット単位のLoadは、この処理自体が既にDOMContentLoaded後に
                // 実行されるため、addEventListenerではなくその場で直接実行する
                // （フォームのLoadと同じ扱い。ウィジェットループはフォームイベント
                // ループより先に生成されるため、フォームのLoadより必ず先に実行される）。
                lines.push(`    _vjaRun(${JSON.stringify(w.name)}, ${JSON.stringify(evName)}, null);`);
            } else if (w.tag === "datagrid" && (evName === "RowClick" || evName === "HeaderClick" || evName === "CellChange" || evName === "RowChange")) {
                // datagridのRowClick/HeaderClick/CellChange/RowChangeは、行/見出しのクリック処理（_buildDatagridHtml）が
                // row/columnを付けて直接_vjaRunを呼ぶ。DOMのclickとしても登録すると、行・見出し以外
                // （0件時の空白など）のクリックがイベントデータ無しで届き、ev.column等がundefinedになる
            } else {
                const domEv = evNameToDom(evName);
                lines.push(`    el.addEventListener(${JSON.stringify(domEv)}, function(event) { _vjaRun(${JSON.stringify(w.name)}, ${JSON.stringify(evName)}, event); });`);
            }
            lines.push(`  })();`);
        }
    }
    // フォームイベント
    const formEvs = form.events || {};
    let hasHotkeyHelper = false;
    const emitHotkey = (evName: string, hotkey: string, js: string): void => {
        if (!hasHotkeyHelper) {
            hasHotkeyHelper = true;
            lines.push(`  ${HOTKEY_EVENT_JS.replace(/\n/g, "\n  ")}`);
            lines.push(`  var _vjaIsMac = /Mac/i.test(navigator.platform || "");`);
        }
        const b64Hk = Buffer.from(js, "utf-8").toString("base64");
        const keyHk = `form_${evName}`;
        lines.push(`  // form.${evName}`);
        lines.push(`  _vjaB64[${JSON.stringify(keyHk)}] = ${JSON.stringify(b64Hk)};`);
        lines.push(`  document.addEventListener("keydown", function(event) { if (event.repeat) return; if (_vjaEvToHotkey(event, _vjaIsMac) !== ${JSON.stringify(hotkey)}) return; event.preventDefault(); _vjaRun("form", ${JSON.stringify(evName)}, event, { type: "hotKey", hotkey: ${JSON.stringify(hotkey)} }); });`);
    };
    for (const evName of Object.keys(formEvs)) {
        if (isFormFieldKey(evName)) continue;
        const js = getEventField({ type: "form", form }, evName, "js").trim();
        if (!js) continue;
        // ホットキー（"HotKey:Ctrl+S"）: キーの照合は実行側で行う（AIにキー判定を書かせない）。
        // 一致したらブラウザ標準の動作（Ctrl+Sの保存・F5の再読み込み等）を止め、フォームイベントとして実行する。
        const hotkey = hotkeyOfEventName(evName);
        if (hotkey) {
            emitHotkey(evName, hotkey, js);
            continue;
        }
        // 書式が不正なホットキー名（手で書き換えた等）は、通常のイベント登録に落とさず無視する
        if (evName.startsWith(HOTKEY_PREFIX)) continue;
        const domEv = evNameToDom(evName);
        if (!domEv) continue;
        const b64Form = Buffer.from(js, "utf-8").toString("base64");
        const keyForm = `form_${evName}`;
        lines.push(`  // form.${evName}`);
        lines.push(`  _vjaB64[${JSON.stringify(keyForm)}] = ${JSON.stringify(b64Form)};`);
        if (evName === "Load") {
            // この処理自体が既にDOMContentLoaded後に実行されるため、
            // ここで改めてDOMContentLoadedを購読しても二度と発火しない。
            // そのためLoadだけはリスナー登録ではなくその場で直接実行する。
            lines.push(`  _vjaRun("form", ${JSON.stringify(evName)}, null);`);
        } else {
            lines.push(`  document.addEventListener(${JSON.stringify(domEv)}, function(event) { _vjaRun("form", ${JSON.stringify(evName)}, event); });`);
        }
    }
    // アプリ共通ホットキー: フォームが同じキーを登録（JSあり）していれば、フォーム側を優先して登録しない
    const formHotkeys = new Set<string>();
    for (const evName of Object.keys(formEvs)) {
        const hk = isFormFieldKey(evName) ? "" : hotkeyOfEventName(evName);
        if (hk && getEventField({ type: "form", form }, evName, "js").trim()) formHotkeys.add(hk);
    }
    for (const evName of appEventNames(appEvents)) {
        const hotkey = hotkeyOfEventName(evName);
        if (!hotkey || formHotkeys.has(hotkey)) continue;
        const js = getEventField({ type: "app", appEvents }, evName, "js").trim();
        if (js) emitHotkey(evName, hotkey, js);
    }
    lines.push("});");
    return lines.join("\n");
};

// イベント名 → DOM イベント名
const evNameToDom = (evName: string): string => {
    const map: Record<string, string> = {
        Click: "click", MouseDown: "mousedown", MouseUp: "mouseup",
        MouseEnter: "mouseenter", MouseLeave: "mouseleave",
        TextChanged: "input", Suggest: "input", KeyDown: "keydown", KeyUp: "keyup",
        GotFocus: "focus", LostFocus: "blur",
        CheckedChanged: "change",
        SelectedIndexChanged: "change", DropDown: "focus",
        Scroll: "scroll", ValueChanged: "change",
        RowClick: "click", HeaderClick: "click",
        NodeClick: "tvclick", NodeExpand: "tvexpand", NodeCollapse: "tvcollapse",
        Load: "DOMContentLoaded", Resize: "resize",
        Closing: "beforeunload",
    };
    return map[evName] || evName.toLowerCase();
};
