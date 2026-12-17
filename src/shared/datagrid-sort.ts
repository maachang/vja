// datagridの並べ替え。元データは動かさず、「表示する順の、元データの添字の一覧」を返す。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、この関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。
// keys = [{label, dir}]（dir: 1=昇順 / -1=降順。先頭が第1キー）。空は昇順・降順どちらでも常に最後。同じ値は元の順（安定）。
// 列の型は列ごとに1回だけ決める（全部が数なら数・全部が日付なら日付・それ以外は文字列。日本語は五十音の順）。
// base（省略可）= 並べる対象の添字の一覧（絞り込み後の行だけを並べる時に渡す。省略は全行）
export const buildSortView = (rows: any[], keys: { label: string; dir: number }[], base?: number[]): number[] => {
    const idx: number[] = [];
    if (base) for (const b of base) idx.push(b); else for (let i = 0; i < rows.length; i++) idx.push(i);
    if (!keys || !keys.length) return idx;
    const keyOf = (row: any, label: string) => {   // 列名と大文字小文字を区別せずにキーを探す
        const l = label.toLowerCase();
        for (const k of Object.keys(row)) if (k.toLowerCase() === l) return k;
        return null;
    };
    const NUM = /^[+-]?(\d+\.?\d*|\.\d+)$/;
    const DATE = /^\d{4}[-\/]\d{1,2}[-\/]\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?$/;
    const cols = keys.map((k) => {
        const raw: string[] = [];
        const isNo = k.label.toLowerCase() === "no";
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i] || {};
            const key = keyOf(row, k.label);
            // No列でデータに値が無い時は、自動採番（元の順）なので、元の位置を使う
            const v = key == null ? (isNo ? String(i + 1) : "") : row[key];
            raw.push(v == null ? "" : String(v).trim());
        }
        const filled = idx.map((i) => raw[i]).filter((s) => s !== "");
        let kind = "str";
        if (filled.length && filled.every((s) => NUM.test(s.replace(/,/g, "")))) kind = "num";
        else if (filled.length && filled.every((s) => DATE.test(s) && !isNaN(Date.parse(s.replace(/\//g, "-").replace(" ", "T"))))) kind = "date";
        const val: any[] = raw.map((s) => s === "" ? null : kind === "num" ? Number(s.replace(/,/g, "")) : kind === "date" ? Date.parse(s.replace(/\//g, "-").replace(" ", "T")) : s);
        return { val, kind, dir: k.dir >= 0 ? 1 : -1 };
    });
    idx.sort((a, b) => {
        for (const c of cols) {
            const x = c.val[a], y = c.val[b];
            if (x == null && y == null) continue;
            if (x == null) return 1;      // 空は常に最後
            if (y == null) return -1;
            let d = 0;
            if (c.kind === "str") d = String(x).localeCompare(String(y), "ja", { numeric: true });
            else d = x < y ? -1 : x > y ? 1 : 0;
            if (d) return d * c.dir;
        }
        return a - b;                      // 安定（元の順）
    });
    return idx;
};
