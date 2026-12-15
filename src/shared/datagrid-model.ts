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
        // 複数セルをまとめて変える（1回の操作＝Undoの1つ）。list=[{r,label,v}]。変わったセルだけを {row,column,value,oldValue} の配列で返す（無ければ空配列）
        setMany(list: any[]) {
            const prevLen = rows.length; const done: any[] = [];
            for (const it of list) {
                if (it.r < 0 || it.r >= MAX_ROWS) continue;
                const oldV = getVal(it.r, it.label); const v = it.v == null ? "" : String(it.v);
                if (String(oldV) === v) continue;
                mark(it.r, it.label, oldV); write(it.r, it.label, v); done.push({ r: it.r, label: it.label, oldV, newV: v });
            }
            if (!done.length) return [];
            trimAdded(); undoStack.push({ list: done, prevLen }); redoStack = [];
            return done.map((a) => ({ row: a.r, column: a.label, value: a.newV, oldValue: a.oldV }));
        },
        // 1セルの変更（setMany の1件版）。変わらなければ null
        set(r: number, label: string, v: any) { const x = this.setMany([{ r, label, v }]); return x.length ? x[0] : null; },
        // 戻す／やり直す: 変わったセルの配列 {row,column,value,oldValue} を返す（履歴が無ければ空配列）
        undo() {
            const a = undoStack.pop(); if (!a) return [];
            for (let i = a.list.length - 1; i >= 0; i--) write(a.list[i].r, a.list[i].label, a.list[i].oldV);
            rows.length > a.prevLen && rows.splice(a.prevLen); redoStack.push(a);
            return a.list.map((x: any) => ({ row: x.r, column: x.label, value: x.oldV, oldValue: x.newV }));
        },
        redo() {
            const a = redoStack.pop(); if (!a) return [];
            for (const x of a.list) write(x.r, x.label, x.newV);
            undoStack.push(a);
            return a.list.map((x: any) => ({ row: x.r, column: x.label, value: x.newV, oldValue: x.oldV }));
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

// タブ区切りのテキスト（Excel・スプレッドシートのコピー）を、文字列の二次元配列にする。引用符で囲まれた値（中のタブ・改行・""）にも対応。末尾の改行1つは無視する
export const parseTsvGrid = (text: string): string[][] => {
    const out: string[][] = []; let row: string[] = [], cur = "", q = false, i = 0; const t = String(text || "");
    const endRow = () => { row.push(cur); out.push(row); row = []; cur = ""; };
    for (; i < t.length; i++) {
        const ch = t[i];
        if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"' && cur === "") q = true;
        else if (ch === "\t") { row.push(cur); cur = ""; }
        else if (ch === "\r") { if (t[i + 1] === "\n") i++; endRow(); }
        else if (ch === "\n") endRow();
        else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); out.push(row); }
    return out;
};
// 文字列の二次元配列を、Excelへ貼れるタブ区切りにする（タブ・改行・引用符を含む値は引用符で囲む）
export const toTsvGrid = (m: any[][]): string => m.map((r) => r.map((v) => { const s = v == null ? "" : String(v); return /[\t\r\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join("\t")).join("\n");
