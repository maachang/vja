// src/shared/report-model.ts
// 帳票（PDF生成）の定義モデルと、ページ割り当て・名前の照合（DOMにもpdf-libにも依存しない純粋な関数）。
// 設計は .claude/notes/report.md の「ページ定義の再設計」を参照。
//
// 【AIメモ】
// - 座標・サイズは全てmm（左上原点）。pt変換は描画側（bun/report-pdf.ts）だけで行う。
// - 帳票は「ページ定義の並び」(pages)。種類は2つ。
//   doc  = 書類ページ（Word形式）。固定の1ページ。部品と表を何個でも置ける。表の行数(rows)は固定で、ページをまたがない。
//   list = 一覧ページ（Excel形式）。書類ページと同じレイアウトで、表は1つだけ。その表のrowsは「1ページの件数」で、
//          データの行数が超えたら、同じレイアウトを次のページとして繰り返す。
// - 表の名前(name)は帳票全体でユニーク。列名は1つの表の中でユニーク。列名は「表示される見出し＝データのキー」の1つだけ
//   （保存時はkeyとtitleに同じ値を入れる。描画はkeyでデータを引く）。差し込みの名称は帳票全体で1つのデータとして扱い、
//   同じ名前を何か所に置いてもよい。差し込みの名称と表の名前が同じでもよい（headとtablesは別の入れ物）。
// - データは head（差し込み）と tables（表名→行の配列）。旧rows・旧layouts(only/first/rest/last)は廃止（normalizeReportDefが旧形式を読み替える）。
// - 文字の見た目は ReportTextStyle（font/size/color/bold/italic/underline/strike）。優先順位は「部品・表の指定 > 帳票全体の既定(def.style) > 組み込みの既定」。
//   色は "#RRGGBB" のみ（checkReportDefが検査）。未指定=黒・装飾なし。表の見出し・本文は headerStyle/bodyStyle で別々に指定する。
//   塗りつぶし(rectのfill・表のheaderFill・表のstripeColor)も同じ形式。stripe は縞を付ける行（odd=1,3,5行目 / even=2,4,6行目）。
// - 用紙サイズ(size)・向き(orient)・既定の文字(style)は、ページごとに持てる（ReportPage）。未指定のページは帳票全体の値(def.page / def.style)を使う。
//   文字の優先順位は「部品・表 > ページ(page.style) > 帳票全体(def.style) > 組み込み」。余白(margin)は帳票全体で1つで、デザイナーの目安の点線だけ（PDFには効かない）。
// - 税の集計は表の tax（ReportTax）で持つ（report-tax.ts。計算・検査）。集計欄は、自動計算した値を差し込み項目で表示する。tax が無い表は従来どおり（headに入れた値を表示するだけ）。

import { parseMarkup, markupFields } from "./report-markup";
import { checkTaxDef, taxFieldNames } from "./report-tax";

export type ReportFontKind = "gothic" | "mincho" | "mono";

// 文字の見た目（部品・表の見出し・表の本文・帳票全体の既定で共通）
export interface ReportTextStyle {
    font?: ReportFontKind;
    size?: number;
    color?: string; // "#RRGGBB"
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
}

export interface ReportColumn {
    key: string;
    title: string;
    w: number;
    align?: "left" | "center" | "right";
    format?: "comma";
}

export interface ReportTable {
    name?: string;
    x: number;
    y: number;
    headerH: number;
    rowH: number;
    rows: number; // 書類ページ=行数(固定)、一覧ページ=1ページの件数
    columns: ReportColumn[];
    grid?: boolean;
    gridColor?: string;         // 罫線の色（未指定=黒）
    headerStyle?: ReportTextStyle; // 見出しの文字
    bodyStyle?: ReportTextStyle;   // 本文（明細）の文字
    headerFill?: string;        // 見出しの背景色（未指定=塗らない）
    stripe?: "odd" | "even";    // 縞を付ける行（odd=1,3,5行目 / even=2,4,6行目。未指定=縞なし）
    stripeColor?: string;       // 縞の色（stripe指定時。未指定=#F0F0F0）
    desc?: string;              // 表の説明（AIへ渡す。report-ai-ctx.ts）
    tax?: ReportTax;            // 税の集計（未指定=集計なし）。明細の行のamount(金額)・tax(税区分名)から、税率別の小計・税額・合計を自動計算する（report-tax.ts）
}

// 税の集計の設定（表ごと）。classes=税区分の一覧（1つ=一律。2つ以上=行のtaxで区分を指定）、mode=外税(amountは税抜)/内税(amountは税込)、
// rounding=税額の端数処理（区分ごとに全体で1回。円の整数）
export interface ReportTax {
    classes: { name: string; rate: number }[];
    mode: "exclusive" | "inclusive";
    rounding: "floor" | "round" | "ceil";
}

export interface ReportItem {
    type: "label" | "textarea" | "field" | "line" | "rect" | "pageno" | "image" | "qrcode"; // textarea=複数行の文章ブロック（固定の文章。折り返し・上詰め）。label=1行用。image=画像（srcの固定画像かkeyの差し込み）。qrcode=QRコード（textの{{差し込み名}}を置き換えて作る）
    x: number;
    y: number;
    w?: number;
    h?: number;
    text?: string;
    key?: string;   // field=差し込み名。image=画像の差し込み名（値は画像管理の名前かdata URL。srcより優先）
    src?: string;   // image: 固定の画像（画像管理に登録した名前）
    flip?: boolean; // line: true=右上から左下へ引く（未指定=左上から右下。w・hは外接枠の幅・高さのまま）
    fit?: "contain" | "cover" | "fill"; // image: 枠への収め方（未指定=contain。cover=枠いっぱいに拡大して余りを切る、fill=縦横を枠に合わせて引き伸ばす）
    font?: ReportFontKind;
    size?: number;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    color?: string; // 文字の色。line/rectでは線の色
    fill?: string;  // rectの塗りつぶし色（未指定=塗らない）。qrcodeでは背景色（未指定=塗らない）
    align?: "left" | "center" | "right";
    overflow?: "clip" | "shrink";
    lines?: number;
    format?: string;
    weight?: number;
    desc?: string;  // field/imageの差し込みの説明（AIへ渡す。report-ai-ctx.ts）
    showOn?: "first" | "last"; // 一覧ページで、この部品を出すページ（first=その一覧の最初のページだけ、last=最後のページだけ。未指定=全ページ）。書類ページは1ページだけなので常に出る
}

export type ReportPageKind = "doc" | "list";

export interface ReportPage {
    id?: string;
    kind: ReportPageKind;
    size?: string | { w: number; h: number }; // 用紙サイズ（未指定=帳票全体 def.page.size）
    orient?: "portrait" | "landscape";        // 向き（未指定=帳票全体 def.page.orient）
    style?: { font?: ReportFontKind; size?: number }; // このページの既定の文字（未指定=帳票全体 def.style）
    items?: ReportItem[];
    tables?: ReportTable[];
}

export interface ReportDef {
    id?: string;
    name: string;
    description?: string; // 帳票の説明（AIへ渡す。report-ai-ctx.ts）
    page?: {
        size?: string | { w: number; h: number };
        orient?: "portrait" | "landscape";
        margin?: { t?: number; r?: number; b?: number; l?: number };
    };
    style?: { font?: ReportFontKind; size?: number }; // 帳票全体の既定の文字（部品・表で未指定の時に使う）
    pageNumber?: ReportCommonPageNo; // 全ページ共通のページ番号（ヘッダ/フッタ。未指定=出さない）
    pages: ReportPage[];
}

// 全ページ共通のページ番号の設定（ツールボックスで置く「ページ番号」部品とは別に、全ページへ自動で出す）
export interface ReportCommonPageNo {
    where: "header" | "footer";
    align: "left" | "center" | "right";
    size: "large" | "medium" | "small";
    format: string; // 表示の種類（PAGENO_FORMATS のどれか。{page}=現在のページ、{pages}=全ページ数）
}
// ページ番号の表示の種類（「何ページ」と「現在ページ/全ページ数」）。部品の書式欄とヘッダ・フッタの設定が共通で使う
export const PAGENO_FORMATS: { value: string; label: string }[] = [
    { value: "{page}", label: "1（現在のページ）" },
    { value: "{page} / {pages}", label: "1 / 3（現在 / 全ページ数）" },
    { value: "{page}ページ", label: "1ページ" },
    { value: "{page} / {pages} ページ", label: "1 / 3 ページ" },
];
// 大・中・小の文字の大きさ(pt)
export const PAGENO_SIZES: Record<ReportCommonPageNo["size"], number> = { large: 12, medium: 10, small: 8 };
const PAGENO_BOX_H = 6;        // ページ番号の枠の高さ(mm)
const PAGENO_MIN_EDGE = 5;     // 端から枠の上端（ヘッダ）/下端（フッタ）までの最小の距離(mm)

// 全ページ共通のページ番号を、そのページの1つの部品（pageno）として返す。設定が無ければnull。
// 位置は上端（ヘッダ）または下端（フッタ）の余白の中。余白の真ん中に枠の中心を置き、余白が小さい時は端から5mm。
// 横は左右の余白を除いた幅（揃えで左・中央・右）。余白は帳票全体の def.page.margin（PDFには効かないが、この位置の基準には使う）
export const commonPageNoItem = (def: ReportDef, p: ReportPage): ReportItem | null => {
    const c = def.pageNumber;
    if (!c) return null;
    const { w: pw, h: ph } = pageDimsMm(def, p);
    const m = def.page?.margin || {};
    const ml = Math.max(0, Number(m.l) || 0), mr = Math.max(0, Number(m.r) || 0);
    const edge = (mm: number) => Math.max(PAGENO_MIN_EDGE, mm / 2 - PAGENO_BOX_H / 2);
    const y = c.where === "header" ? edge(Number(m.t) || 0) : ph - PAGENO_BOX_H - edge(Number(m.b) || 0);
    return { type: "pageno", x: ml, y, w: Math.max(10, pw - ml - mr), h: PAGENO_BOX_H, align: c.align, size: PAGENO_SIZES[c.size], format: c.format };
};

// 出力する1ページ分の計画: pages[pageIndex]を、表の行 from〜to（一覧ページ用。書類ページは0〜0）で描く
export interface PagePlan {
    pageIndex: number;
    from: number; // 一覧ページの表の開始行（0始まり、含む）
    to: number;   // 一覧ページの表の終了行（含まない）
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

// そのページの実際の用紙寸法(mm)。ページの指定が無ければ帳票全体の値
export const pageDimsMm = (def: ReportDef, p: ReportPage): { w: number; h: number } =>
    pageSizeMm({ ...def.page, size: p.size ?? def.page?.size, orient: p.orient ?? def.page?.orient });

// そのページの既定の文字（ページ > 帳票全体。どちらも無ければ undefined。部品・表の指定はこれより優先）
export const pageTextDefault = (def: ReportDef, p: ReportPage): { font?: ReportFontKind; size?: number } => ({
    font: p.style?.font ?? def.style?.font,
    size: p.style?.size ?? def.style?.size,
});

// 旧形式（layouts: only/first/rest/last）の帳票定義を、新形式（pages）へ読み替える。新形式はそのまま返す。
// 旧形式は公開前の試作だけなので、簡単な読み替えにとどめる: only→書類ページ1つ、無ければfirst(→rest→last)→一覧ページ1つ。
// 旧形式の表は名前が無いので「明細」にする。
export const normalizeReportDef = (def: any): ReportDef => {
    if (!def || typeof def !== "object") throw new Error("帳票の定義が不正です");
    if (Array.isArray(def.pages)) return def as ReportDef;
    const L = def.layouts || {};
    const conv = (kind: ReportPageKind, l: any): ReportPage => ({
        kind,
        items: Array.isArray(l?.items) ? l.items : [],
        tables: l?.table ? [{ ...l.table, name: l.table.name || "明細" }] : [],
    });
    const { layouts: _drop, ...rest } = def;
    const pages: ReportPage[] = [];
    if (L.only) pages.push(conv("doc", L.only));
    else {
        const l = L.first || L.rest || L.last;
        if (l) pages.push(conv(l.table ? "list" : "doc", l));
    }
    return { ...rest, pages } as ReportDef;
};

// "#RRGGBB" を [r,g,b](0〜1) にする。不正ならnull
export const parseHexColor = (c: any): [number, number, number] | null => {
    const m = typeof c === "string" ? /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(c) : null;
    return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : null;
};

export const tablesOf = (p: ReportPage): ReportTable[] => (Array.isArray(p.tables) ? p.tables : []);

// 帳票定義の形を検査する（描画前）。表の名前の必須・重複、一覧ページの表が1つ、列名の重複を調べる。
// デザイナーでも入力時に防ぐが、手書きの定義やAIの出力に備えて、描画の前にも確かめる
export const checkReportDef = (def: ReportDef): string[] => {
    const errs: string[] = [];
    if (!Array.isArray(def.pages) || def.pages.length === 0) return ["帳票のページ定義(pages)が1つもありません"];
    const names = new Set<string>();
    const chkColor = (where: string, c: any) => { if (c !== undefined && !parseHexColor(c)) errs.push(`${where}の色「${c}」が不正です（#RRGGBB の形式）`); };
    const chkStyle = (where: string, st: ReportTextStyle | undefined) => { if (st) chkColor(where, st.color); };
    chkStyle("帳票全体の既定", def.style as any);
    if (def.description !== undefined && typeof def.description !== "string") errs.push("帳票の説明(description)は文字列で指定してください");
    // 全ページ共通のページ番号
    if (def.pageNumber !== undefined) {
        const c: any = def.pageNumber;
        if (!c || typeof c !== "object" || !["header", "footer"].includes(c.where)) errs.push("ページ番号（全ページ共通）の場所(where)が不正です（header/footer）");
        else {
            if (!["left", "center", "right"].includes(c.align)) errs.push("ページ番号（全ページ共通）の揃え(align)が不正です（left/center/right）");
            if (!(c.size in PAGENO_SIZES)) errs.push("ページ番号（全ページ共通）の大きさ(size)が不正です（large/medium/small）");
            if (typeof c.format !== "string" || !c.format.includes("{page}")) errs.push("ページ番号（全ページ共通）の表示の種類(format)に{page}が要ります");
        }
    }
    def.pages.forEach((p, pi) => {
        const ts = tablesOf(p);
        (p.items || []).forEach((it, ii) => {
            // テキスト部品の本文の記法（不正な色・フォント・サイズのタグ）
            if (it.type === "textarea") parseMarkup(it.text ?? "").errors.forEach((e) => errs.push(`ページ${pi + 1}の部品${ii + 1}（テキスト）: ${e}`));
            // 画像・QRコード（画像は固定か差し込みのどちらかが必須。QRは本文が必須で、入りきる長さ）
            if (it.type === "image") {
                if (!it.src && !it.key) errs.push(`ページ${pi + 1}の部品${ii + 1}（画像）: 画像（src）か差し込み名（key）の指定が要ります`);
                if (it.fit !== undefined && !["contain", "cover", "fill"].includes(it.fit)) errs.push(`ページ${pi + 1}の部品${ii + 1}（画像）: 収め方(fit)が不正です（contain/cover/fill）`);
            }
            if (it.showOn !== undefined && it.showOn !== "first" && it.showOn !== "last") errs.push(`ページ${pi + 1}の部品${ii + 1}: 表示するページ(showOn)が不正です（first/last）`);
            if (it.desc !== undefined && typeof it.desc !== "string") errs.push(`ページ${pi + 1}の部品${ii + 1}: 説明(desc)は文字列で指定してください`);
            if (it.flip !== undefined && typeof it.flip !== "boolean") errs.push(`ページ${pi + 1}の部品${ii + 1}: 向き(flip)は true/false で指定してください`);
            if (it.type === "qrcode" && !(it.text ?? "").trim()) errs.push(`ページ${pi + 1}の部品${ii + 1}（QRコード）: 内容(text)が空です`);
            chkColor(`ページ${pi + 1}の部品${ii + 1}`, it.color); chkColor(`ページ${pi + 1}の部品${ii + 1}の塗りつぶし`, it.fill); });
        if (p.kind !== "doc" && p.kind !== "list") errs.push(`ページ${pi + 1}の種類(kind)が不正です（doc/list）`);
        if (p.kind === "list" && ts.length !== 1) errs.push(`ページ${pi + 1}は一覧ページなので、表は1つだけ置けます（いまは${ts.length}個）`);
        ts.forEach((t) => {
            if (!t.name) errs.push(`ページ${pi + 1}の表に名前がありません`);
            else if (names.has(t.name)) errs.push(`表の名前「${t.name}」が重複しています（帳票全体でユニークにしてください）`);
            else names.add(t.name);
            const w = `表「${t.name}」`;
            chkColor(w + "の罫線", t.gridColor); chkColor(w + "の見出しの背景", t.headerFill); chkColor(w + "の縞", t.stripeColor);
            chkStyle(w + "の見出しの文字", t.headerStyle); chkStyle(w + "の本文の文字", t.bodyStyle);
            if (t.stripe !== undefined && t.stripe !== "odd" && t.stripe !== "even") errs.push(`${w}の縞(stripe)が不正です（odd/even）`);
            if (t.desc !== undefined && typeof t.desc !== "string") errs.push(`${w}の説明(desc)は文字列で指定してください`);
            if (t.tax !== undefined) errs.push(...checkTaxDef(t));
            const cn = new Set<string>();
            (t.columns || []).forEach((c) => {
                if (cn.has(c.key)) errs.push(`表「${t.name}」の列名「${c.key}」が重複しています`);
                cn.add(c.key);
            });
        });
    });
    return errs;
};

// 帳票が持つ名前の一覧（vja.report.begin が取得する）。limit は、書類ページの表=行数(固定)、一覧ページの表=-1(上限なし)
export interface ReportSchema {
    fields: string[];   // 差し込みの名称（自動計算される名前は含まない）
    computed?: string[]; // 税の集計で自動計算される差し込み名（headに渡すとエラー。帳票に置くことはできる）
    tables: { name: string; columns: string[]; limit: number; kind: ReportPageKind }[]; // 税の集計がある表のcolumnsには、表示しない行のキー tax も入る
}
export const buildReportSchema = (def: ReportDef): ReportSchema => {
    const fields: string[] = [];
    const tables: ReportSchema["tables"] = [];
    const computed: string[] = [];
    for (const p of def.pages || []) {
        for (const it of p.items || []) {
            if (it.type === "field" && it.key && !fields.includes(it.key)) fields.push(it.key);
            // テキスト部品の本文の {{差し込み名}} も、差し込みの名称として数える（同じ名前は1つのデータ）
            if (it.type === "textarea") for (const f of markupFields(it.text ?? "")) if (!fields.includes(f)) fields.push(f);
            // 画像の差し込み名、QRコードの本文の {{差し込み名}} も差し込みの名称に数える
            if (it.type === "image" && it.key && !fields.includes(it.key)) fields.push(it.key);
            if (it.type === "qrcode") for (const f of plainFields(it.text ?? "")) if (!fields.includes(f)) fields.push(f);
        }
        for (const t of tablesOf(p)) {
            if (!t.name) continue;
            const cols = (t.columns || []).map((c) => c.key);
            if (t.tax) { computed.push(...taxFieldNames(t)); if (!cols.includes("tax")) cols.push("tax"); }
            tables.push({ name: t.name, columns: cols, limit: p.kind === "list" ? -1 : Math.max(0, Math.floor(Number(t.rows) || 0)), kind: p.kind });
        }
    }
    return { fields: fields.filter((f) => !computed.includes(f)), computed, tables };
};

// データ（head・tables）を、定義の名前一覧と照合する。誤りは全部まとめて返す（正しい名前の一覧を添える）
export const checkReportData = (schema: ReportSchema, head: Record<string, any> | undefined, tables: Record<string, any> | undefined): string[] => {
    const errs: string[] = [];
    for (const k of Object.keys(head || {})) {
        if ((schema.computed || []).includes(k)) { errs.push(`差し込み「${k}」は税の集計で自動計算されるため、渡せません`); continue; }
        if (!schema.fields.includes(k)) errs.push(`差し込み「${k}」はありません（ある名前: ${schema.fields.join(", ") || "なし"}）`);
    }
    for (const [tn, rows] of Object.entries(tables || {})) {
        const t = schema.tables.find((x) => x.name === tn);
        if (!t) { errs.push(`表「${tn}」はありません（ある表: ${schema.tables.map((x) => x.name).join(", ") || "なし"}）`); continue; }
        if (!Array.isArray(rows)) { errs.push(`表「${tn}」の行は配列で指定してください`); continue; }
        if (t.limit >= 0 && rows.length > t.limit) errs.push(`表「${tn}」は${t.limit}行までです（${rows.length}行渡されました）`);
        rows.forEach((r, ri) => {
            if (!r || typeof r !== "object") { errs.push(`表「${tn}」の${ri}行目がオブジェクトではありません`); return; }
            for (const k of Object.keys(r)) {
                if (!t.columns.includes(k)) errs.push(`表「${tn}」に列「${k}」はありません（ある列: ${t.columns.join(", ")}）`);
            }
        });
    }
    return Array.from(new Set(errs));
};

// ページ割り当て。書類ページ=1ページ、一覧ページ=ceil(行数/1ページの件数)ページ（行が0でも1ページ）。
// rowCountOf は、一覧ページの表のデータの行数を返す
// 出力計画の i 番目のページが、同じページ定義から出るページの最初・最後か（部品の showOn 用）
export const pageRole = (plan: PagePlan[], i: number): { first: boolean; last: boolean } => ({
    first: i === 0 || plan[i - 1].pageIndex !== plan[i].pageIndex,
    last: i === plan.length - 1 || plan[i + 1].pageIndex !== plan[i].pageIndex,
});

export const planPages = (pages: ReportPage[], rowCountOf: (t: ReportTable) => number): PagePlan[] => {
    if (!Array.isArray(pages) || pages.length === 0) throw new Error("帳票のページ定義(pages)が1つもありません");
    const out: PagePlan[] = [];
    pages.forEach((p, pageIndex) => {
        if (p.kind !== "list") { out.push({ pageIndex, from: 0, to: 0 }); return; }
        const t = tablesOf(p)[0];
        if (!t) { out.push({ pageIndex, from: 0, to: 0 }); return; }
        const cap = Math.max(0, Math.floor(Number(t.rows) || 0));
        if (cap <= 0) throw new Error(`一覧ページ${pageIndex + 1}の表の1ページの件数(rows)が0です`);
        const n = Math.max(0, Math.floor(rowCountOf(t)));
        const count = Math.max(1, Math.ceil(n / cap));
        for (let k = 0; k < count; k++) out.push({ pageIndex, from: Math.min(k * cap, n), to: Math.min((k + 1) * cap, n) });
    });
    return out;
};

// 書式なしの文字列の中の {{差し込み名}}（QRコードの内容用。記法は解析しない。重複なし、出てくる順）
export const plainFields = (text: string): string[] => {
    const out: string[] = [];
    for (const m of text.matchAll(/\{\{([^{}]*?)\}\}/g)) { const n = m[1].trim(); if (n && !out.includes(n)) out.push(n); }
    return out;
};
// {{差し込み名}}をデータの値に置き換える（無い名前は空）
// 差し込みの値の改行は空白にする（値で行が増えない。2026-12-11。複数行はテキスト部品の本文に書く改行で作る）
export const oneLineValue = (s: string): string => s.replace(/\r\n|\r|\n/g, " ");

export const fillPlain = (text: string, head: Record<string, any>): string =>
    text.replace(/\{\{([^{}]*?)\}\}/g, (all, n) => (n.trim() ? oneLineValue(formatValue(head?.[n.trim()])) : all));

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
