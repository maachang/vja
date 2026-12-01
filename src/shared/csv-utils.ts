// src/shared/csv-utils.ts
// Bun側（src/bun/bun-utils.ts）・webview側（src/mainview/vja-runtime.js）・
// コンパイル済みアプリのブリッジ層（src/mainview/project-bridge.ts）で
// 共通利用するCSVパース処理。実行環境（Bun/ブラウザ）に依存しない純粋関数のみを置く。

// ── CSV1行パーサ（ダブルクォート対応） ───────────────────
export const parseCsvLine = (line: string): string[] => {
    const result: string[] = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) {
            if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
            else if (c === '"') inQ = false;
            else cur += c;
        } else {
            if (c === '"') inQ = true;
            else if (c === ',') { result.push(cur); cur = ""; }
            else cur += c;
        }
    }
    result.push(cur);
    return result;
};

// ── TSV（タブ区切り）パーサ ───────────────────
// Excelからコピーしたテキスト（タブ区切り・改行区切り）を、行×列の文字列配列に変換する。
// Excelは、セル内にタブ・改行・ダブルクォートを含む場合、そのセルを"..."で囲み、
// 中の"は""にしてコピーする。この形式に対応する（セル内改行は値にそのまま残す）。
// 末尾の空行（Excelのコピーは最後に改行が付く）は捨てる。
export const parseTsv = (text: string): string[][] => {
    const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const rows: string[][] = [];
    let row: string[] = [], cur = "", inQ = false, cellStart = true;
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (inQ) {
            if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; }
            else if (c === '"') inQ = false;
            else cur += c;
        } else if (c === '"' && cellStart) {
            inQ = true; cellStart = false;
        } else if (c === "\t") {
            row.push(cur); cur = ""; cellStart = true;
        } else if (c === "\n") {
            row.push(cur); rows.push(row); row = []; cur = ""; cellStart = true;
        } else {
            cur += c; cellStart = false;
        }
    }
    if (cur !== "" || row.length > 0) { row.push(cur); rows.push(row); }
    return rows;
};
