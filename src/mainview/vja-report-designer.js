/* ═══════════════════════════════════════════════════════════════
   vja-report-designer.js — 帳票デザイナー（画面一覧パネルの「帳票」タブ: 帳票一覧と、選んだ帳票のページ一覧）
   ─────────────────────────────────────────────────────────────
   設計は .claude/notes/report.md を参照。フォームデザイナーとは別物として新規に作る
   （フォーム側のコードには触らない）。
   【依存】vja-defs.js（getProjectData）, vja-modal.js（pushUndo）, vja-save.js
   【提供するもの】isReportMode / curReport / curReportPage / setListTab / buildReportList / reportNew / reportRename / reportDelete / reportSelect / pageAdd / pageDelete / pageMove / pageSelect

   【AIメモ】
   - 帳票は getProjectData().reports（配列）に入る。Undo/開く(applyProjectData)で配列ごと
     差し替わるため、配列を変数に持ち回らず、毎回 getProjectData().reports を読む。
   - 選択中の帳票・ページは番号でなく id で持つ（UI状態。プロジェクトデータには入れない）。
   - 帳票は pages（ページ定義の並び。kind=doc書類/list一覧）を持つ。旧形式（layouts: only/first/rest/last）は、
     _reports() が読み出す時に pages へ読み替える（src/shared/report-model.ts の normalizeReportDef と同じ規則。
     素の<script>はTSをimportできないため複製。変える時は両方）。
   - pushUndo() は「変更の前」の状態を積む。変更の直前に呼ぶ。
   - 名前は vja.report.pdf(名前) で呼ぶため、画面名と同じ規則（英数字・_・-・.）にする。
   - webviewの素の<script>はsrc/shared/*.tsをimportできないため、新規定義の形はここで作る
     （形は src/shared/report-model.ts の ReportDef に合わせる）。
═══════════════════════════════════════════════════════════════ */

let _listTab = "form"; // 画面一覧パネルのタブ: "form" | "report"
let _curReportId = ""; // 選択中の帳票id
let _curPageId = "";   // 選択中のページid（選択中の帳票の中）

const _REPORT_NAME_RE = /^[a-zA-Z0-9_\-\.]+$/;

const _newPageId = () => "p" + Date.now() + Math.random().toString(36).slice(2, 6);

// 旧形式（layouts）を pages へ読み替える（その場で書き換える）。pagesが無いページのidや配列も補う
function _migrateReport(rep) {
    if (!Array.isArray(rep.pages)) {
        const L = rep.layouts || {};
        const conv = (kind, l) => ({
            id: _newPageId(), kind,
            items: Array.isArray(l && l.items) ? l.items : [],
            tables: l && l.table ? [{ ...l.table, name: l.table.name || "明細" }] : [],
        });
        const pages = [];
        if (L.only) pages.push(conv("doc", L.only));
        else { const l = L.first || L.rest || L.last; if (l) pages.push(conv(l.table ? "list" : "doc", l)); }
        if (!pages.length) pages.push(conv("doc", {}));
        rep.pages = pages;
        delete rep.layouts;
    }
    rep.pages.forEach((p) => {
        if (!p.id) p.id = _newPageId();
        if (!Array.isArray(p.items)) p.items = [];
        if (!Array.isArray(p.tables)) p.tables = [];
    });
}

function _reports() {
    const arr = getProjectData().reports || (getProjectData().reports = []);
    arr.forEach((r) => { if (!Array.isArray(r.pages) || r.pages.some((p) => !p.id)) _migrateReport(r); });
    return arr;
}

// 新規の帳票定義（A4縦・書類ページ1つ・中身は空）
function _makeReportData(name) {
    return {
        id: "r" + Date.now() + Math.random().toString(36).slice(2, 6),
        name,
        page: { size: "A4", orient: "portrait", margin: { t: 10, r: 10, b: 10, l: 10 } },
        pages: [{ id: _newPageId(), kind: "doc", items: [], tables: [] }],
    };
}

// 画面一覧パネルのタブ切り替え（"form" | "report"）
function setListTab(tab) {
    _listTab = tab === "report" ? "report" : "form";
    const isReport = _listTab === "report";
    const show = (id, on) => { const e = $(id); if (e) e.style.display = on ? "" : "none"; };
    show("fp-btns-form", !isReport);
    show("form-filter", !isReport);
    show("form-list", !isReport);
    show("fp-btns-report", isReport);
    show("report-list", isReport);
    $("fp-tab-form")?.classList.toggle("fp-tab-active", !isReport);
    $("fp-tab-report")?.classList.toggle("fp-tab-active", isReport);
    buildReportList();
    rptApplyMode(isReport); // キャンバス・ツール・プロパティを帳票用/フォーム用に切り替える（vja-report-canvas.js）
}

// 帳票一覧を再構築する（追加・削除・名前変更・Undo・開くのたびに呼ばれる）
function buildReportList() {
    const list = $("report-list");
    if (!list) return;
    const reports = _reports();
    if (!reports.some((r) => r.id === _curReportId)) _curReportId = reports[0]?.id || "";
    const html = reports.map((r, i) => render("fl-tpl-item", {
        cls: r.id === _curReportId ? "fl-active" : "",
        draggable: "false",
        star: "",
        no: i + 1,
        name: r.name,
        attrs: evtAttr("onclick", "reportSelect(" + JSON.stringify(r.id) + ")")
            + evtAttr("ondblclick", "reportSelect(" + JSON.stringify(r.id) + "); reportRename()"),
    })).join("");
    list.innerHTML = html || render("fl-tpl-empty", { msg: "帳票がありません（＋で追加）" });
    const cur = reports.find((r) => r.id === _curReportId);
    if (cur) {
        if (!cur.pages.some((p) => p.id === _curPageId)) _curPageId = cur.pages[0]?.id || "";
        list.appendChild(_buildPageList(cur));
    }
    rptRender(); // 帳票モード中なら、キャンバスとプロパティも描き直す（Undo・開くでも呼ばれる）
}

// 選択中の帳票のページ一覧（縦に並べる。追加・削除・並べ替え）
function _buildPageList(rep) {
    const box = document.createElement("div");
    box.className = "rp-pages";
    const head = document.createElement("div");
    head.className = "rp-head";
    const title = document.createElement("span");
    title.textContent = "ページ（" + rep.name + "）";
    head.appendChild(title);
    const btn = (label, tip, fn) => {
        const b = document.createElement("button");
        b.className = "rpt-mini";
        b.textContent = label;
        b.title = tip;
        b.addEventListener("mousedown", (e) => { e.preventDefault(); fn(); });
        head.appendChild(b);
    };
    btn("＋書類", "書類ページを追加（部品と表を何個でも置ける固定の1ページ）", () => pageAdd("doc"));
    btn("＋一覧", "一覧ページを追加（表は1つだけ。件数を超えたら次のページへ繰り返す）", () => pageAdd("list"));
    btn("↑", "上へ移動", () => pageMove(-1));
    btn("↓", "下へ移動", () => pageMove(1));
    btn("✕", "このページを削除", () => pageDelete());
    box.appendChild(head);
    rep.pages.forEach((p, i) => {
        const row = document.createElement("div");
        row.className = "fl-item" + (p.id === _curPageId ? " fl-active" : "");
        row.draggable = true;
        const tn = (p.tables || []).map((t) => t.name).filter(Boolean).join("・");
        row.innerHTML = '<span class="fl-no">[' + (i + 1) + ']</span><span class="fl-name"></span>';
        row.querySelector(".fl-name").textContent = (p.kind === "list" ? "一覧" : "書類") + (tn ? "  " + tn : "");
        row.addEventListener("click", () => pageSelect(p.id));
        row.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(i)); e.dataTransfer.effectAllowed = "move"; });
        row.addEventListener("dragover", (e) => { e.preventDefault(); row.classList.add("fl-drop"); });
        row.addEventListener("dragleave", () => row.classList.remove("fl-drop"));
        row.addEventListener("drop", (e) => {
            e.preventDefault();
            row.classList.remove("fl-drop");
            const from = Number(e.dataTransfer.getData("text/plain"));
            if (Number.isInteger(from)) _pageMoveTo(from, i);
        });
        box.appendChild(row);
    });
    return box;
}

// 帳票モードか（vja-report-canvas.jsが使う）
function isReportMode() {
    return _listTab === "report";
}

// 選択中の帳票の定義（無ければnull）
function curReport() {
    return _reports().find((r) => r.id === _curReportId) || null;
}

// 選択中の帳票の、選択中のページ（無ければ先頭。帳票が無ければnull）
function curReportPage() {
    const r = curReport();
    if (!r || !r.pages) return null;
    return r.pages.find((p) => p.id === _curPageId) || r.pages[0] || null;
}

function reportSelect(id) {
    _curReportId = id;
    _curPageId = ""; // buildReportListが先頭のページを選ぶ
    buildReportList();
}

function pageSelect(id) {
    _curPageId = id;
    buildReportList();
}

// ページを追加する（一番後ろ。kind="doc"書類 / "list"一覧）
function pageAdd(kind) {
    const r = curReport();
    if (!r) return;
    pushUndo();
    const p = { id: _newPageId(), kind: kind === "list" ? "list" : "doc", items: [], tables: [] };
    r.pages.push(p);
    _curPageId = p.id;
    buildReportList();
}

async function pageDelete() {
    const r = curReport();
    if (!r) return;
    if (r.pages.length <= 1) { showToast("最後のページは削除できません", 4000); return; }
    const i = r.pages.findIndex((p) => p.id === _curPageId);
    if (i < 0) return;
    if (!(await vja.app.showConfirm(`ページ ${i + 1} を削除しますか？`))) return;
    pushUndo();
    const rr = curReport();
    rr.pages.splice(i, 1);
    _curPageId = rr.pages[Math.min(i, rr.pages.length - 1)].id;
    buildReportList();
}

// from番目のページを、移動後にto番目になる位置へ動かす
function _pageMoveTo(from, to) {
    const r = curReport();
    if (!r || from === to || from < 0 || to < 0 || from >= r.pages.length || to >= r.pages.length) return;
    pushUndo();
    const rr = curReport();
    rr.pages.splice(to, 0, rr.pages.splice(from, 1)[0]);
    buildReportList();
}

function pageMove(delta) {
    const r = curReport();
    if (!r) return;
    const i = r.pages.findIndex((p) => p.id === _curPageId);
    if (i >= 0) _pageMoveTo(i, i + delta);
}

function reportNew() {
    commitCurrentInput();
    showVjaPrompt("新しい帳票の名前を入力してください", "Report" + (_reports().length + 1), (name) => {
        if (!name) return;
        if (!_REPORT_NAME_RE.test(name)) {
            showToast("帳票名は英数字・アンダースコア・ハイフン・ドットのみ使用できます", 5000);
            return;
        }
        if (_reports().some((r) => r.name === name)) {
            showToast("同じ名前の帳票があります: " + name, 5000);
            return;
        }
        pushUndo();
        const def = _makeReportData(name);
        _reports().push(def);
        _curReportId = def.id;
        buildReportList();
    });
}

// 帳票名の検査。問題なければ空文字、あれば理由を返す（AIで作成のダイアログが使う。reportNew/reportRenameは従来の検査のまま）
function reportNameError(name) {
    if (!name) return "帳票名を入力してください";
    if (!_REPORT_NAME_RE.test(name)) return "帳票名は英数字・アンダースコア・ハイフン・ドットのみ使用できます";
    if (_reports().some((r) => r.name === name)) return "同じ名前の帳票があります: " + name;
    return "";
}

// 作成済みの帳票定義（AIで作成した下書き。layoutReportDraftの結果）を新しい帳票として追加して選ぶ。Undoは1回で戻せる
function reportAddFromDef(def) {
    commitCurrentInput();
    pushUndo();
    def.id = _makeReportData(def.name).id;
    def.pages.forEach((p) => { if (!p.id) p.id = _newPageId(); if (!p.items) p.items = []; if (!p.tables) p.tables = []; });
    _reports().push(def);
    _curReportId = def.id;
    _curPageId = def.pages[0].id;
    buildReportList();
}

function reportRename() {
    const cur = _reports().find((r) => r.id === _curReportId);
    if (!cur) return;
    showVjaPrompt("帳票名を変更してください", cur.name, (name) => {
        if (!name || name === cur.name) return;
        if (!_REPORT_NAME_RE.test(name)) {
            showToast("帳票名は英数字・アンダースコア・ハイフン・ドットのみ使用できます", 5000);
            return;
        }
        if (_reports().some((r) => r.name === name)) {
            showToast("同じ名前の帳票があります: " + name, 5000);
            return;
        }
        pushUndo();
        // pushUndoの後に取り直す（配列は差し替わらないが、毎回読む規則に従う）
        const target = _reports().find((r) => r.id === _curReportId);
        if (target) target.name = name;
        buildReportList();
    });
}

async function reportDelete() {
    const cur = _reports().find((r) => r.id === _curReportId);
    if (!cur) return;
    if (!(await vja.app.showConfirm(`帳票 "${cur.name}" を削除しますか？`))) return;
    pushUndo();
    const arr = _reports();
    arr.splice(arr.findIndex((r) => r.id === _curReportId), 1);
    _curReportId = arr[0]?.id || "";
    buildReportList();
}

Object.assign(window, { isReportMode, curReport, curReportPage, pageSelect, pageAdd, pageDelete, pageMove, setListTab, buildReportList, reportSelect, reportNew, reportRename, reportDelete, reportNameError, reportAddFromDef });
