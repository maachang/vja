/* ═══════════════════════════════════════════════════════════════
   vja-report-canvas.js — 帳票デザイナーのキャンバス・ツール・プロパティ（段階2）
   ─────────────────────────────────────────────────────────────
   設計は .claude/notes/report.md を参照。帳票は「ページ定義の並び」(pages)で、ここは選んだページ1つの編集。
   種類は 書類ページ(doc)=部品と表を何個でも置ける、一覧ページ(list)=表は1つだけ（その表は1ページの件数を超えたら繰り返す）。
   選択: _rptSel=部品の添字(-1=なし)、_rptSelT=表の添字(-1=なし)。どちらか一方だけが0以上になる。
   複数選択（部品だけ。表は含めない）: _rptMulti=選んだ部品の添字の配列。2つ以上の時だけ有効で、その間 _rptSel・_rptSelT は-1。
   選択の変更は _rptSetSel(添字の配列)で行う（1つ=単独選択、2つ以上=複数選択、0=解除）。
   【依存】vja-defs.js（getProjectData）, vja-modal.js（pushUndo）, vja-report-designer.js
   【提供するもの】rptApplyMode / rptRender / rptPick / rptPreviewPdf / rptEditText（テキスト部品の本文のポップアップ。仕組みは vja-markup-editor.js の openMarkupEditor）

   【AIメモ】
   - 座標・サイズは全てmm（左上原点）。画面のpxへの変換は pxmm() だけで行う。
   - 部品は ページの items の配列の添字で選ぶ（部品にidは無い）。Undoで配列が差し替わる
     ため、描画のたびに getProjectData().reports から読み直し、範囲外なら選択を外す。
   - pushUndo() は「変更の前」の状態を積む。ドラッグ・リサイズは最初の動きの直前に1回だけ呼ぶ。
   - ドラッグ中はDOMを作り直さず、動かす部品の要素のstyleだけ更新する（毎回作り直すと用紙が点滅した）。
   - フォームデザイナーのキー操作（Delete/矢印）は selIds が空なら動かない。帳票モードに入る時に
     rptApplyMode が deselect() で selIds を空にするので、フォーム側のコードには手を入れていない。
   - 用紙サイズの表は src/shared/report-model.ts の PAGE_SIZES と同じ値（素の<script>は
     src/shared/*.ts をimportできないため複製。変える時は両方）。
   - プロパティ・ツールはcreateElementで作る（テンプレートやevtAttrに乗せない）。
   - 文字の見た目（フォント・サイズ・色・B/I/U/S）の優先順位は PDF側（bun/report-pdf.ts）と同じ:
     部品・表の指定 > ページの既定(page.style) > 帳票全体の既定(rep.style) > 組み込み（部品=ゴシック10pt、表=ゴシック9pt）。
     用紙サイズ・向きもページごと（未指定のページは帳票全体 rep.page の値）。余白は帳票全体で1つ（目安の点線だけ。PDFには効かない）。
     新しい部品にはフォント・サイズを書かない（書くと帳票全体の既定が効かなくなる）。未指定の値は、キーごと消す。
   - 色は<input type="color">。ピッカー表示中に作り直すと閉じる環境があるため、反映は確定時(change)だけで行う。
═══════════════════════════════════════════════════════════════ */

let _rptSel = -1;        // 選択中の部品（items の添字）
let _rptSelT = -1;       // 選択中の表（tables の添字）
let _rptMulti = [];      // 複数選択中の部品（items の添字。2つ以上の時だけ有効）
let _rptScrollPage = ""; // スクロール位置を控えた時のページid（別のページへ切り替えたら位置を引き継がず先頭へ）
let _rptLastPage = "";   // 前回描いたページのid（ページが変わったら選択を外す）
let _rptTool = "pointer"; // "pointer" | "label" | "field"
let _rptZoom = 1;        // 表示倍率
let _rptSampleRows = 20; // 「PDFを作って開く」のサンプル明細の行数
let _rptGrid = 5;        // グリッドの刻み（mm）。スナップの刻みも同じ
let _rptGridShow = true; // グリッドの線を表示するか
let _rptSnapOn = true;   // スナップ（グリッドの刻みに合わせる）するか

const _RPT_SIZES = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [257, 364], B5: [182, 257], LETTER: [215.9, 279.4] };
const _RPT_FONTS = [["gothic", "ゴシック"], ["mincho", "明朝"], ["mono", "等幅"]];
const _RPT_CSS_FONTS = { gothic: "sans-serif", mincho: "serif", mono: "monospace" };

// 文字の見た目をCSSにする（部品・表の見出し・表の本文で共通）。st={font,size,color,bold,italic,underline,strike}、
// def={font,size}=未指定時に使う値（帳票全体の既定→組み込み）
function _rptApplyText(el, st, def, k) {
    const style = _rptTextDefault(_rptRep());
    el.style.fontSize = (st.size || style.size || def.size) * (25.4 / 72) * k + "px";
    el.style.fontFamily = _RPT_CSS_FONTS[st.font || style.font || def.font] || "sans-serif";
    el.style.fontWeight = st.bold ? "bold" : "normal";
    el.style.fontStyle = st.italic ? "italic" : "normal";
    el.style.textDecoration = [st.underline ? "underline" : "", st.strike ? "line-through" : ""].filter(Boolean).join(" ") || "none";
    el.style.color = st.color || "";
}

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

// 編集中のページの既定の文字（ページ > 帳票全体。PDF側の pageTextDefault と同じ規則）
function _rptTextDefault(rep) {
    const pg = _rptLayout(rep) || {}, st = (rep && rep.style) || {}, ps = pg.style || {};
    return { font: ps.font || st.font, size: ps.size || st.size };
}

// 編集中のページの用紙寸法(mm)。ページの指定が無ければ帳票全体の値（PDF側の pageDimsMm と同じ規則）
function _rptPageMm(rep) {
    const base = rep.page || {}, pg = _rptLayout(rep) || {};
    const p = { size: pg.size !== undefined ? pg.size : base.size, orient: pg.orient !== undefined ? pg.orient : base.orient };
    let w, h;
    if (p.size && typeof p.size === "object") { w = Number(p.size.w); h = Number(p.size.h); }
    else { [w, h] = _RPT_SIZES[String(p.size || "A4").toUpperCase()] || _RPT_SIZES.A4; }
    const lo = Math.min(w, h), hi = Math.max(w, h);
    return p.orient === "landscape" ? { w: hi, h: lo } : { w: lo, h: hi };
}

const _rptRep = () => (typeof curReport === "function" ? curReport() : null);
// 編集中のページ（vja-report-designer.jsのcurReportPage）
const _rptLayout = (rep) => (rep && typeof curReportPage === "function" ? curReportPage() : null);
// 選択中の表
const _rptTable = (rep) => { const l = _rptLayout(rep); return l && l.tables && l.tables[_rptSelT] ? l.tables[_rptSelT] : null; };
const _rptClearSel = () => { _rptSel = -1; _rptSelT = -1; _rptMulti = []; };
// 複数選択中の部品の添字（単独選択・表の選択・無選択の時は空）
const _rptMultiIdx = () => (_rptSel < 0 && _rptSelT < 0 && _rptMulti.length >= 2 ? _rptMulti : []);
// 選択中の部品の添字（単独なら1つ、複数選択ならその全部、表を選んでいる・無選択なら空）
const _rptSelList = () => (_rptSel >= 0 ? [_rptSel] : _rptMultiIdx());
const _rptIsSel = (i) => i === _rptSel || _rptMultiIdx().includes(i);
// 部品の選択を添字の配列で設定する（表の選択は外れる）
const _rptSetSel = (idx) => {
    _rptSelT = -1;
    const u = Array.from(new Set(idx)).sort((a, b) => a - b);
    if (u.length >= 2) { _rptMulti = u; _rptSel = -1; } else { _rptMulti = []; _rptSel = u.length ? u[0] : -1; }
};
// 表の幅(mm)＝列の幅の合計、高さ＝見出し＋行数×行の高さ
const _rptTableSize = (t) => ({
    w: (t.columns || []).reduce((a, c) => a + (Number(c.w) || 0), 0),
    h: (Number(t.headerH) || 0) + (Number(t.rows) || 0) * (Number(t.rowH) || 0),
});
// 選択中の対象（表か部品）。無ければnull
const _rptTarget = (rep) => (_rptSelT >= 0 ? _rptTable(rep) : _rptItem(rep));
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
    // ページ（や帳票）が変わったら、選択を外す。Undoなどで選択中の対象が無くなった時も外す
    const pg = _rptLayout(rep);
    if ((pg ? pg.id : "") !== _rptLastPage) { _rptLastPage = pg ? pg.id : ""; _rptClearSel(); }
    if (_rptSel >= 0 && !_rptItem(rep)) _rptSel = -1;
    if (_rptSelT >= 0 && !_rptTable(rep)) _rptSelT = -1;
    // Undoなどで部品が減った時は、複数選択から範囲外の添字を外す
    if (_rptMulti.length && _rptSel < 0 && _rptSelT < 0) _rptSetSel(_rptMulti.filter((i) => i < ((pg && pg.items) || []).length));
    _rptRenderTools();
    _rptRenderCanvas(rep);
    _rptRenderProps(rep);
}

function _rptRenderTools() {
    const g = $("rpt-tool-grid");
    g.innerHTML = "";
    [["pointer", "ポインタ", "↖"], ["label", "ラベル", "A"], ["textarea", "テキスト", "¶"], ["field", "差し込み", "{ }"], ["image", "画像", "🖼"], ["qrcode", "QRコード", "▣"], ["table", "表", "▦"], ["line", "線", "─"], ["rect", "枠", "□"], ["pageno", "ページ番号", "#"]].forEach(([id, label, icon]) => {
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
    // 描き直すとスクロール領域ごと作り直すので、同じページを描き直す時は、いまのスクロール位置を控えて戻す
    // （選択・ドラッグ・プロパティ変更のたびに先頭へ戻っていた）
    const oldScroll = wrap.querySelector(".rpt-scroll");
    const curPageId = (_rptLayout(rep) || {}).id || "";
    const keep = oldScroll && curPageId === _rptScrollPage ? { top: oldScroll.scrollTop, left: oldScroll.scrollLeft } : null;
    _rptScrollPage = curPageId;
    wrap.innerHTML = "";
    if (!rep) {
        wrap.appendChild(_rptEl("div", "rpt-empty", "帳票を追加または選択してください（画面一覧の「帳票」タブの＋）"));
        return;
    }
    // 上の帯: 倍率・グリッド・スナップ・サンプルPDF（ページの選択・追加・削除は、左の画面一覧パネルのページ一覧）
    const bar = _rptEl("div", "rpt-bar");
    const pageDef = _rptLayout(rep);
    const exists = !!pageDef;
    bar.appendChild(_rptEl("span", "rpt-lbl", pageDef ? "ページ: " + (pageDef.kind === "list" ? "一覧" : "書類") : ""));
    bar.appendChild(_rptEl("span", "rpt-sp"));
    bar.appendChild(_rptEl("span", "rpt-lbl", "倍率"));
    bar.appendChild(_rptSelect([[0.5, "50%"], [0.75, "75%"], [1, "100%"], [1.5, "150%"], [2, "200%"]], _rptZoom, (v) => { _rptZoom = Number(v); rptRender(); }));
    bar.appendChild(_rptEl("span", "rpt-lbl", "グリッド"));
    bar.appendChild(_rptSelect([[1, "1mm"], [2.5, "2.5mm"], [5, "5mm"], [10, "10mm"]], _rptGrid, (v) => { _rptGrid = Number(v); rptRender(); }));
    bar.appendChild(_rptSelect([["1", "表示"], ["0", "非表示"]], _rptGridShow ? "1" : "0", (v) => { _rptGridShow = v === "1"; rptRender(); }));
    bar.appendChild(_rptEl("span", "rpt-lbl", "スナップ"));
    bar.appendChild(_rptSelect([["1", "グリッド・部品に合わせる"], ["0", "なし"]], _rptSnapOn ? "1" : "0", (v) => { _rptSnapOn = v === "1"; }));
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
    const items = exists ? pageDef.items || [] : [];
    const tbls = exists ? pageDef.tables || [] : [];
    // 置く操作（ツールを選んでクリック）。ページ・表の上のどちらでも置ける
    const place = (e) => {
        const r = page.getBoundingClientRect();
        _rptAddItem(rep, _rptTool, _snapv((e.clientX - r.left) / k), _snapv((e.clientY - r.top) / k));
    };
    tbls.forEach((t, ti) => page.appendChild(_rptTableEl(t, ti, k, place)));
    items.forEach((it, i) => page.appendChild(_rptItemEl(it, i, k)));
    if (exists) _rptCommonPageNoEl(page, rep, pageDef, k);
    // テキスト部品を二回クリックで本文の編集を開く。クリックのたびに画面が作り直されるため、要素ではなく
    // 「選択中のテキスト部品の矩形の中か」で判定する（開けない時は、プロパティの「本文を編集…」から開く）
    page.addEventListener("dblclick", (e) => {
        const cur = _rptItem(_rptRep());
        if (!cur || cur.type !== "textarea") return;
        const r = page.getBoundingClientRect(), mx = (e.clientX - r.left) / k, my = (e.clientY - r.top) / k;
        if (mx >= cur.x && mx <= cur.x + (cur.w || 0) && my >= cur.y && my <= cur.y + (cur.h || 0)) rptEditText();
    });
    // 部品の上は部品側のlistenerが出す。表の上・何もない所は、貼り付けだけのメニュー（表はコピーの対象外）
    page.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        if (exists) _rptShowCtx(e.clientX, e.clientY, false);
    });
    page.addEventListener("mousedown", (e) => {
        if (e.button === 2) return;
        if (e.target !== page && e.target !== mg) return;
        if (!exists) { _rptClearSel(); rptRender(); return; }
        if (_rptTool === "pointer") { _rptStartBand(e, page, k); return; }
        place(e);
    });
    scroll.appendChild(page);
    wrap.appendChild(scroll);
    if (keep) { scroll.scrollTop = keep.top; scroll.scrollLeft = keep.left; }
}

// 全ページ共通のページ番号の表示（選べない薄い文字。位置はPDFと同じ計算 window.REPORT_PAGENO.commonPageNoItem）。
// 全ページ数は、定義のページ数（一覧ページが何ページに増えるかはデータ次第なので、目安）
function _rptCommonPageNoEl(page, rep, pageDef, k) {
    const cp = window.REPORT_PAGENO && window.REPORT_PAGENO.commonPageNoItem(rep, pageDef);
    if (!cp) return;
    const d = _rptEl("div", "rpt-commonpn");
    d.style.left = cp.x * k + "px"; d.style.top = cp.y * k + "px"; d.style.width = cp.w * k + "px"; d.style.height = cp.h * k + "px";
    _rptApplyText(d, { size: cp.size }, { font: "gothic", size: 10 }, k);
    d.style.color = "#888"; d.style.textAlign = cp.align;
    d.title = "ページ番号（全ページ共通。「何も選ばない」時の設定で変えられます）";
    d.textContent = cp.format.replace("{page}", String((rep.pages || []).indexOf(pageDef) + 1)).replace("{pages}", String((rep.pages || []).length));
    page.appendChild(d);
}

// ページ番号の表示の種類の選択肢（値は番号。書式の文字列には{ }が入るので、選択欄の値には使わない）。登録の無い書式は「カスタム」として足す
function _rptPageNoFormatSelect(cur, onChange) {
    const P = window.REPORT_PAGENO.PAGENO_FORMATS;
    const idx = P.findIndex((f) => f.value === cur);
    const opts = P.map((f, i) => [String(i), f.label]);
    if (idx < 0) opts.push(["c", "カスタム: " + cur]);
    return _rptSelect(opts, idx < 0 ? "c" : String(idx), (v) => { if (v !== "c") onChange(P[Number(v)].value); });
}

// 表の表示（見出し・行・列の罫線。サンプル行は出さず、列名だけ見出しに出す）
function _rptTableEl(t, ti, k, place) {
    const d = _rptEl("div", "rpt-item rpt-table" + (_rptSelT === ti ? " rpt-sel" : ""));
    _rptFillTable(d, t, k);
    d.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        if (e.button === 2) return;
        if (_rptTool !== "pointer" && _rptTool !== "table") { place(e); return; }
        const wasSel = _rptSelT === ti;
        _rptSelT = ti; _rptSel = -1; _rptMulti = []; _rptTool = "pointer";
        if (!wasSel) rptRender();
        _rptStartDrag(e, -1, "move");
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
    const gc = t.gridColor || "#444";
    const bd = t.grid === false ? "none" : "1px solid " + gc;
    d.style.borderTopColor = gc; d.style.borderLeftColor = gc;
    // fill=行の背景色、st=その行の文字の見た目（見出し=headerStyle。本文の行は空なので、文字は出ない）
    const addRow = (h, cells, fill, st) => {
        const r = _rptEl("div", "rpt-trow");
        r.style.height = h * k + "px";
        if (fill) r.style.background = fill;
        cells.forEach((c) => {
            const cell = _rptEl("div", "rpt-tcell", c.text);
            _rptApplyText(cell, st, { font: "gothic", size: 9 }, k);
            cell.style.width = c.w * k + "px";
            cell.style.textAlign = c.align || "left";
            cell.style.borderRight = bd; cell.style.borderBottom = bd;
            r.appendChild(cell);
        });
        d.appendChild(r);
    };
    const cols = t.columns || [];
    addRow(Number(t.headerH) || 0, cols.map((c) => ({ text: c.title || "", w: Number(c.w) || 0, align: "center" })), t.headerFill, t.headerStyle || {});
    // 縞: odd=1,3,5行目（添字0,2,4）/ even=2,4,6行目（添字1,3,5）
    const stripeOf = (i) => (t.stripe === "odd" ? i % 2 === 0 : t.stripe === "even" ? i % 2 === 1 : false);
    for (let i = 0; i < (Number(t.rows) || 0); i++) addRow(Number(t.rowH) || 0, cols.map((c) => ({ text: "", w: Number(c.w) || 0, align: c.align })), stripeOf(i) ? t.stripeColor || "#F0F0F0" : "", t.bodyStyle || {});
    if (d.classList.contains("rpt-sel")) {
        // 境目のつかみ: 縦の境目=表の全高(既定は隣の列と配分して表の幅は不変。Shiftでその列の幅だけ変え、表の幅が変わる)、横の境目=表の全幅
        // (見出しの下=見出しの高さ、本文の行の境目=行の高さ全体)、右下=全体の拡縮
        let x = 0;
        cols.forEach((c, ci) => {
            x += Number(c.w) || 0;
            const g = _rptEl("div", "rpt-colgrip");
            g.style.left = x * k - 3 + "px";
            g.style.height = sz.h * k + "px";
            g.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartTableDrag(e, { col: ci }, d); });
            d.appendChild(g);
        });
        const hdr = Number(t.headerH) || 0, rh = Number(t.rowH) || 0, nrows = Number(t.rows) || 0;
        const addRowGrip = (y, mode) => {
            const g = _rptEl("div", "rpt-rowgrip");
            g.style.top = y * k - 3 + "px";
            g.style.width = sz.w * k + "px";
            g.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartTableDrag(e, mode, d); });
            d.appendChild(g);
        };
        addRowGrip(hdr, { hdr: true });
        for (let n = 1; n <= nrows; n++) addRowGrip(hdr + n * rh, { row: n });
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

// 表のドラッグ。mode={col:列の添字}=境目の左右の列(既定は隣の列と配分して表の幅は不変。Shiftでその列の幅だけ変え、表の幅が変わる。最後の列は隣が無いので常に表の幅が変わる)、
// {hdr:true}=見出しの高さ、{row:n}=n行目の下の境目(行の高さ全体=一律)、"corner"=右下(全体の拡縮。幅・見出し・行を同じ倍率で)。
// 吸着: ほかの部品・用紙の端と中央(メニューのスナップ「なし」・Altで無効)、なければグリッド
function _rptStartTableDrag(e, mode, el) {
    e.preventDefault();
    const rep = _rptRep(), t = _rptTable(rep);
    if (!t) return;
    const k = _pxmm(), sx = e.clientX, sy = e.clientY, pg = _rptPageMm(rep);
    const origW = t.columns.map((c) => Number(c.w) || 0);
    const oHdr = Number(t.headerH) || 0, oRowH = Number(t.rowH) || 1, rows = Number(t.rows) || 0;
    const total0 = origW.reduce((a, b) => a + b, 0), h0 = oHdr + rows * oRowH;
    const x0 = t.x || 0, y0 = t.y || 0;
    const lines = _rptSnapLines(rep, { items: [], table: _rptSelT });
    const r2 = (v) => Math.round(v * 100) / 100;
    const snapH = (v) => (_rptSnapOn ? Math.round(v) : r2(v)); // 高さは、グリッドが粗いと決めにくいため1mm刻み
    let pushed = false;
    const onMove = (me) => {
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        const tt = _rptTable(_rptRep());
        if (!tt) return;
        const dx = (me.clientX - sx) / k, dy = (me.clientY - sy) / k;
        const maxW = pg.w - x0;
        const objSnap = _rptSnapOn && !me.altKey;
        let guides = [];
        if (typeof mode === "object" && mode.col !== undefined) {
            const ci = mode.col, last = ci >= tt.columns.length - 1;
            const trade = !me.shiftKey && !last; // 既定は隣の列と配分(表の幅は変わらない。Wordと同じ)。Shiftで表の幅ごと変える
            const before = origW.slice(0, ci).reduce((a, b) => a + b, 0);
            let w = origW[ci] + dx;
            const sn = objSnap ? _rptSnapBox({ x: x0 + before + w, y: y0, w: 0, h: h0 }, lines, "move", k) : null;
            if (sn && sn.sx !== null) { w += sn.sx; guides = sn.guides.filter((g) => g.dir === "v"); } else w = _snapv(w);
            const hi = trade ? origW[ci] + origW[ci + 1] - 1 : maxW - (total0 - origW[ci]);
            w = Math.max(1, Math.min(hi, w));
            tt.columns[ci].w = r2(w);
            if (trade) tt.columns[ci + 1].w = r2(origW[ci] + origW[ci + 1] - w);
        } else if (mode.hdr || mode.row) {
            const n = mode.hdr ? 0 : mode.row;
            let by = y0 + oHdr + n * oRowH + dy;
            const sn = objSnap ? _rptSnapBox({ x: x0, y: by, w: total0, h: 0 }, lines, "move", k) : null;
            const snapped = sn && sn.sy !== null;
            if (snapped) { by += sn.sy; guides = sn.guides.filter((g) => g.dir === "h"); }
            if (mode.hdr) tt.headerH = Math.max(0, snapped ? r2(by - y0) : snapH(by - y0));
            else if (n > 0) { const v = (by - y0 - (Number(tt.headerH) || 0)) / n; tt.rowH = Math.max(1, snapped ? r2(v) : snapH(v)); }
        } else {
            // 全体の拡縮: 幅・縦の拡大率の平均を倍率とし、幅は用紙の右端まで
            let f = 1 + (dx / total0 + dy / (h0 || 1)) / 2;
            f = Math.max(0.1, Math.min(maxW / total0, f));
            if (objSnap) {
                const sn = _rptSnapBox({ x: x0, y: y0, w: total0 * f, h: h0 * f }, lines, "resize", k);
                if (sn.sx !== null) { f = (total0 * f + sn.sx) / total0; guides = sn.guides.filter((g) => g.dir === "v"); }
                else if (sn.sy !== null && h0) { f = (h0 * f + sn.sy) / h0; guides = sn.guides.filter((g) => g.dir === "h"); }
                f = Math.max(0.1, Math.min(maxW / total0, f));
            }
            tt.columns.forEach((c, i) => { c.w = Math.max(1, r2(origW[i] * f)); });
            tt.headerH = oHdr ? Math.max(1, r2(oHdr * f)) : 0;
            tt.rowH = Math.max(1, r2(oRowH * f));
        }
        _rptFillTable(el, tt, k);
        _rptShowGuides(guides, k);
    };
    const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

// テキスト部品の本文（記法）を、要素の中へ表示する。k=1mmあたりのpx、basePt=部品の文字サイズ(pt)。
// 差し込み{{名前}}は、データが無いので{{名前}}のまま（薄い背景）で出す。解析・倍率はPDFと同じ（window.REPORT_MARKUP）
function _rptFillMarkup(el, text, k, basePt) {
    el.textContent = "";
    const M = window.REPORT_MARKUP;
    if (!M) { el.textContent = text; return; }
    const px = (pt) => pt * (25.4 / 72) * k + "px";
    el.style.lineHeight = String(M.TEXTAREA_LINE_HEIGHT);
    M.parseMarkup(text).blocks.forEach((b) => {
        const row = _rptEl("div");
        const heading = b.kind === "h";
        const size = basePt * (heading ? M.HEADING_SCALE[b.level || 1] : 1);
        row.style.fontSize = px(size);
        if (heading) row.style.fontWeight = "bold";
        if (b.kind === "li") {
            row.style.position = "relative";
            row.style.paddingLeft = M.BULLET_INDENT_MM * k + "px";
            const mk = _rptEl("span", "", b.marker || "・");
            mk.style.position = "absolute"; mk.style.right = "auto"; mk.style.left = Math.max(0, M.BULLET_INDENT_MM * k - size * (25.4 / 72) * k * (b.marker && b.marker.length > 1 ? 1.6 : 1.1) - k) + "px";
            row.appendChild(mk);
        }
        if (!b.runs.length) row.textContent = "\u200b"; // 空行も1行の高さを持たせる
        b.runs.forEach((r) => {
            const sp = _rptEl("span", "", r.field !== undefined ? "{{" + r.field + "}}" : r.text);
            const st = r.style;
            if (r.field !== undefined) sp.style.background = "#eef6ff";
            if (st.size) sp.style.fontSize = px(st.size);
            if (st.font) sp.style.fontFamily = _RPT_CSS_FONTS[st.font] || "sans-serif";
            if (st.color) sp.style.color = st.color;
            if (st.bold) sp.style.fontWeight = "bold";
            if (st.italic) sp.style.fontStyle = "italic";
            const dec = [st.underline ? "underline" : "", st.strike ? "line-through" : ""].filter(Boolean).join(" ");
            if (dec) sp.style.textDecoration = dec;
            row.appendChild(sp);
        });
        el.appendChild(row);
    });
}

// 画像・QRコード部品の中身。画像=固定の画像を枠に収めて表示（差し込みは目印の文字）、QR=PDFと同じ行列（周囲の余白4マスつき）
function _rptFillMedia(d, it, k) {
    d.style.padding = "0";
    if (it.type === "image") {
        const data = it.key ? "" : typeof resolveImageSrc === "function" ? resolveImageSrc(it.src) : "";
        if (data) {
            const im = document.createElement("img");
            im.src = data; im.draggable = false;
            im.style.cssText = "width:100%;height:100%;pointer-events:none;object-fit:" + (it.fit === "fill" ? "fill" : it.fit === "cover" ? "cover" : "contain");
            d.appendChild(im);
        } else {
            d.className += " rpt-media-ph";
            d.textContent = it.key ? "🖼 {{" + it.key + "}}" : it.src ? "🖼 " + it.src + "（未登録）" : "🖼 画像を選んでください";
        }
        return;
    }
    // フォームのQRコードウィジェットと共通のSVG（qr-matrix.tsのmakeQrSvg）。背景色は枠に塗る
    try { d.innerHTML = window.REPORT_QR.makeQrSvg(it.text || ""); } catch (e) { d.className += " rpt-media-ph"; d.textContent = "QR: " + e.message; return; }
    d.style.background = it.fill || "transparent";
}

function _rptItemEl(it, i, k) {
    const isVec = it.type === "line" || it.type === "rect";
    const d = _rptEl("div", "rpt-item" + (_rptIsSel(i) ? " rpt-sel" : "") + (it.type === "field" ? " rpt-field" : "") + (isVec ? " rpt-vec" : ""));
    d.dataset.i = String(i); // 複数選択のドラッグで、動かす要素を添字から引く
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
        // 塗りつぶし（枠のみ）は、線の下に別の要素で描く（クリックは線の上だけに効かせる）
        const mk = (stroke, width, ev, fillRect) => {
            const e = document.createElementNS(NS, it.type === "line" ? "line" : "rect");
            if (it.type === "line") { e.setAttribute("x1", 0); e.setAttribute("y1", it.flip ? h : 0); e.setAttribute("x2", w); e.setAttribute("y2", it.flip ? 0 : h); }
            else { e.setAttribute("x", 0); e.setAttribute("y", 0); e.setAttribute("width", w); e.setAttribute("height", h); e.setAttribute("fill", "none"); }
            if (fillRect) { e.setAttribute("fill", it.fill); e.setAttribute("pointer-events", "none"); }
            e.setAttribute("stroke", stroke); e.setAttribute("stroke-width", width);
            if (ev) e.setAttribute("pointer-events", "stroke");
            return e;
        };
        if (it.type === "rect" && it.fill) svg.appendChild(mk("none", 0, false, true));
        svg.appendChild(mk(it.color || "#000", sw, false));
        svg.appendChild(mk("transparent", Math.max(8, sw), true));
        d.appendChild(svg);
    }
    _rptApplyText(d, isVec ? {} : it, { font: "gothic", size: 10 }, k);
    d.style.textAlign = it.align || "left";
    d.style.whiteSpace = it.type === "textarea" ? "normal" : (it.lines || 1) > 1 ? "normal" : "nowrap";
    if (it.type === "image" || it.type === "qrcode") _rptFillMedia(d, it, k);
    else if (it.type === "textarea") {
        // 文章ブロック: 記法を解析して、折り返し・上詰め・行間・装飾を表示する（PDFと同じ解析・同じ倍率）
        d.style.wordBreak = "break-all";
        _rptFillMarkup(d, it.text || "", k, it.size || _rptTextDefault(_rptRep()).size || 10);
    } else if (!isVec) d.textContent = it.type === "field" ? "{{" + (it.key || "") + "}}" : it.type === "pageno" ? it.format || "{page} / {pages}" : it.text || "";
    d.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        // 選択に入っていない部品を右クリックしたら、その部品だけを選ぶ（複数選択の中なら、選択を保つ）
        if (!_rptSelList().includes(i)) { _rptSetSel([i]); rptRender(); }
        _rptShowCtx(e.clientX, e.clientY, true);
    });
    d.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        if (e.button === 2) return;
        if (_rptTool !== "pointer") _rptTool = "pointer";
        // Shift+クリック: 選択に追加・解除（ドラッグはしない）。表を選んでいた時は、その部品だけの選択になる
        if (e.shiftKey) {
            const cur = _rptSelList();
            _rptSetSel(cur.includes(i) ? cur.filter((x) => x !== i) : cur.concat(i));
            rptRender();
            return;
        }
        // 複数選択中の部品を押したら、全部をまとめて動かす
        const multi = _rptMultiIdx();
        if (multi.includes(i)) { _rptStartGroupDrag(e, multi, i); return; }
        if (_rptSel !== i || _rptSelT >= 0) { _rptSetSel([i]); rptRender(); _rptStartDrag(e, i, "move"); } else _rptStartDrag(e, i, "move");
    });
    if (i === _rptSel && it.type === "line") {
        // 線は、両端の丸いハンドルをそれぞれドラッグして、長さと向きを変える（Shiftで45°刻みに固定）
        const [p1, p2] = _rptLineEnds(it);
        [p1, p2].forEach((pt, which) => {
            const h = _rptEl("div", "rpt-handle rpt-endpt");
            h.style.left = (pt[0] - (it.x || 0)) * k + "px"; h.style.top = (pt[1] - (it.y || 0)) * k + "px";
            h.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartEndpointDrag(e, i, which); });
            d.appendChild(h);
        });
    } else if (i === _rptSel) {
        const h = _rptEl("div", "rpt-handle");
        h.addEventListener("mousedown", (e) => { e.stopPropagation(); _rptStartDrag(e, i, "resize"); });
        d.appendChild(h);
    }
    return d;
}

// 帳票全体で使われている表の名前・差し込みの名称（新しい名前を、重ならないように付けるため）
const _rptAllTableNames = (rep) => (rep.pages || []).flatMap((p) => (p.tables || []).map((t) => t.name));
// テキスト部品の本文の{{差し込み名}}も、差し込みの名称に数える（PDF側 buildReportSchema と同じ）
// 画像の差し込み名、QRコードの本文の{{差し込み名}}も同じく数える
const _rptAllFieldNames = (rep) => (rep.pages || []).flatMap((p) => (p.items || []).flatMap((a) => (a.type === "field" ? [a.key] : a.type === "image" ? (a.key ? [a.key] : []) : a.type === "qrcode" && window.REPORT_QR ? window.REPORT_QR.plainFields(a.text || "") : a.type === "textarea" && window.REPORT_MARKUP ? window.REPORT_MARKUP.markupFields(a.text || "") : [])));

function _rptAddItem(rep, type, x, y) {
    const l = _rptLayout(rep);
    if (!l) return;
    if (!l.items) l.items = [];
    if (!l.tables) l.tables = [];
    _rptTool = "pointer";
    if (type === "table") {
        // 一覧ページの表は1つだけ。すでにあれば、置かずに既存の表を選ぶ
        if (l.kind === "list" && l.tables.length >= 1) {
            _rptSelT = 0; _rptSel = -1; _rptMulti = [];
            showToast("一覧ページの表は1つだけです（件数を超えると、この表が次のページへ繰り返されます）", 5000);
            rptRender();
            return;
        }
        pushUndo();
        const used = new Set(_rptAllTableNames(rep));
        let name = "明細";
        if (l.kind !== "list" || used.has(name)) { let n = 1; while (used.has("表" + n)) n++; name = "表" + n; }
        l.tables.push({
            name, x, y, headerH: 7, rowH: 7, rows: 5, grid: true,
            // 列名は「見出し＝データのキー」の1つだけ（keyとtitleに同じ値を入れる）
            columns: [1, 2, 3].map((n) => ({ key: "列" + n, title: "列" + n, w: 30, align: "left" })),
        });
        _rptSelT = l.tables.length - 1; _rptSel = -1; _rptMulti = [];
        rptRender();
        return;
    }
    pushUndo();
    let it;
    if (type === "line") it = { type, x, y, w: 40, h: 0, weight: 0.2 };
    else if (type === "rect") it = { type, x, y, w: 40, h: 20, weight: 0.2 };
    else if (type === "textarea") it = { type, x, y, w: 80, h: 30, align: "left", text: "テキスト" };
    else if (type === "pageno") it = { type, x, y, w: 30, h: 6, align: "center", format: "{page} / {pages}" };
    else if (type === "image") it = { type, x, y, w: 30, h: 30, fit: "contain" };
    else if (type === "qrcode") it = { type, x, y, w: 25, h: 25, text: "https://example.com" };
    else it = { type, x, y, w: 40, h: 6, align: "left" };
    if (type === "label") it.text = "ラベル";
    else if (type === "field") {
        // 差し込みの名称は帳票全体で1つのデータとして扱うので、新しい項目は、他のページとも重ならない名前にする
        const used = new Set(_rptAllFieldNames(rep));
        let n = 1;
        while (used.has("項目" + n)) n++;
        it.key = "項目" + n;
    }
    l.items.push(it);
    _rptSel = l.items.length - 1; _rptSelT = -1; _rptMulti = [];
    rptRender();
}

// ドラッグでの移動・リサイズ。最初に動いた時に1回だけ pushUndo する
// ── 線の端点 ──
// 線の両端の座標(mm)。[左の端, 右の端]。flip=右上から左下の線なら、左の端が下
function _rptLineEnds(it) {
    const x = it.x || 0, y = it.y || 0, w = it.w || 0, h = it.h || 0;
    return it.flip ? [[x, y + h], [x + w, y]] : [[x, y], [x + w, y + h]];
}
// 動かす点(px,py)を、固定の点(ox,oy)から見て45°刻み（水平・垂直・斜め45°）に固定する。斜めは縦横を同じ長さにする
function _rptConstrain45(ox, oy, px, py) {
    const dx = px - ox, dy = py - oy, ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax > 2.4142 * ay) return [px, oy];             // tan(22.5°)=0.4142より緩やかなら水平
    if (ay > 2.4142 * ax) return [ox, py];             // 急なら垂直
    const m = (ax + ay) / 2;
    return [ox + Math.sign(dx || 1) * m, oy + Math.sign(dy || 1) * m];
}
// 線の端点のドラッグ。which=0(左の端)/1(右の端)。動かさない側の点は固定。
// 吸着: ほかの部品・用紙の端と中央（メニューのスナップが「なし」・Altで無効）、なければグリッド。Shiftで45°刻みに固定
function _rptStartEndpointDrag(e, i, which) {
    e.preventDefault();
    const rep = _rptRep(), l = _rptLayout(rep), it0 = l && l.items[i];
    if (!it0) return;
    const k = _pxmm(), sx = e.clientX, sy = e.clientY, pg = _rptPageMm(rep);
    const ends = _rptLineEnds(it0), mv = ends[which], fx = ends[1 - which];
    const lines = _rptSnapLines(rep, { items: [i], table: -1 });
    let pushed = false;
    const onMove = (me) => {
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        const it = (_rptLayout(_rptRep()) || {}).items?.[i];
        if (!it) return;
        let px = mv[0] + (me.clientX - sx) / k, py = mv[1] + (me.clientY - sy) / k;
        let guides = [];
        if (me.shiftKey) {
            [px, py] = _rptConstrain45(fx[0], fx[1], px, py);
            // 固定した向きの上で、長さをグリッドへ（斜めは縦横を同じ値に）
            const dx = px - fx[0], dy = py - fx[1];
            if (dy === 0) px = fx[0] + _snapv(dx); else if (dx === 0) py = fx[1] + _snapv(dy);
            else { const m = _snapv(Math.abs(dx)); px = fx[0] + Math.sign(dx) * m; py = fx[1] + Math.sign(dy) * m; }
        } else {
            const sn = _rptSnapOn && !me.altKey ? _rptSnapBox({ x: px, y: py, w: 0, h: 0 }, lines, "move", k) : null;
            guides = sn ? sn.guides : [];
            px = sn && sn.sx !== null ? px + sn.sx : _snapv(px);
            py = sn && sn.sy !== null ? py + sn.sy : _snapv(py);
        }
        px = Math.max(0, Math.min(pg.w, px)); py = Math.max(0, Math.min(pg.h, py));
        // 2点から外接枠と向きを決め直す（端点が反対側へ越えても成り立つ）
        it.x = Math.min(px, fx[0]); it.y = Math.min(py, fx[1]);
        it.w = Math.abs(px - fx[0]); it.h = Math.abs(py - fx[1]);
        if ((px - fx[0]) * (py - fx[1]) < 0) it.flip = true; else delete it.flip;
        // この線の要素だけ作り直す（用紙全体は作り直さない）
        const old = document.querySelector('.rpt-item[data-i="' + i + '"]');
        if (old) old.replaceWith(_rptItemEl(it, i, k));
        _rptShowGuides(guides, k);
    };
    const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

// ── スナップガイド（ほかの部品・表・用紙の端と中央への吸着）──
// 吸着の対象の線を集める。xs=縦の線の位置(mm)と、その元の枠の縦の範囲(a〜b)、ys=横の線と横の範囲。
// excl={items:[動かしている部品の添字], table:動かしている表の添字}は対象から外す。用紙の端と中央は常に入れる
function _rptSnapLines(rep, excl) {
    const l = _rptLayout(rep), pg = _rptPageMm(rep), xs = [], ys = [];
    const add = (x, y, w, h) => {
        [x, x + w / 2, x + w].forEach((v) => xs.push({ v, a: y, b: y + h }));
        [y, y + h / 2, y + h].forEach((v) => ys.push({ v, a: x, b: x + w }));
    };
    add(0, 0, pg.w, pg.h);
    ((l && l.items) || []).forEach((it, i) => { if (!excl.items.includes(i)) { const sz = _rptSizeOf(it); add(it.x || 0, it.y || 0, sz.w, sz.h); } });
    ((l && l.tables) || []).forEach((t, ti) => { if (ti !== excl.table) { const sz = _rptSizeOf(t); add(t.x || 0, t.y || 0, sz.w, sz.h); } });
    return { xs, ys };
}

// 動かしている枠 box={x,y,w,h}(mm。吸着前の位置)の、左・中央・右と上・中央・下を、対象の線へ吸着させる。
// mode="resize"の時は右辺と下辺だけが候補。しきい値は画面上の6px（倍率kで換算）。
// 返す: sx/sy=動かす量(mm。吸着しなければnull)と、ガイド線の一覧[{dir:"v"|"h", v, from, to}]
function _rptSnapBox(box, lines, mode, k) {
    const thr = 6 / k, mv = mode === "move";
    const cx = mv ? [box.x, box.x + box.w / 2, box.x + box.w] : [box.x + box.w];
    const cy = mv ? [box.y, box.y + box.h / 2, box.y + box.h] : [box.y + box.h];
    const best = (cands, vs) => {
        let b = null;
        for (const c of cands) for (const L of vs) { const d = L.v - c; if (Math.abs(d) <= thr && (b === null || Math.abs(d) < Math.abs(b))) b = d; }
        return b;
    };
    const sx = best(cx, lines.xs), sy = best(cy, lines.ys);
    const guides = [];
    const fy1 = box.y + (sy || 0), fy2 = box.y + box.h + (sy || 0), fx1 = box.x + (sx || 0), fx2 = box.x + box.w + (sx || 0);
    if (sx !== null) lines.xs.forEach((L) => { if (cx.some((c) => Math.abs(L.v - (c + sx)) < 0.01)) guides.push({ dir: "v", v: L.v, from: Math.min(L.a, fy1), to: Math.max(L.b, fy2) }); });
    if (sy !== null) lines.ys.forEach((L) => { if (cy.some((c) => Math.abs(L.v - (c + sy)) < 0.01)) guides.push({ dir: "h", v: L.v, from: Math.min(L.a, fx1), to: Math.max(L.b, fx2) }); });
    return { sx, sy, guides };
}

// ガイド線を表示する（ドラッグ中は用紙を作り直さないので、線の要素だけ入れ替える。離すと描き直しで消える）
function _rptShowGuides(guides, k) {
    const page = document.querySelector(".rpt-page");
    if (!page) return;
    page.querySelectorAll(".rpt-guide").forEach((e) => e.remove());
    guides.forEach((g) => {
        const d = _rptEl("div", "rpt-guide");
        if (g.dir === "v") { d.style.left = g.v * k + "px"; d.style.top = g.from * k + "px"; d.style.width = "1px"; d.style.height = (g.to - g.from) * k + "px"; }
        else { d.style.top = g.v * k + "px"; d.style.left = g.from * k + "px"; d.style.height = "1px"; d.style.width = (g.to - g.from) * k + "px"; }
        page.appendChild(d);
    });
}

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
    // 吸着の対象（動かしている部品・表は除く）。メニューのスナップが「なし」の時と、Altを押している間は吸着しない
    const lines = _rptSnapLines(rep, { items: _rptSelT >= 0 ? [] : [i], table: _rptSelT });
    const onMove = (me) => {
        let dx = (me.clientX - sx) / k, dy = (me.clientY - sy) / k;
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        if (mode === "move" && me.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; } // Shift=動きの大きい軸だけに固定
        const it = _rptTarget(_rptRep());
        if (!it) return;
        const sn = _rptSnapOn && !me.altKey
            ? _rptSnapBox(mode === "move" ? { x: ox + dx, y: oy + dy, w: ow, h: oh } : { x: ox, y: oy, w: ow + dx, h: oh + dy }, lines, mode, k)
            : null;
        const ax = sn && sn.sx !== null, ay = sn && sn.sy !== null; // その軸で部品の端に吸着したか（しなければグリッド）
        if (mode === "move") {
            it.x = Math.max(0, Math.min(pg.w - ow, ax ? ox + dx + sn.sx : _snapv(ox + dx)));
            it.y = Math.max(0, Math.min(pg.h - oh, ay ? oy + dy + sn.sy : _snapv(oy + dy)));
        } else {
            it.w = Math.max(minWH, Math.min(pg.w - ox, ax ? ow + dx + sn.sx : _snapv(ow + dx)));
            it.h = Math.max(minWH, Math.min(pg.h - oy, ay ? oh + dy + sn.sy : _snapv(oh + dy)));
        }
        _rptShowGuides(sn ? sn.guides : [], k);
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

// 複数の部品の外接枠が用紙からはみ出さないよう、動かす量(mm)を制限する。orig=[{x,y,w,h}]
function _rptClampGroup(orig, ddx, ddy, pg) {
    const minX = Math.min(...orig.map((o) => o.x)), minY = Math.min(...orig.map((o) => o.y));
    const maxR = Math.max(...orig.map((o) => o.x + o.w)), maxB = Math.max(...orig.map((o) => o.y + o.h));
    return [Math.max(-minX, Math.min(pg.w - maxR, ddx)), Math.max(-minY, Math.min(pg.h - maxB, ddy))];
}

// 複数選択した部品をまとめてドラッグで動かす（lead=押した部品の添字。その位置をグリッドに合わせ、残りは同じ量だけ動く）。
// 動かさずに離した時は、押した部品だけの選択にする
function _rptStartGroupDrag(e, idxs, lead) {
    e.preventDefault();
    const rep = _rptRep(), l = _rptLayout(rep);
    if (!l) return;
    const k = _pxmm(), sx = e.clientX, sy = e.clientY, pg = _rptPageMm(rep);
    const orig = idxs.map((i) => { const it = l.items[i], sz = _rptSizeOf(it); return { i, x: it.x || 0, y: it.y || 0, w: sz.w, h: sz.h }; });
    const lo = orig.find((o) => o.i === lead) || orig[0];
    const lines = _rptSnapLines(rep, { items: idxs, table: -1 });
    const gx0 = Math.min(...orig.map((o) => o.x)), gy0 = Math.min(...orig.map((o) => o.y));
    const gw = Math.max(...orig.map((o) => o.x + o.w)) - gx0, gh = Math.max(...orig.map((o) => o.y + o.h)) - gy0;
    const els = {};
    document.querySelectorAll(".rpt-item[data-i]").forEach((el) => { els[el.dataset.i] = el; });
    let pushed = false;
    const onMove = (me) => {
        if (!pushed) {
            if (Math.abs(me.clientX - sx) < 2 && Math.abs(me.clientY - sy) < 2) return;
            pushUndo(); pushed = true;
        }
        const L = _rptLayout(_rptRep());
        if (!L) return;
        // 外接枠をほかの部品・用紙の端や中央へ吸着させる（吸着しない軸は、押した部品をグリッドに合わせる）
        let dx = (me.clientX - sx) / k, dy = (me.clientY - sy) / k;
        if (me.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; } // Shift=動きの大きい軸だけに固定
        const sn = _rptSnapOn && !me.altKey ? _rptSnapBox({ x: gx0 + dx, y: gy0 + dy, w: gw, h: gh }, lines, "move", k) : null;
        const [ddx, ddy] = _rptClampGroup(orig, sn && sn.sx !== null ? dx + sn.sx : _snapv(lo.x + dx) - lo.x, sn && sn.sy !== null ? dy + sn.sy : _snapv(lo.y + dy) - lo.y, pg);
        _rptShowGuides(sn ? sn.guides : [], k);
        orig.forEach((o) => {
            const it = L.items[o.i];
            if (!it) return;
            it.x = o.x + ddx; it.y = o.y + ddy;
            const el = els[o.i];
            if (el) { el.style.left = it.x * k + "px"; el.style.top = it.y * k + "px"; }
        });
    };
    const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        if (!pushed) _rptSetSel([lead]);
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

// 用紙の空きの場所からのドラッグで範囲（四角）を作り、触れた部品を選ぶ（表は対象外）。
// 動かさずに離した時は選択を外す。Shiftを押して始めると、いまの選択に足す
function _rptStartBand(e, page, k) {
    e.preventDefault();
    const r = page.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, add = e.shiftKey;
    const base = add ? _rptSelList() : [];
    let band = null;
    const box = (me) => ({ x1: Math.min(sx, me.clientX) - r.left, y1: Math.min(sy, me.clientY) - r.top, x2: Math.max(sx, me.clientX) - r.left, y2: Math.max(sy, me.clientY) - r.top });
    const onMove = (me) => {
        if (!band) {
            if (Math.abs(me.clientX - sx) < 3 && Math.abs(me.clientY - sy) < 3) return;
            band = _rptEl("div", "rpt-band");
            page.appendChild(band);
        }
        const b = box(me);
        band.style.left = b.x1 + "px"; band.style.top = b.y1 + "px";
        band.style.width = b.x2 - b.x1 + "px"; band.style.height = b.y2 - b.y1 + "px";
    };
    const onUp = (me) => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        if (!band) { if (!add) _rptClearSel(); rptRender(); return; }
        band.remove();
        const b = box(me), l = _rptLayout(_rptRep());
        const hits = [];
        ((l && l.items) || []).forEach((it, i) => {
            const sz = _rptSizeOf(it), x = (it.x || 0) * k, y = (it.y || 0) * k;
            if (x <= b.x2 && x + sz.w * k >= b.x1 && y <= b.y2 && y + sz.h * k >= b.y1) hits.push(i);
        });
        _rptSetSel(base.concat(hits));
        rptRender();
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
}

// コピー貼り付け・複製（部品だけ。表は名前が帳票全体でユニークなので対象外）。
// クリップボードは、この画面の中だけの変数（OSのクリップボードは使わない）。差し込み名は同じ名前のままコピーする
// （差し込みの名称は帳票全体で1つのデータなので、同じ名前でも矛盾しない）
let _rptClip = [];     // コピーした部品（深いコピー）
let _rptPasteN = 0;    // 同じコピーを何回貼ったか（続けて貼るたびに5mmずつずらす）
const _RPT_PASTE_OFFSET = 5; // 貼り付け・複製のずらし幅(mm)

// 選択中の部品をクリップボードへ。部品が選ばれていなければfalse
function _rptCopySel() {
    const l = _rptLayout(_rptRep());
    const idx = _rptSelList();
    if (!l || !idx.length) return false;
    _rptClip = idx.map((i) => JSON.parse(JSON.stringify(l.items[i])));
    _rptPasteN = 0;
    return true;
}

// 渡した部品を、右下へ n×5mm ずらして、いま編集中のページへ足す（外接枠が用紙内に収まる範囲）。足した部品を選択状態にする。Undoは1回
function _rptPasteItems(src, n) {
    const rep = _rptRep(), l = _rptLayout(rep);
    if (!l || !src.length) return;
    const pg = _rptPageMm(rep);
    const orig = src.map((it) => { const sz = _rptSizeOf(it); return { x: it.x || 0, y: it.y || 0, w: sz.w, h: sz.h }; });
    const [dx, dy] = _rptClampGroup(orig, _RPT_PASTE_OFFSET * n, _RPT_PASTE_OFFSET * n, pg);
    pushUndo();
    if (!l.items) l.items = [];
    const first = l.items.length;
    src.forEach((it) => { const c = JSON.parse(JSON.stringify(it)); c.x = (it.x || 0) + dx; c.y = (it.y || 0) + dy; l.items.push(c); });
    _rptSetSel(src.map((_, i) => first + i));
    rptRender();
}

// 右クリックメニュー（フォームの#ctxと同じ見た目）。部品の上: コピー/貼り付け/複製/削除、何もない所: 貼り付けだけ。
// 貼り付けは、コピーした部品がない時は押せない表示。メニューの外を押す・Escで閉じる
function _rptShowCtx(x, y, onItem) {
    _rptHideCtx();
    const m = document.createElement("div");
    m.id = "rpt-ctx";
    const add = (label, fn, off, red) => {
        const c = _rptEl("div", "ci" + (off ? " ci-off" : ""), label);
        if (red) c.style.color = "#ff5f56";
        c.addEventListener("mousedown", (ev) => { ev.stopPropagation(); _rptHideCtx(); fn(); });
        m.appendChild(c);
    };
    const paste = () => { _rptPasteN++; _rptPasteItems(_rptClip, _rptPasteN); };
    if (onItem) {
        add("コピー", () => _rptCopySel());
        add("貼り付け", paste, !_rptClip.length);
        add("複製", () => { const l = _rptLayout(_rptRep()), idx = _rptSelList(); if (l && idx.length) _rptPasteItems(idx.map((i) => l.items[i]), 1); });
        m.appendChild(_rptEl("div", "csep"));
        add("削除", () => _rptDeleteSel(), false, true);
    } else add("貼り付け", paste, !_rptClip.length);
    m.style.cssText = `display:flex;left:${x}px;top:${y}px`;
    document.body.appendChild(m);
    // メニューの外を押したら閉じる（メニュー内のmousedownは上でstopPropagation済み）
    setTimeout(() => document.addEventListener("mousedown", _rptHideCtx, { once: true }), 0);
}
function _rptHideCtx() {
    const m = document.getElementById("rpt-ctx");
    if (m) m.remove();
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

// 数値の入力欄。フォームのプロパティの数値（pv-tpl-num）と同じ形: 右寄せの入力欄＋▲▼ボタン。
// opts: min=最小値、step=▲▼の増減量(既定1)、empty=空欄を許す（空欄=指定なしとして onSet("")）、start=空欄から▲▼を押した時の起点
function _rptNum(value, onSet, opts) {
    const o = opts || {};
    const wrap = _rptEl("div", "rpt-num");
    const i = document.createElement("input");
    i.className = "pv-input rpt-num-in";
    i.type = "number"; i.step = String(o.step || 1); i.value = value ?? "";
    if (o.min !== undefined) i.min = o.min;
    const commit = (v) => {
        if (v === "" || v === undefined || v === null) { if (o.empty) onSet(""); else rptRender(); return; }
        const n = Number(v);
        if (!Number.isFinite(n)) { rptRender(); return; }
        onSet(o.min !== undefined ? Math.max(o.min, n) : n);
    };
    i.addEventListener("change", () => commit(i.value));
    const stepBtn = (label, dir) => {
        const b = _rptEl("button", "rpt-num-btn", label);
        // フォームと同じ pvNumStep の考え方: 現在の値±step（最小値で止める）。小数の誤差は丸める
        b.addEventListener("mousedown", (e) => {
            e.preventDefault();
            const cur = i.value === "" ? Number(o.start ?? 0) : Number(i.value);
            const step = o.step || 1;
            const next = Math.round((cur + dir * step) * 1000) / 1000;
            commit(o.min !== undefined ? Math.max(o.min, next) : next);
        });
        return b;
    };
    wrap.appendChild(i);
    wrap.appendChild(stepBtn("▲", 1));
    wrap.appendChild(stepBtn("▼", -1));
    return wrap;
}

function _numInput(value, onSet, min, step) {
    return _rptNum(value, onSet, { min, step });
}

function _txtInput(value, onSet) {
    const i = document.createElement("input");
    i.className = "pv-input";
    i.type = "text"; i.value = value ?? "";
    i.addEventListener("change", () => onSet(i.value));
    return i;
}

// 空欄なら「指定なし」（キーごと消す）にできる数値入力。start=空欄から▲▼を押した時の起点（実際に使われる値）
function _numInputOpt(value, onSet, min, start) {
    return _rptNum(value, onSet, { min, empty: true, start });
}

// 色の入力（<input type="color">＋「指定なし」ボタン）。反映は確定時(change)だけ（ピッカー表示中に作り直さない）。
// value=#RRGGBB（無ければ未指定）、shown=未指定の時にピッカーへ見せる色
function _rptColorInput(value, shown, onSet) {
    const w = _rptEl("div", "rpt-color");
    const c = document.createElement("input");
    c.type = "color"; c.value = value || shown;
    c.addEventListener("change", () => onSet(c.value));
    w.appendChild(c);
    if (value) {
        const b = _rptEl("button", "rpt-mini", "指定なし");
        b.addEventListener("click", () => onSet(""));
        w.appendChild(b);
    } else w.appendChild(_rptEl("span", "rpt-dim", "指定なし"));
    return w;
}

// 文字の見た目の行（フォント・サイズ・色・[B][I][U][S]）。部品・表の見出し・表の本文で共通。
// st=値を持つオブジェクト、setFn(prop,値)=変更（""で指定なし＝キーごと消す）、def={font,size}=未指定時に実際に使われる値
function _rptTextStyleRows(box, st, setFn, def) {
    const style = _rptTextDefault(_rptRep());
    box.appendChild(_rptRow("フォント", _rptSelect(_RPT_FONTS, st.font || style.font || def.font, (v) => setFn("font", v))));
    box.appendChild(_rptRow("サイズ(pt)", _numInput(st.size || style.size || def.size, (n) => setFn("size", Math.max(1, n)), 1)));
    box.appendChild(_rptRow("文字の色", _rptColorInput(st.color, "#000000", (v) => setFn("color", v))));
    const tg = _rptEl("div", "rpt-tgs");
    [["bold", "B", "太字", "font-weight:bold"], ["italic", "I", "斜体", "font-style:italic"], ["underline", "U", "下線", "text-decoration:underline"], ["strike", "S", "取り消し線", "text-decoration:line-through"]].forEach(([prop, ch, title, css]) => {
        const b = _rptEl("button", "rpt-tg" + (st[prop] ? " on" : ""), ch);
        b.title = title; b.style.cssText = css;
        b.addEventListener("click", () => setFn(prop, st[prop] ? "" : true));
        tg.appendChild(b);
    });
    box.appendChild(_rptRow("装飾", tg));
}

function _rptRenderProps(rep) {
    const box = $("rpt-props");
    box.innerHTML = "";
    if (!rep) return;
    // 複数選択中: 個数と、まとめてできる操作の案内だけ（位置などの一括変更はしない）
    const mi = _rptMultiIdx();
    if (mi.length) {
        box.appendChild(_rptEl("div", "psec", mi.length + "個の部品を選択中"));
        box.appendChild(_rptEl("div", "rpt-note", "ドラッグ・矢印キーでまとめて動かせます。Deleteでまとめて削除します。Shift+クリックで選択に追加・解除、Escで解除。個別の設定は、1つだけ選んでください。"));
        const delAll = _rptEl("button", "rpt-act", "選択した部品を削除");
        delAll.style.margin = "8px";
        delAll.addEventListener("click", () => _rptDeleteSel());
        box.appendChild(delAll);
        return;
    }
    const it = _rptItem(rep), tbl = _rptSelT >= 0 ? _rptTable(rep) : null;
    const TYPE_NAME = { label: "ラベル", textarea: "テキスト", field: "差し込み項目", line: "線", rect: "枠", pageno: "ページ番号", image: "画像", qrcode: "QRコード" };
    box.appendChild(_rptEl("div", "psec", tbl ? "表" : it ? TYPE_NAME[it.type] || it.type : "設定"));
    if (tbl) { _rptRenderTableProps(box, rep); return; }
    if (!it) {
        // 何も選んでいない時は、2段: 上=選んでいるページの設定、下=帳票全体の設定
        const pgDef = _rptLayout(rep);
        const base = rep.page || (rep.page = {});
        const sizeLabel = (sz) => (sz && typeof sz === "object" ? `カスタム(${sz.w}×${sz.h}mm)` : String(sz || "A4").toUpperCase());
        const sizeOpts = Object.keys(_RPT_SIZES).map((n) => [n, n]);
        const WHOLE = "__whole"; // 「帳票全体に合わせる」
        if (pgDef) {
            const pn = (rep.pages || []).indexOf(pgDef) + 1;
            box.appendChild(_rptEl("div", "psec", `ページの設定 — ${pn}ページ目（${pgDef.kind === "list" ? "一覧" : "書類"}）`));
            const pset = (fn) => _rptChange(() => { const g = _rptLayout(_rptRep()); if (g) fn(g); });
            box.appendChild(_rptRow("用紙サイズ", _rptSelect([[WHOLE, "帳票全体に合わせる(" + sizeLabel(base.size) + ")"], ...sizeOpts], pgDef.size === undefined ? WHOLE : typeof pgDef.size === "object" ? WHOLE : String(pgDef.size).toUpperCase(), (v) => pset((g) => { if (v === WHOLE) delete g.size; else g.size = v; }))));
            box.appendChild(_rptRow("向き", _rptSelect([[WHOLE, "帳票全体に合わせる(" + (base.orient === "landscape" ? "横" : "縦") + ")"], ["portrait", "縦"], ["landscape", "横"]], pgDef.orient || WHOLE, (v) => pset((g) => { if (v === WHOLE) delete g.orient; else g.orient = v; }))));
            const ps = pgDef.style || {};
            const setPgStyle = (prop, val) => pset((g) => {
                const o = g.style || (g.style = {});
                if (val === "" || val === undefined) delete o[prop]; else o[prop] = val;
                if (!Object.keys(o).length) delete g.style;
            });
            box.appendChild(_rptRow("文字の既定: フォント", _rptSelect([["", "帳票全体に合わせる"], ..._RPT_FONTS], ps.font || "", (v) => setPgStyle("font", v))));
            box.appendChild(_rptRow("文字の既定: サイズ(pt)", _numInputOpt(ps.size, (n) => setPgStyle("size", n === "" ? "" : Math.max(1, n)), 1, (rep.style && rep.style.size) || 10)));
            box.appendChild(_rptEl("div", "rpt-note", "空欄・「帳票全体に合わせる」は、下の帳票全体の設定を使います。部品・表で指定した文字が最優先です。"));
        }
        box.appendChild(_rptEl("div", "psec", "帳票全体の設定 — " + rep.name));
        // 説明はAIへ渡す（イベントで使う帳票を選ぶと、名前・説明・差し込み・表の一覧がAIに渡る）
        box.appendChild(_rptRow("帳票の説明", _txtInput(rep.description || "", (v) => _rptChange(() => { if (v.trim()) rep.description = v.trim(); else delete rep.description; }))));
        const sizeIsObj = base.size && typeof base.size === "object";
        const opts = sizeOpts.slice();
        if (sizeIsObj) opts.push(["__custom", sizeLabel(base.size)]);
        box.appendChild(_rptRow("用紙サイズ", _rptSelect(opts, sizeIsObj ? "__custom" : String(base.size || "A4").toUpperCase(), (v) => {
            if (v === "__custom") return;
            _rptChange(() => { rep.page.size = v; });
        })));
        box.appendChild(_rptRow("向き", _rptSelect([["portrait", "縦"], ["landscape", "横"]], base.orient || "portrait", (v) => _rptChange(() => { rep.page.orient = v; }))));
        const mg = base.margin || {};
        [["t", "余白 上(mm)"], ["r", "余白 右(mm)"], ["b", "余白 下(mm)"], ["l", "余白 左(mm)"]].forEach(([key, label]) => {
            box.appendChild(_rptRow(label, _numInput(mg[key] ?? 0, (n) => _rptChange(() => { (rep.page.margin || (rep.page.margin = {}))[key] = Math.max(0, n); }), 0)));
        });
        box.appendChild(_rptEl("div", "rpt-note", "余白は、キャンバスの点線（目安）だけです。PDFには効きません。"));
        // ページ番号（全ページ共通）: ツールボックスで置くページ番号とは別に、全ページへ自動で出す。場所「なし」で無効
        box.appendChild(_rptEl("div", "psec", "ページ番号（全ページ共通）"));
        const pn = rep.pageNumber;
        const setPn = (fn) => _rptChange(() => { if (rep.pageNumber) fn(rep.pageNumber); });
        box.appendChild(_rptRow("場所", _rptSelect([["", "なし"], ["header", "ヘッダ"], ["footer", "フッタ"]], pn ? pn.where : "", (v) => _rptChange(() => {
            if (!v) delete rep.pageNumber;
            else rep.pageNumber = Object.assign({ align: "center", size: "medium", format: "{page} / {pages}" }, rep.pageNumber || {}, { where: v });
        }))));
        if (pn) {
            box.appendChild(_rptRow("揃え", _rptSelect([["left", "左"], ["center", "中央"], ["right", "右"]], pn.align || "center", (v) => setPn((o) => { o.align = v; }))));
            box.appendChild(_rptRow("大きさ", _rptSelect([["large", "大"], ["medium", "中"], ["small", "小"]], pn.size || "medium", (v) => setPn((o) => { o.size = v; }))));
            box.appendChild(_rptRow("表示", _rptPageNoFormatSelect(pn.format || "{page} / {pages}", (v) => setPn((o) => { o.format = v; }))));
        }
        box.appendChild(_rptEl("div", "rpt-note", "全ページに自動で出します（ツールボックスの「ページ番号」とは別。両方あれば両方出ます）。位置は上端・下端の余白の中、余白が小さい時は端から5mmです。大=12pt・中=10pt・小=8pt。"));
        // 帳票全体の既定の文字（ページで未指定の時に使う）
        box.appendChild(_rptEl("div", "psec", "文字の既定（帳票全体）"));
        const st = rep.style || {};
        const setDef = (prop, val) => _rptChange(() => {
            const o = rep.style || (rep.style = {});
            if (val === "" || val === undefined) delete o[prop]; else o[prop] = val;
            if (!Object.keys(o).length) delete rep.style;
        });
        box.appendChild(_rptRow("フォント", _rptSelect([["", "指定なし(ゴシック)"], ..._RPT_FONTS], st.font || "", (v) => setDef("font", v))));
        box.appendChild(_rptRow("サイズ(pt)", _numInputOpt(st.size, (n) => setDef("size", n === "" ? "" : Math.max(1, n)), 1, 10)));
        box.appendChild(_rptEl("div", "rpt-note", "指定なしは、部品=10pt、表=9ptです。"));
        return;
    }
    const isVec = it.type === "line" || it.type === "rect";
    const minWH = isVec ? 0 : 1;
    const set = (prop, val) => _rptChange(() => { const t = _rptItem(rep); if (t) { if (val === "" || val === undefined) delete t[prop]; else t[prop] = val; } });
    if (it.type === "label") box.appendChild(_rptRow("文字", _txtInput(it.text, (v) => set("text", v))));
    else if (it.type === "textarea") {
        // 本文はポップアップで編集する（記法・装飾ボタン・プレビュー・差し込みの挿入）
        const eb = _rptEl("button", "rpt-act", "本文を編集…");
        eb.addEventListener("click", () => rptEditText());
        box.appendChild(_rptRow("本文", eb));
        box.appendChild(_rptEl("div", "rpt-note", (it.text || "").replace(/\s+/g, " ").slice(0, 80) || "（空）"));
    }
    else if (it.type === "field") {
        box.appendChild(_rptRow("差し込み名", _txtInput(it.key, (v) => {
            // 差し込みの名称は帳票全体で1つのデータ。同じ名前を何か所に置いてもよいが、空は不可
            if (!v.trim()) { showToast("差し込み名は空にできません", 5000); rptRender(); return; }
            set("key", v.trim());
        })));
        box.appendChild(_rptRow("説明", _txtInput(it.desc || "", (v) => set("desc", v.trim()))));
    }
    else if (it.type === "pageno") box.appendChild(_rptRow("表示", _rptPageNoFormatSelect(it.format || "{page} / {pages}", (v) => set("format", v))));
    else if (it.type === "image") {
        // 固定の画像は、画像管理に登録したものをポップアップ（サムネイル一覧）から選ぶ。差し込み名を入れると、データの値（画像管理の名前）の画像になる
        const pb = _rptEl("button", "rpt-act", it.src ? "画像: " + it.src : "画像を選ぶ…");
        pb.addEventListener("click", () => openImagePickerCb((v) => set("src", v)));
        box.appendChild(_rptRow("画像", pb));
        box.appendChild(_rptRow("差し込み名", _txtInput(it.key || "", (v) => set("key", v.trim()))));
        if (it.key) box.appendChild(_rptRow("説明", _txtInput(it.desc || "", (v) => set("desc", v.trim()))));
        box.appendChild(_rptEl("div", "rpt-note", "差し込み名を入れると、データの値（画像管理の名前）の画像を出します。空欄なら、上の固定の画像です。PNG・JPEGだけ使えます。"));
        box.appendChild(_rptRow("収め方", _rptSelect([["contain", "枠に収める"], ["cover", "枠いっぱい(はみ出しは切る)"], ["fill", "引き伸ばす"]], it.fit || "contain", (v) => set("fit", v))));
    } else if (it.type === "qrcode") {
        box.appendChild(_rptRow("内容", _txtInput(it.text || "", (v) => set("text", v))));
        box.appendChild(_rptEl("div", "rpt-note", "{{名前}}と書くと、データの値に置き換わります。枠の短い辺に、読み取りに要る周囲の余白(4マス)つきで入ります。"));
        box.appendChild(_rptRow("背景色", _rptColorInput(it.fill, "#FFFFFF", (v) => set("fill", v))));
    }
    if (it.type === "field" && _rptAllTaxNames(rep).length) box.appendChild(_rptEl("div", "rpt-note", "税の集計で使える名前: " + _rptAllTaxNames(rep).join(", ")));
    box.appendChild(_rptRow("X(mm)", _numInput(it.x, (n) => set("x", Math.max(0, n)), 0)));
    box.appendChild(_rptRow("Y(mm)", _numInput(it.y, (n) => set("y", Math.max(0, n)), 0)));
    box.appendChild(_rptRow(it.type === "line" ? "横の長さ(mm)" : "幅(mm)", _numInput(it.w, (n) => set("w", Math.max(minWH, n)), minWH)));
    box.appendChild(_rptRow(it.type === "line" ? "縦の長さ(mm)" : "高さ(mm)", _numInput(it.h, (n) => set("h", Math.max(minWH, n)), minWH)));
    // 一覧ページは同じレイアウトが毎ページ繰り返されるので、最初・最後のページだけに出す部品を選べる（集計欄は「最後のページだけ」）
    if ((_rptLayout(rep) || {}).kind === "list") box.appendChild(_rptRow("表示するページ", _rptSelect([["", "全ページ"], ["first", "最初のページだけ"], ["last", "最後のページだけ"]], it.showOn || "", (v) => set("showOn", v))));
    if (it.type === "line") box.appendChild(_rptRow("向き", _rptSelect([["0", "左上から右下 ↘"], ["1", "左下から右上 ↗"]], it.flip ? "1" : "0", (v) => set("flip", v === "1" ? true : ""))));
    if (isVec) {
        box.appendChild(_rptRow("線の太さ(mm)", _numInput(it.weight || 0.2, (n) => set("weight", Math.max(0.05, n)), 0.05, 0.1)));
        box.appendChild(_rptRow("線の色", _rptColorInput(it.color, "#000000", (v) => set("color", v))));
        if (it.type === "rect") box.appendChild(_rptRow("塗りつぶし", _rptColorInput(it.fill, "#EEEEEE", (v) => set("fill", v))));
    } else if (it.type !== "image" && it.type !== "qrcode") {
        _rptTextStyleRows(box, it, set, { font: "gothic", size: 10 });
        box.appendChild(_rptRow("揃え", _rptSelect([["left", "左"], ["center", "中央"], ["right", "右"]], it.align || "left", (v) => set("align", v))));
        box.appendChild(_rptRow("はみ出し", _rptSelect([["", "指定なし"], ["clip", "切り詰め"], ["shrink", "縮小"]], it.overflow || "", (v) => set("overflow", v))));
        // 行数の設定は無い（ラベル・差し込み・ページ番号は1行用。複数行はテキスト部品。旧データのlinesはPDFで描く）
        if (it.type === "field") box.appendChild(_rptRow("書式", _rptSelect([["", "なし"], ["comma", "桁区切り"]], it.format || "", (v) => set("format", v))));
    }
    const del = _rptEl("button", "rpt-act", "この部品を削除");
    del.style.margin = "8px";
    del.addEventListener("click", () => _rptDeleteSel());
    box.appendChild(del);
}

// 表のプロパティ（名前・位置・行・罫線と、列の編集）
// 検査は入力の確定時に行い、誤りはトーストで知らせて値を反映しない（画面名・帳票名の入力と同じ扱い）:
//  表の名前=空でなく、帳票全体で重複しない。列名=空でなく、1つの表の中で重複しない。
function _rptRenderTableProps(box, rep) {
    const t = _rptTable(rep);
    const isList = (_rptLayout(rep) || {}).kind === "list";
    const tset = (fn) => _rptChange(() => { const tt = _rptTable(rep); if (tt) fn(tt); });
    box.appendChild(_rptRow("表の名前", _txtInput(t.name, (v) => {
        const name = v.trim();
        if (!name) { showToast("表の名前は空にできません", 5000); rptRender(); return; }
        const dup = (rep.pages || []).some((p) => (p.tables || []).some((x) => x !== t && x.name === name));
        if (dup) { showToast("同じ名前の表があります: " + name + "（表の名前は帳票全体でユニークにしてください）", 5000); rptRender(); return; }
        tset((tt) => { tt.name = name; });
    })));
    box.appendChild(_rptRow("表の説明", _txtInput(t.desc || "", (v) => tset((tt) => { if (v.trim()) tt.desc = v.trim(); else delete tt.desc; }))));
    box.appendChild(_rptRow("X(mm)", _numInput(t.x, (n) => tset((tt) => { tt.x = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("Y(mm)", _numInput(t.y, (n) => tset((tt) => { tt.y = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("表の幅(mm)", _numInput(_rptTableSize(t).w, (n) => tset((tt) => { _rptScaleCols(tt.columns, tt.columns.map((c) => Number(c.w) || 0), Math.max(tt.columns.length, n)); }), 1)));
    box.appendChild(_rptRow("見出しの高さ(mm)", _numInput(t.headerH, (n) => tset((tt) => { tt.headerH = Math.max(0, n); }), 0)));
    box.appendChild(_rptRow("行の高さ(mm)", _numInput(t.rowH, (n) => tset((tt) => { tt.rowH = Math.max(1, n); }), 1)));
    // 書類ページ=行数(固定)、一覧ページ=1ページの件数（超えると、同じレイアウトが次のページへ繰り返される）
    box.appendChild(_rptRow(isList ? "1ページの件数" : "行数", _numInput(t.rows, (n) => tset((tt) => { tt.rows = Math.max(isList ? 1 : 0, Math.floor(n)); }), isList ? 1 : 0)));
    box.appendChild(_rptRow("罫線", _rptSelect([["1", "あり"], ["0", "なし"]], t.grid === false ? "0" : "1", (v) => tset((tt) => { tt.grid = v === "1"; }))));
    box.appendChild(_rptRow("罫線の色", _rptColorInput(t.gridColor, "#000000", (v) => tset((tt) => { if (v) tt.gridColor = v; else delete tt.gridColor; }))));
    // 色・縞（偶数行・奇数行を少し灰色にする等）
    box.appendChild(_rptRow("見出しの背景", _rptColorInput(t.headerFill, "#DDDDDD", (v) => tset((tt) => { if (v) tt.headerFill = v; else delete tt.headerFill; }))));
    box.appendChild(_rptRow("縞（行の色分け）", _rptSelect([["", "なし"], ["even", "偶数行（2,4,6…行目）"], ["odd", "奇数行（1,3,5…行目）"]], t.stripe || "", (v) => tset((tt) => { if (v) tt.stripe = v; else { delete tt.stripe; delete tt.stripeColor; } }))));
    if (t.stripe) box.appendChild(_rptRow("縞の色", _rptColorInput(t.stripeColor, "#F0F0F0", (v) => tset((tt) => { if (v) tt.stripeColor = v; else delete tt.stripeColor; }))));
    // 見出し・本文の文字（部品と同じ項目。指定なしは、帳票全体の既定→組み込み(9pt)）
    const styleSetter = (key) => (prop, val) => tset((tt) => {
        const o = tt[key] || (tt[key] = {});
        if (val === "" || val === undefined) delete o[prop]; else o[prop] = val;
        if (!Object.keys(o).length) delete tt[key];
    });
    box.appendChild(_rptEl("div", "psec", "見出しの文字"));
    _rptTextStyleRows(box, t.headerStyle || {}, styleSetter("headerStyle"), { font: "gothic", size: 9 });
    box.appendChild(_rptEl("div", "psec", "本文の文字"));
    _rptTextStyleRows(box, t.bodyStyle || {}, styleSetter("bodyStyle"), { font: "gothic", size: 9 });
    _rptRenderTaxProps(box, t, tset);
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
        // 列名は1つだけ（見出しの表示＝データを渡すキー）。keyとtitleに同じ値を入れる
        box.appendChild(_rptRow("列名", _txtInput(c.key, (v) => {
            const name = v.trim();
            if (!name) { showToast("列名は空にできません", 5000); rptRender(); return; }
            if (t.columns.some((x, xi) => xi !== ci && x.key === name)) { showToast("同じ名前の列があります: " + name, 5000); rptRender(); return; }
            tset((tt) => { const cc = tt.columns[ci]; if (cc) { cc.key = name; cc.title = name; } });
        })));
        box.appendChild(_rptRow("幅(mm)", _numInput(c.w, (n) => cset("w", Math.max(1, n)), 1)));
        box.appendChild(_rptRow("揃え", _rptSelect([["left", "左"], ["center", "中央"], ["right", "右"]], c.align || "left", (v) => cset("align", v))));
        box.appendChild(_rptRow("書式", _rptSelect([["", "なし"], ["comma", "桁区切り"]], c.format || "", (v) => cset("format", v))));
    });
    const add = _rptEl("button", "rpt-act", "列を追加");
    add.style.margin = "8px 8px 0";
    add.addEventListener("click", () => tset((tt) => {
        // 新しい列は「列N」（使われていない最小のN）
        const used = new Set(tt.columns.map((c) => c.key));
        let n = 1;
        while (used.has("列" + n)) n++;
        tt.columns.push({ key: "列" + n, title: "列" + n, w: 30, align: "left" });
    }));
    box.appendChild(add);
    const del = _rptEl("button", "rpt-act", "この表を削除");
    del.style.margin = "8px";
    del.addEventListener("click", () => _rptDeleteSel());
    box.appendChild(del);
}

// 税の集計（表のプロパティ）。明細の行のamount（金額）・tax（税区分名）から、税率別の小計・税額・合計を自動計算する（計算・検査は src/shared/report-tax.ts）。
// 「税の集計あり」にした時、表にamountの列が無ければ足す（無いと検査でエラーになるため）
function _rptRenderTaxProps(box, t, tset) {
    box.appendChild(_rptEl("div", "psec", "税の集計"));
    box.appendChild(_rptRow("集計", _rptSelect([["0", "なし"], ["1", "税の集計あり"]], t.tax ? "1" : "0", (v) => tset((tt) => {
        if (v === "1") {
            if (!tt.tax) tt.tax = { classes: [{ name: "標準", rate: 10 }], mode: "exclusive", rounding: "floor" };
            if (!tt.columns.some((c) => c.key === "amount")) tt.columns.push({ key: "amount", title: "amount", w: 30, align: "right", format: "comma" });
        } else delete tt.tax;
    }))));
    const tx = t.tax;
    if (!tx) return;
    box.appendChild(_rptRow("金額", _rptSelect([["exclusive", "外税（amountは税抜）"], ["inclusive", "内税（amountは税込）"]], tx.mode || "exclusive", (v) => tset((tt) => { tt.tax.mode = v; }))));
    box.appendChild(_rptRow("端数処理", _rptSelect([["floor", "切り捨て"], ["round", "四捨五入"], ["ceil", "切り上げ"]], tx.rounding || "floor", (v) => tset((tt) => { tt.tax.rounding = v; }))));
    (tx.classes || []).forEach((c, ci) => {
        const head = _rptEl("div", "psec rpt-colhead");
        head.appendChild(_rptEl("span", "", "税区分 " + (ci + 1)));
        if (tx.classes.length > 1) {
            const b = _rptEl("button", "rpt-mini", "✕");
            b.title = "この税区分を削除";
            b.addEventListener("click", () => tset((tt) => { tt.tax.classes.splice(ci, 1); }));
            head.appendChild(b);
        }
        box.appendChild(head);
        box.appendChild(_rptRow("区分名", _txtInput(c.name, (v) => {
            const name = v.trim();
            if (!name || /[\s{}]/.test(name)) { showToast("区分名は、空・空白・{ }を含まない名前にしてください", 5000); rptRender(); return; }
            if (tx.classes.some((x, xi) => xi !== ci && x.name === name)) { showToast("同じ名前の税区分があります: " + name, 5000); rptRender(); return; }
            tset((tt) => { tt.tax.classes[ci].name = name; });
        })));
        box.appendChild(_rptRow("税率(%)", _numInput(c.rate, (n) => tset((tt) => { tt.tax.classes[ci].rate = Math.max(0, Math.min(100, n)); }), 0, 1)));
    });
    const add = _rptEl("button", "rpt-act", "税区分を追加");
    add.style.margin = "8px 8px 0";
    add.addEventListener("click", () => tset((tt) => {
        const used = new Set(tt.tax.classes.map((c) => c.name));
        let name = "軽減", n = 1;
        while (used.has(name)) name = "区分" + (++n);
        tt.tax.classes.push({ name, rate: 8 });
    }));
    box.appendChild(add);
    const one = (tx.classes || []).length === 1;
    box.appendChild(_rptEl("div", "rpt-note", "明細の行には amount（金額。円の整数）" + (one ? "だけ" : "と tax（税区分名: " + tx.classes.map((c) => c.name).join("／") + "）") + "を渡します。" + (one ? "税区分が1つ（一律）の時、tax は渡せません。" : "") + "税額・合計は自動計算なので渡しません。端数処理は、税区分ごとにデータ全体で1回です。"));
    // 頁計・累計の案内（ページごとに違う値が出る。税額は出さない）
    if (t.name) box.appendChild(_rptEl("div", "rpt-note", "頁計: " + t.name + "_page_sum（そのページの合計）、累計: " + t.name + "_page_cum（そのページまでの合計）。税額は出しません。"));
    const names = _rptTaxNames(t);
    if (names.length) box.appendChild(_rptEl("div", "rpt-note", "差し込み項目に使える名前: " + names.join(", ")));
}

// 税の集計がある表の、自動計算される差し込み名（shared/report-tax.ts の taxFieldNames と同じ）
const _rptTaxNames = (t) => (window.REPORT_TAX && t && t.tax ? window.REPORT_TAX.taxFieldNames(t) : []);
const _rptAllTaxNames = (rep) => (rep.pages || []).flatMap((p) => (p.tables || []).flatMap((t) => _rptTaxNames(t)));

function _rptDeleteSel() {
    const rep = _rptRep(), l = _rptLayout(rep);
    if (!l) return;
    // 複数選択: 全部まとめて削除（Undoは1回）。後ろから消して添字がずれないようにする
    const mi = _rptMultiIdx();
    if (mi.length) { pushUndo(); mi.slice().sort((a, b) => b - a).forEach((i) => l.items.splice(i, 1)); _rptClearSel(); rptRender(); return; }
    if (_rptSelT >= 0 && _rptTable(rep)) { pushUndo(); l.tables.splice(_rptSelT, 1); _rptClearSel(); rptRender(); return; }
    if (!_rptItem(rep)) return;
    pushUndo();
    l.items.splice(_rptSel, 1);
    _rptClearSel();
    rptRender();
}

// 「PDFを作って開く」: 編集中の定義で、サンプルデータのPDFを作り、OSのビューアで開く。
// 差し込み項目はkeyから仮の値、表は列のkeyから仮の行（桁区切りの列は金額）を作る
async function rptPreviewPdf() {
    const rep = _rptRep();
    if (!rep) return;
    const head = {}, tables = {};
    const taxNames = _rptAllTaxNames(rep); // 税の集計の自動計算の名前は、仮の値を入れない（入れるとエラー）
    (rep.pages || []).forEach((p) => {
        (p.items || []).forEach((it) => {
            if (it.type === "field" && it.key && !taxNames.includes(it.key) && (!(it.key in head) || it.format === "comma")) head[it.key] = it.format === "comma" ? 1234567 : it.key + "の値";
            if (it.type === "textarea" && window.REPORT_MARKUP) window.REPORT_MARKUP.markupFields(it.text || "").forEach((f) => { if (!(f in head) && !taxNames.includes(f)) head[f] = f + "の値"; });
            if (it.type === "qrcode" && window.REPORT_QR) window.REPORT_QR.plainFields(it.text || "").forEach((f) => { if (!(f in head) && !taxNames.includes(f)) head[f] = f + "の値"; });
            // 画像の差し込みは、登録済みの最初の画像を仮の値にする（無ければ描かない）
            if (it.type === "image" && it.key && !(it.key in head)) { const im = (getProjectData().images || [])[0]; if (im) head[it.key] = im.name; }
        });
        (p.tables || []).forEach((t) => {
            if (!t.name) return;
            // 一覧ページの表はサンプル行数、書類ページの表は行数ぶんの仮の行
            const n = p.kind === "list" ? _rptSampleRows : Math.max(0, Math.floor(Number(t.rows) || 0));
            tables[t.name] = Array.from({ length: n }, (_, i) => {
                const r = {};
                (t.columns || []).forEach((c) => { r[c.key] = c.format === "comma" ? (i + 1) * 1000 : c.key + (i + 1); });
                // 税の集計がある表: amountは整数、taxは区分名を順に当てる（区分が1つの時はtaxを入れない）
                if (t.tax) { r.amount = (i + 1) * 1000; if (t.tax.classes.length > 1) r.tax = t.tax.classes[i % t.tax.classes.length].name; else delete r.tax; }
                return r;
            });
        });
    });
    if (typeof window.bunReportPreview !== "function") { showVjaAlert("PDF作成の機能が読み込まれていません"); return; }
    const res = await window.bunReportPreview(JSON.parse(JSON.stringify(rep)), head, tables);
    if (!res || !res.ok) { showVjaAlert("PDFを作れませんでした: " + (res && res.error)); return; }
    if (!(await vja.os.open(res.path))) showVjaAlert("PDFを開けませんでした: " + res.path);
}

// ── テキスト部品の本文の編集ポップアップ ──
// ポップアップの仕組みは共通部品 openMarkupEditor（vja-markup-editor.js。フォームのマークダウンウィジェットと共通）。
// ここでは帳票の記法（Markdown基本＋BBCode＋{{差し込み}}。解析は window.REPORT_MARKUP）のボタンと、プレビューを渡す
function rptEditText() {
    const rep = _rptRep(), it = _rptItem(rep);
    if (!it || it.type !== "textarea") return;
    const M = window.REPORT_MARKUP;
    const base = { size: _rptTextDefault(rep).size || 10 };
    openMarkupEditor({
        title: "テキストの編集",
        text: it.text || "",
        help: "見出し: # 大 / ## 中 / ### 小　箇条書き: - 項目　**太字** *斜体* ~~取り消し線~~ [u]下線[/u] [color=#FF0000]色[/color] [font=mincho]…[/font] [size=14]…[/size]　{{差し込み名}}　記号を文字にするには \\ を前に付けます",
        render: (el, text) => {
            _rptApplyText(el, it, { font: "gothic", size: 10 }, 96 / 25.4);
            _rptFillMarkup(el, text, 96 / 25.4, it.size || base.size);
        },
        validate: (text) => (M ? M.parseMarkup(text).errors : []),
        onOk: (v) => _rptChange(() => { const t = _rptItem(_rptRep()); if (t) t.text = v; }),
        toolbar: (tb) => {
            tb.btn("H1", "見出し1", () => tb.linePrefix("# ")); tb.btn("H2", "見出し2", () => tb.linePrefix("## ")); tb.btn("H3", "見出し3", () => tb.linePrefix("### "));
            tb.btn("・", "箇条書き", () => tb.linePrefix("- "));
            tb.btn("B", "太字", () => tb.wrap("**", "**"), "font-weight:bold"); tb.btn("I", "斜体", () => tb.wrap("*", "*"), "font-style:italic");
            tb.btn("U", "下線", () => tb.wrap("[u]", "[/u]"), "text-decoration:underline"); tb.btn("S", "取り消し線", () => tb.wrap("~~", "~~"), "text-decoration:line-through");
            tb.sel("フォント", _RPT_FONTS, (v) => tb.wrap("[font=" + v + "]", "[/font]"));
            tb.sel("サイズ", [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40].map((n) => [String(n), n + "pt"]), (v) => tb.wrap("[size=" + v + "]", "[/size]"));
            tb.color("文字の色（選んだ範囲に付ける）", "#cc0000", (c) => tb.wrap("[color=" + c + "]", "[/color]"));
            // 差し込み: 既存の名前から選ぶ、または新しい名前を入れる（帳票全体で1つのデータ。vja.report.begin の doc.field(名前, 値) で渡す）
            const names = Array.from(new Set(_rptAllFieldNames(rep).filter(Boolean)));
            if (names.length) tb.sel("差し込み", names.map((n) => [n, n]), (v) => tb.insert("{{" + v + "}}"));
            const nn = tb.input("新しい差し込み名");
            tb.btn("挿入", "新しい差し込み名を本文に入れる", () => {
                const n = nn.value.trim();
                if (!n) return;
                if (/[{}]/.test(n)) { showToast("差し込み名に { } は使えません", 5000); return; }
                tb.insert("{{" + n + "}}"); nn.value = "";
            }, "width:auto;padding:0 8px");
        },
    });
}

// 帳票モード中のキー操作: Delete=削除、矢印=グリッドの刻みで移動（Altで1mm刻み、Shiftで5倍）、Esc=選択解除、
// Ctrl+A=全部選択、Ctrl+C/V/D=コピー・貼り付け・複製
document.addEventListener("keydown", (e) => {
    if (typeof isReportMode !== "function" || !isReportMode()) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const rep = _rptRep(), it = _rptTarget(rep), multi = _rptMultiIdx();
    if (e.key === "Escape") { _rptHideCtx(); _rptClearSel(); _rptTool = "pointer"; rptRender(); return; }
    // Ctrl+A: このページの部品を全部選ぶ（表は含めない）
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        const l = _rptLayout(rep);
        if (l && (l.items || []).length) { e.preventDefault(); _rptSetSel(l.items.map((_, i) => i)); rptRender(); }
        return;
    }
    // Ctrl+C=コピー、Ctrl+V=貼り付け（続けて貼るたびに5mmずつずらす）、Ctrl+D=複製（クリップボードは変えない）
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const ck = e.key.toLowerCase();
        if (ck === "c") { if (_rptCopySel()) e.preventDefault(); return; }
        if (ck === "v") { e.preventDefault(); _rptPasteN++; _rptPasteItems(_rptClip, _rptPasteN); return; }
        if (ck === "d") {
            e.preventDefault();
            const l = _rptLayout(rep), idx = _rptSelList();
            if (l && idx.length) _rptPasteItems(idx.map((i) => l.items[i]), 1);
            return;
        }
    }
    if (!it && !multi.length) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); _rptDeleteSel(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && multi.length) {
        // 複数選択: 先頭の部品がグリッドの次の線へ動く量で、全部を動かす（外接枠が用紙からはみ出さない範囲）
        e.preventDefault();
        const l = _rptLayout(rep), pg = _rptPageMm(rep);
        const d = (e.altKey ? 1 : _rptGrid) * (e.shiftKey ? 5 : 1);
        const [ax, ay] = arrows[e.key];
        const orig = multi.map((i) => { const t = l.items[i], sz = _rptSizeOf(t); return { i, x: t.x || 0, y: t.y || 0, w: sz.w, h: sz.h }; });
        const [ddx, ddy] = _rptClampGroup(orig, ax ? _nudge(orig[0].x, ax, d) - orig[0].x : 0, ay ? _nudge(orig[0].y, ay, d) - orig[0].y : 0, pg);
        pushUndo();
        orig.forEach((o) => { l.items[o.i].x = o.x + ddx; l.items[o.i].y = o.y + ddy; });
        rptRender();
        return;
    }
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

Object.assign(window, { rptApplyMode, rptRender, rptPick, rptPreviewPdf, rptEditText });
