// datagrid（書き込み可能モード）の値のモデル。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、この関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。
export const createGridModel = (rows: any[]) => {
    const MAX_ROWS = 1048576;                       // Excelと同じ上限
    let baseLen = rows.length;                    // プログラムが渡した行数（編集で足した行と区別する）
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
    // 行の挿入・削除で行の添字がずれる時、変更の印（orig）のキー「行|列」を付け替える。fn は 古い行→新しい行（null なら捨てる）
    const reKey = (fn: (r: number) => number | null) => {
        const next: Record<string, any> = {};
        for (const id of Object.keys(orig)) { const i = id.indexOf("|"); const r = fn(Number(id.slice(0, i))); if (r != null) next[r + id.slice(i)] = orig[id]; }
        for (const id of Object.keys(orig)) delete orig[id];
        Object.assign(orig, next);
    };
    // 行の挿入・削除の本体（Undo/Redo からも使う）。引数の spread は、行数が多いと上限を超えるので使わない
    const doInsert = (at: number, n: number) => {
        const tail = rows.splice(at);
        for (let i = 0; i < n; i++) rows.push({});
        for (const x of tail) rows.push(x);
        reKey((r) => (r >= at ? r + n : r));
    };
    const doDelete = (at: number, n: number) => {
        const removed = rows.splice(at, n); const saved: Record<string, any> = {};
        for (const id of Object.keys(orig)) { const i = id.indexOf("|"); const r = Number(id.slice(0, i)); if (r >= at && r < at + n) saved[id] = orig[id]; }
        reKey((r) => (r >= at + n ? r - n : (r >= at ? null : r)));
        return { removed, saved };
    };
    const undoDelete = (at: number, removed: any[], saved: Record<string, any>) => {
        const tail = rows.splice(at);
        for (const x of removed) rows.push(x);
        for (const x of tail) rows.push(x);
        reKey((r) => (r >= at ? r + removed.length : r));
        Object.assign(orig, saved);
    };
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
        // 行の挿入: at の位置（0〜今の行数。超えたら末尾）へ、空の行を count 行足す（1回の操作＝Undoの1つ）。{type,at,count} を返す（足せなければ null）
        insertRows(at: number, count: number) {
            at = Math.max(0, Math.min(Math.floor(at) || 0, rows.length)); count = Math.floor(count) || 0;
            if (count < 1 || rows.length + count > MAX_ROWS) return null;
            const prevBase = baseLen; doInsert(at, count);
            baseLen = prevBase + count;   // 挿入した空行は、続けて編集しても末尾の空行として削られないよう、元データの行数に数える
            undoStack.push({ kind: "insert", at, count, prevBase, newBase: baseLen }); redoStack = [];
            return { type: "insert", at, count };
        },
        // 行の削除: at から count 行を消す（今の行数を超える分は無視）。{type,at,count} を返す（消す行が無ければ null）。消した行は Undo で元の位置へ戻る
        deleteRows(at: number, count: number) {
            at = Math.floor(at) || 0; if (at < 0) return null;
            const n = Math.min(Math.floor(count) || 0, rows.length - at);
            if (n < 1) return null;
            const prevBase = baseLen; const r = doDelete(at, n);
            baseLen = prevBase - Math.max(0, Math.min(at + n, prevBase) - at);
            undoStack.push({ kind: "delete", at, count: n, removed: r.removed, saved: r.saved, prevBase, newBase: baseLen }); redoStack = [];
            return { type: "delete", at, count: n };
        },
        // 戻す／やり直す: 変わったセルの配列 {row,column,value,oldValue} を返す（履歴が無ければ空配列）。
        // 行の挿入・削除を戻した／やり直した時は、セルの配列は空で、配列の rowOp に {type,at,count} が付く（type は今起きたこと。挿入を戻したら delete、削除を戻したら insert）
        undo() {
            const a = undoStack.pop(); if (!a) return [];
            if (a.kind) {
                const res: any = [];
                if (a.kind === "insert") { doDelete(a.at, a.count); res.rowOp = { type: "delete", at: a.at, count: a.count }; }
                else { undoDelete(a.at, a.removed, a.saved); res.rowOp = { type: "insert", at: a.at, count: a.count }; }
                baseLen = a.prevBase; redoStack.push(a); return res;
            }
            for (let i = a.list.length - 1; i >= 0; i--) write(a.list[i].r, a.list[i].label, a.list[i].oldV);
            rows.length > a.prevLen && rows.splice(a.prevLen); redoStack.push(a);
            return a.list.map((x: any) => ({ row: x.r, column: x.label, value: x.oldV, oldValue: x.newV }));
        },
        redo() {
            const a = redoStack.pop(); if (!a) return [];
            if (a.kind) {
                const res: any = [];
                if (a.kind === "insert") { doInsert(a.at, a.count); res.rowOp = { type: "insert", at: a.at, count: a.count }; }
                else { const r = doDelete(a.at, a.count); a.removed = r.removed; a.saved = r.saved; res.rowOp = { type: "delete", at: a.at, count: a.count }; }
                baseLen = a.newBase; undoStack.push(a); return res;
            }
            for (const x of a.list) write(x.r, x.label, x.newV);
            undoStack.push(a);
            return a.list.map((x: any) => ({ row: x.r, column: x.label, value: x.newV, oldValue: x.oldV }));
        },
        // 変更の印: 元の値と違うセルだけ true（元の値に戻したセルは false）
        isDirty(r: number, label: string) { const id = r + "|" + label.toLowerCase(); return id in orig && String(orig[id]) !== String(getVal(r, label)); },
        // 変更の破棄: 読み込み時の状態へ戻す（履歴も空にする）。CellChangeは出さない。履歴を新しい順に全部戻す（行の挿入・削除も含む）
        discard() {
            while (undoStack.length) this.undo();
            for (const id of Object.keys(orig)) delete orig[id];
            undoStack = []; redoStack = [];
        },
        canUndo: () => undoStack.length > 0, canRedo: () => redoStack.length > 0,
        hasChanges: () => undoStack.some((a) => a.kind) || Object.keys(orig).some((id) => { const i = id.indexOf("|"); return String(orig[id]) !== String(getVal(Number(id.slice(0, i)), id.slice(i + 1))); }),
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
