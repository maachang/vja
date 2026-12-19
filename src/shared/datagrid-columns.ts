// datagridの列定義の解析と、セルの表示の書式。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、各関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。
// 列定義の1行: ラベル:幅:表示名:揃え:書式（幅は%。表示名・揃え・書式は省略可。古い定義＝3項目までもそのまま動く）
//   揃え = 左 / 中 / 右（省略は左）。書式 = Excelの表示形式のうち 0 / 0.00 / #,##0 / #,##0.00 / 0% / 0.0% など（数値だけ。日付は対象外）
export const parseColumnDefs = (text: string) => {
    return String(text || "").split(/[\n;]/).filter((s) => s.trim()).map((c) => {
        const p = c.trim().split(":");
        const a = (p[3] || "").trim();
        return {
            label: p[0] || "",
            width: parseInt(p[1]) || 20,
            displayName: p[2] || "",
            align: a === "右" ? "right" : a === "中" ? "center" : a === "左" ? "left" : "",
            format: (p[4] || "").trim(),
        };
    });
};
// 値を書式で整えた表示用の文字列にする。値は変えない（表示だけ）。数でない値・空・知らない書式は、そのまま返す。
// 「0%」は値を100倍して%を付ける（Excelと同じ）。桁区切りの有無は「,」、小数の桁数は「.」の後の0の数
export const formatCellValue = (value: any, format: string): string => {
    const s = value == null ? "" : String(value);
    const m = /^(#,##)?0(?:\.(0+))?(%?)$/.exec(String(format || "").trim());
    if (!m) return s;
    const t = s.trim().replace(/,/g, "");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return s;
    const pct = m[3] === "%";
    const digits = m[2] ? m[2].length : 0;
    const n = Number(t) * (pct ? 100 : 1);
    return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: !!m[1] }) + (pct ? "%" : "");
};
