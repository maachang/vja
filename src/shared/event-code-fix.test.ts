import { describe, expect, test } from "bun:test";
import { fixAsyncForEach, fixGridArrayAccess, fixReportRowNumbers } from "./event-code-fix";

describe("fixAsyncForEach（終わりを待たない forEach を for...of にする）", () => {
    test("添字あり・なし・入れ子・文字列の中のかっこ", () => {
        expect(fixAsyncForEach('rows.forEach(async (row) => {\n  await f("}", row);\n});\ng();')).toBe('for (const row of rows) {\n  await f("}", row);\n}\ng();');
        expect(fixAsyncForEach("a.b.forEach(async (x, i) => { await f(x, i); });")).toBe("for (const [i, x] of a.b.entries()) { await f(x, i); }");
        expect(fixAsyncForEach("a.forEach(async x => {\n  x.c.forEach(async (y) => { await f(y); });\n});")).toBe("for (const x of a) {\n  for (const y of x.c) { await f(y); }\n}");
    });
    test("asyncでない・returnがある・文の途中・文字列の中は変えない", () => {
        for (const c of ["a.forEach((x) => { f(x); });", "a.forEach(async (x) => { if (!x) return; await f(x); });", "const p = a.forEach(async (x) => { await f(x); });", 's = "a.forEach(async (x) => { f(x); });";', "a.forEach(async (x) => { await f(x);"]) expect(fixAsyncForEach(c)).toBe(c);
    });
});

describe("fixReportRowNumbers（明細の行番号に row.id を使う）", () => {
    const B = 'const doc = await vja.report.begin("表A");\n';
    test("一覧の何行目かに直す", () => {
        expect(fixReportRowNumbers(B + 'rows.forEach((row) => { doc.cell("明細", row.id, "name", row.name); });')).toBe(B + 'rows.forEach((row) => { doc.cell("明細", rows.indexOf(row), "name", row.name); });');
        expect(fixReportRowNumbers(B + 'for (var r of list) {\n  doc.row("明細", r.id, { name: r.name });\n}')).toBe(B + 'for (var r of list) {\n  doc.row("明細", list.indexOf(r), { name: r.name });\n}');
    });
    test("添字・どの一覧の行か分からない・別のオブジェクトは変えない", () => {
        for (const c of [B + 'rows.forEach((row, i) => { doc.cell("明細", i, "id", row.id); });', B + 'doc.cell("明細", row.id, "name", 1);', 'rows.forEach((row) => { x.cell("明細", row.id, "a", 1); });']) expect(fixReportRowNumbers(c)).toBe(c);
    });
});

describe("fixGridArrayAccess（表の値に .items 等を付ける）", () => {
    const fix = (c: string) => fixGridArrayAccess(c, ["tbl"]);
    test("変数・直接・?. から取り除く", () => {
        expect(fix('var g = vja.widget.get("tbl");\nvar rows = g.items;\nf(g?.rows.length);')).toBe('var g = vja.widget.get("tbl");\nvar rows = g;\nf(g.length);');
        expect(fix("var rows = vja.widget.get('tbl').data;")).toBe("var rows = vja.widget.get('tbl');");
    });
    test("ほかの部品・ほかの値・文字列・入れ直す変数・同じ名前の引数・代入は変えない", () => {
        for (const c of ['var g = vja.widget.get("edt");\ng.items;', 'const res = await vja.http.get(u);\nres.data;', 'var g = vja.widget.get("tbl");\nf("g.items"); // g.items',
            'let g = vja.widget.get("tbl");\ng = await h();\ng.items;', 'var g = vja.widget.get("tbl");\nx.map((g) => g.items);', 'var g = vja.widget.get("tbl");\na.g.items; g.map((r) => r.data);', 'var g = vja.widget.get("tbl");\ng.items = 1;']) expect(fix(c)).toBe(c);
    });
});
