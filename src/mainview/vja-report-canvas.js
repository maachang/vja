/* ═══════════════════════════════════════════════════════════════
   vja-report-canvas.js — 帳票デザイナーのキャンバス・ツール・プロパティ（段階2-2）
   ─────────────────────────────────────────────────────────────
   設計は .claude/notes/report.md を参照。段階2-2=用紙設定・ページ種類のタブ・ラベルと差し込み項目、
   段階2-3=表・線・枠・ページ番号・「PDFを作って開く」。_rptSel: -1=選択なし、-2=表、0以上=部品の添字。
   【依存】vja-defs.js（getProjectData）, vja-modal.js（pushUndo）, vja-report-designer.js
   【提供するもの】rptApplyMode / rptRender / rptPick / rptPreviewPdf

   【AIメモ】
   - 座標・サイズは全てmm（左上原点）。画面のpxへの変換は pxmm() だけで行う。
   - 部品は layouts[kind].items の配列の添字で選ぶ（部品にidは無い）。Undoで配列が差し替わる
     ため、描画のたびに getProjectData().reports から読み直し、範囲外なら選択を外す。
   - pushUndo() は「変更の前」の状態を積む。ドラッグ・リサイズは最初の動きの直前に1回だけ呼ぶ。
   - ドラッグ中はDOMを作り直さず、動かす部品の要素のstyleだけ更新する（毎回作り直すと用紙が点滅した）。
   - フォームデザイナーのキー操作（Delete/矢印）は selIds が空なら動かない。帳票モードに入る時に
     rptApplyMode が deselect() で selIds を空にするので、フォーム側のコードには手を入れていない。
   - 用紙サイズの表は src/shared/report-model.ts の PAGE_SIZES と同じ値（素の<script>は
     src/shared/*.ts をimportできないため複製。変える時は両方）。
   - プロパティ・ツールはcreateElementで作る（テンプレートやevtAttrに乗せない）。
═══════════════════════════════════════════════════════════════ */

let _rptKind = "only";   // 編集中のページ種類
let _rptSel = -1;        // 選択中の部品（items の添字）
let _rptTool = "pointer"; // "pointer" | "label" | "field"
let _rptZoom = 1;        // 表示倍率
let _rptSampleRows = 20; // 「PDFを作って開く」のサンプル明細の行数
let _rptGrid = 5;        // グリッドの刻み（mm）。スナップの刻みも同じ
let _rptGridShow = true; // グリッドの線を表示するか
let _rptSnapOn = true;   // スナップ（グリッドの刻みに合わせる）するか

const _RPT_KINDS = [["only", "1ページ完結"], ["first", "1ページ目"], ["rest", "途中"], ["last", "最終"]];
const _RPT_SIZES = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [257, 364], B5: [182, 257], LETTER: [215.9, 279.4] };
const _RPT_FONTS = [["gothic", "ゴシック"], ["mincho", "明朝"], ["mono", "等幅"]];
const _RPT_CSS_FONTS = { gothic: "sans-serif", mincho: "serif", mono: "monospace" };

const _pxmm = () => (96 / 25.4) * _rptZoom;
// 実際のスナップの刻み(mm)。0=スナップなし
const _snapStep = () => (_rptSnapOn ? _rptGrid : 0);
const _snapv = (v) => { const st = _snapStep(); return st > 0 ? Math.round(v / st) * st : Math.round(v * 100) / 100; };
// 矢印キー用: 現在の値から、次（dir=1）または前（dir=-1）の刻みの位置へ動かす（刻みからずれた位置でも、まず刻みに合う）
const _nudge = (v, dir, step) => {
    const q = v / step, r = Math.round(q);
    const t = Math.abs(q - r) < 1e-6 ? r + dir : dir > 0 ? Math.ceil(q) : Math.floor(q);
    return Math.round(t * step * 100) / 100;
};

function _rptPageMm(rep) {
    const p = rep.page || {};
    let w, h;
    if (p.size && typeof p.size === "object") { w = Number(p.size.w); h = Number(p.size.h); }
    else { [w, h] = _RPT_SIZES[String(p.size || "A4").toUpperCase()] || _RPT_SIZES.A4; }
    const lo = Math.min(w, h), hi = Math.max(w, h);
    return p.orient === "landscape" ? { w: hi, h: lo } : { w: lo, h: hi };
}

const _rptRep = () => (typeof curReport === "function" ? curReport() : null);
const _rptLayout = (rep) => (rep && rep.layouts ? rep.layouts[_rptKind] : null);
const _rptTable = (rep) => { const l = _rptLayout(rep); return l && l.table ? l.table : null; };
// 表の幅(mm)＝列の幅の合計、高さ＝見出し＋行数×行の高さ
const _rptTableSize = (t) => ({
    w: (t.columns || []).reduce((a, c) => a + (Number(c.w) || 0), 0),
    h: (Number(t.headerH) || 0) + (Number(t.rows) || 0) * (Number(t.rowH) || 0),
});
// 選択中の対象（_rptSel=-2 なら表、0以上なら部品）。無ければnull
const _rptTarget = (rep) => (_rptSel === -2 ? _rptTable(rep) : _rptItem(rep));
const _rptSizeOf = (t) => (t.columns ? _rptTableSize(t) : { w: typeof t.w === "number" ? t.w : 40, h: typeof t.h === "number" ? t.h : 6 });
const _rptItem = (rep) => {
    const l = _rptLayout(rep);
    return l && l.items && l.items[_rptSel] ? l.items[_rptSel] : null;
};

// 帳票モードの入り切り（画面一覧パネルのタブ切替から呼ばれる）
function rptApplyMode(on) {
    const show = (id, v) => { const e = $(id); if (e) e.style.display = v; };
    if (on) deselect(); // フォーム側の選択を外す（Delete/矢印キーがフォームのウィジェットに効かないように）
    show("canvas-wrap", on ? "none" : "");
    show("rpt-wrap", on ? "flex" : "none");
    show("tool-grid", on ? "none" : "");
    show("rpt-tool-grid", on ? "grid" : "none");
    show("rpt-props", on ? "block" : "none");
    show("prop-obj", on ? "none" : "");
    show("ptabs", on ? "none" : "");
    if (on) { show("plist", "none"); show("elist", "none"); }
    else switchTab(getDesignerState().curTab); // plist/elistの表示をフォーム側の状態へ戻す
    if (on) rptRender();
}

// キャンバス・ツール・プロパティを描き直す（帳票モードの時だけ）
function rptRender() {
    _rptPickFns = {}; // セレクトの選択時の関数は、描き直すたびに作り直す
    if (typeof isReportMode !== "function" || !isReportMode()) return;
    const rep = _rptRep();
    if (rep && _rptSel >= 0 && !_rptItem(rep)) _rptSel = -1;
    if (rep && _rptSel === -2 && !_rptTable(rep)) _rptSel = -1;
    _rptRenderTools();
    _rptRenderCanvas(rep);
    _rptRenderProps(rep);
}

function _rptRenderTools() {
    const g = $("rpt-tool-grid");
    g.innerHTML = "";
    [["pointer", "ポインタ", "↖"], ["label", "ラベル", "A"], ["field", "差し込み", "{ }"], ["table", "表", "▦"], ["line", "線", "─"], ["rect", "枠", "□"], ["pageno", "ページ番号", "#"]].forEach(([id, label, icon]) => {
        const d = document.createElement("div");
        d.className = "rpt-tool" + (id === _rptTool ? " active-tool" : "");
        d.innerHTML = `<span class="ti">${esc(icon)}</span><span>${esc(label)}</span>`;
        d.addEventListener("click", () => { _rptTool = id; _rptRenderTools(); });
        g.appendChild(d);
    });
}

function _rptEl(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}

// セレクト。フォームのプロパティと同じ makePvSel（独自ドロップダウン）で作る。
// ネイティブの<select>は、白地に灰色文字になるため使わない。
// 選択時は rptPick(id, 値) が呼ばれ、_rptPickFns に登録した関数へ渡す（値は文字列で渡る）
let _rptPickFns = {};
let _rptSelCnt = 0;
function _rptSelect(options, value, onChange) {
    const id = "rptsel_" + ++_rptSelCnt;
    _rptPickFns[id] = onChange;
    const opts = options.map(([v, t]) => ({ value: String(v), label: String(t) }));
    const holder = document.createElement("div");
    holder.innerHTML = makePvSel(id, opts, String(value), "rptPick('" + id + "',{value})");
    return holder.firstElementChild;
}
function rptPick(id, v) {
    const fn = _rptPickFns[id];
    if (fn) fn(v);
}

function _rptRenderCanvas(rep) {
    const wrap = $("rpt-wrap");
    wrap.innerHTML = "";
    if (!rep) {
        wrap.appendChild(_rptEl("div", "rpt-empty", "帳票を追加または選択してください（画面一覧の「帳票」タブの＋）"));
        return;
    }
    // 上の帯: ページ種類のタブ・種類の作成/削除・倍率・スナップ
    const bar = _rptEl("div", "rpt-bar");
    _RPT_KINDS.forEach(([k, label]) => {
        const b = _rptEl("button", "rpt-kind" + (k === _rptKind ? " on" : "") + (rep.layouts && rep.layouts[k] ? "" : " none"), label);
        b.addEventListener("click", () => { _rptKind = k; _rptSel = -1; rptRender(); });
        bar.appendChild(b);
    });
    const exists = !!(rep.layouts && rep.layouts[_rptKind]);
    const count = Object.keys(rep.layouts || {}).length;
    if (!exists) {
        const b = _rptEl("button", "rpt-act", "この種類を作る");
        b.addEventListener("click", () => { pushUndo(); (rep.layouts || (rep.layouts = {}))[_rptKind] = { items: [] }; rptRender(); });
        bar.appendChild(b);
    } else if (count > 1) {
        const b = _rptEl("button", "rpt-act", "この種類を削除");
        b.addEventListener("click", async () => {
            if (!(await vja.app.showConfirm("このページ種類のレイアウトを削除しますか？"))) return;
            pushUndo(); delete rep.layouts[_rptKind]; _rptSel = -1; rptRender();
        });
        bar.appendChild(b);
    }
    bar.appendChild(_rptEl("span", "rpt-sp"));
    bar.appendChild(_rptEl("span", "rpt-lbl", "倍率"));
    bar.appendChild(_rptSelect([[0.5, "50%"], [0.75, "75%"], [1, "100%"], [1.5, "150%"], [2, "200%"]], _rptZoom, (v) => { _rptZoom = Number(v); rptRender(); }));
    bar.appendChild(_rptEl("span", "rpt-lbl", "グリッド"));
    bar.appendChild(_rptSelect([[1, "1mm"], [2.5, "2.5mm"], [5, "5mm"], [10, "10mm"]], _rptGrid, (v) => { _rptGrid = Number(v); rptRender(); }));
    bar.appendChild(_rptSelect([["1", "表示"], ["0", "非表示"]], _rptGridShow ? "1" : "0", (v) => { _rptGridShow = v === "1"; rptRender(); }));
    bar.appendChild(_rptEl("span", "rpt-lbl", "スナップ"));
    bar.appendChild(_rptSelect([["1", "グリッドに合わせる"], ["0", "なし"]], _rptSnapOn ? "1" : "0", (v) => { _rptSnapOn = v === "1"; }));
    bar.appendChild(_rptEl("span", "rpt-lbl", "サンプル行数"));
    const rowsIn = document.createElement("input");
    rowsIn.type = "number"; rowsIn.min = "0"; rowsIn.className = "pv-input"; rowsIn.style.width = "56px";
    rowsIn.value = _rptSampleRows;
    rowsIn.addEventListener("change", () => { const n = Math.floor(Number(rowsIn.value)); _rptSampleRows = Number.isFinite(n) && n >= 0 ? n : 20; });
    bar.appendChild(rowsIn);
    const pdfBtn = _rptEl("button", "rpt-act", "PDFを作って開く");
    pdfBtn.addEventListener("click", () => rptPreviewPdf());
    bar.appendChild(pdfBtn);
    wrap.appendChild(bar);

    const scroll = _rptEl("div", "rpt-scroll");
    const pg = _rptPageMm(rep), k = _pxmm();
    const page = _rptEl("div", "rpt-page" + (exists ? "" : " rpt-page-none"));
    page.style.width = pg.w * k + "px";
    page.style.height = pg.h * k + "px";
    // グリッドの線（刻みが細かすぎて4px未満になる時は出さない）
    if (_rptGridShow && _rptGrid * k >= 4) {
        const gp = _rptGrid * k + "px " + _rptGrid * k + "px";
        page.style.backgroundImage = "linear-gradient(to right, #dde3ea 1px, transparent 1px), linear-gradient(to bottom, #dde3ea 1px, transparent 1px)";
        page.style.backgroundSize = gp;
    }
    // 余白の点線
    const m = (rep.page && rep.page.margin) || {};
    const mg = _rptEl("div", "rpt-margin");
    mg.style.left = (m.l || 0) * k + "px"; mg.style.top = (m.t || 0) * k + "px";
    mg.style.right = (m.r || 0) * k + "px"; mg.style.bottom = (m.b || 0) * k + "px";
    page.appendChild(mg);
    if (!exists) page.appendChild(_rptEl("div", "rpt-none-msg", "未作成（PDFでは他の種類の定義を代わりに使います）"));
    const items = exists ? rep.layouts[_rptKind].items || [] : [];
    const tbl = exists ? rep.layouts[_rptKind].table : null;
    // 置く操作（ツールを選んでクリック）。ページ・表の上のどちらでも置ける
    const place = (e) => {
        const r = page.getBoundingClientRect();
        _rptAddItem(rep, _rptTool, _snapv((e.clientX - r.left) / k), _snapv((e.clientY - r.top) / k));
    };
    if (tbl) page.appendChild(_rptTableEl(tbl, k, place));
    items.forEach((it, i) => page.appendChild(_rptItemEl(it, i, k)));
    page.addEventListener("mousedown", (e) => {
        if (e.target !== page && e.target !== mg) return;
        if (!exists || _rptTool === "pointer") { _rptSel = -1; rptRender(); return; }
        place(e);
    });
    scroll.appendChild(page);
    wrap.appendChild(scroll);
}

// 表の表示（見出し・行・列の罫線。サンプル行は出さず、列名だけ見出しに出す）
function _rptTableEl(t, k, place) {
    const d = _rptEl("div", "rpt-item rpt-table" + (_rptSel === -2 ? " rpt-sel" : ""));
    _rptFillTable(d, t, k);
    d.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        if (_rptTool !== "pointer" && _rptTool !== "table") { place(e); return; }
        const wasSel = _rptSel === -2;
        _rptSel = -2; _rptTool = "pointer";
        if (!wasSel) rptRender();
        _rptStartDrag(e, -2, "move");
    });
    return d;
}

// 表の要素の中身（行・列の罫線・列の境目のつかみ・右下の持ち手）を作り直す。
// 要素そのものは置き換えない（ドラッグ中に呼んでも、用紙全体が作り直されて点滅することはない）
function _rptFillTable(d, t, k) {
    const sz = _rptTableSize(t);
    d.innerHTML = "";
    d.style.left = (t.x || 0) * k + "px";
    d.style.top = (t.y || 0) * k + "px";
    d.style.width = sz.w * k + "px";
    d.style.height = sz.h * k + "px";
    const bd = t.grid === false ? "none" : "1px solid #444";
    const addRow = (h, cells) => {
        const r = _rptEl("div", "rpt-trow");
        r.style.height = h * k + "px";
        cells.forEach((c) => {
            const cell = _rptEl("div", "rpt-tcell", c.text);
            cell.style.width = c.w * k + "px";
            cell.style.textAlign = c.align || "left";
            cell.style.borderRight = bd; cell.style.borderBottom = bd;
            r.appendChild(cell);
        });
        d.appendChild(r);
    };
    const cols = t.columns || [];
    addRow(Number(t.headerH) || 0, cols.map((c) => ({ text: c.title || "", w: Number(c.w) || 0, align: "center" })));
    for (let i = 0; i < (Number(t.rows) || 0); i++) addRow(Number(t.rowH) || 0, cols.map((c) => ({ text: "", w: Number(c.w) || 0, align: c.align })));
    if (d.classList.contains("rpt-sel")) {
        // 列の境目（見出しの高さ）をドラッグすると、その列の幅が変わる
        let x = 0;
        cols.forEach((c, ci) => {
            x += Number(c.w) || 0;
            const g = _rptEl("div", "rpt-colgrip");
            g.style.left = x * k - 3 + "px";
            g.style.height = Math.max(8, (Number(t.headerH) || 0) * k) + "px";
            g.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartTableDrag(e, { col: ci }, d); });
            d.appendChild(g);
        });
        const h = _rptEl("div", "rpt-handle");
        h.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartTableDrag(e, "corner", d); });
        d.appendChild(h);
    }
}

// 表の幅を変える時の列幅（元の幅の比率を保って、全体がtotalになるように）
function _rptScaleCols(cols, origW, total) {
    const sum = origW.reduce((a, b) => a + b, 0) || 1;
    cols.forEach((c, i) => { c.w = Math.max(1, Math.round(origW[i] * (total / sum) * 100) / 100); });
}

// 表のドラッグ。mode={col:列の添字}=その列の幅、"corner"=右下の持ち手（横=全体の幅、縦=行の高さ）
function _rptStartTableDrag(e, mode, el) {
    e.preventDefault();
    const rep = _rptRep(), t = _rptTable(rep);
    if (!t) return;
    const k = _pxmm(), sx = e.clientX, sy = e.clientY, pg = _rptPageMm(rep);
    const origW = t.columns.map((c) => Number(c.w) || 0);
    const oRowH = Number(t.rowH) || 1, rows = Number(t.rows) || 0;
    const total0 = origW.reduce((a, b) => a + b, 0);
    let pushed = false;
    const onMove = (me) => {
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        const tt = _rptTable(_rptRep());
        if (!tt) return;
        const dx = (me.clientX - sx) / k, dy = (me.clientY - sy) / k;
        const maxW = pg.w - (tt.x || 0);
        if (typeof mode === "object") {
            const others = total0 - origW[mode.col];
            tt.columns[mode.col].w = Math.max(1, Math.min(maxW - others, _snapv(origW[mode.col] + dx)));
        } else {
            _rptScaleCols(tt.columns, origW, Math.max(tt.columns.length, Math.min(maxW, _snapv(total0 + dx))));
            if (rows > 0) tt.rowH = Math.max(1, _rptSnapOn ? Math.round(oRowH + dy / rows) : Math.round((oRowH + dy / rows) * 100) / 100); // 行の高さは、グリッドが粗いと決めにくいため1mm刻み
        }
        _rptFillTable(el, tt, k);
    };
    const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

function _rptItemEl(it, i, k) {
    const isVec = it.type === "line" || it.type === "rect";
    const d = _rptEl("div", "rpt-item" + (i === _rptSel ? " rpt-sel" : "") + (it.type === "field" ? " rpt-field" : "") + (isVec ? " rpt-vec" : ""));
    d.style.left = (it.x || 0) * k + "px";
    d.style.top = (it.y || 0) * k + "px";
    d.style.width = (isVec ? it.w || 0 : it.w || 40) * k + "px";
    d.style.height = (isVec ? it.h || 0 : it.h || 6) * k + "px";
    if (isVec) {
        // 線・枠はSVGで描き、線の上だけをクリックできるようにする（中身の透明部分は下のものへ通す）
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("class", "rpt-svg");
        const w = (it.w || 0) * k, h = (it.h || 0) * k, sw = Math.max(1, (it.weight || 0.2) * k);
        const mk = (stroke, width, ev) => {
            const e = document.createElementNS(NS, it.type === "line" ? "line" : "rect");
            if (it.type === "line") { e.setAttribute("x1", 0); e.setAttribute("y1", 0); e.setAttribute("x2", w); e.setAttribute("y2", h); }
            else { e.setAttribute("x", 0); e.setAttribute("y", 0); e.setAttribute("width", w); e.setAttribute("height", h); e.setAttribute("fill", "none"); }
            e.setAttribute("stroke", stroke); e.setAttribute("stroke-width", width);
            if (ev) e.setAttribute("pointer-events", "stroke");
            return e;
        };
        svg.appendChild(mk("#000", sw, false));
        svg.appendChild(mk("transparent", Math.max(8, sw), true));
        d.appendChild(svg);
    }
    d.style.fontSize = (it.size || 10) * (25.4 / 72) * k + "px";
    d.style.fontFamily = _RPT_CSS_FONTS[it.font] || "sans-serif";
    d.style.fontWeight = it.bold ? "bold" : "normal";
    d.style.textAlign = it.align || "left";
    d.style.whiteSpace = (it.lines || 1) > 1 ? "normal" : "nowrap";
    if (!isVec) d.textContent = it.type === "field" ? "{{" + (it.key || "") + "}}" : it.type === "pageno" ? it.format || "{page} / {pages}" : it.text || "";
    d.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        if (_rptTool !== "pointer") _rptTool = "pointer";
        if (_rptSel !== i) { _rptSel = i; rptRender(); _rptStartDrag(e, i, "move"); } else _rptStartDrag(e, i, "move");
    });
    if (i === _rptSel) {
        const h = _rptEl("div", "rpt-handle");
        h.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartDrag(e, i, "resize"); });
        d.appendChild(h);
    }
    return d;
}

function _rptAddItem(rep, type, x, y) {
    const l = _rptLayout(rep);
    if (!l) return;
    // 表は1つのレイアウトに1つだけ。すでにあれば置き換えず、選択だけにする
    if (type === "table" && l.table) { _rptSel = -2; _rptTool = "pointer"; rptRender(); return; }
    pushUndo();
    if (type === "table") {
        l.table = {
            x, y, headerH: 7, rowH: 7, rows: 5, grid: true,
            columns: [1, 2, 3].map((n) => ({ key: "col" + n, title: "列" + n, w: 30, align: "left" })),
        };
        _rptSel = -2; _rptTool = "pointer"; rptRender();
        return;
    }
    let it;
    if (type === "line") it = { type, x, y, w: 40, h: 0, weight: 0.2 };
    else if (type === "rect") it = { type, x, y, w: 40, h: 20, weight: 0.2 };
    else if (type === "pageno") it = { type, x, y, w: 30, h: 6, font: "gothic", size: 10, bold: false, align: "center", format: "{page} / {pages}" };
    else it = { type, x, y, w: 40, h: 6, font: "gothic", size: 10, bold: false, align: "left" };
    if (type === "label") it.text = "ラベル";
    else if (type === "field") {
        const used = new Set((l.items || []).filter((a) => a.type === "field").map((a) => a.key));
        let n = 1;
        while (used.has("item" + n)) n++;
        it.key = "item" + n;
    }
    (l.items || (l.items = [])).push(it);
    _rptSel = l.items.length - 1;
    _rptTool = "pointer";
    rptRender();
}

// ドラッグでの移動・リサイズ。最初に動いた時に1回だけ pushUndo する
function _rptStartDrag(e, i, mode) {
    e.preventDefault();
    const rep = _rptRep(), it0 = _rptTarget(rep);
    if (!it0) return;
    const k = _pxmm(), sx = e.clientX, sy = e.clientY;
    const sz0 = _rptSizeOf(it0);
    const minWH = it0.type === "line" || it0.type === "rect" ? 0 : 1; // 線は高さ0（横線）・幅0（縦線）にできる
    const ox = it0.x || 0, oy = it0.y || 0, ow = sz0.w, oh = sz0.h;
    const pg = _rptPageMm(rep);
    // ドラッグ中は動かしている部品の要素の位置・大きさだけを書き換える（全体を作り直すと用紙が点滅する）。
    // 離した時（onUp）に1回だけ全体を描き直す
    const itemEl = document.querySelector(".rpt-item.rpt-sel");
    let pushed = false;
    const onMove = (me) => {
        const dx = (me.clientX - sx) / k, dy = (me.clientY - sy) / k;
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        const it = _rptTarget(_rptRep());
        if (!it) return;
        if (mode === "move") {
            it.x = Math.max(0, Math.min(pg.w - ow, _snapv(ox + dx)));
            it.y = Math.max(0, Math.min(pg.h - oh, _snapv(oy + dy)));
        } else {
            it.w = Math.max(minWH, Math.min(pg.w - ox, _snapv(ow + dx)));
            it.h = Math.max(minWH, Math.min(pg.h - oy, _snapv(oh + dy)));
        }
        if (itemEl) {
            itemEl.style.left = it.x * k + "px";
            itemEl.style.top = it.y * k + "px";
            if (mode === "resize") { // 表にはリサイズが無い（幅・高さは列と行から決まる）
                itemEl.style.width = it.w * k + "px";
                itemEl.style.height = it.h * k + "px";
            }
        }
    };
    const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

// 変更を1つ行う（Undoを積んでから反映し、描き直す）
function _rptChange(fn) {
    pushUndo();
    fn();
    rptRender();
}

function _rptRow(name, input) {
    const r = _rptEl("div", "prow");
    r.appendChild(_rptEl("div", "pk", name));
    const v = _rptEl("div", "pv");
    v.appendChild(input);
    r.appendChild(v);
    return r;
}

function _numInput(value, onSet, min) {
    const i = document.createElement("input");
    i.className = "pv-input";
    i.type = "number"; i.step = "0.5"; i.value = value ?? "";
    if (min !== undefined) i.min = min;
    i.addEventListener("change", () => {
        const n = Number(i.value);
        if (!Number.isFinite(n) || i.value === "") { rptRender(); return; }
        onSet(n);
    });
    return i;
}

function _txtInput(value, onSet) {
    const i = document.createElement("input");
    i.className = "pv-input";
    i.type = "text"; i.value = value ?? "";
    i.addEventListener("change", () => onSet(i.value));
    return i;
}

function _rptRenderProps(rep) {
    const box = $("rpt-props");
    box.innerHTML = "";
    if (!rep) return;
    const it = _rptItem(rep), tbl = _rptSel === -2 ? _rptTable(rep) : null;
    const TYPE_NAME = { label: "ラベル", field: "差し込み項目", line: "線", rect: "枠", pageno: "ページ番号" };
    box.appendChild(_rptEl("div", "psec", tbl ? "表" : it ? TYPE_NAME[it.type] || it.type : "用紙 — " + rep.name));
    if (tbl) { _rptRenderTableProps(box, rep); return; }
    if (!it) {
        const p = rep.page || (rep.page = {});
        const sizeIsObj = p.size && typeof p.size === "object";
        const opts = Object.keys(_RPT_SIZES).map((s) => [s, s]);
        if (sizeIsObj) opts.push(["__custom", `カスタム(${p.size.w}×${p.size.h}mm)`]);
        box.appendChild(_rptRow("用紙サイズ", _rptSelect(opts, sizeIsObj ? "__custom" : String(p.size || "A4").toUpperCase(), (v) => {
            if (v === "__custom") return;
            _rptChange(() => { rep.page.size = v; });
        })));
        box.appendChild(_rptRow("向き", _rptSelect([["portrait", "縦"], ["landscape", "横"]], p.orient || "portrait", (v) => _rptChange(() => { rep.page.orient = v; }))));
        const mg = p.margin || {};
        [["t", "余白 上(mm)"], ["r", "余白 右(mm)"], ["b", "余白 下(mm)"], ["l", "余白 左(mm)"]].forEach(([key, label]) => {
            box.appendChild(_rptRow(label, _numInput(mg[key] ?? 0, (n) => _rptChange(() => { (rep.page.margin || (rep.page.margin = {}))[key] = Math.max(0, n); }), 0)));
        });
        return;
    }
    const isVec = it.type === "line" || it.type === "rect";
    const minWH = isVec ? 0 : 1;
    const set = (prop, val) => _rptChange(() => { const t = _rptItem(rep); if (t) { if (val === "" || val === undefined) delete t[prop]; else t[prop] = val; } });
    if (it.type === "label") box.appendChild(_rptRow("文字", _txtInput(it.text, (v) => set("text", v))));
    else if (it.type === "field") box.appendChild(_rptRow("項目名(key)", _txtInput(it.key, (v) => set("key", v.trim()))));
    else if (it.type === "pageno") box.appendChild(_rptRow("書式", _txtInput(it.format || "{page} / {pages}", (v) => set("format", v))));
    box.appendChild(_rptRow("X(mm)", _numInput(it.x, (n) => set("x", Math.max(0, n)), 0)));
    box.appendChild(_rptRow("Y(mm)", _numInput(it.y, (n) => set("y", Math.max(0, n)), 0)));
    box.appendChild(_rptRow(it.type === "line" ? "横の長さ(mm)" : "幅(mm)", _numInput(it.w, (n) => set("w", Math.max(minWH, n)), minWH)));
    box.appendChild(_rptRow(it.type === "line" ? "縦の長さ(mm)" : "高さ(mm)", _numInput(it.h, (n) => set("h", Math.max(minWH, n)), minWH)));
    if (isVec) {
        box.appendChild(_rptRow("線の太さ(mm)", _numInput(it.weight || 0.2, (n) => set("weight", Math.max(0.05, n)), 0.05)));
    } else {
        box.appendChild(_rptRow("フォント", _rptSelect(_RPT_FONTS, it.font || "gothic", (v) => set("font", v))));
        box.appendChild(_rptRow("サイズ(pt)", _numInput(it.size || 10, (n) => set("size", Math.max(1, n)), 1)));
        box.appendChild(_rptRow("太字", _rptSelect([["0", "なし"], ["1", "あり"]], it.bold ? "1" : "0", (v) => set("bold", v === "1"))));
        box.appendChild(_rptRow("揃え", _rptSelect([["left", "左"], ["center", "中央"], ["right", "右"]], it.align || "left", (v) => set("align", v))));
        box.appendChild(_rptRow("はみ出し", _rptSelect([["", "指定なし"], ["clip", "切り詰め"], ["shrink", "縮小"]], it.overflow || "", (v) => set("overflow", v))));
        box.appendChild(_rptRow("行数", _numInput(it.lines || 1, (n) => set("lines", Math.max(1, Math.floor(n))), 1)));
        if (it.type === "field") box.appendChild(_rptRow("書式", _rptSelect([["", "なし"], ["comma", "桁区切り"]], it.format || "", (v) => set("format", v))));
    }
    const del = _rptEl("button", "rpt-act", "この部品を削除");
    del.style.margin = "8px";
    del.addEventListener("click", () => _rptDeleteSel());
    box.appendChild(del);
}

// 表のプロパティ（位置・行・罫線と、列の編集）
function _rptRenderTableProps(box, rep) {
    const t = _rptTable(rep);
    const tset = (fn) => _rptChange(() => { const tt = _rptTable(rep); if (tt) fn(tt); });
    box.appendChild(_rptRow("X(mm)", _numInput(t.x, (n) => tset((tt) => { tt.x = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("Y(mm)", _numInput(t.y, (n) => tset((tt) => { tt.y = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("表の幅(mm)", _numInput(_rptTableSize(t).w, (n) => tset((tt) => { _rptScaleCols(tt.columns, tt.columns.map((c) => Number(c.w) || 0), Math.max(tt.columns.length, n)); }), 1)));
    box.appendChild(_rptRow("見出しの高さ(mm)", _numInput(t.headerH, (n) => tset((tt) => { tt.headerH = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("行の高さ(mm)", _numInput(t.rowH, (n) => tset((tt) => { tt.rowH = Math.max(1, n); }), 1)));
    box.appendChild(_rptRow("行数（この種類）", _numInput(t.rows, (n) => tset((tt) => { tt.rows = Math.max(0, Math.floor(n)); }), 0)));
    box.appendChild(_rptRow("罫線", _rptSelect([["1", "あり"], ["0", "なし"]], t.grid === false ? "0" : "1", (v) => tset((tt) => { tt.grid = v === "1"; }))));
    (t.columns || []).forEach((c, ci) => {
        const head = _rptEl("div", "psec rpt-colhead");
        head.appendChild(_rptEl("span", "", "列 " + (ci + 1)));
        const btn = (label, title, fn) => {
            const b = _rptEl("button", "rpt-mini", label);
            b.title = title;
            b.addEventListener("click", fn);
            head.appendChild(b);
        };
        btn("↑", "左へ", () => ci > 0 && tset((tt) => { tt.columns.splice(ci - 1, 0, tt.columns.splice(ci, 1)[0]); }));
        btn("↓", "右へ", () => ci < t.columns.length - 1 && tset((tt) => { tt.columns.splice(ci + 1, 0, tt.columns.splice(ci, 1)[0]); }));
        btn("✕", "この列を削除", () => t.columns.length > 1 && tset((tt) => { tt.columns.splice(ci, 1); }));
        box.appendChild(head);
        const cset = (prop, val) => tset((tt) => { const cc = tt.columns[ci]; if (cc) { if (val === "" || val === undefined) delete cc[prop]; else cc[prop] = val; } });
        box.appendChild(_rptRow("項目名(key)", _txtInput(c.key, (v) => cset("key", v.trim()))));
        box.appendChild(_rptRow("見出し", _txtInput(c.title, (v) => cset("title", v))));
        box.appendChild(_rptRow("幅(mm)", _numInput(c.w, (n) => cset("w", Math.max(1, n)), 1)));
        box.appendChild(_rptRow("揃え", _rptSelect([["left", "左"], ["center", "中央"], ["right", "右"]], c.align || "left", (v) => cset("align", v))));
        box.appendChild(_rptRow("書式", _rptSelect([["", "なし"], ["comma", "桁区切り"]], c.format || "", (v) => cset("format", v))));
    });
    const add = _rptEl("button", "rpt-act", "列を追加");
    add.style.margin = "8px 8px 0";
    add.addEventListener("click", () => tset((tt) => {
        const used = new Set(tt.columns.map((c) => c.key));
        let n = tt.columns.length + 1;
        while (used.has("col" + n)) n++;
        tt.columns.push({ key: "col" + n, title: "列" + n, w: 30, align: "left" });
    }));
    box.appendChild(add);
    const del = _rptEl("button", "rpt-act", "この表を削除");
    del.style.margin = "8px";
    del.addEventListener("click", () => _rptDeleteSel());
    box.appendChild(del);
}

function _rptDeleteSel() {
    const rep = _rptRep(), l = _rptLayout(rep);
    if (!l) return;
    if (_rptSel === -2 && l.table) { pushUndo(); delete l.table; _rptSel = -1; rptRender(); return; }
    if (!_rptItem(rep)) return;
    pushUndo();
    l.items.splice(_rptSel, 1);
    _rptSel = -1;
    rptRender();
}

// 「PDFを作って開く」: 編集中の定義で、サンプルデータのPDFを作り、OSのビューアで開く。
// 差し込み項目はkeyから仮の値、表は列のkeyから仮の行（桁区切りの列は金額）を作る
async function rptPreviewPdf() {
    const rep = _rptRep();
    if (!rep) return;
    const head = {}, cols = new Map();
    Object.values(rep.layouts || {}).forEach((l) => {
        (l.items || []).forEach((it) => { if (it.type === "field" && it.key) head[it.key] = it.format === "comma" ? 1234567 : it.key + "の値"; });
        ((l.table && l.table.columns) || []).forEach((c) => { if (c.key && !cols.has(c.key)) cols.set(c.key, c); });
    });
    const rows = [];
    for (let i = 0; i < _rptSampleRows; i++) {
        const r = {};
        cols.forEach((c, key) => { r[key] = c.format === "comma" ? (i + 1) * 1000 : (c.title || key) + (i + 1); });
        rows.push(r);
    }
    if (typeof window.bunReportPreview !== "function") { showVjaAlert("PDF作成の機能が読み込まれていません"); return; }
    const res = await window.bunReportPreview(JSON.parse(JSON.stringify(rep)), head, rows);
    if (!res || !res.ok) { showVjaAlert("PDFを作れませんでした: " + (res && res.error)); return; }
    if (!(await vja.os.open(res.path))) showVjaAlert("PDFを開けませんでした: " + res.path);
}

// 帳票モード中のキー操作: Delete=削除、矢印=グリッドの刻みで移動（Altで1mm刻み、Shiftで5倍）、Esc=選択解除
document.addEventListener("keydown", (e) => {
    if (typeof isReportMode !== "function" || !isReportMode()) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const rep = _rptRep(), it = _rptTarget(rep);
    if (e.key === "Escape") { _rptSel = -1; _rptTool = "pointer"; rptRender(); return; }
    if (!it) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); _rptDeleteSel(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key]) {
        e.preventDefault();
        // グリッドの刻みで動く。Altを押すと1mm刻み、Shiftで5倍
        const d = (e.altKey ? 1 : _rptGrid) * (e.shiftKey ? 5 : 1);
        const pg = _rptPageMm(rep), sz = _rptSizeOf(it);
        const [ax, ay] = arrows[e.key];
        pushUndo();
        if (ax) it.x = Math.max(0, Math.min(pg.w - sz.w, _nudge(it.x || 0, ax, d)));
        if (ay) it.y = Math.max(0, Math.min(pg.h - sz.h, _nudge(it.y || 0, ay, d)));
        rptRender();
    }
});

Object.assign(window, { rptApplyMode, rptRender, rptPick, rptPreviewPdf });
