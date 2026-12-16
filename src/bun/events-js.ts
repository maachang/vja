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
        lines.push(`  window._buildDatagridHtml = function(el, rows, options) {`);
        lines.push(`    options = options || {};`);
        lines.push(`    const colDefs = (el.dataset.columns || "").split(/[\\n;]/).filter(function(s) { return s.trim(); }).map(function(c) {`);
        lines.push(`      const parts = c.trim().split(":");`);
        lines.push(`      return { label: parts[0] || "", width: parseInt(parts[1]) || 20, displayName: parts[2] || "" };`);
        lines.push(`    });`);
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
        lines.push(`    el._vjaModel = model; el._vjaSel = null; el._vjaAnchor = null; el._vjaSelTd = null; el._vjaDrag = false; el._vjaEdit = null; el._vjaExtra = 0; el._vjaTds = {};`);
        lines.push(`    if (editable) { el.style.outline = "none"; }`);
        lines.push(`    const fontFamily = el.dataset.fontFamily || "";`);
        lines.push(`    const fontWeight = el.dataset.fontBold || "normal";`);
        lines.push(`    const fontStyle = (fontFamily ? "font-family:" + fontFamily + ";" : "") + "font-weight:" + fontWeight + ";";`);
        lines.push(`    const sortable = el.dataset.sortable === "1";`);
        lines.push(`    const showCount = el.dataset.showCount === "1";`);
        lines.push(`    el._vjaSort = sortable ? (el._vjaSort || []) : [];`);
        lines.push(`    const thStyle = "padding:3px 6px;border:1px solid " + bc + ";text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:" + headH + "px;box-sizing:border-box;" + fontStyle;`);
        lines.push(`    const tdStyle = "padding:2px 6px;border:1px solid " + bc + ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:" + rowH + "px;box-sizing:border-box;" + fontStyle;`);
        lines.push(`    // ── ヘッダー生成（colDefsの定義順） ──`);
        lines.push(`    const thead = el.querySelector("thead");`);
        lines.push(`    if (thead) {`);
        lines.push(`      const headerRow = document.createElement("tr");`);
        lines.push(`      headerRow.style.cssText = "background:" + hbg + ";color:" + hfg + ";position:sticky;top:0;z-index:1";`);
        lines.push(`      const ths = [];`);
        lines.push(`      colDefs.forEach(function(cd) {`);
        lines.push(`        const th = document.createElement("th");`);
        lines.push(`        th.style.cssText = thStyle + ";width:" + cd.width + "%";`);
        lines.push(`        th.textContent = cd.displayName || cd.label;`);
        lines.push(`        ths.push({ th: th, cd: cd });`);
        lines.push(`        th.style.cursor = "pointer";`);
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
        // 並べ替えの印（▲昇順 ▼降順。複数列は番号付き）。見出しクリックのたびに付け替える
        lines.push(`      el._vjaMarkSort = function() {`);
        lines.push(`        ths.forEach(function(t) {`);
        lines.push(`          const base = t.cd.displayName || t.cd.label;`);
        lines.push(`          const k = el._vjaSort.findIndex(function(x) { return x.label.toLowerCase() === t.cd.label.toLowerCase(); });`);
        lines.push(`          t.th.textContent = k < 0 ? base : base + " " + (el._vjaSort[k].dir > 0 ? "\u25B2" : "\u25BC") + (el._vjaSort.length > 1 ? (k + 1) : "");`);
        lines.push(`        });`);
        lines.push(`      };`);
        lines.push(`      el._vjaMarkSort();`);
        lines.push(`    }`);
        pushJs(String.raw`
    // ── ボディ生成（colDefsの定義順。見える範囲の行だけ描く仮想スクロール。書き込み可能モードは範囲選択・編集・コピー・貼り付け・Undo・変更の印も扱う） ──
    const tbody = el.querySelector("tbody");
    if (tbody) {
      const OVER = 5;
      const isNoCol = function(ci) { return !!colDefs[ci] && colDefs[ci].label.toLowerCase() === "no"; };
      const editCols = colDefs.map(function(cd, ci) { return ci; }).filter(function(ci) { return !isNoCol(ci); });
      const firstCol = editCols.length ? editCols[0] : 0;
      const lastCol = editCols.length ? editCols[editCols.length - 1] : 0;
      // CellChange は、1回の操作（編集・貼り付け・削除・Undo/Redo）につき1回だけ出す。全部のセルは changes に入る（_vjaRun は同じイベントの連続発火を止めるため）
      const fire = function(changes) {
        if (!changes || !changes.length) return;
        const c0 = changes[0];
        _vjaRun(el.id, "CellChange", null, { type: "cellChange", row: c0.row, column: c0.column, value: c0.value, oldValue: c0.oldValue, changes: changes });
      };
      // 並べ替え中は、表示する行の順（元データの添字の一覧 vis）を別に持つ。画面の行 s → 元データの行 dRow(s)。元データは動かさない
      let countEl = null;
      if (showCount) {
        if (!el._vjaCountEl) {
          const box = document.createElement("div");
          box.style.cssText = "position:sticky;bottom:0;height:0;overflow:visible;pointer-events:none";
          const sp = document.createElement("span");
          sp.style.cssText = "position:absolute;right:4px;bottom:2px;background:rgba(255,255,255,.88);color:#333;border:1px solid #ccc;font:11px sans-serif;padding:1px 6px;white-space:nowrap";
          sp.textContent = "";
          box.appendChild(sp);
          el.appendChild(box);
          el._vjaCountEl = box; el._vjaCountSp = sp;
        }
        countEl = el._vjaCountEl;
      }
      let vis = null;
      const makeVis = function() { vis = (sortable && el._vjaSort.length) ? window._vjaBuildSortView(allRows, el._vjaSort) : null; };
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
      // ── 選択（基準 el._vjaAnchor と 現在位置 el._vjaSel の2点が作る長方形） ──
      const rng = function() {
        const a = el._vjaAnchor || el._vjaSel, s = el._vjaSel;
        if (!s) return null;
        return { r1: Math.min(a.r, s.r), r2: Math.max(a.r, s.r), c1: Math.min(a.c, s.c), c2: Math.max(a.c, s.c) };
      };
      const focusProxy = function() { if (el._vjaProxy) { try { el._vjaProxy.focus({ preventScroll: true }); } catch (x) { el._vjaProxy.focus(); } } };
      const paint = function() {
        const g = rng();
        Object.keys(el._vjaTds).forEach(function(key) {
          const td = el._vjaTds[key];
          const p = key.split("|"), r = Number(p[0]), c = Number(p[1]);
          const inR = !!g && r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
          const dirty = model.isDirty(dRow(r), colDefs[c].label);
          td.style.background = inR ? "#dbeafe" : (dirty ? "#fff3bf" : "");
          const act = !!el._vjaSel && el._vjaSel.r === r && el._vjaSel.c === c;
          td.style.outline = act ? "2px solid #3b82f6" : "";
          td.style.outlineOffset = act ? "-2px" : "";
          if (act) {
            el._vjaSelTd = td;
            if (el._vjaProxy && td.getBoundingClientRect) {
              // 見えない入力欄を、選択セルの位置へ置く（日本語入力の候補窓がセルの近くに出る）
              const tr0 = td.getBoundingClientRect(), er = el.getBoundingClientRect();
              el._vjaProxy.style.left = (tr0.left - er.left + el.scrollLeft) + "px";
              el._vjaProxy.style.top = (tr0.top - er.top + el.scrollTop) + "px";
            }
          }
        });
      };
      const reveal = function(r) {
        const top = headH + r * rowH, bottom = top + rowH;
        if (top < el.scrollTop + headH) el.scrollTop = top - headH;
        else if (bottom > el.scrollTop + (el.clientHeight || 400)) el.scrollTop = bottom - (el.clientHeight || 400);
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
          if (e.key === "Enter") { e.preventDefault(); endEdit(true, "down"); }
          else if (e.key === "Tab") { e.preventDefault(); endEdit(true, e.shiftKey ? "left" : "right"); }
          else if (e.key === "Escape") { e.preventDefault(); endEdit(false); }
        });
        inp.addEventListener("blur", function() { if (el._vjaEdit === ed) endEdit(true); });
        return inp;
      };
      const startEdit = function(r, c, initial) {
        if (!model || el._vjaEdit || isNoCol(c)) return;
        el._vjaSel = { r: r, c: c };
        if (!el._vjaAnchor) el._vjaAnchor = { r: r, c: c };
        el._vjaEdit = { r: r, c: c, value: initial };
        renderBody();
        const ed = el._vjaEdit;
        if (ed && ed.input) { ed.input.focus(); try { ed.input.setSelectionRange(ed.value.length, ed.value.length); } catch (x) {} }
      };
      const undo = function() { const res = model.undo(); renderBody(); fire(res); };
      const redo = function() { const res = model.redo(); renderBody(); fire(res); };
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
        for (let r = g.r1; r <= Math.min(g.r2, dLen() - 1); r++) for (let c = g.c1; c <= g.c2; c++) if (!isNoCol(c)) list.push({ r: dRow(r), label: colDefs[c].label, v: "" });
        const res = model.setMany(list);
        renderBody();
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
          if (c > lastCol || isNoCol(c) || r0 + i >= rowLimit()) return;   // 並べ替え中は、既存の行からはみ出した分を切り捨てる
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
      const menu = function(x, y) {
        closeMenu();
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:" + x + "px;top:" + y + "px;z-index:99999;background:#fff;color:#000;border:1px solid #999;box-shadow:2px 2px 6px rgba(0,0,0,.3);font:12px sans-serif;min-width:150px";
        const items = [["元に戻す  (Ctrl+Z)", model.canUndo(), undo], ["やり直す  (Ctrl+Y)", model.canRedo(), redo], ["変更をすべて破棄", model.hasChanges(), discard]];
        items.forEach(function(it) {
          const d = document.createElement("div");
          d.textContent = it[0];
          d.style.cssText = "padding:5px 12px;" + (it[1] ? "cursor:pointer" : "color:#aaa");
          if (it[1]) d.addEventListener("mousedown", function(ev) { ev.preventDefault(); ev.stopPropagation(); closeMenu(); it[2](); });
          box.appendChild(d);
        });
        document.body.appendChild(box);
        el._vjaMenu = box;
        setTimeout(function() { document.addEventListener("mousedown", closeMenu, { once: true }); }, 0);
      };
      const renderBody = function() {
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
          tr.style.background = i % 2 === 0 ? rowBg : rowAltBg;
          tr.style.color = rowFg;
          tr.style.cursor = "pointer";
          (function(rowIdx) {
            tr.addEventListener("click", function(e) {
              e.stopPropagation();
              const td = e.target.closest("td");
              const colIdx = td ? Array.from(td.parentNode.children).indexOf(td) : 0;
              const _rcEventData = { type: "rowClick", row: dRow(rowIdx), column: colDefs[colIdx] ? colDefs[colIdx].label : colIdx };
              _vjaRun(el.id, "RowClick", e, _rcEventData);
              _vjaRun(el.id, "Click", e, _rcEventData);
            });
          })(i);
          colDefs.forEach(function(cd, ci) {
            const td = document.createElement("td");
            td.style.cssText = tdStyle;
            td.textContent = cellText(row, cd, i);
            td.title = td.textContent;
            if (model && !isNoCol(ci)) {
              td._r = i; td._c = ci;
              el._vjaTds[i + "|" + ci] = td;
              td.addEventListener("dblclick", function() { startEdit(i, ci, cellText(row, cd, i)); });
              const ed = el._vjaEdit;
              if (ed && ed.r === i && ed.c === ci) { td.textContent = ""; td.style.padding = "0"; ed.input = makeEditor(ed); td.appendChild(ed.input); }
            }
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
        renderBody();
      };
      // キー（見えない入力欄が受ける）。編集中は編集欄が受けるのでここは動かない
      const onKey = function(e) {
        if (!model || el._vjaEdit) return;
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key;
        const sh = !!e.shiftKey;
        if (e.isComposing || k === "Process") return;   // 日本語入力の変換中は、確定（compositionend）を待つ
        if (mod && (k === "z" || k === "Z") && !sh) { e.preventDefault(); undo(); }
        else if (mod && (k === "y" || k === "Y" || ((k === "z" || k === "Z") && sh))) { e.preventDefault(); redo(); }
        else if (mod && (k === "a" || k === "A")) {
          e.preventDefault();
          el._vjaAnchor = { r: 0, c: firstCol };
          el._vjaSel = { r: Math.max(0, dLen() - 1), c: lastCol };
          paint();
        }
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
        else if (el._vjaSel && (k === "F2" || k === "Enter")) { e.preventDefault(); startEdit(el._vjaSel.r, el._vjaSel.c, String(model.get(dRow(el._vjaSel.r), colDefs[el._vjaSel.c].label))); }
        else if (k === "Delete" || k === "Backspace") { e.preventDefault(); clearRange(); }
      };
      // 打ち始め: 見えない入力欄に入った文字（日本語入力は、確定した文字）で、編集を始める
      const onProxyInput = function(e) {
        const p = el._vjaProxy;
        if (!p || e.isComposing) return;
        const t = p.value;
        p.value = "";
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
        e.preventDefault();
        pasteText(e.clipboardData ? e.clipboardData.getData("text/plain") : "");
      };
      // マウスでの選択（クリック・Shift+クリック・ドラッグ）。タグの付け替えを避けるため、DOMは作り直さず色だけ塗り替える
      const cellOf = function(e) { const td = e.target && e.target.closest ? e.target.closest("td") : null; return td && td._r != null ? td : null; };
      const onMouseDown = function(e) {
        if (!model || e.button) return;
        const td = cellOf(e);
        if (!td) return;
        setSel(td._r, td._c, !!e.shiftKey);
        el._vjaDrag = true;
        setTimeout(focusProxy, 0);
      };
      const onMouseOver = function(e) {
        if (!model || !el._vjaDrag) return;
        const td = cellOf(e);
        if (td) setSel(td._r, td._c, true);
      };
      // setData のたびに最新のクロージャへ差し替え、イベントの登録は1回だけにする
      el._vjaApi = { sortBy: sortBy, render: renderBody, onScroll: onScroll, onKey: onKey, menu: menu, onProxyInput: onProxyInput, onCopy: onCopy, onPaste: onPaste, onMouseDown: onMouseDown, onMouseOver: onMouseOver };
      el._vjaRenderBody = renderBody;
      if (!el._vjaScrollBound) {
        el._vjaScrollBound = true;
        el.addEventListener("scroll", function() { if (el._vjaApi) el._vjaApi.onScroll(); });
        el.addEventListener("contextmenu", function(e) { if (el._vjaModel && el._vjaApi) { e.preventDefault(); el._vjaApi.menu(e.clientX, e.clientY); } });
        tbody.addEventListener("mousedown", function(e) { if (el._vjaApi) el._vjaApi.onMouseDown(e); });
        tbody.addEventListener("mouseover", function(e) { if (el._vjaApi) el._vjaApi.onMouseOver(e); });
        document.addEventListener("mouseup", function() { el._vjaDrag = false; });
      }
      // 見えない入力欄（キー・日本語入力・コピー・貼り付けを受ける。書き込み可能モードの時だけ作る）
      if (model && !el._vjaProxy) {
        const p = document.createElement("textarea");
        p.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0;margin:0;resize:none;overflow:hidden;pointer-events:none";
        p.setAttribute("aria-hidden", "true");
        p.tabIndex = -1;
        p.addEventListener("keydown", function(e) { if (el._vjaApi) el._vjaApi.onKey(e); });
        p.addEventListener("input", function(e) { if (el._vjaApi) el._vjaApi.onProxyInput(e); });
        p.addEventListener("compositionend", function(e) { if (el._vjaApi) el._vjaApi.onProxyInput({ isComposing: false }); });
        p.addEventListener("copy", function(e) { if (el._vjaApi) el._vjaApi.onCopy(e, false); });
        p.addEventListener("cut", function(e) { if (el._vjaApi) el._vjaApi.onCopy(e, true); });
        p.addEventListener("paste", function(e) { if (el._vjaApi) el._vjaApi.onPaste(e); });
        el.appendChild(p);
        el._vjaProxy = p;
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
            } else if (w.tag === "datagrid" && (evName === "RowClick" || evName === "HeaderClick" || evName === "CellChange")) {
                // datagridのRowClick/HeaderClick/CellChangeは、行/見出しのクリック処理（_buildDatagridHtml）が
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
