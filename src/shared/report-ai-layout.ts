// src/shared/report-ai-layout.ts
// 帳票のAI生成: 帳票YAMLドラフト（AIの出力。英語キー）→ 下書き → 帳票定義ReportDef（座標は規則でコードが決める）。
// DOMにも pdf-lib にも依存しない純粋な関数（bun test 可）。設計は .claudeWork/report-ai-design.md（確定後は .claude/notes/report.md）。
//
// 【AIメモ】
// - AIは「何を載せるか」だけ出す。座標・列幅はここで決める（7Bは座標が苦手）。完成度は追わず、最終的に人が整形する前提。
// - 帳票名（reportName）は引数で受け取る。vja.report.pdf(名前)で呼ぶため英数字等に限られ、AIの日本語の帳票名（draft.name）はそのまま使えない。
//   名前は画面側（ダイアログ）で人が決める。日本語の帳票名は説明（description）へ入れる。連番名は目的を表さないので使わない。
// - footer_fields の値は「短い説明」でも「固定の文」でも書かれ方が同じで区別できない。固定の文を note へ移す救済はしない（誤判定で別の項目を消す恐れ）。
// - 税: tax=yes の時は標準10%・外税・切り捨ての1区分だけ作る（税区分・率・端数処理は人が設定）。amount列が無ければ足す（デザイナーと同じ形）。
//   小計・消費税・合計は、税の集計の自動計算の名前（表名_sum_notax/_tax/_all）の差し込みとしてフッタに置く。
// - パーサは空値（`- 請求先: `）、`footer_fields: []`、`note: ""` を許容する（7Bの実出力にある）。

import { pageDimsMm, type ReportDef, type ReportItem, type ReportTable, type ReportColumn } from "./report-model";
import { taxFieldNames } from "./report-tax";

export interface ReportDraftField { name: string; desc: string }
export interface ReportDraft {
    description: string;
    name: string;            // AIが出した日本語の帳票名（参考表示・説明用。帳票の名前そのものには使わない）
    size: string;            // A4 / A5 / B5
    orient: "portrait" | "landscape";
    header: ReportDraftField[];
    table: null | { name: string; columns: string[]; tax: boolean };
    footer: ReportDraftField[];
    note: string;
}

const unquote = (s: string): string => {
    const t = s.trim();
    return t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'")) ? t.slice(1, -1).trim() : t;
};

// 「[a, b, c]」→ 配列
const flowList = (s: string): string[] => {
    const t = s.trim().replace(/^\[/, "").replace(/\]$/, "");
    return t.split(/[,、]/).map(unquote).filter((x) => x !== "");
};

// 日本語キー（画面に出す形。vja-report-ai.js の convertReportEngKeysToJp の逆）を英語キーへ戻す。英語キーのYAMLはそのまま通る。
// 項目名（「- 客先: …」の行）は字下げ+「-」で始まるので、キーとは混ざらない
const JP_TOP_KEYS: [string, string][] = [
    ["帳票名", "name"], ["説明", "description"], ["用紙", "paper"], ["ヘッダ項目", "header_fields"],
    ["フッタ項目", "footer_fields"], ["表", "table"], ["文章", "note"],
];
const JP_TABLE_KEYS: [string, string][] = [["名前", "name"], ["列", "columns"], ["税", "tax"]];
const jpKeysToEn = (text: string): string => {
    let r = text;
    for (const [jp, en] of JP_TOP_KEYS) r = r.replace(new RegExp("^" + jp + "[ \\t]*:", "gm"), en + ":");
    for (const [jp, en] of JP_TABLE_KEYS) r = r.replace(new RegExp("^([ \\t]+)" + jp + "[ \\t]*:", "gm"), "$1" + en + ":");
    return r;
};

// YAMLドラフト（英語キーでも日本語キーでも可。コードフェンスなし）を下書きへ。足りない所は既定値（A4縦・表なし）
export const parseReportDraft = (yamlText: string): ReportDraft => {
    yamlText = jpKeysToEn(yamlText);
    const d: ReportDraft = { description: "", name: "", size: "A4", orient: "portrait", header: [], table: null, footer: [], note: "" };
    const lines = yamlText.replace(/\r/g, "").split("\n");
    let sec = "";
    let hasTable = false;
    const tbl = { name: "", columns: [] as string[], tax: false };
    let sub = ""; // table内の現在のキー（columnsのブロック形式用）
    for (const ln of lines) {
        if (!ln.trim() || /^\s*#/.test(ln)) continue;
        const top = /^([a-z_]+)\s*:(.*)$/.exec(ln);
        if (top) {
            sec = top[1]; sub = "";
            const v = unquote(top[2]);
            if (sec === "description") d.description = v;
            else if (sec === "name") d.name = v;
            else if (sec === "note") d.note = v;
            else if (sec === "paper") {
                const sz = /\b(A4|A5|B5)\b/i.exec(v); if (sz) d.size = sz[1].toUpperCase();
                if (/landscape/i.test(v)) d.orient = "landscape";
            } else if (sec === "table") hasTable = true;
            continue;
        }
        if (sec === "header_fields" || sec === "footer_fields") {
            const m = /^\s*-\s*([^:]*?)\s*:(.*)$/.exec(ln) || /^\s*-\s*(.+?)\s*$/.exec(ln);
            if (!m) continue;
            const name = unquote(m[1]);
            if (!name) continue;
            (sec === "header_fields" ? d.header : d.footer).push({ name, desc: unquote(m[2] || "") });
        } else if (sec === "table") {
            const m = /^\s+([a-z_]+)\s*:(.*)$/.exec(ln);
            if (m) {
                sub = m[1]; const v = m[2];
                if (sub === "name") tbl.name = unquote(v);
                else if (sub === "tax") tbl.tax = /^\s*(yes|true|あり)/i.test(v);
                else if (sub === "columns") tbl.columns.push(...flowList(v));
            } else if (sub === "columns") {
                const b = /^\s*-\s*(.+?)\s*$/.exec(ln);
                if (b) tbl.columns.push(unquote(b[1]));
            }
        }
    }
    if (hasTable) d.table = tbl;
    return d;
};

// 帳票名の初期値（定番の帳票だけ。AIには出させない）。該当なしは空文字（人が入力する）
const REPORT_NAME_DEFAULTS: [string, string][] = [
    ["請求書", "invoice"], ["納品書", "delivery_note"], ["見積書", "quotation"], ["領収書", "receipt"], ["注文書", "order"],
];
// 文面（ユーザーが書いた依頼文。AIの返す帳票名は書き換わることがあるので使わない）の中で、最初に出てくる定番の帳票名から初期値を作る
export const suggestReportName = (text: string): string => {
    let best = -1, name = "";
    for (const [k, v] of REPORT_NAME_DEFAULTS) {
        const i = text.indexOf(k);
        if (i >= 0 && (best < 0 || i < best)) { best = i; name = v; }
    }
    return name;
};

const MARGIN = 10;
const TITLE_H = 10;
const HEAD_Y = 26;
const ROW_MM = 8;
const LABEL_W = 28;
const FOOT_VAL_W = 40;
const TABLE_ROW_H = 8;
const TABLE_HEAD_H = 8;
const NOTE_H = 24;

// 数量・金額系の列（末尾の1文字、またはamount）は右寄せ＋桁区切り
const isNumericColumn = (c: string): boolean => c === "amount" || /[数量額価料]$/.test(c);

// 差し込み名として使えない文字（{ }）を除き、空・重複を捨てる
const cleanFields = (src: ReportDraftField[]): ReportDraftField[] => {
    const seen = new Set<string>(); const out: ReportDraftField[] = [];
    for (const f of src) {
        const name = f.name.replace(/[{}]/g, "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name); out.push({ name, desc: f.desc });
    }
    return out;
};

// 下書き → 帳票定義。reportName は人が決めた帳票名（呼び出し側が検査済みのもの）
export const layoutReportDraft = (draft: ReportDraft, reportName: string): ReportDef => {
    const def: ReportDef = {
        name: reportName,
        description: draft.name && !draft.description.includes(draft.name) ? draft.name + "。" + draft.description : draft.description,
        page: { size: draft.size, orient: draft.orient, margin: { t: MARGIN, r: MARGIN, b: MARGIN, l: MARGIN } },
        pages: [],
    };
    const dims = pageDimsMm(def, { kind: "doc" });
    const W = dims.w, H = dims.h, cw = W - MARGIN * 2;

    const items: ReportItem[] = [];
    // 表題
    if (draft.name) items.push({ type: "label", text: draft.name, x: MARGIN, y: MARGIN, w: cw, h: TITLE_H, size: 18, bold: true, align: "center" });

    // ヘッダ項目: ラベル＋差し込みの組を2列で縦に並べる
    const header = cleanFields(draft.header);
    const colW = cw / 2;
    header.forEach((f, i) => {
        const x = MARGIN + (i % 2) * colW, y = HEAD_Y + Math.floor(i / 2) * ROW_MM;
        items.push({ type: "label", text: f.name, x, y, w: LABEL_W, h: ROW_MM - 1 });
        items.push({ type: "field", key: f.name, x: x + LABEL_W, y, w: colW - LABEL_W - 2, h: ROW_MM - 1, ...(f.desc ? { desc: f.desc } : {}) });
    });
    const afterHeader = HEAD_Y + Math.ceil(header.length / 2) * ROW_MM + (header.length ? 4 : 0);

    // 表
    let table: ReportTable | null = null;
    if (draft.table) {
        const seen = new Set<string>(); let cols = draft.table.columns.map((c) => c.trim()).filter((c) => c && !seen.has(c) && (seen.add(c), true));
        if (!cols.length) cols = ["品名", "数量", "単価", "金額"];
        // 税あり: 列名が「金額」の列は、キーだけamountにして見出しは「金額」のまま（同じ意味の列が2つ並ぶのを防ぐ）。無ければamountを末尾に足す
        const taxKey = (c: string): string => (draft.table!.tax && c === "金額" && !cols.includes("amount") ? "amount" : c);
        if (draft.table.tax && !cols.includes("amount") && !cols.includes("金額")) cols.push("amount");
        const colDefs: ReportColumn[] = cols.map((c) => ({
            key: taxKey(c), title: c, w: cw / cols.length,
            ...(isNumericColumn(c) ? { align: "right" as const, format: "comma" as const } : {}),
        }));
        table = { name: draft.table.name.trim() || "明細", x: MARGIN, y: afterHeader, headerH: TABLE_HEAD_H, rowH: TABLE_ROW_H, rows: 1, columns: colDefs, grid: true };
        if (draft.table.tax) table.tax = { classes: [{ name: "標準", rate: 10 }], mode: "exclusive", rounding: "floor" };
    }

    // フッタ項目（税の集計の自動計算の名前を先頭に）
    // 税の集計の3つ（小計・消費税・合計）は桁区切りにする（表の中の金額列と揃える）
    const foot: { label: string; key: string; desc?: string; comma?: boolean }[] = [];
    if (table?.tax) {
        const [notax, tax, all] = taxFieldNames(table);
        foot.push({ label: "小計", key: notax, comma: true }, { label: "消費税", key: tax, comma: true }, { label: "合計", key: all, comma: true });
    }
    const taken = new Set(foot.map((f) => f.key));
    for (const f of cleanFields(draft.footer)) if (!taken.has(f.name)) foot.push({ label: f.name, key: f.name, desc: f.desc || undefined });
    const note = draft.note.trim();
    const footH = Math.max(foot.length * ROW_MM, note ? NOTE_H : 0);

    // 表の行数: 一覧ページは、用紙の下の余白とフッタの手前までに入るだけ。表が無ければ書類ページ
    let footY: number;
    if (table) {
        const avail = H - MARGIN - afterHeader - TABLE_HEAD_H - (footH ? footH + 4 : 0);
        table.rows = Math.max(1, Math.floor(avail / TABLE_ROW_H));
        footY = afterHeader + TABLE_HEAD_H + table.rows * TABLE_ROW_H + 4;
    } else {
        footY = afterHeader;
    }
    // フッタは右寄せ。一覧ページでは最後のページだけに出す
    const showOn = table ? ({ showOn: "last" as const }) : {};
    const pairW = LABEL_W + FOOT_VAL_W;
    foot.forEach((f, i) => {
        const y = footY + i * ROW_MM;
        items.push({ type: "label", text: f.label, x: W - MARGIN - pairW, y, w: LABEL_W, h: ROW_MM - 1, align: "right", ...showOn });
        items.push({ type: "field", key: f.key, x: W - MARGIN - FOOT_VAL_W, y, w: FOOT_VAL_W, h: ROW_MM - 1, align: "right", ...(f.comma ? { format: "comma" } : {}), ...(f.desc ? { desc: f.desc } : {}), ...showOn });
    });
    if (note) items.push({ type: "textarea", text: note, x: MARGIN, y: footY, w: foot.length ? cw - pairW - 4 : cw, h: NOTE_H, ...showOn });

    def.pages.push({ kind: table ? "list" : "doc", items, tables: table ? [table] : [] });
    return def;
};
