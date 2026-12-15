// datagrid（書き込み可能モード）の値のモデル。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、この関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。
export const createGridModel = (rows: any[]) => {
    const MAX_ROWS = 1048576;                       // Excelと同じ上限
    const baseLen = rows.length;                    // プログラムが渡した行数（編集で足した行と区別する）
    const orig: Record<string, any> = {};           // 変更前の値（最初の変更の直前）。「r|列」→値。変更の印と破棄に使う
    let undoStack: any[] = [], redoStack: any[] = [];
    const keyOf = (row: any, label: string) => {   // 列名と大文字小文字を区別せずにキーを探す
        const l = label.toLowerCase();
        for (const k of Object.keys(row)) if (k.toLowerCase() === l) return k;
        return null;
    };
    const getVal = (r: number, label: string) => {
        const row = rows[r]; if (!row) return "";
        const k = keyOf(row, label); const v = k == null ? "" : row[k];
        return v == null ? "" : v;
    };
    const isEmptyRow = (row: any) => Object.keys(row).every((k) => row[k] == null || row[k] === "");
    const trimAdded = () => { while (rows.length > baseLen && isEmptyRow(rows[rows.length - 1])) rows.pop(); };
    const write = (r: number, label: string, v: any) => {
        while (rows.length <= r) rows.push({});
        const row = rows[r]; const k = keyOf(row, label) ?? label; row[k] = v;
    };
    const mark = (r: number, label: string, before: any) => { const id = r + "|" + label.toLowerCase(); if (!(id in orig)) orig[id] = before; };
    return {
        MAX_ROWS,
        get: getVal,
        // セルの値を変える。変わらなければ null、変われば {row, column, value, oldValue}（履歴へ積む）
        set(r: number, label: string, v: any) {
            if (r < 0 || r >= MAX_ROWS) return null;
            const oldV = getVal(r, label); v = v == null ? "" : String(v);
            if (String(oldV) === v) return null;
            const prevLen = rows.length; mark(r, label, oldV); write(r, label, v); trimAdded();
            undoStack.push({ r, label, oldV, newV: v, prevLen }); redoStack = [];
            return { row: r, column: label, value: v, oldValue: oldV };
        },
        undo() {
            const a = undoStack.pop(); if (!a) return null;
            write(a.r, a.label, a.oldV); rows.length > a.prevLen && rows.splice(a.prevLen); redoStack.push(a);
            return { row: a.r, column: a.label, value: a.oldV, oldValue: a.newV };
        },
        redo() {
            const a = redoStack.pop(); if (!a) return null;
            write(a.r, a.label, a.newV); undoStack.push(a);
            return { row: a.r, column: a.label, value: a.newV, oldValue: a.oldV };
        },
        // 変更の印: 元の値と違うセルだけ true（元の値に戻したセルは false）
        isDirty(r: number, label: string) { const id = r + "|" + label.toLowerCase(); return id in orig && String(orig[id]) !== String(getVal(r, label)); },
        // 変更の破棄: 読み込み時の状態へ戻す（履歴も空にする）。CellChangeは出さない
        discard() {
            for (const id of Object.keys(orig)) { const i = id.indexOf("|"); write(Number(id.slice(0, i)), id.slice(i + 1), orig[id]); }
            rows.length > baseLen && rows.splice(baseLen);
            for (const id of Object.keys(orig)) delete orig[id];
            undoStack = []; redoStack = [];
        },
        canUndo: () => undoStack.length > 0, canRedo: () => redoStack.length > 0,
        hasChanges: () => Object.keys(orig).some((id) => { const i = id.indexOf("|"); return String(orig[id]) !== String(getVal(Number(id.slice(0, i)), id.slice(i + 1))); }),
        // 表示する行数: 使った行数＋画面1つぶん（下までスクロールするたびに extra を増やす。上限は MAX_ROWS）
        extent: (viewRows: number, extra: number) => Math.min(MAX_ROWS, rows.length + viewRows + extra),
    };
};
