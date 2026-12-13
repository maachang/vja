// src/shared/report-tax.ts
// 帳票の「税の集計」（表ごと）の計算と検査（DOMにもpdf-libにも依存しない純粋な関数）。設計は .claude/notes/report.md の「税の集計」を参照。
//
// 【AIメモ】
// - 明細の各行は固定名のキーを使う: amount=金額（円の整数。数値か「1,200」形式の文字列）、tax=税区分の名前（表のtax.classesの区分名）。
//   外税(exclusive)はamountが税抜、内税(inclusive)はamountが税込。
// - 区分が1つ=一律: 行にtaxがあるとエラー（不要なため）。区分が2つ以上: 行にtaxが無い・一覧にない区分名はエラー（黙って既定の税率で計算する事故を防ぐ）。
// - 税額の端数処理は「区分ごとに、データ全体で1回」（インボイス制度の規則）。ページごとには計算しない。
// - 計算は整数だけで行う（税率は1/1000単位の整数にして、浮動小数の誤差を避ける）。負の金額（値引き・返品）は、絶対値で端数処理して符号を戻す（切り捨ては0方向）。
// - 自動計算の名前は「表名_sum_notax / _sum_tax / _sum_all」と、区分別の「表名_sum_notax_区分名 / 表名_sum_tax_区分名」。
//   帳票を呼ぶ側がこれらをheadに渡すとエラー（自動計算と食い違うため）。ここは名前と計算だけで、head・tablesへの結び付けは report-model.ts / report-pdf.ts 側。
// - import は型だけ（report-model.ts が checkTaxDef を値で読むため、循環させない）。

import type { ReportTable } from "./report-model";

export const TAX_AMOUNT_KEY = "amount";
export const TAX_CLASS_KEY = "tax";
export const TAX_ROUNDINGS = ["floor", "round", "ceil"] as const;
export const TAX_MODES = ["exclusive", "inclusive"] as const;

// 表の定義の検査（設定の誤り）。表にamountの列が要る
export const checkTaxDef = (t: ReportTable): string[] => {
    const errs: string[] = [];
    const tx: any = t.tax;
    const w = `表「${t.name}」の税の集計`;
    if (!tx || typeof tx !== "object") return [`${w}の設定が不正です`];
    if (!Array.isArray(tx.classes) || tx.classes.length === 0) errs.push(`${w}: 税区分(classes)が1つもありません`);
    else {
        const seen = new Set<string>();
        tx.classes.forEach((c: any, i: number) => {
            const n = c && typeof c.name === "string" ? c.name : "";
            if (!n || /[\s{}]/.test(n)) errs.push(`${w}: 税区分${i + 1}の名前が不正です（空・空白・{ }は使えません）`);
            else if (seen.has(n)) errs.push(`${w}: 税区分の名前「${n}」が重複しています`);
            else seen.add(n);
            if (!c || typeof c.rate !== "number" || !Number.isFinite(c.rate) || c.rate < 0 || c.rate > 100) errs.push(`${w}: 税区分「${n}」の税率は0〜100の数値で指定してください`);
        });
    }
    if (!(TAX_MODES as readonly string[]).includes(tx.mode)) errs.push(`${w}: 外税/内税(mode)が不正です（exclusive/inclusive）`);
    if (!(TAX_ROUNDINGS as readonly string[]).includes(tx.rounding)) errs.push(`${w}: 端数処理(rounding)が不正です（floor/round/ceil）`);
    if (!(t.columns || []).some((c) => c.key === TAX_AMOUNT_KEY)) errs.push(`${w}: 表に列「${TAX_AMOUNT_KEY}」（金額）が要ります`);
    return errs;
};

// 自動計算される差し込み名の一覧（デザイナーの候補・headの重複検査用）。税の集計がない表は空
export const taxFieldNames = (t: ReportTable): string[] => {
    if (!t.tax || !t.name || !Array.isArray(t.tax.classes)) return [];
    const p = t.name + "_sum_";
    const out = [p + "notax", p + "tax", p + "all"];
    for (const c of t.tax.classes) out.push(p + "notax_" + c.name, p + "tax_" + c.name);
    // ページごとの値（頁計=そのページの分の合計、累計=そのページまでの合計）。先頭3つの順序は変えない（report-ai-layout.tsが使う）
    out.push(t.name + "_page_sum", t.name + "_page_cum");
    return out;
};

// 金額の値を整数の円にする（数値、または「1,200」形式の文字列）。不正ならnull
const toYen = (v: any): number | null => {
    if (typeof v === "number") return Number.isInteger(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "") {
        const n = Number(v.replace(/,/g, ""));
        return Number.isInteger(n) ? n : null;
    }
    return null;
};

// データの検査（表のtax設定に対する行の誤り）。誤りは全部まとめて返す
export const checkTaxData = (t: ReportTable, rows: any[] | undefined): string[] => {
    const errs: string[] = [];
    if (!t.tax || !Array.isArray(rows)) return errs;
    const names = t.tax.classes.map((c) => c.name);
    const one = names.length === 1;
    rows.forEach((r, ri) => {
        if (!r || typeof r !== "object") return; // 行の形の誤りは checkReportData が報告する
        const w = `表「${t.name}」の${ri}行目`;
        if (toYen(r[TAX_AMOUNT_KEY]) === null) errs.push(`${w}: ${TAX_AMOUNT_KEY}（金額）は整数の円で指定してください（いまは ${JSON.stringify(r[TAX_AMOUNT_KEY])}）`);
        const has = r[TAX_CLASS_KEY] !== undefined && r[TAX_CLASS_KEY] !== null;
        if (one) { if (has) errs.push(`${w}: 税区分が1つ（一律）の表なので、${TAX_CLASS_KEY}（税区分）は指定できません`); }
        else if (!has) errs.push(`${w}: ${TAX_CLASS_KEY}（税区分）が必要です（使える区分: ${names.join(", ")}）`);
        else if (!names.includes(String(r[TAX_CLASS_KEY]))) errs.push(`${w}: 税区分「${r[TAX_CLASS_KEY]}」はありません（使える区分: ${names.join(", ")}）`);
    });
    return errs;
};

// 分子/分母の端数処理（整数どうし。負は絶対値で処理して符号を戻す）
const roundDiv = (num: number, den: number, mode: "floor" | "round" | "ceil"): number => {
    const sign = num < 0 ? -1 : 1, n = Math.abs(num);
    let q = Math.floor(n / den), rem = n - q * den;
    while (rem < 0) { q--; rem += den; }
    while (rem >= den) { q++; rem -= den; }
    const up = mode === "ceil" ? rem > 0 : mode === "round" ? rem * 2 >= den : false;
    return sign * (q + (up ? 1 : 0));
};

// 税の集計を計算する。検査済みの行を渡すこと（不正な行はエラーで知らせる）。返す値は、taxFieldNames の名前→整数の円
export const calcTaxSummary = (t: ReportTable, rows: any[] | undefined): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!t.tax || !t.name) return out;
    const errs = checkTaxData(t, rows);
    if (errs.length) throw new Error(errs.join("\n"));
    const { classes, mode, rounding } = t.tax;
    const sum: Record<string, number> = {};
    for (const c of classes) sum[c.name] = 0;
    (rows || []).forEach((r) => { const k = classes.length === 1 ? classes[0].name : String(r[TAX_CLASS_KEY]); sum[k] += toYen(r[TAX_AMOUNT_KEY]) as number; });
    const p = t.name + "_sum_";
    let tn = 0, tt = 0;
    for (const c of classes) {
        const r1000 = Math.round(c.rate * 1000); // 税率を1/1000%単位の整数に（8→8000）
        const base = sum[c.name];
        // 外税: 税額=税抜×税率。内税: 税額=税込×税率÷(100+税率)
        const tax = mode === "exclusive" ? roundDiv(base * r1000, 100000, rounding) : roundDiv(base * r1000, 100000 + r1000, rounding);
        const notax = mode === "exclusive" ? base : base - tax;
        out[p + "notax_" + c.name] = notax; out[p + "tax_" + c.name] = tax;
        tn += notax; tt += tax;
    }
    out[p + "notax"] = tn; out[p + "tax"] = tt; out[p + "all"] = tn + tt;
    return out;
};

// ページごとの合計（頁計・累計）。rows は表の全行（検査済み）、from〜to はそのページの行（to は含まない）。
// 端数処理や税額は出さない（税は「区分ごとにデータ全体で1回」のため、ページごとに出すと合計とずれる）。値はamountの単純合計
export const calcTaxPage = (t: ReportTable, rows: any[] | undefined, from: number, to: number): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!t.tax || !t.name) return out;
    let sum = 0, cum = 0;
    (rows || []).forEach((r, i) => {
        if (i >= to) return;
        const v = r && typeof r === "object" ? (toYen(r[TAX_AMOUNT_KEY]) as number) : 0;
        cum += v;
        if (i >= from) sum += v;
    });
    out[t.name + "_page_sum"] = sum; out[t.name + "_page_cum"] = cum;
    return out;
};
