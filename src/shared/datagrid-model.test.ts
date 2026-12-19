import { test, expect, describe } from "bun:test";
import { createGridModel, parseTsvGrid, toTsvGrid } from "./datagrid-model";
const ok = (c: boolean, m: string) => test(m, () => { expect(c).toBe(true); });
const rows: any[] = [{ ID: "1", Name: "a", Qty: "5" }, { ID: "2", Name: "b", Qty: "7" }];
const m = createGridModel(rows);
ok(m.get(0, "name") === "a", "列名は大文字小文字を区別せず値が取れる");
const r1 = m.set(0, "NAME", "x"); ok(r1?.oldValue === "a" && r1.value === "x" && rows[0].Name === "x", "編集で元の行・元のキーへ書き戻る");
ok(m.set(0, "Name", "x") === null, "同じ値は変更なし（履歴に積まない）");
ok(m.isDirty(0, "Name") && !m.isDirty(1, "Name"), "変更したセルだけ印");
m.set(0, "Name", "a"); ok(!m.isDirty(0, "Name") && !m.hasChanges(), "元の値に戻すと印が消える");
m.set(5, "Name", "new"); ok(rows.length === 6 && rows[5].Name === "new", "使った範囲より後ろへ打つと行が増える（6行）");
m.set(5, "Name", ""); ok(rows.length === 2, "足した行が空になると末尾の空行が消える（2行）");
m.set(5, "Name", "z"); const u = m.undo(); ok(u[0]?.value === "" && rows.length === 2, "Undoで足した行ごと戻る");
ok(m.redo()[0]?.value === "z" && rows.length === 6 && m.canUndo() && !m.canRedo(), "Redoでやり直し");
m.set(1, "Qty", "9"); m.undo(); m.set(1, "Qty", "8"); ok(!m.canRedo(), "新しい編集でRedoの履歴は消える");
m.discard(); ok(rows.length === 2 && rows[0].Name === "a" && rows[1].Qty === "7" && !m.hasChanges() && !m.canUndo(), "変更の破棄で読み込み時へ戻る（履歴も空）");
const rows2: any[] = [{ A: "1" }, {}]; const m2 = createGridModel(rows2); m2.set(1, "A", "q"); m2.set(1, "A", ""); ok(rows2.length === 2, "プログラムが渡した空行は、編集で消さない");
ok(m.extent(10, 0) === 12 && m.extent(10, 10) === 22 && m.extent(10, 1e9) === m.MAX_ROWS, "表示行数＝使った行＋画面ぶん（上限104万行）");
ok(m.set(m.MAX_ROWS, "A", "x") === null, "上限の行より後ろは受け付けない");
// 段階③: まとめて変える・TSVの読み書き
{
    const r3: any[] = [{ ID: "1", A: "x", B: "y" }, { ID: "2", A: "p", B: "q" }];
    const m3 = createGridModel(r3);
    const r = m3.setMany([{ r: 0, label: "A", v: "1" }, { r: 0, label: "B", v: "2" }, { r: 1, label: "A", v: "p" }, { r: 3, label: "A", v: "n" }]);
    ok(r.length === 3 && r3.length === 4 && r3[3].A === "n", "まとめて変える（変わらない1件は除く／行も増える）");
    const u3 = m3.undo(); ok(u3.length === 3 && r3.length === 2 && r3[0].A === "x" && r3[0].B === "y", "Undo 1回で、まとめて戻る（行も戻る）");
    const rd = m3.redo(); ok(rd.length === 3 && r3.length === 4 && r3[0].B === "2", "Redo 1回で、まとめてやり直す");
    ok(m3.setMany([{ r: 0, label: "A", v: "1" }]).length === 0 && m3.undo().length === 3, "変わらない操作は履歴に積まない");
}
ok(JSON.stringify(parseTsvGrid("a\tb\nc\td\n")) === '[["a","b"],["c","d"]]', "TSV: 2行2列（末尾の改行は無視）");
ok(JSON.stringify(parseTsvGrid("a\r\nb")) === '[["a"],["b"]]', "TSV: CRLF");
ok(JSON.stringify(parseTsvGrid('"x\ty"\t"he said ""hi"""\n"l1\nl2"')) === '[["x\\ty","he said \\"hi\\""],["l1\\nl2"]]', "TSV: 引用符（中のタブ・改行・\"\"）");
ok(JSON.stringify(parseTsvGrid("a\t\tb")) === '[["a","","b"]]' && JSON.stringify(parseTsvGrid("")) === "[]", "TSV: 空のセル／空の文字列");
ok(toTsvGrid([["a", "b"], ["c\td", 'q"r', "l1\nl2"]]) === 'a\tb\n"c\td"\t"q""r"\t"l1\nl2"', "TSVへ書き出し（引用符で囲む）");
ok(JSON.stringify(parseTsvGrid(toTsvGrid([["a\tb", 'x"y', "m\nn", ""]]))) === JSON.stringify([["a\tb", 'x"y', "m\nn", ""]]), "書き出して読み戻すと同じ");

describe("行の挿入・削除（段階⑦-a）", () => {
    const mk = () => [{ a: "1" }, { a: "2" }, { a: "3" }, { a: "4" }];
    const col = (rows: any[]) => rows.map((r) => r.a ?? "").join(",");
    test("insertRows: 途中・末尾（超えたら末尾）・複数行", () => {
        const rows = mk(); const m = createGridModel(rows);
        expect(m.insertRows(1, 2)).toEqual({ type: "insert", at: 1, count: 2 });
        expect(col(rows)).toBe("1,,,2,3,4");
        expect(m.insertRows(99, 1)).toEqual({ type: "insert", at: 6, count: 1 });
        expect(col(rows)).toBe("1,,,2,3,4,");
        expect(m.insertRows(0, 0)).toBeNull();
    });
    test("deleteRows: 範囲・超えた分は無視・消す行が無ければ null", () => {
        const rows = mk(); const m = createGridModel(rows);
        expect(m.deleteRows(1, 2)).toEqual({ type: "delete", at: 1, count: 2 });
        expect(col(rows)).toBe("1,4");
        expect(m.deleteRows(1, 9)).toEqual({ type: "delete", at: 1, count: 1 });
        expect(m.deleteRows(5, 1)).toBeNull();
        expect(m.deleteRows(-1, 1)).toBeNull();
        expect(col(rows)).toBe("1");
    });
    test("Undo/Redo: 挿入も削除も元へ戻り、同じ行の実体が戻る。rowOp が付く", () => {
        const rows = mk(); const r1 = rows[1]; const m = createGridModel(rows);
        m.deleteRows(1, 2);
        let u: any = m.undo();
        expect(u.length).toBe(0); expect(u.rowOp).toEqual({ type: "insert", at: 1, count: 2 });
        expect(col(rows)).toBe("1,2,3,4"); expect(rows[1]).toBe(r1);
        u = m.redo(); expect(u.rowOp).toEqual({ type: "delete", at: 1, count: 2 }); expect(col(rows)).toBe("1,4");
        m.undo();
        m.insertRows(2, 1); expect(col(rows)).toBe("1,2,,3,4");
        u = m.undo(); expect(u.rowOp).toEqual({ type: "delete", at: 2, count: 1 }); expect(col(rows)).toBe("1,2,3,4");
        m.redo(); expect(col(rows)).toBe("1,2,,3,4");
    });
    test("変更の印: 行の挿入・削除で添字が付いてくる。消した行の印は Undo で戻る", () => {
        const rows = mk(); const m = createGridModel(rows);
        m.set(2, "a", "X");
        expect(m.isDirty(2, "a")).toBe(true);
        m.insertRows(0, 2);
        expect(m.isDirty(2, "a")).toBe(false); expect(m.isDirty(4, "a")).toBe(true);
        m.deleteRows(0, 1);
        expect(m.isDirty(3, "a")).toBe(true);
        m.deleteRows(3, 1);
        expect(m.isDirty(3, "a")).toBe(false);
        m.undo();
        expect(m.isDirty(3, "a")).toBe(true);
        m.undo(); m.undo();
        expect(m.isDirty(2, "a")).toBe(true); expect(m.isDirty(4, "a")).toBe(false);
    });
    test("構造の変更だけでも hasChanges は true。戻せば false", () => {
        const m = createGridModel(mk());
        expect(m.hasChanges()).toBe(false);
        m.insertRows(1, 1); expect(m.hasChanges()).toBe(true);
        m.undo(); expect(m.hasChanges()).toBe(false);
    });
    test("末尾に足した空行は、続けて編集しても消えない（編集で足した行とは別）", () => {
        const rows = mk(); const m = createGridModel(rows);
        m.insertRows(4, 2);
        m.set(0, "a", "Z"); m.set(0, "a", "1");
        expect(rows.length).toBe(6);
    });
    test("discard: 編集・挿入・削除を混ぜても、読み込み時の中身へ戻る。履歴は空", () => {
        const rows = mk(); const before = JSON.stringify(rows); const m = createGridModel(rows);
        m.set(1, "a", "Q"); m.insertRows(1, 2); m.set(5, "a", "W"); m.deleteRows(0, 2); m.set(9, "a", "far");
        m.discard();
        expect(JSON.stringify(rows)).toBe(before);
        expect(m.canUndo()).toBe(false); expect(m.canRedo()).toBe(false); expect(m.hasChanges()).toBe(false);
    });
    test("新しい操作で Redo が消える。編集のあとの Undo は編集だけ戻す", () => {
        const rows = mk(); const m = createGridModel(rows);
        m.insertRows(1, 1); m.set(1, "a", "N");
        m.undo(); expect(col(rows)).toBe("1,,2,3,4"); expect(m.canRedo()).toBe(true);
        m.deleteRows(0, 1); expect(m.canRedo()).toBe(false);
    });
});
