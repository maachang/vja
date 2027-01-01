// 帳票の定義を、AI（イベントのJS生成）へ渡す文面にする（DBテーブルの tablesCtx と同じ位置づけ。DOM非依存の純粋関数）。
// 渡す内容: 帳票名と説明、差し込みの名前と説明、表と列（名前・見出し）。税の集計がある表は、amount/tax の意味と、自動計算される名前（渡さない）を添える。
// 税の集計が無い表には「合計は帳票が計算する」とは書かない（その場合の合計は、AIが自分で計算して渡すため）。
// 【AIメモ】説明が無い項目は、「 // 説明」を付けずに名前だけ出す。差し込みの説明は、field/imageの部品の desc から取る
// （テキスト部品の{{差し込み名}}・QRの本文の差し込みには説明の入れ場所が無い）。
import { buildReportSchema } from "./report-model";
import type { ReportDef, ReportTable } from "./report-model";
import { taxFieldNames, TAX_AMOUNT_KEY, TAX_CLASS_KEY } from "./report-tax";

const withDesc = (s: string, d?: string) => (d && d.trim() ? `${s} // ${d.trim().replace(/\s*\n\s*/g, " ")}` : s);

// forSteps=手順（YAML）を作る時の文面。列を「- 」の箇条書きにすると、7Bが手順と取り違え、「ノートの注文で見積書を作って」の
// 手順の欄へそのまま写して、取得もPDFの作成も無い手順になることがあるので、列は1行に並べ、手順に要らない行数の上限は出さない（2027-01-02）
const tableCtx = (t: ReportTable, limit: number, forSteps: boolean): string[] => {
    const lines: string[] = [];
    const lim = limit >= 0 ? `${limit}行まで` : "行数の上限なし";
    if (!forSteps) lines.push(withDesc(`    表 ${t.name}（${lim}）`, t.desc) + ":");
    const cols: string[] = [];
    const keys = (t.columns || []).map((c) => c.key);
    const classes = t.tax?.classes || [];
    const useTaxKey = !!t.tax && classes.length >= 2;
    if (useTaxKey && !keys.includes(TAX_CLASS_KEY)) keys.push(TAX_CLASS_KEY);
    for (const k of keys) {
        const col = (t.columns || []).find((c) => c.key === k);
        const label = col && col.title && col.title !== k ? `（${col.title}）` : "";
        let hint = "";
        if (t.tax && k === TAX_AMOUNT_KEY) hint = `（金額。整数の円。${t.tax.mode === "inclusive" ? "税込" : "税抜"}）`;
        else if (t.tax && k === TAX_CLASS_KEY) hint = `（税区分名: ${classes.map((c) => c.name).join(", ")}）`;
        cols.push(`${k}${label}${hint}`);
    }
    if (forSteps) lines.push(withDesc(`    帳票の表「${t.name}」に入れる列: ${cols.join(", ")}`, t.desc));
    else lines.push(...cols.map((c) => `      - ${c}`));
    if (t.tax) {
        lines.push(`      ※この表は、合計と税を帳票が自動計算する（金額と税区分の行を渡すだけ。合計・税は計算しない）`);
        lines.push(`      ※自動計算される名前（渡さない）: ${taxFieldNames(t).join(", ")}`);
        lines.push(`      ※${t.name}_page_sum=そのページの金額の合計、${t.name}_page_cum=そのページまでの累計（これも渡さない）`);
    }
    return lines;
};

// defs=文面にする帳票（利用する帳票だけを渡す）。0件なら空文字
export const buildReportsCtxText = (defs: ReportDef[], forSteps = false): string => {
    const out: string[] = [];
    for (const def of defs) {
        const schema = buildReportSchema(def);
        const descOf = new Map<string, string>();
        for (const p of def.pages || []) for (const it of p.items || []) if ((it.type === "field" || it.type === "image") && it.key && it.desc) descOf.set(it.key, it.desc);
        out.push(withDesc(`  ${def.name}`, def.description) + ":");
        out.push("    差し込み項目の名前（そのまま使う。「差し込み.」「表.」などは付けない）:");
        if (schema.fields.length === 0) out.push("      （なし）");
        for (const f of schema.fields) out.push("      - " + withDesc(f, descOf.get(f)));
        for (const p of def.pages || []) {
            for (const t of p.tables || []) {
                if (!t.name) continue;
                const sc = schema.tables.find((x) => x.name === t.name);
                out.push(...tableCtx(t, sc ? sc.limit : -1, forSteps));
            }
        }
    }
    return out.join("\n");
};
