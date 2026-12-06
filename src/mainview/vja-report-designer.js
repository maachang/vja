/* ═══════════════════════════════════════════════════════════════
   vja-report-designer.js — 帳票デザイナー（段階2-1: 画面一覧パネルの「帳票」タブ）
   ─────────────────────────────────────────────────────────────
   設計は .claude/notes/report.md を参照。フォームデザイナーとは別物として新規に作る
   （フォーム側のコードには触らない）。
   【依存】vja-defs.js（getProjectData）, vja-modal.js（pushUndo）, vja-save.js
   【提供するもの】isReportMode / curReport / setListTab / buildReportList / reportNew / reportRename / reportDelete / reportSelect

   【AIメモ】
   - 帳票は getProjectData().reports（配列）に入る。Undo/開く(applyProjectData)で配列ごと
     差し替わるため、配列を変数に持ち回らず、毎回 getProjectData().reports を読む。
   - 選択中の帳票は番号でなく id で持つ（UI状態。プロジェクトデータには入れない）。
   - pushUndo() は「変更の前」の状態を積む。変更の直前に呼ぶ。
   - 名前は vja.report.pdf(名前) で呼ぶため、画面名と同じ規則（英数字・_・-・.）にする。
   - webviewの素の<script>はsrc/shared/*.tsをimportできないため、新規定義の形はここで作る
     （形は src/shared/report-model.ts の ReportDef に合わせる）。
═══════════════════════════════════════════════════════════════ */

let _listTab = "form"; // 画面一覧パネルのタブ: "form" | "report"
let _curReportId = ""; // 選択中の帳票id

const _REPORT_NAME_RE = /^[a-zA-Z0-9_\-\.]+$/;

function _reports() {
    return getProjectData().reports || (getProjectData().reports = []);
}

// 新規の帳票定義（A4縦・1ページ完結のレイアウト1つ・中身は空）
function _makeReportData(name) {
    return {
        id: "r" + Date.now() + Math.random().toString(36).slice(2, 6),
        name,
        page: { size: "A4", orient: "portrait", margin: { t: 10, r: 10, b: 10, l: 10 } },
        layouts: { only: { items: [] } },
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
    list.innerHTML = (html || render("fl-tpl-empty", { msg: "帳票がありません（＋で追加）" }))
        + render("fl-tpl-note", { msg: "表・線・枠・ページ番号は次の段階で作ります" });
    rptRender(); // 帳票モード中なら、キャンバスとプロパティも描き直す（Undo・開くでも呼ばれる）
}

// 帳票モードか（vja-report-canvas.jsが使う）
function isReportMode() {
    return _listTab === "report";
}

// 選択中の帳票の定義（無ければnull）
function curReport() {
    return _reports().find((r) => r.id === _curReportId) || null;
}

function reportSelect(id) {
    _curReportId = id;
    buildReportList();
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

Object.assign(window, { isReportMode, curReport, setListTab, buildReportList, reportSelect, reportNew, reportRename, reportDelete });
