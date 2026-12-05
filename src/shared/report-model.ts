// src/shared/report-model.ts
// 帳票（PDF生成）の定義モデルと、ページ割り当て（DOMにもpdf-libにも依存しない純粋な関数）。
// 設計は .claude/notes/report.md を参照（段階1）。
//
// 【AIメモ】
// - 座標・サイズは全てmm（左上原点）。pt変換は描画側（bun/report-pdf.ts）だけで行う。
// - ページの種類は only(1ページで終わる) / first(1ページ目) / rest(途中) / last(最終ページ)。
//   省略時の代わり: rest無し→first、last無し→rest、only無し→last(あれば)、無ければfirst。
// - 明細の行数はレイアウト（ページの種類）ごとに持つ（例: first=5行、rest=15行）。
// - 集計・税は段階1では持たない（層2）。集計欄は、headに入れた値を差し込み項目で表示するだけ。

export type PageKind = "only" | "first" | "rest" | "last";

export interface ReportColumn {
    key: string;
    title: string;
    w: number;
    align?: "left" | "center" | "right";
    format?: "comma";
}

export interface ReportTable {
    x: number;
    y: number;
    headerH: number;
    rowH: number;
    rows: number;
    columns: ReportColumn[];
    grid?: boolean;
}

export interface ReportItem {
    type: "label" | "field" | "line" | "rect" | "pageno";
    x: number;
    y: number;
    w?: number;
    h?: number;
    text?: string;
    key?: string;
    font?: "gothic" | "mincho" | "mono";
    size?: number;
    bold?: boolean;
    align?: "left" | "center" | "right";
    overflow?: "clip" | "shrink";
    lines?: number;
    format?: string;
    weight?: number;
}

export interface ReportLayout {
    items?: ReportItem[];
    table?: ReportTable;
}

export interface ReportDef {
    id?: string;
    name: string;
    page?: {
        size?: string | { w: number; h: number };
        orient?: "portrait" | "landscape";
        margin?: { t?: number; r?: number; b?: number; l?: number };
    };
    layouts: Partial<Record<PageKind, ReportLayout>>;
}

export interface PagePlan {
    kind: PageKind;
    from: number; // 明細の開始行（0始まり、含む）
    to: number;   // 明細の終了行（含まない）
}

// 用紙サイズ（mm、縦向きの幅×高さ）
const PAGE_SIZES: Record<string, [number, number]> = {
    A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [257, 364], B5: [182, 257], LETTER: [215.9, 279.4],
};

// 用紙サイズと向きから、実際のページ幅・高さ(mm)を返す
export const pageSizeMm = (page: ReportDef["page"]): { w: number; h: number } => {
    const size = page?.size ?? "A4";
    let w: number, h: number;
    if (typeof size === "object" && size) {
        w = Number(size.w); h = Number(size.h);
    } else {
        const s = PAGE_SIZES[String(size).toUpperCase()];
        if (!s) throw new Error(`未対応の用紙サイズです: ${size}（${Object.keys(PAGE_SIZES).join("/")}、または{w,h}のmm指定）`);
        [w, h] = s;
    }
    if (!(w > 0) || !(h > 0)) throw new Error("用紙サイズが不正です");
    return page?.orient === "landscape" ? { w: Math.max(w, h), h: Math.min(w, h) } : { w: Math.min(w, h), h: Math.max(w, h) };
};

// ページの種類に対応するレイアウトを、省略時の代わりを含めて返す
export const resolveLayout = (layouts: ReportDef["layouts"], kind: PageKind): ReportLayout => {
    const L = layouts || {};
    const first = L.first;
    const rest = L.rest || first;
    const last = L.last || rest;
    const only = L.only || L.last || first;
    const picked = kind === "only" ? only : kind === "first" ? first : kind === "rest" ? rest : last;
    // firstが無くrest/last/onlyだけがある定義も許す（その場合、firstの代わりは最初に見つかるもの）
    return picked || L.only || L.last || L.rest || {};
};

const capacity = (l: ReportLayout): number => Math.max(0, Math.floor(Number(l.table?.rows) || 0));

// 明細の行数から、各ページの種類と担当する行の範囲を決める
export const planPages = (layouts: ReportDef["layouts"], rowCount: number): PagePlan[] => {
    const L = layouts || {};
    if (!L.only && !L.first && !L.rest && !L.last) throw new Error("帳票のレイアウト（only/first/rest/last）が1つもありません");
    const n = Math.max(0, Math.floor(rowCount));
    const hasLast = !!L.last;
    const capOnly = capacity(resolveLayout(L, "only"));
    // 1ページで終わる
    if (n <= capOnly) return [{ kind: "only", from: 0, to: n }];

    const capFirst = capacity(resolveLayout(L, "first"));
    const capRest = capacity(resolveLayout(L, "rest"));
    const capLast = capacity(resolveLayout(L, "last"));
    const pages: PagePlan[] = [];
    let pos = 0;
    // 1ページ目
    const t1 = Math.min(capFirst, n);
    pages.push({ kind: "first", from: 0, to: t1 });
    pos = t1;
    if (hasLast) {
        // 残りが最終ページに入り切るまで、途中のページを重ねる（最終ページは行0でもよい＝集計欄だけのページ）
        while (n - pos > capLast) {
            if (capRest <= 0) throw new Error("明細の行数が足りません（途中のページ(rest)の明細行数が0です）");
            const t = Math.min(capRest, n - pos);
            pages.push({ kind: "rest", from: pos, to: pos + t });
            pos += t;
        }
        pages.push({ kind: "last", from: pos, to: n });
    } else {
        // 最終ページの指定が無い: 残りがある限り途中のページを重ねる
        while (pos < n) {
            if (capRest <= 0) throw new Error("明細の行数が足りません（途中のページ(rest)の明細行数が0です）");
            const t = Math.min(capRest, n - pos);
            pages.push({ kind: "rest", from: pos, to: pos + t });
            pos += t;
        }
    }
    return pages;
};

// 桁区切り("comma")等の書式を適用する。書式が無い・数値でない値はそのまま文字列にする
export const formatValue = (v: any, format?: string): string => {
    if (v === null || v === undefined) return "";
    if (format === "comma") {
        const num = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
        if (Number.isFinite(num) && String(v).trim() !== "") {
            return num.toLocaleString("en-US", { maximumFractionDigits: 20 });
        }
    }
    return String(v);
};
