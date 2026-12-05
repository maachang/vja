// src/bun/events-js.ts
// フォームのイベント（ウィジェット・フォーム・ホットキー）を実行ウィンドウで動かすJSを生成する。
// index.ts（electrobun/bunを読み込むためbun testで直接importするとハングする）から、
// 純粋な文字列生成の部分だけを切り出したもの（2026-12-02）。bun test（events-js.test.ts）で、
// 生成したJSを偽のDOM上で実行し、イベントの登録・ホットキーの照合を確かめる。

import { RUNTIME_ERROR_SNIPPET } from "./runtime-error-snippet";
import { HOTKEY_PREFIX, HOTKEY_EVENT_JS, hotkeyOfEventName } from "../shared/hotkey";
import { getEventField, isFormFieldKey, appEventNames } from "../shared/event-fields";

// ウィジェットのイベントJSを生成
// FileDropイベント用に埋め込むJS（DOMContentLoaded内。_vjaRunが使える位置に置く）。
// ファイルを含むドラッグだけを対象にする（画面内のテキスト・要素のドラッグには反応しない）
export const FILE_DROP_EVENT_JS = `var _vjaDropOv = null;
var _vjaHasFiles = function(e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, "Files") >= 0; };
var _vjaDropShow = function(on) {
  if (!_vjaDropOv) {
    _vjaDropOv = document.createElement("div");
    _vjaDropOv.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;background:rgba(40,100,220,.18);border:3px dashed #4a8cff;color:#fff;font-size:22px;pointer-events:none;text-shadow:0 1px 3px #000";
    _vjaDropOv.textContent = "ここにファイルをドロップ";
    document.body.appendChild(_vjaDropOv);
  }
  _vjaDropOv.style.display = on ? "flex" : "none";
};
document.addEventListener("dragover", function(e) { if (!_vjaHasFiles(e)) return; e.preventDefault(); _vjaDropShow(true); });
document.addEventListener("dragleave", function(e) { if (e.relatedTarget === null) _vjaDropShow(false); });
document.addEventListener("drop", function(e) {
  if (!_vjaHasFiles(e)) return;
  e.preventDefault(); _vjaDropShow(false);
  var fs = Array.prototype.slice.call(e.dataTransfer.files || []);
  if (!fs.length) return;
  window._vjaDropFiles = fs;
  _vjaRun("form", "FileDrop", e, { type: "fileDrop", files: fs.map(function(f) { return { name: f.name, size: f.size, type: f.type }; }) });
});`;

// appEvents: アプリ共通ホットキー（"HotKey:F1"等）用。全フォームへ同じ登録を埋め込む（フォーム側の同じキーが優先）
export const buildEventsJs = (form: any, allForms: any[], appEvents: any = {}): string => {
    const lines: string[] = ["// ── ウィジェットイベント ──"];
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
        lines.push(`    const maxRows = el.dataset.maxRows ? parseInt(el.dataset.maxRows) : 0;`);
        lines.push(`    const displayRows = maxRows > 0 ? (rows || []).slice(0, maxRows) : (rows || []);`);
        lines.push(`    // セットしたデータを保持（vja.widget.get()で取得可能にする）`);
        lines.push(`    window._vjaDatagridStore = window._vjaDatagridStore || {};`);
        lines.push(`    window._vjaDatagridStore[el.id] = rows || [];`);
        lines.push(`    const fontFamily = el.dataset.fontFamily || "";`);
        lines.push(`    const fontWeight = el.dataset.fontBold || "normal";`);
        lines.push(`    const fontStyle = (fontFamily ? "font-family:" + fontFamily + ";" : "") + "font-weight:" + fontWeight + ";";`);
        lines.push(`    const thStyle = "padding:3px 6px;border:1px solid " + bc + ";text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" + fontStyle;`);
        lines.push(`    const tdStyle = "padding:2px 6px;border:1px solid " + bc + ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" + fontStyle;`);
        lines.push(`    // ── ヘッダー生成（colDefsの定義順） ──`);
        lines.push(`    const thead = el.querySelector("thead");`);
        lines.push(`    if (thead) {`);
        lines.push(`      const headerRow = document.createElement("tr");`);
        lines.push(`      headerRow.style.cssText = "background:" + hbg + ";color:" + hfg + ";position:sticky;top:0;z-index:1";`);
        lines.push(`      colDefs.forEach(function(cd) {`);
        lines.push(`        const th = document.createElement("th");`);
        lines.push(`        th.style.cssText = thStyle + ";width:" + cd.width + "%";`);
        lines.push(`        th.textContent = cd.displayName || cd.label;`);
        lines.push(`        th.style.cursor = "pointer";`);
        lines.push(`        (function(colName) {`);
        lines.push(`          th.addEventListener("click", function(e) {`);
        lines.push(`            e.stopPropagation();`);
        lines.push(`            const _hcEventData = { type: "headerClick", column: colName };`);
        lines.push(`            _vjaRun(el.id, "HeaderClick", e, _hcEventData);`);
        lines.push(`            _vjaRun(el.id, "Click", e, _hcEventData);`);
        lines.push(`          });`);
        lines.push(`        })(cd.label);`);
        lines.push(`        headerRow.appendChild(th);`);
        lines.push(`      });`);
        lines.push(`      thead.innerHTML = "";`);
        lines.push(`      thead.appendChild(headerRow);`);
        lines.push(`    }`);
        lines.push(`    // ── ボディ生成（colDefsの定義順） ──`);
        lines.push(`    const tbody = el.querySelector("tbody");`);
        lines.push(`    if (tbody) {`);
        lines.push(`      tbody.innerHTML = "";`);
        lines.push(`      displayRows.forEach(function(row, i) {`);
        lines.push(`        const tr = document.createElement("tr");`);
        lines.push(`        tr.style.background = i % 2 === 0 ? rowBg : rowAltBg;`);
        lines.push(`        tr.style.color = rowFg;`);
        lines.push(`        tr.style.cursor = "pointer";`);
        lines.push(`        (function(rowIdx) {`);
        lines.push(`          tr.addEventListener("click", function(e) {`);
        lines.push(`            e.stopPropagation();`);
        lines.push(`            const td = e.target.closest("td");`);
        lines.push(`            const colIdx = td ? Array.from(td.parentNode.children).indexOf(td) : 0;`);
        lines.push(`            const _rcEventData = { type: "rowClick", row: rowIdx, column: colDefs[colIdx] ? colDefs[colIdx].label : colIdx };`);
        lines.push(`            _vjaRun(el.id, "RowClick", e, _rcEventData);`);
        lines.push(`            _vjaRun(el.id, "Click", e, _rcEventData);`);
        lines.push(`          });`);
        lines.push(`        })(i);`);
        lines.push(`        colDefs.forEach(function(cd) {`);
        lines.push(`          const td = document.createElement("td");`);
        lines.push(`          td.style.cssText = tdStyle;`);
        lines.push(`          if (cd.label.toLowerCase() === "no") {`);
        lines.push(`            // No列: DBに同名キーがあればその値、なければ自動採番（options.startNoで開始値指定可）`);
        lines.push(`            const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === "no"; });`);
        lines.push(`            const startNo = (options.startNo != null ? parseInt(options.startNo) : 1);`);
        lines.push(`            td.textContent = dbKey != null ? String(row[dbKey]) : String(startNo + i);`);
        lines.push(`          } else {`);
        lines.push(`            // 通常列: 大文字小文字を区別しないでキー検索`);
        lines.push(`            const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === cd.label.toLowerCase(); });`);
        lines.push(`            const val = dbKey != null ? row[dbKey] : "";`);
        lines.push(`            td.textContent = val == null ? "" : String(val);`);
        lines.push(`          }`);
        lines.push(`          tr.appendChild(td);`);
        lines.push(`        });`);
        lines.push(`        tbody.appendChild(tr);`);
        lines.push(`      });`);
        lines.push(`    }`);
        lines.push(`  };`);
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
        lines.push(`    if (text && window.QRCode) {`);
        lines.push(`      new QRCode(el, { text: text, width: Math.max(1, el.clientWidth || 120), height: Math.max(1, el.clientHeight || 120), colorDark: "#000000", colorLight: el.style.background || "#ffffff", correctLevel: QRCode.CorrectLevel.L });`);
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
            } else if (w.tag === "datagrid" && (evName === "RowClick" || evName === "HeaderClick")) {
                // datagridのRowClick/HeaderClickは、行/見出しのクリック処理（_buildDatagridHtml）が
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
        // ファイルドロップ（"FileDrop"）: 画面にファイルが落とされたら実行する。落とされたファイルは window._vjaDropFiles へ
        // 保存し、vja.drop.* で読む（WebViewではパスは取れない）。ドロップ中は全画面の案内を出し、標準動作（ファイルを開く等）を止める
        if (evName === "FileDrop") {
            const b64Fd = Buffer.from(js, "utf-8").toString("base64");
            lines.push(`  // form.${evName}`);
            lines.push(`  _vjaB64[${JSON.stringify(`form_${evName}`)}] = ${JSON.stringify(b64Fd)};`);
            lines.push(`  ${FILE_DROP_EVENT_JS.replace(/\n/g, "\n  ")}`);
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
