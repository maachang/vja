import { describe, expect, test } from "bun:test";
import { fixAsyncForEach, fixBoundaryCompare, fixBoundaryWords, fixExtraSqlParams, fixFixedConditionInput, fixGridArrayAccess, fixLodashGroupBy, fixReportRowNumbers, fixRowNoOfNewReport, fixSkippedReportRows, fixUnionCondition } from "./event-code-fix";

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

describe("fixFixedConditionInput（固定の条件なのに入力欄を読む）", () => {
    const y = 'アクション:\n  - "test_items テーブルから、category が「A」のレコードを取得する"\n';
    const g = 'var c = vja.widget.get("edtCategory");\nif (!c) {\n    await vja.app.showDialog("分類が指定されていません。");\n    return;\n}\nvar rows = await vja.db.query("SELECT * FROM test_items WHERE category = ?", [c]);';
    test("YAMLが固定の値を決めていれば、その値にして、空の判定を外す", () => {
        expect(fixFixedConditionInput(g, "分類がAの商品が無ければ終わる", y)).toBe('var c = "A";\nvar rows = await vja.db.query("SELECT * FROM test_items WHERE category = ?", [c]);');
    });
    test("YAMLが入力欄を指す・条件が2つ・別の列・入力を使う依頼は変えない", () => {
        expect(fixFixedConditionInput(g, "分類がAの商品", y.replace("「A」", "<分類の入力欄>"))).toBe(g);
        expect(fixFixedConditionInput(g, "分類の入力欄がAなら印刷", y)).toBe(g);
        for (const k of [g.replace("category = ?", "category = ? AND name = ?"), g.replace("category = ?", "name = ?")]) expect(fixFixedConditionInput(k, "分類がAの商品", y)).toBe(k);
    });
    const c = 'var c = vja.widget.get("edtCategory");\nif (c === "B") {\n  var p = [c];\n  await vja.db.query(sql, p);\n}';
    test("依頼文の固定の値に置き換える", () => {
        expect(fixFixedConditionInput(c, "分類がBの商品を印刷したい")).toBe(c.replace('vja.widget.get("edtCategory")', '"B"'));
    });
    test("SQLの値が変数でなく同じ文字の時も置き換える。別の文字・入力を使う依頼は変えない", () => {
        const k = 'const c = vja.widget.get("edtName");\nif (!c || c !== "お茶") {\n  f();\n} else {\n  const p = ["お茶"];\n  await vja.db.query(sql, p);\n}';
        expect(fixFixedConditionInput(k, "お茶の注文がなければ終わる")).toBe(k.replace('vja.widget.get("edtName")', '"お茶"'));
        expect(fixFixedConditionInput(k.replace('["お茶"]', '["ペン"]'), "お茶の注文がなければ終わる")).toBe(k.replace('["お茶"]', '["ペン"]'));
        expect(fixFixedConditionInput(k, "名前の入力欄がお茶なら印刷")).toBe(k);
    });
    test("入力を使う依頼・依頼文に無い値・値で分けるだけの処理・複数の値は変えない", () => {
        for (const r of ["選択した分類がBなら印刷したい", "分類がAの商品を印刷したい", ""]) expect(fixFixedConditionInput(c, r)).toBe(c);
        const d = 'var c = vja.widget.get("x");\nif (c === "A") f(1); else if (c === "B") f(2);\nawait vja.db.query(sql, [c]);';
        const e = 'var c = vja.widget.get("x");\nif (c === "B") f(1);\nawait vja.db.query(sql, []);';
        for (const k of [d, e]) expect(fixFixedConditionInput(k, "分類がAかBの商品")).toBe(k);
    });
});

describe("fixBoundaryCompare（「200以上」を > 200 と書く）", () => {
    const Q = (op: string, p = "[200]") => `var sql = "SELECT * FROM orders WHERE price ${op} ?";\nvar params = ${p};\nvar rows = await vja.db.query(sql, params);`;
    test("SQLの ? に渡す値（変数・直接・数字の変数・文字の数字・複数）", () => {
        expect(fixBoundaryCompare(Q(">"), "単価が200以上の注文")).toBe(Q(">="));
        expect(fixBoundaryCompare(Q("<="), "単価が200円未満の注文")).toBe(Q("<"));
        expect(fixBoundaryCompare(Q("<"), "単価が２００円以下の注文")).toBe(Q("<="));
        for (const t of ["単価が200より大きい", "単価が200円を超える", "数量が200個より多い", "price が「200」より大きい"]) expect(fixBoundaryCompare(Q(">="), t)).toBe(Q(">"));
        expect(fixBoundaryCompare('const rows = await vja.db.query("SELECT * FROM a WHERE c = ? AND p > ? AND p <= ?", [c, 1000, "3000"]);', "1,000円以上3000円未満")).toBe('const rows = await vja.db.query("SELECT * FROM a WHERE c = ? AND p >= ? AND p < ?", [c, 1000, "3000"]);');
        expect(fixBoundaryCompare('const min = 200;\nawait vja.db.query("SELECT * FROM a WHERE p > ?", [min]);', "200以上")).toBe('const min = 200;\nawait vja.db.query("SELECT * FROM a WHERE p >= ?", [min]);');
    });
    test("BETWEEN は両端を含むので、含まない端がある時だけ書き直す", () => {
        const B = (w: string, p = "[c, 100, 200]") => `const rows = await vja.db.query("SELECT * FROM a WHERE c = ? AND ${w} ORDER BY id", ${p});`;
        expect(fixBoundaryCompare(B("price BETWEEN ? AND ?"), "100円より高く200円以下")).toBe(B("price > ? AND price <= ?"));
        expect(fixBoundaryCompare(B("price BETWEEN ? AND ?"), "100円以上200円未満")).toBe(B("price >= ? AND price < ?"));
        expect(fixBoundaryCompare(B("a.price between 100 and 200", "[c]"), "100円を超え200円未満")).toBe(B("a.price > 100 AND a.price < 200", "[c]"));
        for (const [c, t] of [[B("price BETWEEN ? AND ?"), "100円以上200円以下"], [B("price BETWEEN ? AND ?", "[c, lo, hi]"), "100円より高く"], [B("price NOT BETWEEN ? AND ?"), "100円より高く200円以下"], [B("NOT price BETWEEN ? AND ?"), "100円より高く200円以下"]]) expect(fixBoundaryCompare(c, t)).toBe(c);
    });
    test("SQLに直接書いた値と、JSの比較", () => {
        expect(fixBoundaryCompare('await vja.db.query("SELECT * FROM a WHERE p > 200");', "200以上")).toBe('await vja.db.query("SELECT * FROM a WHERE p >= 200");');
        expect(fixBoundaryCompare("const a = rows.filter((x) => x.price > 200);\nif (Number(r.price) <= 200) f();", "200以上")).toBe("const a = rows.filter((x) => x.price >= 200);\nif (Number(r.price) < 200) f();");
    });
    test("正しいもの・依頼と手順が食い違うもの・件数・文字列の中・値が決まらないものは変えない", () => {
        expect(fixBoundaryCompare(Q(">="), "200以上")).toBe(Q(">="));
        expect(fixBoundaryCompare(Q(">"), "200より大きい\n- price が「200」以上のレコードを取得する")).toBe(Q(">"));
        for (const [c, t] of [[Q(">"), "200の注文"], [Q(">"), "300以上"], [Q(">", "[v]"), "200以上"], [Q(">", "[200, 1]"), "200以上"], ["if (rows.length > 1) f();", "1以上"], ["if (n > 1) f();", "1件以上あれば"], ["if (n > 1) f();", "1万円以上"],
            ['s = "<b>200</b>";', "200以上"], ["for (let i = 0; i <= 200; i++) f(i);", "200以上"], ["const f = (x) => 200;", "200以上"], ["let n = 200;\nn += 1;\nawait vja.db.query(\"SELECT * FROM a WHERE p > ?\", [n]);", "200以上"]]) expect(fixBoundaryCompare(c, t)).toBe(c);
    });
});

describe("fixBoundaryWords（依頼文の「超える」を、手順が「以上」と書く）", () => {
    const S = (cond: string) => `  - orders テーブルから、price が ${cond}レコードを取得する`;
    test("依頼文の言い方に合わせる", () => {
        for (const t of ["単価が150円を超える注文", "単価が150より高い注文", "単価が１５０円より大きい注文"]) expect(fixBoundaryWords(S("「150」以上の"), t)).toBe(S("「150」より大きい"));
        expect(fixBoundaryWords(S("「100」以上で '200' 以下の"), "100円より高く200円以下")).toBe(S("「100」より大きく '200' 以下の"));
        expect(fixBoundaryWords(S("1000円以下の"), "1,000円未満")).toBe(S("1000円未満の"));
        expect(fixBoundaryWords(S("150未満の"), "150以下")).toBe(S("150以下の"));
        expect(fixBoundaryWords(S("150より大きい"), "150以上")).toBe(S("150以上の"));
        expect(fixBoundaryWords("- qty が 3 以上の場合:\n- qty が 3以上である場合:\n- qty が 3以上でない行", "数量が3より多ければ")).toBe("- qty が 3 より大きい場合:\n- qty が 3より大きい場合:\n- qty が 3より大きくない行");
        expect(fixBoundaryWords("- qty が 3を超える場合:", "数量が3以上なら")).toBe("- qty が 3以上の場合:");
    });
    test("合っているもの・依頼文に無い値・両方の書き方がある値・件数は変えない", () => {
        for (const [y, t] of [[S("150以上の"), "150以上"], [S("150以下の"), "150円を超える"], [S("150以上の"), "200を超える"], [S("150以上の"), "150より大きいか、150以上"], ["- 1件以上の場合:", "1より多い"]]) expect(fixBoundaryWords(y, t)).toBe(y);
    });
});

describe("fixSkippedReportRows（飛ばした行の番号が空き、明細に空の行ができる）", () => {
    const B = 'const doc = await vja.report.begin("表A");\n';
    // 直したコードを実際に動かし、明細に入った行を見る
    const run = async (code: string) => {
        const out: any[] = [];
        const doc = { cell: (_t: string, i: number, k: string, v: any) => { (out[i] ??= {})[k] = v; }, row: (_t: string, i: number, v: any) => { out[i] = v; }, field() {}, pdf: async () => ({}) };
        await new (Object.getPrototypeOf(async function () {}).constructor)("vja", "rows", code)({ report: { begin: async () => doc } }, [{ id: 7, p: 200 }, { id: 8, p: 100 }, { id: 9, p: 150 }]);
        return Array.from(out);
    };
    const OK = [{ p: 200 }, { p: 150 }];
    test("if の中だけで書く・continue / return で飛ばす・indexOf を使う形が、詰めて入る", async () => {
        for (const loop of [
            'for (var i = 0; i < rows.length; i++) {\n  if (rows[i].p > 100) {\n    doc.cell("明細", i, "p", rows[i].p); // 追加\n  }\n}',
            'rows.forEach((x, i) => {\n  if (x.p > 100) {\n    doc.cell("明細", i, "p", x.p);\n  }\n});',
            'rows.forEach((x, i) => { if (x.p <= 100) return; doc.row("明細", i, { p: x.p }); });',
            'for (let i = 0; i < rows.length; i++) {\n  const x = rows[i];\n  if (Number(x.p) <= 100) {\n    continue;\n  }\n  doc.cell("明細", i, "p", x.p);\n}',
            'for (const [i, x] of rows.entries()) { if (x.p > 100) { if (x.id > 0) { doc.cell("明細", i, "p", x.p); } } }',
            'for (const x of rows) { if (x.p > 100) { doc.cell("明細", rows.indexOf(x), "p", x.p); } }',
            'if (rows.length > 0) rows.forEach((x, i) => { if (x.p > 100) { doc.cell("明細", i, "p", x.p) } });',
        ]) { expect(await run(B + loop)).not.toEqual(OK); expect(await run(fixSkippedReportRows(B + loop))).toEqual(OK); }
        expect(fixSkippedReportRows(B + 'rows.forEach((x, i) => {\n    if (x.p > 100) {\n        doc.cell("明細", i, "p", x.p);\n    }\n});')).toContain('let rowNo = 0;\nrows.forEach((x, i) => {\n    if (x.p > 100) {\n        doc.cell("明細", rowNo, "p", x.p);');
    });
    test("全行を書く・一部の列だけ条件付き・両方の分岐で書く・別の行も足す・自前の番号・帳票を行ごとに作る形は変えない（実在しない doc.rowCount は直す）", async () => {
        for (const c of [
            B + 'rows.forEach((x, i) => { doc.cell("明細", i, "p", x.p); });',
            B + 'rows.forEach((x, i) => { doc.cell("明細", i, "p", x.p); if (x.q) { doc.cell("明細", i, "q", x.q); } });',
            B + 'rows.forEach((x, i) => { if (x.p > 100) { doc.cell("明細", i, "p", 1); } else { doc.cell("明細", i, "p", 0); } });',
            B + 'rows.forEach((x, i) => { if (x.p > 100) { doc.cell("明細", i, "p", x.p); } });\ndoc.cell("明細", rows.length, "p", 9);',
            B + 'let n = 0;\nrows.forEach((x) => { if (x.p > 100) { doc.cell("明細", n, "p", x.p); n++; } });',
            'for (let i = 0; i < rows.length; i++) { if (rows[i].p > 100) { const doc = await vja.report.begin("表A"); doc.cell("明細", i, "p", 1); await doc.pdf(); } }',
            B + 'for (let i = 0; i < rows.length; i++) { if (!rows[i]) return; doc.cell("明細", i, "p", 1); }',
            'rows.forEach((x, i) => { if (x.p > 100) { doc.cell("明細", i, "p", x.p); } });',
        ]) expect(fixSkippedReportRows(c)).toBe(c);
        for (const row of ["doc.rowCount", "doc.rowCount()", 'doc.nextRow("明細")']) for (const loop of ["rows.forEach((x) => {", "for (const x of rows) {"]) {
            const fixed = fixSkippedReportRows(B + `${loop} doc.cell("明細", ${row}, "p", x.p); }${loop.startsWith("rows") ? ");" : ""}`);
            expect(await run(fixed)).toEqual([{ p: 200 }, { p: 100 }, { p: 150 }]);
        }
        for (const row of ['doc.size("明細")', "x.no", "x.id"]) { const c = B + `rows.forEach((x) => { doc.cell("明細", ${row}, "p", x.p); });`; expect(fixSkippedReportRows(c)).toBe(c); }
        const c = B + 'rows.forEach((x, i) => { if (x.p > 100) { doc.cell("明細", i, "p", x.p); } });';
        expect(fixSkippedReportRows(c, "100以下の行は空行にする")).toBe(c);
    });
});

describe("fixExtraSqlParams（SQLに直接書いた値が、渡す値にも残る）", () => {
    test("余った値を外す（変数・直接・数字・値が変数）", () => {
        expect(fixExtraSqlParams(`const sql = "SELECT * FROM a WHERE c = '山田商店' AND q >= ?";\nconst params = ["山田商店", 3];\nconst rows = await vja.db.query(sql, params);`)).toContain("const params = [3];");
        expect(fixExtraSqlParams(`await vja.db.query("SELECT * FROM a WHERE c = ? AND q >= 3", [c, 3]);`)).toContain(", [c]);");
        expect(fixExtraSqlParams(`const n = "ペン";\nawait vja.db.query("SELECT * FROM a WHERE c != 'ペン'", [n]);`)).toContain(", []);");
    });
    test("数が合っている・余りが決まらない・値の配列を他でも使う時は変えない", () => {
        for (const c of [
            `await vja.db.query("SELECT * FROM a WHERE c = ? AND q >= ?", ["山田商店", 3]);`,
            `await vja.db.query("SELECT * FROM a WHERE c = '山田商店' OR d = ?", ["山田商店"]);`,
            `await vja.db.query("SELECT * FROM a WHERE q >= ?", ["山田商店", 3]);`,
            `await vja.db.query("SELECT * FROM a WHERE c = '山田商店' AND q = ?", [c, 3]);`,
            `const params = ["山田商店", 3];\nawait vja.db.query("SELECT * FROM a WHERE c = '山田商店' AND q >= ?", params);\nawait vja.db.query("SELECT * FROM b WHERE c = ? AND q = ?", params);`,
        ]) expect(fixExtraSqlParams(c)).toBe(c);
    });
});

describe("fixUnionCondition（「Ａの注文とＢの注文」を両方の条件にする）", () => {
    const T = "単価200円の注文と数量2個の注文を見積書にする";
    test("AND を OR、&& を || に直す", () => {
        expect(fixUnionCondition(`await vja.db.query(\n  "SELECT * FROM orders WHERE price = ? AND qty = ?",\n  [200, 2],\n);`, T)).toContain("price = ? OR qty = ?");
        expect(fixUnionCondition(`const sql = "SELECT * FROM orders WHERE qty = 2 AND price = 200 ORDER BY id";\nawait vja.db.query(sql);`, T)).toContain("qty = 2 OR price = 200 ORDER");
        expect(fixUnionCondition(`await vja.db.query('SELECT * FROM orders WHERE price = ? AND qty = ?', [200, 2]);`, T)).toContain("price = ? OR qty = ?'");
        expect(fixUnionCondition("await vja.db.query(`SELECT * FROM orders WHERE price = ? AND qty = ?`, [200, 2]);", T)).toContain("price = ? OR qty = ?`");
        expect(fixUnionCondition(`if (row.price === 200 && row.qty === 2) {`, T)).toBe(`if (row.price === 200 || row.qty === 2) {`);
        expect(fixUnionCondition(`const a = "ペン";\nconst p = [a, "山田商店"];\nawait vja.db.query("SELECT * FROM o WHERE item = ? AND c = ?", p);`, "山田商店の注文とペンの注文を印刷")).toContain("item = ? OR c = ?");
    });
    test("両方を満たす依頼・値が分かれない・条件が3つある時は変えない", () => {
        const S = (w: string, p: string) => `await vja.db.query("SELECT * FROM o WHERE ${w}", [${p}]);`;
        for (const [c, t] of [
            [S("price = ? AND qty = ?", "200, 2"), "単価200円で数量2個の注文を印刷"],
            [S("price >= ? AND price <= ?", "100, 200"), "単価100円から200円の注文と、ペンの注文を印刷"],
            [S("price = ? AND qty = ? AND c = ?", '200, 2, "A"'), T],
            [S("price = ? AND qty = ?", "200, n"), T],
            ["if (row.price === 200 && row.qty === 2 && row.ok) {", T],
            ['const s = "(a.price === 200 && a.qty === 2)";', T],
        ]) expect(fixUnionCondition(c, t)).toBe(c);
    });
});

describe("fixLodashGroupBy（アプリに無い _.groupBy を、普通のJSに直す）", () => {
    test("列名・関数の形を直し、直したコードが同じ結果になる", () => {
        const rows = [{ c: "A", n: 1 }, { c: "B", n: 2 }, { c: "A", n: 3 }];
        for (const by of ['"c"', "'c'", "(r) => r.c", "r => r.c"]) {
            const out = fixLodashGroupBy(`const g = _.groupBy(rows, ${by});`);
            expect(out).not.toContain("_.groupBy");
            expect(new Function("rows", out + " return g;")(rows)).toEqual({ A: [rows[0], rows[2]], B: [rows[1]] });
        }
    });
    test("自分で _ を用意している・文字列やコメントの中・ほかの形は変えない", () => {
        for (const c of ['const _ = lib; _.groupBy(rows, "c");', 's = "_.groupBy(rows, c)";', '// _.groupBy(rows, "c")', "_.groupBy(rows, (r) => f(r));", 'my_.groupBy(rows, "c");', 'Object.groupBy(rows, (r) => r.c);']) expect(fixLodashGroupBy(c)).toBe(c);
    });
});

describe("fixRowNoOfNewReport（1行ごとに新しい帳票を作る時の行番号を、0行目にする）", () => {
    const wrap = (head: string, row: string, begin = 'const doc = await vja.report.begin("請求書");') => `${head} {\n  ${begin}\n  doc.cell("明細", ${row}, "品名", rows[i].name);\n  doc.cell("明細", ${row}, "数量", rows[i].qty);\n  await doc.pdf();\n}`;
    const FOR = "for (let i = 0; i < rows.length; i++)";
    test("for と entries() の番号を0にする。引用符が違っても直す", () => {
        for (const h of [FOR, FOR.replace("let", "var"), "for (const [i, x] of rows.entries())"]) {
            expect(fixRowNoOfNewReport(wrap(h, "i"))).toBe(wrap(h, "0"));
            expect(fixRowNoOfNewReport(wrap(h, "i").replace(/"/g, "'"))).toBe(wrap(h, "0").replace(/"/g, "'"));
        }
    });
    test("帳票が繰り返しの外・中に繰り返しがある・ほかの行番号でも書く時は変えない", () => {
        const outside = 'const doc = await vja.report.begin("請求書");\n' + wrap(FOR, "i", "");
        const nested = `for (let k = 0; k < g.length; k++) {\n  const doc = await vja.report.begin("請求書");\n  g[k].forEach((x, i) => { doc.cell("明細", i, "品名", x.name); });\n}`;
        const mixed = wrap(FOR, "i").replace('"明細", i, "数量"', '"明細", 0, "数量"');
        for (const c of [outside, nested, mixed, wrap(FOR, "0")]) expect(fixRowNoOfNewReport(c)).toBe(c);
    });
});
