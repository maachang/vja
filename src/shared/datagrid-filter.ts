// datagridの絞り込み。元データは動かさず、「条件に合う行の、元データの添字の一覧」を返す。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、これらの関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。

// 列ごとの値チェック cols=[{label, vals}]（vals=残す値。空は""）と、全列の簡易検索 quick（部分一致・大文字小文字を区別しない）で絞る。
// labels は簡易検索の対象の列名（定義した列）。両方とも満たす行だけ、元の順で返す
export const buildFilterView = (rows: any[], cols: { label: string; vals: string[] }[], quick: string, labels: string[]): number[] => {
    const keyOf = (row: any, label: string) => {   // 列名と大文字小文字を区別せずにキーを探す
        const l = label.toLowerCase();
        for (const k of Object.keys(row)) if (k.toLowerCase() === l) return k;
        return null;
    };
    const cell = (row: any, label: string) => { const k = keyOf(row, label); const v = k == null ? "" : row[k]; return v == null ? "" : String(v); };
    const sets = (cols || []).map((c) => ({ label: c.label, set: new Set((c.vals || []).map((v) => String(v))) }));
    const q = String(quick || "").toLowerCase();
    const out: number[] = [];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i] || {};
        let ok = true;
        for (const s of sets) if (!s.set.has(cell(row, s.label))) { ok = false; break; }
        if (ok && q !== "") {
            ok = false;
            for (const l of labels || []) if (cell(row, l).toLowerCase().indexOf(q) >= 0) { ok = true; break; }
        }
        if (ok) out.push(i);
    }
    return out;
};

// 絞り込みパネルに並べる値の一覧。values=空でない値（重複なし、五十音・数の順）、hasBlank=空の行があるか
export const distinctValues = (rows: any[], label: string): { values: string[]; hasBlank: boolean } => {
    const l = label.toLowerCase();
    const seen = new Set<string>(); let hasBlank = false;
    for (const row of rows) {
        if (!row) { hasBlank = true; continue; }
        let key: string | null = null;
        for (const k of Object.keys(row)) if (k.toLowerCase() === l) { key = k; break; }
        const v = key == null || row[key] == null ? "" : String(row[key]);
        if (v === "") hasBlank = true; else seen.add(v);
    }
    const values = Array.from(seen);
    // 全部が数なら、数として並べる（localeCompare は符号を見ないので、負の数が逆順になる）。判定は並べ替え（datagrid-sort.ts）と同じ
    const num = (s: string) => Number(s.replace(/,/g, ""));
    if (values.every((s) => /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s.trim().replace(/,/g, "")))) values.sort((a, b) => num(a) - num(b));
    else values.sort((a, b) => a.localeCompare(b, "ja", { numeric: true }));
    return { values, hasBlank };
};
