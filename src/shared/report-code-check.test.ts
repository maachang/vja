import { describe, expect, test } from "bun:test";
import { addDroppedNumberConditions, addMissingFieldSteps, fixStepTableName, fixOrderCondition, removeImpossibleCondition, asksSeparatePdfs, gatherOrder, findReportSplitMismatch, separateUnit, conditionNames, fixNameConditionColumns, fixNumberConditionColumns, fixProductCondition, normalizeColumnWords, findDroppedConditions, removeInventedCondition, removeInventedNumberCondition, findInventedReportRows, findReportCodeIssues, fixReportNames, fixReportFieldNames, fixReportHeaderRows, removeInventedReportFields, removeInventedTaxCondition, removeUnknownTotalFields, findMissingFilter, fixFixedTaxClass, addMissingAmountCell } from "./report-code-check";
import type { ReportDef } from "./report-model";

const def = (): ReportDef => ({
    name: "請求書",
    pages: [{ kind: "list", items: [
        { type: "field", key: "客先", x: 0, y: 0 },
        { type: "field", key: "明細_sum_all", x: 0, y: 20 },
    ], tables: [{ name: "明細", x: 0, y: 30, headerH: 7, rowH: 7, rows: 10,
        columns: [{ key: "品名", title: "品名", w: 40 }, { key: "amount", title: "金額", w: 30 }],
        tax: { classes: [{ name: "標準", rate: 10 }, { name: "軽減", rate: 8 }], mode: "exclusive", rounding: "floor" } }] }],
} as any);

const ok = `const doc = await vja.report.begin('請求書');
doc.field('客先', 'A社');
rows.forEach((x, i) => {
  doc.cell('明細', i, '品名', x.name);
  doc.cell('明細', i, 'amount', x.price);
  doc.cell('明細', i, 'tax', x.cls);
});
const r = await doc.pdf();`;

describe("findReportCodeIssues", () => {
    test("定義どおりの名前なら指摘なし", () => {
        expect(findReportCodeIssues(ok, [def()])).toEqual([]);
    });
    test("誤った差し込み名・表名・列名を行番号つきで指摘する", () => {
        const code = ok.replace("'客先'", "'顧客'").replace("'明細', i, '品名'", "'明細', i, '商品'").replace("cell('明細', i, 'amount'", "cell('一覧', i, 'amount'");
        const r = findReportCodeIssues(code, [def()]);
        expect(r.map((x) => x.line)).toEqual([2, 4, 5]);
        expect(r[0].message).toContain("差し込み「顧客」");
        expect(r[1].message).toContain("列「商品」");
        expect(r[1].message).toContain("ある列: 品名, amount, tax");
        expect(r[2].message).toContain("表「一覧」");
    });
    test("自動計算される名前を渡すと指摘する", () => {
        const r = findReportCodeIssues(ok + "\ndoc.field('明細_sum_all', 1);", [def()]);
        expect(r.length).toBe(1);
        expect(r[0].message).toContain("自動計算");
    });
    test("利用帳票に無い帳票名は指摘し、そのdocの中身は調べない", () => {
        const r = findReportCodeIssues(ok.replace("'請求書'", "'見積書'"), [def()]);
        expect(r.length).toBe(1);
        expect(r[0].message).toContain("使える帳票: 請求書");
    });
    test("変数で渡された名前・帳票を使わないコードは調べない", () => {
        expect(findReportCodeIssues("const doc = await vja.report.begin('請求書');\ndoc.field(k, 1);\ndoc.cell(t, i, c, 1);", [def()])).toEqual([]);
        expect(findReportCodeIssues("obj.field('x', 1);", [def()])).toEqual([]);
    });
});

describe("見出しをデータとして書く・作り物の差し込み（2026-12-28）", () => {
    const def: any = { name: "表A", pages: [{ kind: "list", items: [{ type: "field", key: "作成者", x: 0, y: 0 }], tables: [{ name: "明細", x: 0, y: 0, headerH: 7, rowH: 7, rows: 5, columns: [{ key: "name", title: "商品名", w: 10 }, { key: "分類", title: "分類", w: 10 }] }] }] };
    const B = 'const doc = await vja.report.begin("表A");\n';
    test("0行目に列名・見出しを書いたら指摘する。データや変数は指摘しない", () => {
        for (const v of ["分類", "商品名"]) expect(findReportCodeIssues(B + `doc.cell("明細", 0, "name", "${v}");`, [def]).map((x) => x.line)).toEqual([2]);
        expect(findReportCodeIssues(B + 'doc.cell("明細", 0, "name", "りんご");\ndoc.cell("明細", 0, "分類", x.分類);', [def])).toEqual([]);
    });
    const H = 'doc.cell("明細", 0, "name", "商品名");\ndoc.cell("明細", 0, "分類", "分類");\n', D = (n: string) => `for (var i = 0; i < a.length; i++) {\n  doc.cell("明細", ${n}, "name", a[i].name);\n}`;
    test("見出しの行と +1 をまとめて直す。ほかの書き込みが混ざる時は変えない", () => {
        expect(fixReportHeaderRows(B + H + D("i + 1"), [def])).toBe(B + D("i"));
        for (const c of [B + H + D("i"), B + D("i + 1"), B + H + D("i + 1") + '\ndoc.cell("明細", 9, "name", total);']) expect(fixReportHeaderRows(c, [def])).toBe(c);
    });
    test("0行目に空の文字を書いている時も、その行を消して詰める。空の行を頼まれた時は変えない", () => {
        const c = B + H.replace(/(,\s*)(["'])[^"']*\2(\s*\))/g, '$1""$3') + D("i + 1");
        expect(c).toContain('""');
        expect(fixReportHeaderRows(c, [def])).toBe(B + D("i"));
        expect(fixReportHeaderRows(c, [def], "先頭に空の行を入れて印刷")).toBe(c);
    });
    test("根拠の無い文字だけの差し込みを取り除く", () => {
        const c = B + 'doc.field("作成者", "ユーザー名");\nf();';
        expect(removeInventedReportFields(c, "表Aを印刷したい\n  - 作成者: <ユーザー名>")).toBe(B + "f();");
        // 依頼・YAMLに値か名前があれば残す
        for (const s of ["作成者を入れて表Aを印刷したい", "  - 作成者: ユーザー名"]) expect(removeInventedReportFields(c, s)).toBe(c);
        // 変数・式・別のオブジェクトは残す
        for (const l of ['doc.field("作成者", name);', 'doc.field("作成者", `${a}様`);', 'x.field("作成者", "山田");']) expect(removeInventedReportFields(B + l, "")).toBe(B + l);
    });
});

describe("税区分・差し込みと列の取り違え・作り物の行（2026-12-28）", () => {
    const def = (classes?: string[], cols = ["品名"]): any => ({ name: "表A", pages: [{ kind: "list", items: ["請求先", "件数"].map((key) => ({ type: "field", key, x: 0, y: 0 })), tables: [{ name: "明細", x: 0, y: 0, headerH: 7, rowH: 7, rows: 5, columns: cols.map((key) => ({ key, title: key, w: 10 })), ...(classes ? { tax: { classes: classes.map((name) => ({ name, rate: 8 })), mode: "exclusive", rounding: "floor" } } : {}) }] }] });
    const B = 'const doc = await vja.report.begin("表A");\n', N = 'doc.cell("明細", i, "品名", x.name);\n', T = 'doc.cell("明細", i, "tax", x.tax);';
    test("税区分は、2つ以上なら必要、1つなら渡せない。税の無い表は調べない", () => {
        expect(findReportCodeIssues(B + N, [def(["a", "b"])]).length).toBe(1);
        expect(findReportCodeIssues(B + N + T, [def(["a", "b"])])).toEqual([]);
        expect(findReportCodeIssues(B + N + T, [def(["a"])]).length).toBe(1);
        expect(findReportCodeIssues(B + N, [def(["a"])])).toEqual([]);
        expect(findReportCodeIssues(B + N, [def()])).toEqual([]);
    });
    test("列に書いた差し込みを field に直し、空いた0行目を詰める", () => {
        expect(fixReportFieldNames(B + 'doc.cell("明細", 0, "件数", n);\ndoc.cell("明細", i + 1, "品名", x.name);', [def()], "")).toBe(B + 'doc.field("件数", n);\ndoc.cell("明細", i, "品名", x.name);');
        // 取り違えが無い時は、行番号に触らない
        const c = B + 'doc.cell("明細", i + 1, "品名", x.name);';
        expect(fixReportFieldNames(c, [def()], "")).toBe(c);
    });
    test("差し込みの名前は、候補が1つに決まる時だけ直す", () => {
        const c = B + 'doc.field("取引先", v);';
        expect(fixReportFieldNames(c, [def()], "請求先に値を入れたい")).toBe(B + 'doc.field("請求先", v);');
        for (const r of ["印刷したい", "請求先と件数を入れたい"]) expect(fixReportFieldNames(c, [def()], r)).toBe(c);
        // 使用例の「客先」の写しは、相手先の差し込みが1つなら直す。もう入れてある時は変えない
        const k = B + 'doc.field("客先", v);';
        expect(fixReportFieldNames(k, [def()], "取引先ごとに印刷したい")).toBe(B + 'doc.field("請求先", v);');
        expect(fixReportFieldNames(k + 'doc.field("請求先", w);', [def()], "印刷したい")).toBe(k + 'doc.field("請求先", w);');
    });
    test("作り物の行だけの明細を指摘する。頼まれた固定の行・取得した行は対象外", () => {
        const c = B + 'doc.cell("明細", 0, "品名", "分類Aの商品");';
        expect(findInventedReportRows(c, "分類がAの商品を出したい").length).toBe(1);
        expect(findInventedReportRows(c, "「分類Aの商品」と1行だけ出したい")).toEqual([]);
        expect(findInventedReportRows(B + N, "")).toEqual([]);
    });
    test("実在しないvjaの値は、依頼文に無い差し込みの時だけ取り除く", () => {
        const c = B + 'doc.field("件数", vja.app.user.name);';
        expect(removeInventedReportFields(c, "", "印刷したい")).toBe(B.trimEnd());
        expect(removeInventedReportFields(c, "", "件数も入れたい")).toBe(c);
        const k = B + 'doc.field("件数", vja.const.N);\ndoc.field("請求先", vja.util.today());';
        expect(removeInventedReportFields(k, "", "印刷したい")).toBe(k);
    });
});

describe("findMissingFilter（依頼文の絞り込みの条件の漏れ）", () => {
    const code = (sql: string, more = "") => 'const d = await vja.report.begin("請求書");\nconst rows = await vja.db.query("' + sql + '");\n' + more;
    const f = (c: string, req: string) => findMissingFilter(c, req, ["分類", "数量"], ["請求書"], ["請求先"]).map((x) => x.line);
    const all = "SELECT * FROM orders";
    test("条件が依頼文にあるのに、全件を取得していれば指摘する", () => {
        for (const t of ["佐藤工業の注文だけ印刷したい", "ペン以外の注文を印刷したい", "分類がAの商品を印刷したい", "数量が3以上の注文を印刷したい"]) expect(f(code(all), t)).toEqual([2]);
        expect(f(code(all, 'd.field("請求先", "山田商店");'), "山田商店の注文を請求書にする。請求先は山田商店")).toEqual([2]);
        // 差し込みを入れ忘れたコードでも、依頼文から分かる
        expect(f(code(all), "山田商店の注文を明細に入れて、請求先も山田商店にする")).toEqual([2]);
        expect(f(code(all, 'await vja.db.execute("DELETE FROM items WHERE category = ?", ["A"]);'), "分類がAの商品を印刷して消したい")).toEqual([2]);
    });
    test("条件の無い依頼・帳票そのものに付く「だけ」・絞り込んでいるコードは指摘しない", () => {
        expect(f(code(all, 'd.field("請求先", "山田商店");'), "注文の全件を印刷したい。請求先は山田商店")).toEqual([]);
        for (const t of ["請求書だけ作りたい", "PDFのみ作りたい", "請求書のPDFを1つだけ作りたい", "請求先は取引先の入力欄の値にする", "数量の多い順に印刷したい"]) expect(f(code(all), t)).toEqual([]);
        const t = "分類がAの商品だけ印刷したい";
        expect(f(code(all + " WHERE category = ?"), t)).toEqual([]);
        expect(f(code(all, 'rows.filter((r) => r.category === "A");'), t)).toEqual([]);
        expect(f(code(all, 'for (const r of rows) { if (r.category === "A") g(r); }'), t)).toEqual([]);
        expect(f('const rows = vja.widget.get("grid");', t)).toEqual([]);
    });
});

describe("fixFixedTaxClass（全行に同じ税区分を入れるコード）", () => {
    const defs = (n: number): any => [{ name: "請求書", pages: [{ kind: "list", tables: [{ name: "明細", columns: [{ key: "品名" }], tax: { classes: ["標準10%", "軽減8%"].slice(0, n).map((name) => ({ name })) } }] }] }];
    const tables = [{ name: "orders", columns: [{ name: "item_name" }, { name: "tax_class", labelJa: "税区分" }] }];
    const code = (tax: string, sql = "SELECT * FROM orders") => 'const d = await vja.report.begin("請求書");\nconst rows = await vja.db.query("' + sql + '");\nrows.forEach((x, i) => {\n    d.cell("明細", i, "品名", x.item_name);\n    d.cell("明細", i, "tax", ' + tax + ");\n});";
    const f = (c: string, req = "印刷したい", n = 2, tb: any = tables) => fixFixedTaxClass(c, defs(n), tb, req);
    test("行の税区分の列を渡す形に直す", () => {
        expect(f(code('"標準10%"'))).toBe(code("x.tax_class"));
        expect(f(code("'軽減8%'", "SELECT item_name, tax_class FROM orders"))).toBe(code("x.tax_class", "SELECT item_name, tax_class FROM orders"));
    });
    test("固定を頼まれた・列が無い・取得していない・区分が1つの時は変えない", () => {
        const c = code('"標準10%"');
        expect(f(c, "税区分は標準10%にする")).toBe(c);
        expect(f(c, "印刷したい", 1)).toBe(c);
        expect(f(c, "印刷したい", 2, [{ name: "orders", columns: [{ name: "item_name" }] }])).toBe(c);
        const s = code('"標準10%"', "SELECT item_name FROM orders");
        expect(f(s)).toBe(s);
        expect(f(code("x.tax_class"))).toBe(code("x.tax_class"));
    });
});

describe("addMissingAmountCell（金額の書き忘れ）", () => {
    const defs = (keys = ["品名", "数量", "単価", "amount"]): any => [{ name: "請求書", pages: [{ kind: "list", tables: [{ name: "明細", columns: keys.map((key) => ({ key })) }] }] }];
    const code = (extra = "", price = "x.price") => 'const d = await vja.report.begin("請求書");\nrows.forEach((x, i) => {\n    d.cell("明細", i, "数量", x.qty);\n    d.cell("明細", i, "単価", ' + price + "); // 単価\n" + extra + "});";
    const added = code('    d.cell("明細", i, "amount", x.qty * x.price);\n');
    test("依頼文の式が2つの列の掛け算だけなら、金額の行を足す", () => {
        for (const t of ["請求先は「A」、金額は数量×単価", "金額は数量と単価の積", "金額は単価に数量をかけた額。発行日は今日"]) expect(addMissingAmountCell(code(), defs(), t)).toBe(added);
    });
    test("もう書いている・式が無い・他の計算を含む・列の値でない時は変えない", () => {
        expect(addMissingAmountCell(added, defs(), "金額は数量×単価")).toBe(added);
        for (const t of ["見積書を印刷したい", "金額も載せた見積書", "金額は数量×単価×1.1", "金額は数量×単価から割引を引く", "金額は数量×原価"]) expect(addMissingAmountCell(code(), defs(), t)).toBe(code());
        expect(addMissingAmountCell(code("", "Number(p)"), defs(), "金額は数量×単価")).toBe(code("", "Number(p)"));
        expect(addMissingAmountCell(code(), defs(["数量", "単価"]), "金額は数量×単価")).toBe(code());
    });
});

describe("findMissingFilter（「AとBの注文」・除くはずの値の取得）", () => {
    const code = (sql: string, p = "") => 'const d = await vja.report.begin("請求書");\nconst rows = await vja.db.query("SELECT * FROM orders' + sql + '"' + p + ");";
    const f = (c: string, t: string) => findMissingFilter(c, t, ["品名", "数量", "単価", "税区分"], ["請求書", "商品一覧表"], ["請求先"]).map((x) => x.message);
    test("2つの値を並べた条件が無ければ、値を挙げて指摘する", () => {
        for (const t of ["ノートとお茶の注文を載せたい", "りんごとみかんを載せた商品一覧表", "商品一覧表にみかんとぶどうを印刷したい"]) expect(f(code(""), t).length).toBe(1);
        expect(f(code(""), "ノートとお茶の注文を載せたい")[0]).toContain("「ノート」と「お茶」");
        for (const [t, a, b] of [["商品一覧表にみかんとぶどうを印刷したい", "みかん", "ぶどう"], ["見積書にはノートとペンの注文を載せる", "ノート", "ペン"], ["はがきとのりの注文を印刷", "はがき", "のり"], ["商品一覧表ににんじんとはさみを印刷したい", "にんじん", "はさみ"]]) expect(f(code(""), t)[0]).toContain(`「${a}」と「${b}」を渡して`);
        expect(f(code(" WHERE item_name IN (?, ?)", ', ["ノート", "お茶"]'), "ノートとお茶の注文")).toEqual([]);
    });
    test("列・項目・帳票の名前を並べた時は条件としない", () => {
        for (const t of ["金額は、数量と単価の積", "金額には数量と単価の積を入れる", "請求書には品名と金額を載せる", "品名と単価を載せた請求書", "名前と金額を載せたい", "請求書と見積書の印刷"]) expect(f(code(""), t)).toEqual([]);
    });
    test("除くはずの値を取得していたら指摘する。除いている・残す値だけなら指摘しない", () => {
        const t = "軽減税率の注文を除いた請求書";
        expect(f(code(" WHERE tax_class IN (?, ?)", ', ["標準10%", "軽減8%"]'), t).length).toBe(1);
        expect(f(code(" WHERE item_name = ?", ', ["ペン"]'), "「ペン」以外の注文").length).toBe(1);
        expect(f(code(" WHERE tax_class != ?", ', ["軽減8%"]'), t)).toEqual([]);
        expect(f(code(" WHERE tax_class = ?", ', ["標準10%"]') + '\nif (x.tax_class === "軽減8%") d.cell("明細", i, "tax", "軽減8%");', t)).toEqual([]);
    });
});

describe("findMissingFilter（「山田商店の注文が1件も無い時は」）", () => {
    const f = (t: string) => findMissingFilter('const d = await vja.report.begin("納品書");\nconst rows = await vja.db.query("SELECT * FROM orders");', t, ["取引先", "品名"], ["納品書"], ["宛先"]);
    test("絞り込みが無ければ指摘する", () => {
        for (const t of ["山田商店の注文が1件も無い時は終わる。あれば納品書をPDFにする", "まず確認し、佐藤工業の注文がなければ終わる", "ノートの注文がひとつも無い場合は終わる"]) expect(f(t).length).toBe(1);
    });
    test("値とは限らない言葉は指摘しない", () => {
        for (const t of ["対象の注文が無い時は終わる", "今日の注文がなければ終わる", "注文の明細が無ければ終わる", "取引先の注文が無ければ終わる", "注文が1件も無い時は終わる"]) expect(f(t)).toEqual([]);
    });
});

describe("asksSeparatePdfs（PDFを分ける依頼か）", () => {
    test("分ける依頼と、1件ずつ見ていくだけの依頼を見分ける", () => {
        for (const t of ["取引先毎に作る", "別々のPDFにする", "1件ずつPDFにする", "各取引先のPDFを作る", "複数のPDFに分ける"]) expect(asksSeparatePdfs(t)).toBe(true);
        for (const t of ["注文を1件ずつ調べて、高いものだけ載せる", "1行ずつ確認し、請求書に載せる", "毎日の注文を1枚の見積書にする"]) expect(asksSeparatePdfs(t)).toBe(false);
    });
});

const COLS = [["customer", "取引先"], ["item_name", "品名"], ["qty", "数量"], ["price", "単価"], ["tax_class", "税区分"]].map(([name, labelJa]) => ({ name, labelJa }));
describe("findDroppedConditions（条件の一部がコードから抜けている）", () => {
    const find = (code: string, t: string) => findDroppedConditions(code, t, COLS, ["請求書", "請求先", "発行日", "注文の明細"]).map((x) => x.message.match(/（(.*)）がコード/)![1]);
    const C = (sql: string, params = "[]", more = "") => `const rows = await vja.db.query("${sql}", ${params});\nconst doc = await vja.report.begin("請求書");\n${more}rows.forEach((x, i) => { doc.cell("明細", i, "品名", x.item_name); });`;
    test("2つある条件の片方・除くもの・「〜の注文」が抜けたものを指摘する", () => {
        expect(find(C("SELECT * FROM orders WHERE qty > ?", "[2]", 'if (rows.length === 0) { await vja.app.showDialog("単価が200円未満の注文はありません"); }\n'), "数量が2個を超えていて単価が200円未満の注文を請求書にする")).toEqual(["「単価が200円未満」"]);
        expect(find("const rows = await vja.db.query(\"SELECT * FROM orders\");\nconst doc = await vja.report.begin(\"請求書\");\nfor (const x of rows) { if (x.amount !== 0) { doc.cell(\"明細\", 0, \"品名\", x.item_name); } }", "注文を順番に見て、ペンは飛ばして残りを請求書に印刷")).toEqual(["「ペン」を除くこと"]);
        expect(find(C("SELECT * FROM orders WHERE price > ?", "[150]", 'doc.field("請求先", "山田商店");\n'), "山田商店の注文で単価が150円より高いものを請求書にする。請求先は山田商店")).toEqual(["「山田商店」のものだけにすること（列は customer）"]);
        expect(find(C("SELECT * FROM orders WHERE qty < ?", "[3]"), "山田商店の注文のうち、数量が3個未満のもの")).toEqual(["「山田商店」のものだけにすること（列は customer）"]);
        expect(find(C("SELECT * FROM orders"), "お茶は載せずに、残りを印刷")).toEqual(["「お茶」を除くこと"]);
    });
    test("条件がコードにあるもの（SQL・JS・税区分名）は指摘しない", () => {
        expect(find(C("SELECT * FROM orders WHERE qty > ? AND price < ?", "[2, 200]"), "数量が2個を超えていて単価が200円未満の注文")).toEqual([]);
        expect(find(C("SELECT * FROM orders WHERE item_name != 'ペン'"), "ペンは飛ばして残りを印刷")).toEqual([]);
        expect(find(C("SELECT * FROM orders WHERE tax_class != ?", '["軽減8%"]'), "軽減税率の注文を除いた請求書")).toEqual([]);
        expect(find(C("SELECT * FROM orders", "[]", 'const a = rows.filter((x) => x.price >= 1000);\n'), "単価が1,000円以上の注文")).toEqual([]);
    });
    test("値とは限らない言葉・列や帳票の名前・帳票を使わないコードは指摘しない", () => {
        for (const t of ["顧客ごとに並べた全部の注文を見積書に印刷したい", "取引先別に分けたすべての注文を印刷"]) expect(find(C("SELECT * FROM orders ORDER BY customer"), t)).toEqual([]);
        for (const t of ["対象の注文を請求書にする", "全部の注文を請求書にする", "入力欄に書かれた会社の注文を請求書にする", "最新の注文を印刷", "1件以上あれば請求書にする", "金額は数量×単価、請求書の明細を印刷", "取引先の注文を印刷", "残りの注文を印刷", "一覧の商品をPDFにする"]) expect(find(C("SELECT * FROM orders"), t)).toEqual([]);
        expect(find('const rows = await vja.db.query("SELECT * FROM orders");', "山田商店の注文を表示")).toEqual([]);
    });
});

describe("removeInventedCondition（依頼文に無い数字の条件が、手順に入る）", () => {
    const Y = (cond: string, more = "") => `説明: x\nアクション:\n  - orders テーブルから、${cond}レコードを id の順に取得する\n${more}  - 取得した各行を、帳票「請求書」の表「明細」に1行ずつ入れる`;
    const fix = (y: string, t: string) => removeInventedCondition(y, t, COLS, ["請求書", "請求先"]);
    test("依頼文の条件が手順に無く、代わりに入った数字の条件を外す", () => {
        const all = Y("").replace("から、レコードを id", "の全件を id");
        expect(fix(Y("id が「1」の"), "山田商店の注文を順番に請求書へ書き込む")).toBe(all);
        expect(fix(Y("qty が「0」の"), "お茶は載せないで、ほかの注文を請求書にする")).toBe(all);
        expect(fix(Y("id が「1」の", "  - 帳票「請求書」の差し込み「請求先」に 山田商店 を入れる\n"), "山田商店の注文を請求書にする")).toContain("の全件を");
    });
    test("依頼文にある数字・依頼文の条件が手順にある・条件を読み取れない依頼は変えない", () => {
        for (const [y, t] of [[Y("id が「1」の"), "山田商店の注文を。idは1"], [Y("active が「1」の", "  - 「山田商店」の行だけ残す\n"), "山田商店の注文を印刷"], [Y("active が「1」の"), "有効なものを印刷"], [Y("status が「済」の"), "山田商店の注文を印刷"]]) expect(fix(y, t)).toBe(y);
    });
});

describe("removeUnknownTotalFields（帳票に無い合計へ書いて止まる）", () => {
    const C = (l: string) => `const doc = await vja.report.begin("請求書");\nlet t = 0;\n${l}\nconst r = await doc.pdf();`;
    test("帳票に無い合計等と、自動で計算される差し込みへ書く行を消す", () => {
        for (const l of ['doc.field("金額合計", t);', "doc.field('消費税', Math.floor(t * 0.1)); // 追加", `doc.field("金額合計", t); // ⚠ doc.field('金額合計') の差し込みはありません`, 'doc.field("明細_sum_all", t);']) expect(removeUnknownTotalFields(C(l), [def()], "注文を印刷")).toBe(C("").replace("\n\n", "\n"));
    });
    test("依頼文が合計を頼んでいる・帳票にある・取り違えかもしれない名前・1行に別の文もある時は残す", () => {
        expect(removeUnknownTotalFields(C('doc.field("金額合計", t);'), [def()], "合計も入れて印刷")).toBe(C('doc.field("金額合計", t);'));
        for (const l of ['doc.field("客先", "A社");', 'doc.field("取引先", "A社");', 'doc.field("金額合計", t); f();', 'x.field("金額合計", t);']) expect(removeUnknownTotalFields(C(l), [def()], "注文を印刷")).toBe(C(l));
    });
});

describe("removeInventedTaxCondition（頼まれていない税区分の条件）", () => {
    const cols = [{ name: "qty", labelJa: "数量" }, { name: "tax_class", labelJa: "税区分" }];
    const f = (s: string, r = "数量が3個以上の注文を請求書にする") => removeInventedTaxCondition(s, r, cols);
    test("並んだ条件・1つだけの条件から外す", () => {
        expect(f('  - "orders テーブルから、qty が「3」以上且つ tax_class が「一般」のレコードを取得する"')).toBe('  - "orders テーブルから、qty が「3」以上のレコードを取得する"');
        expect(f("  - orders テーブルから、税区分が「標準10%」で、qty が「3」以上のレコードを id の順に取得する")).toBe("  - orders テーブルから、qty が「3」以上のレコードを id の順に取得する");
        expect(f("  - orders テーブルから、tax_class が「一般」のレコードを取得する")).toBe("  - orders テーブルの全件を取得する");
    });
    test("依頼文が税に触れている・税区分以外の条件は変えない", () => {
        const s = "  - orders テーブルから、tax_class が「標準10%」のレコードを取得する";
        for (const r of ["軽減税率でない注文を印刷", "8%の注文を印刷"]) expect(f(s, r)).toBe(s);
        const o = "  - orders テーブルから、status が「未入金」のレコードを取得する";
        expect(f(o)).toBe(o);
    });
});

test("findDroppedConditions: 「Ａの注文とＢの注文」の片方が抜けたら指摘する", () => {
    const cols = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }];
    const code = (w: string) => `const rows = await vja.db.query("SELECT * FROM orders WHERE ${w}");\nconst doc = await vja.report.begin("請求書");`;
    const f = (w: string) => findDroppedConditions(code(w), "山田商店の注文とペンの注文をまとめて印刷", cols, ["請求書"]);
    expect(f("customer = '山田商店'")[0].message).toContain("どちらかに当てはまること");
    expect(f("customer = '山田商店' OR item_name = 'ペン'")).toEqual([]);
});

test("findDroppedConditions: 「ただしお茶は除く」の「ただし」を値に含めない", () => {
    const code = (w: string) => `const rows = await vja.db.query("SELECT * FROM orders WHERE ${w}");\nconst doc = await vja.report.begin("請求書");`;
    const f = (w: string) => findDroppedConditions(code(w), "数量が2個以上の注文を請求書にする。ただしお茶は除く。", [{ name: "qty", labelJa: "数量" }], ["請求書"]);
    expect(f("qty >= 2 AND item_name != 'お茶'")).toEqual([]);
    expect(f("qty >= 2")[0].message).toContain("「お茶」を除くこと");
});

describe("conditionNames・fixNameConditionColumns（条件の名前を、取引先か品名の正しい列で探す）", () => {
    const C = [{ name: "id" }, { name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "tax_class", labelJa: "税区分" }];
    const names = (t: string, cols: any[] = C) => conditionNames(t, cols, ["orders", "請求書", "請求先"]);
    it("AIに聞く名前と、会社と分かる名前を分ける。列の名指し・税区分・列が決まらない表は対象外", () => {
        expect(names("ノートの注文を請求書にしたい")).toEqual([{ name: "ノート" }]);
        expect(names("佐藤工業の注文とお茶の注文を請求書に")).toEqual([{ name: "佐藤工業", kind: "party" }, { name: "お茶" }]);
        expect(names("品名がノートの注文を請求書に")).toEqual([]);
        expect(names("軽減税率の注文を請求書に")).toEqual([]);
        expect(names("ノートの注文を請求書に", C.slice(0, 2))).toEqual([]);
    });
    const step = (c: string) => `アクション:\n  - 注文を取得する:\n      - ${c}取得する\n  - 帳票「請求書」のPDFを作成する`;
    const K = { ノート: "item", お茶: "item", 佐藤工業: "party", 田中: "party" } as const;
    const fix = (y: string, t: string, tables = ["orders"]) => fixNameConditionColumns(y, t, C, tables, K);
    it("列の取り違えを直す。日本語名でも、除く条件でも", () => {
        expect(fix(step("orders テーブルから、customer が「ノート」のレコードを"), "ノートの注文")).toBe(step("orders テーブルから、item_name が「ノート」のレコードを"));
        expect(fix(step("注文から、品名が「田中」以外のレコードを"), "田中を除いて")).toBe(step("注文から、取引先が「田中」以外のレコードを"));
        const ok = step("orders テーブルから、customer が「佐藤工業」のレコードを");
        expect(fix(ok, "佐藤工業の注文")).toBe(ok);
        const other = step("orders テーブルから、customer が「消しゴム」のレコードを");
        expect(fix(other, "消しゴムの注文")).toBe(other);
    });
    it("会社名と品名の「AとB」を、列ごとの「または」にする。ほかの条件がある時は変えない", () => {
        const t = "佐藤工業の注文とお茶の注文を請求書に", want = step("orders テーブルから、customer が「佐藤工業」または item_name が「お茶」のレコードを");
        for (const c of ["orders テーブルから、customer が「佐藤工業」または「お茶」のレコードを", "注文の明細 テーブルから、customer が「佐藤工業」のレコードを", "注文一覧の全行データを"]) expect(fix(step(c), t)).toBe(want);
        expect(fix(want, t)).toBe(want);
        const more = step("orders テーブルから、qty が「3」のレコードを");
        expect(fix(more, t)).toBe(more);
        expect(fix(step("全件を"), t, ["orders", "items"])).toBe(step("全件を"));
        expect(fix(step("orders テーブルから、customer が「お茶の注文」または「佐藤工業」のレコードを"), t)).toBe(want);
        const same = "ノートの注文とお茶の注文を請求書に", both = step("orders テーブルから、item_name が「ノート」または「お茶」のレコードを");
        expect(fix(step("注文一覧の全行データを"), same)).toBe(step("orders テーブルから、item_name が「ノート」または item_name が「お茶」のレコードを"));
        expect(fix(both.replace("item_name", "customer"), same)).toBe(both);
    });
    it("手順から抜けた除く条件を足す。手順にある・「または」がある時は変えない", () => {
        const ex = (c: string, names = ["ノート"]) => fixNameConditionColumns(step(c), "ノートは載せないで、残りの注文", C, ["orders"], K, names);
        expect(names("ノートは載せないで、残りの注文を請求書に")).toEqual([{ name: "ノート", exclude: true }]);
        for (const c of ["注文一覧の全行データを", "orders テーブルの全件を"]) expect(ex(c)).toBe(step("orders テーブルから、item_name が「ノート」以外のレコードを"));
        expect(ex("orders テーブルから、qty が「3」以上のレコードを")).toBe(step("orders テーブルから、qty が「3」以上で、item_name が「ノート」以外のレコードを"));
        expect(ex("orders テーブルから、customer が「佐藤工業」のレコードを")).toBe(step("orders テーブルから、customer が「佐藤工業」で、item_name が「ノート」以外のレコードを"));
        expect(ex("注文の明細 テーブルから、数量が「0」でないレコードを")).toBe(step("注文の明細 テーブルから、数量が「0」でなく、item_name が「ノート」以外のレコードを"));
        expect(ex("orders テーブルから、qty が「3」より大きいレコードを")).toBe(step("orders テーブルから、qty が「3」より大きく、item_name が「ノート」以外のレコードを"));
        expect(ex("全件を", ["ノート", "田中"])).toBe(step("orders テーブルから、item_name が「ノート」以外で、customer が「田中」以外のレコードを"));
        for (const c of ["orders テーブルから、item_name が「ノート」以外のレコードを", "orders テーブルから、qty が「2」または「5」のレコードを"]) expect(ex(c)).toBe(step(c));
        expect(ex("全件を", ["消しゴム"])).toBe(step("全件を"));
    });
});

describe("separateUnit（PDFを分ける依頼の、分け方）", () => {
    const C = [{ name: "id" }, { name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }];
    it("行ごとと、列の値ごとを見分ける。分けない依頼・列が決まらない依頼は null", () => {
        for (const t of ["注文1件につき1枚ずつ、別々の請求書のPDFを作りたい", "注文ごとに見積書をPDFにしたい", "注文を1件ずつ別の請求書にしたい", "見積書を注文1件ごとに作って", "注文1件につき1枚の見積書をPDFで作りたい"]) expect(separateUnit(t, C)).toEqual({ row: true });
        for (const t of ["取引先ごとに請求書のPDFを分けて作りたい", "得意先ごとに1枚ずつ見積書を作りたい", "1社につき1枚、見積書を作る", "customerごとに請求書のPDFを作る", "各取引先の請求書を1枚ずつPDFにする"]) expect(separateUnit(t, C)).toEqual({ column: "customer" });
        expect(separateUnit("品名ごとに請求書を分けて、それぞれPDFにしたい", C)).toEqual({ column: "item_name" });
        for (const t of ["取引先ごとに並べて、請求書を印刷したい", "取引先ごとの小計を入れた請求書", "注文を取引先ごとに1枚にまとめて並べた請求書", "注文を取引先ごとに見て、1枚の請求書にまとめたい", "りんごとみかんを載せた請求書", "地域ごとに請求書のPDFを作る", "1件ずつ調べて、ペン以外を請求書にする", "注文を請求書にしたい"]) expect(separateUnit(t, C)).toBeNull();
    });
    it("「会社別に」「注文別に」も分ける依頼と読む。商品は品名の列にする", () => {
        for (const t of ["会社別に分けて、それぞれ見積書をPDFにして", "取引先別の請求書をPDFにする", "得意先別で請求書を出す", "取引先別に1つの請求書を作る"]) expect(separateUnit(t, C)).toEqual({ column: "customer" });
        for (const t of ["商品別に請求書を分ける", "商品ごとに見積書を作る", "品名別に見積書を作る"]) expect(separateUnit(t, C)).toEqual({ column: "item_name" });
        expect(separateUnit("注文別に請求書を作る", C)).toEqual({ row: true });
        for (const t of ["注文1件ごとに別のPDFで見積書を出す", "注文ごとに1つのPDFの請求書にする"]) expect(separateUnit(t, C)).toEqual({ row: true });
        expect(separateUnit("取引先ごとに1つのファイルにまとめる", C)).toEqual({ column: "customer" });
    });
    it("「別」があっても、分けない依頼は分ける依頼と読まない", () => {
        for (const t of ["取引先別に並べて印刷", "会社別の小計を入れた請求書", "会社別に分けた表を1つのPDFにする", "取引先別には分けない請求書", "取引先別に分けずに請求書を作る", "お茶の注文だけ別のPDFにする", "特別に値引きした注文を請求書にする", "種別の列がAの注文を請求書に"]) {
            expect(asksSeparatePdfs(t)).toBe(false);
            expect(separateUnit(t, C)).toBeNull();
        }
    });
});

describe("gatherOrder（「取引先ごとに並べて」の並び順）", () => {
    const C = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }, { name: "tax_class", labelJa: "税区分" }];
    it("並べる列を決める", () => {
        for (const t of ["注文を取引先ごとに並べて、1枚の請求書にまとめたい", "会社別に並べ替えて", "得意先別に、並べる", "得意先ごとにまとめて並べたすべての注文"]) expect(gatherOrder(t, C)?.order).toBe("customer の順");
        expect(gatherOrder("会社別に並べ替えて", C)?.unit).toBe("会社");
        expect(gatherOrder("商品別に整列して", C)?.order).toBe("item_name の順");
        expect(gatherOrder("税区分ごとに並べて", C)?.order).toBe("tax_class の順");
    });
    it("2つ目の並び順を続ける", () => {
        expect(gatherOrder("取引先ごとに並べて、同じ取引先の中では数量の多い順にする", C)?.order).toBe("customer の順、同じ customer の中では qty の降順");
        expect(gatherOrder("品名別に並べ、その中は単価が安い順にする", C)?.order).toBe("item_name の順、同じ item_name の中では price の順");
        expect(gatherOrder("会社別に並べ替えて、会社の中では品名順にする", C)?.order).toBe("customer の順、同じ customer の中では item_name の順");
    });
    it("並べない依頼・読み切れない並び順がある依頼・列が無い言葉は null", () => {
        for (const t of ["取引先ごとに請求書を作る", "品名の順に並べて", "地域ごとに並べて", "注文を並べて", "取引先ごとに並べて、順番に見ていく", "数量の多い順で、取引先ごとに並べて", "取引先ごとに並べて、品名の順、単価の順にする", "取引先ごとに並べて、受付の古い順にする"]) expect(gatherOrder(t, C)).toBeNull();
    });
});

describe("findReportSplitMismatch（PDFを分ける・分けないと、帳票を開始する位置の食い違い）", () => {
    const C = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }];
    const f = (code: string, t: string) => findReportSplitMismatch(code, t, C).map((x) => `${x.line}:${x.message}`);
    const outside = (q = '"') => `const rows = await vja.db.query(${q}SELECT * FROM orders${q});\nconst doc = await vja.report.begin(${q}請求書${q});\nrows.forEach((x) => {\n    doc.cell(${q}明細${q}, 0, ${q}品名${q}, x.item_name);\n});\nconst r = await doc.pdf();`;
    const inside = (head: string) => `const rows = await vja.db.query("SELECT * FROM orders");\n${head}\n    const doc = await vja.report.begin("請求書");\n    doc.cell("明細", 0, "品名", x.item_name);\n    const r = await doc.pdf();\n}`;
    it("分ける依頼で、繰り返しの外で1回だけ開始しているものを指摘する（引用符によらない）", () => {
        for (const q of ['"', "'"]) {
            expect(f(outside(q), "注文を1件につき1枚の請求書にする")[0]).toMatch(/^2:依頼は取得した1行につき1つのPDF/);
            expect(f(outside(q), "取引先ごとに請求書を作る")[0]).toMatch(/^2:依頼はcustomer の値1つにつき1つのPDF/);
        }
    });
    it("分けない依頼で、繰り返しの中で開始しているものを指摘する", () => {
        for (const h of ["for (var i = 0; i < rows.length; i++) {", "for (const x of rows) {", "rows.forEach(async (x) => {"]) expect(f(inside(h), "お茶の注文を請求書にする")[0]).toMatch(/^3:vja\.report\.begin を繰り返しの中で/);
    });
    it("正しい位置・帳票を使わないコード・最初の1回だけ開始する形・繰り返しから呼ぶ関数の中は指摘しない", () => {
        expect(f(outside(), "お茶の注文を請求書にする")).toEqual([]);
        for (const h of ["for (const x of rows) {", "async function make(x) {", "const make = async (x) => {"]) expect(f(inside(h), "注文ごとに請求書を作る")).toEqual([]);
        expect(f("const rows = await vja.db.query('SELECT 1');", "注文ごとに請求書を作る")).toEqual([]);
        expect(f('let doc = null;\nfor (const x of rows) {\n    if (!doc) {\n        doc = await vja.report.begin("請求書");\n    }\n}', "注文を請求書にする")).toEqual([]);
        // 分ける意味かもしれない言い方
        for (const t of ["会社別に請求書を作る", "1件の注文に1枚の請求書を作る", "請求書を取引先で分けて作る"]) expect(f(inside("for (const x of rows) {"), t)).toEqual([]);
        // 並べるだけの依頼は、分ける依頼と数えない
        expect(f(outside(), "取引先ごとに並べて請求書を印刷する")).toEqual([]);
    });
});

describe("findMissingFilter（「ごと」を「AとB」と読まない）", () => {
    const f = (t: string) => findMissingFilter('await vja.db.query("SELECT * FROM orders"); vja.report.begin("請求書")', t, ["品名"], ["請求書"]).map((x) => x.message);
    it("「注文ごとに1つのPDF」は条件ではない。「りんごとみかんの注文」は条件", () => {
        for (const t of ["全部の注文を、注文ごとに1つのPDFの請求書にする", "注文1件ごとに別のPDFで請求書を出したい"]) expect(f(t)).toEqual([]);
        for (const [a, b] of [["りんご", "みかん"], ["たまご", "牛乳"]]) expect(f(`${a}と${b}の注文を請求書にする`)[0]).toContain(`「${a}」と「${b}」`);
    });
});

describe("fixNumberConditionColumns（数字の条件の列の取り違え）", () => {
    const tables = [{ columns: [{ name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }] }];
    const step = (c: string) => `アクション:\n  - orders テーブルから、${c}のレコードを取得する`;
    const f = (c: string, request: string, t: any[] = tables) => fixNumberConditionColumns(step(c), request, t);
    test("依頼文が名指しした列に直す", () => {
        expect(f("qty が「200」以下", "単価が200円以下の注文だけでよい。金額は数量×単価")).toBe(step("price が「200」以下"));
        expect(f("数量 が「200」以下", "単価200円以下の注文")).toBe(step("単価 が「200」以下"));
        expect(f("qty が「1000」以上", "単価が1,000円以上の注文")).toBe(step("price が「1000」以上"));
        expect(f("qty が「100」より大きく price が「200」以下", "単価が100円を超えて200円以下の注文")).toBe(step("price が「100」より大きく price が「200」以下"));
        expect(f("price が「100」以上で qty が「200」未満", "単価が100円以上、200円未満の注文")).toBe(step("price が「100」以上で price が「200」未満"));
        expect(f("qty が「3」以上または qty が「150」以上", "数量が3個以上か単価が150円以上の注文")).toBe(step("qty が「3」以上または price が「150」以上"));
        expect(f("price が「3」以上で qty が「150」以上", "数量が3個以上で単価が150円以上の注文")).toBe(step("qty が「3」以上で price が「150」以上"));
    });
    test("正しい手順・決められない依頼は変えない", () => {
        for (const [c, r] of [
            ["price が「200」以下", "単価が200円以下の注文"],
            ["qty が「550」以上", "数量×単価が550円以上の注文"],
            ["qty が「550」以上", "数量かける単価が550円以上の注文"],
            ["qty が「550」以上", "数量に単価を掛けた額が550円以上の注文"],
            ["qty が「5」以上", "単価が5円以上か、数量が5個以上の注文"],
            ["qty が「5」以上", "単価が5円以上で、数量は5の注文"],
            ["qty が「200」以下", "200以下の注文"],
            ["id が「200」", "単価が200円以下の注文"],
        ]) expect(f(c, r)).toBe(step(c));
        expect(f("qty が「200」以下", "単価が200円以下の注文", [{ columns: tables[0].columns.slice(0, 2) }, { columns: [{ name: "price", labelJa: "単価" }] }])).toBe(step("qty が「200」以下"));
    });
});

test("findDroppedConditions: 「120円以上で200円以下の注文」の「200円以下」を、品名等の値と読まない", () => {
    const code = (sql: string, v: string) => `const doc = await vja.report.begin("請求書");\nconst rows = await vja.db.query("SELECT * FROM orders WHERE ${sql}", [${v}]);`;
    const f = (c: string) => findDroppedConditions(c, "単価が120円以上で200円以下の注文を請求書に載せて印刷したい", [{ name: "price", labelJa: "単価" }], ["請求書"]);
    expect(f(code("price BETWEEN ? AND ?", "120, 200"))).toEqual([]);
    expect(f(code("price >= ?", "120"))[0].message).toContain("200円以下");
});

describe("removeInventedNumberCondition（計算でしか触れていない列の、依頼に無い数字の条件）", () => {
    const columns = [{ name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }, { name: "paid", labelJa: "支払済み" }];
    const step = (c: string) => `アクション:\n  - "orders テーブルから、${c}のレコードを取得する"`;
    const f = (c: string, request: string) => removeInventedNumberCondition(step(c), request, columns);
    const CC5 = "お茶は外して、数量が3個以上の注文の請求書を作る。金額は数量×単価";
    test("ほかの条件を残して、その条件だけを外す", () => {
        expect(f("qty が「3」以上で price が「0」以下", CC5)).toBe(step("qty が「3」以上"));
        expect(f("qty が「3」以上で price が「0」以外で、item_name が「お茶」以外", CC5)).toBe(step("qty が「3」以上で、item_name が「お茶」以外"));
        expect(f("qty が「3」以上で、price が「0」未満で、item_name が「お茶」以外", CC5)).toBe(step("qty が「3」以上で、item_name が「お茶」以外"));
        expect(f("qty が「3」以上且つ price が「0」より大きい", CC5)).toBe(step("qty が「3」以上"));
        expect(f("数量が「0」でなく、item_name が「ノート」以外", "ノートは載せずに、残りの注文を請求書に。金額は数量×単価")).toBe(step("item_name が「ノート」以外"));
        expect(f("item_name が「お茶」以外で price が「0」以下", "お茶以外の注文。金額は数量に単価を掛けた額")).toBe(step("item_name が「お茶」以外"));
    });
    test("依頼にある条件・読み替えかもしれない条件は残す", () => {
        for (const [c, r] of [
            ["qty が「3」以上で price が「150」以上", "数量が3個以上で単価が150円以上の注文。金額は数量×単価"],
            ["qty が「3」以上で price が「0」より大きい", "数量が3個以上で、単価が入っている注文。金額は数量×単価"],
            ["qty が「3」以上で price が「0」より大きい", "数量が3個以上の有料の注文。金額は数量×単価"],
            ["qty が「3」以上で paid が「0」", "数量が3個以上の未払いの注文。金額は数量×単価"],
            ["qty が「3」以上で price が「0」", CC5],
            ["qty が「3」以上または price が「0」以下", CC5],
            ["price が「0」以下", CC5],
        ]) expect(f(c, r)).toBe(step(c));
    });
});

describe("separateUnit（「1件の注文に1枚」「1つの取引先につき1枚」）", () => {
    const columns = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }];
    test("分ける依頼と読む", () => {
        for (const t of ["1件の注文に1枚の請求書を作り、全部PDFで出したい。それぞれ別々のファイルにする", "1件の注文に1枚、請求書を作る", "１件の注文につき請求書を１枚作る", "1つの注文に対して1つのPDFを作る", "一件の伝票に一枚の見積書", "1件の注文に対して1枚の請求書に載せる"]) {
            expect(separateUnit(t, columns)).toEqual({ row: true });
            expect(asksSeparatePdfs(t)).toBe(true);
        }
        for (const t of ["1つの取引先につき1枚の請求書を作る", "1社の顧客に請求書を1通作る"]) expect(separateUnit(t, columns)).toEqual({ column: "customer" });
        expect(separateUnit("1つの商品に1つのPDFを作る", columns)).toEqual({ column: "item_name" });
    });
    test("分けない依頼は変えない", () => {
        for (const t of ["注文を1枚の請求書にまとめる", "1件の注文を1枚の請求書に載せる", "1件の注文に1つの明細を入れて、請求書を1枚作る", "最新の1件の注文を請求書にする", "1件の注文に数量が3個以上の明細があれば請求書を作る"]) {
            expect(separateUnit(t, columns)).toBeNull();
            expect(asksSeparatePdfs(t)).toBe(false);
        }
    });
});

describe("fixProductCondition（「数量×単価が550円以上」を列ごとに分けた条件）", () => {
    const columns = [{ name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }];
    const step = (c: string) => `アクション:\n  - orders テーブルから、${c}のレコードを取得する`;
    const f = (c: string, request: string, cols = columns) => fixProductCondition(step(c), request, cols);
    const both = "qty が「550」以上で price が「550」以上";
    test("計算の条件1つに直す", () => {
        for (const t of ["数量×単価が550円以上の注文。金額は数量×単価", "数量と単価を掛けた額が550円以上の注文", "数量に単価をかけた金額が550円以上の注文", "数量と単価の積が550円以上の注文", "金額が550円以上の注文だけ載せる。金額は数量×単価", "金額は数量×単価。注文の金額が550円以上のものを載せる"])
            expect(f(both, t)).toBe(step("qty×price が「550」以上"));
        expect(f("qty が「550」以上", "単価×数量が550円以上の注文")).toBe(step("price×qty が「550」以上"));
        expect(f("qty が「1000」より大きく、price が「1000」より大きい", "数量×単価が1,000円を超える注文")).toBe(step("qty×price が「1000」より大きい"));
        expect(f(both + "で、item_name が「ペン」以外", "ペンは除いて、数量×単価が550円以上の注文")).toBe(step("qty×price が「550」以上で、item_name が「ペン」以外"));
    });
    test("列ごとの条件の依頼・決められない依頼は変えない", () => {
        for (const t of ["単価が550円以上の注文。金額は数量×単価", "数量が550個以上で単価が550円以上の注文。金額は数量×単価", "数量×単価が300円以上の注文", "数量×単価が550円以上か、単価が550円以上の注文"]) expect(f(both, t)).toBe(step(both));
        for (const c of ["price × qty が「550」以上", "qty×price が「550」以上", "qty が「1」以上で price * qty が「550」以上"]) expect(f(c, "数量×単価が550円以上の注文")).toBe(step(c));
        expect(f("qty が「550」以上または price が「550」以上", "数量×単価が550円以上の注文")).toBe(step("qty が「550」以上または price が「550」以上"));
        expect(f("amount が「550」以上", "金額が550円以上の注文。金額は数量×単価", [...columns, { name: "amount", labelJa: "金額" }])).toBe(step("amount が「550」以上"));
    });
});

describe("separateUnit（「会社別請求書」）", () => {
    const columns = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }];
    test("「別」の直後に書類の名前が続く時も、分ける依頼と読む", () => {
        for (const [t, column] of [["会社別請求書をPDFで作る", "customer"], ["取引先別見積書を作りたい", "customer"], ["商品別納品書を出す", "item_name"]]) {
            expect(separateUnit(t, columns)).toEqual({ column });
            expect(asksSeparatePdfs(t)).toBe(true);
        }
    });
    test("1つの表を指す言い方・1枚にまとめる依頼・単位でない「別」は分けない", () => {
        for (const t of ["会社別一覧表を作る", "商品別売上報告書を作る", "会社別請求書一覧を作る", "会社別請求書の件数を表示する", "会社別請求書を1枚にまとめる", "個別請求書を作る", "特別請求書を作る"]) {
            expect(separateUnit(t, columns)).toBeNull();
            expect(asksSeparatePdfs(t)).toBe(false);
        }
    });
});

describe("列の名前と違う言葉の依頼（「値段」「個数」「お客さん」）", () => {
    const columns = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }];
    const step = (c: string) => `アクション:\n  - "orders テーブルから、${c}のレコードを取得する"`;
    test("normalizeColumnWords: 列が1つに決まる時だけ、列の日本語名にする", () => {
        expect(normalizeColumnWords("お値段が200円以下で個数が3個以上。金額は個数×価格", columns)).toBe("単価が200円以下で数量が3個以上。金額は数量×単価");
        const two = [{ name: "sell", labelJa: "販売価格" }, { name: "buy", labelJa: "仕入価格" }];
        expect(normalizeColumnWords("価格が200円以下", two)).toBe("価格が200円以下");
        expect(normalizeColumnWords("値段が200円以下", two)).toBe("値段が200円以下");
        expect(normalizeColumnWords("価格が200円以下", [{ name: "price", labelJa: "価格" }])).toBe("価格が200円以下");
        expect(normalizeColumnWords("個数が3個以上", [{ name: "stock", labelJa: "在庫数" }])).toBe("個数が3個以上");
    });
    test("置き換えた依頼文で、数字の条件を直せる（「」の無い数字も）", () => {
        const r1 = normalizeColumnWords("個数が3個以上の注文だけを見積書に。金額は個数×値段", columns), r2 = normalizeColumnWords("個数×値段が400円以上の注文。金額は個数×値段", columns);
        expect(removeInventedNumberCondition(step("qty が「3」以上で、price が「0」以下"), r1, columns)).toBe(step("qty が「3」以上"));
        expect(removeInventedNumberCondition(step("qty が 3 以上で price が 0 以下"), r1, columns)).toBe(step("qty が 3 以上"));
        expect(removeInventedNumberCondition(fixProductCondition(step("qty が 1000 以上で price が 400 以上"), r2, columns), r2, columns)).toBe(step("qty×price が 400 以上"));
        expect(fixProductCondition(step("qty が 4000 以上"), r2, columns)).toBe(step("qty が 4000 以上"));
    });
    test("separateUnit: 「お客さんごと」「お客さま別に」", () => {
        for (const t of ["お客さんごとに請求書を1枚ずつ作る", "お客さま別に請求書を作る", "お客様ごとに請求書を作る"]) expect(separateUnit(t, columns)).toEqual({ column: "customer" });
    });
});

describe("addDroppedNumberConditions（手順から抜けた数字の条件）", () => {
    const tables = [{ name: "orders", columns: [{ name: "customer", labelJa: "取引先" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }] }];
    const all = "説明: 依頼文\nアクション:\n  - orders テーブルの全件を取得する\n  - 取得した各行を入れる";
    const f = (request: string, y = all) => addDroppedNumberConditions(y, request, tables);
    const want = (c: string) => all.replace("の全件を", `から、${c}レコードを`);
    test("全件の取得に、依頼文の条件を補う", () => {
        expect(f("単価が150円以上の注文を、取引先ごとに別々の請求書に。金額は数量×単価")).toBe(want("price が「150」以上の"));
        expect(f("数量が３個未満の注文")).toBe(want("qty が「3」未満の"));
        expect(f("単価が1,000円を超える注文")).toBe(want("price が「1000」より大きい"));
        expect(f("単価が100円より高く200円以下の注文")).toBe(want("price が「100」より大きく price が「200」以下の"));
        expect(f("数量が2個以上で単価が150円より安い注文")).toBe(want("qty が「2」以上で price が「150」より小さい"));
        expect(f("単価が150円以上の注文", all.replace("を取得", "を customer の順に取得"))).toBe(want("price が「150」以上の").replace("を取得", "を customer の順に取得"));
    });
    test("条件が入力チェックの欄にだけある時も補う", () => {
        const y = all.replace("アクション:", "入力チェック: 単価が200円以下\nアクション:");
        expect(f("単価が200円以下の注文だけでよい", y)).toBe(y.replace("の全件を", "から、price が「200」以下のレコードを"));
    });
    test("決められない依頼・条件が手順にある時は変えない", () => {
        for (const t of ["全部の注文", "単価が200円以上の注文は除く", "単価が200円以上の注文は載せない", "数量が3個以上か、単価が200円以上の注文", "数量が3個以上または単価が200円以上の注文", "数量×単価が400円以上の注文", "数量と単価を掛けた額が400円以上の注文", "単価が150円以上で、数量×単価が400円以上の注文", "150円以上の注文", "単価200円の注文と数量2個の注文", "注文が3件以上ある時だけ"]) expect(f(t)).toBe(all);
        const branch = all + "\n      - 単価が 150 以上の場合: 明細に加える";
        expect(f("単価が150円以上なら明細に加える", branch)).toBe(branch);
        const two = all + "\n  - items テーブルの全件を取得する";
        expect(f("単価が150円以上の注文", two)).toBe(two);
    });
});

describe("fixStepTableName（手順の、日本語で呼んだ表の名前）", () => {
    const y = (step: string) => `説明: 注文の全件を取得する\nアクション:\n  - ${step}\n  - 取得した各行を入れる`;
    const f = (step: string, request = "注文を請求書にしたい", tables = ["orders"]) => fixStepTableName(y(step), request, tables, ["testResultGrid", "一覧表示"]);
    test("実際の表の名前にする", () => {
        for (const s of ["注文の全件を取得する", "注文一覧の全行データを取得する", "注文の明細 テーブルの全件を取得する", "注文の明細 テーブルから、全件を取得する"]) expect(f(s)).toBe(y("orders テーブルの全件を取得する"));
        expect(f("注文の明細 テーブルの全件を customer の順に取得する")).toBe(y("orders テーブルの全件を customer の順に取得する"));
        expect(f("注文の中から、数量が3個以上のレコードを取得する")).toBe(y("orders テーブルから、数量が3個以上のレコードを取得する"));
        expect(f("注文の明細から、取引先が「佐藤工業」のレコードを取得する")).toBe(y("orders テーブルから、取引先が「佐藤工業」のレコードを取得する"));
    });
    test("正しい名前・部品・入力・画面の一覧・表が2つの時は変えない", () => {
        for (const s of ["orders テーブルの全件を取得する", "testResultGrid の全行データを取得する", "一覧表示の全行データを取得する", "選択行から、値を取得する", "入力欄から、値を取得する", "名前の入力値を取得する"]) expect(f(s)).toBe(y(s));
        expect(f("注文一覧の全行データを取得する", "一覧に表示されている注文を印刷したい")).toBe(y("注文一覧の全行データを取得する"));
        expect(f("注文の全件を取得する", "注文を請求書にしたい", ["orders", "items"])).toBe(y("注文の全件を取得する"));
        const two = y("注文の全件を取得する\n  - 商品の全件を取得する");
        expect(fixStepTableName(two, "注文", ["orders"], [])).toBe(two);
    });
});

describe("fixNameConditionColumns（手順から抜けた、絞り込む名前）", () => {
    const columns = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }];
    const y = (step: string, more = "") => `アクション:\n  - ${step}\n  - 帳票「請求書」の差し込み「請求先」に 山田商店 を入れる${more}`;
    const f = (step: string, request = "山田商店の注文で請求書を作りたい", kinds: any = { 山田商店: "party" }, ex: string[] = []) => fixNameConditionColumns(y(step), request, columns, ["orders"], kinds, ex);
    test("取得の条件に足す", () => {
        expect(f("orders テーブルの全件を取得する")).toBe(y("orders テーブルから、customer が「山田商店」のレコードを取得する"));
        expect(f("orders テーブルの全件を id の順に取得する")).toBe(y("orders テーブルから、customer が「山田商店」のレコードを id の順に取得する"));
        expect(f("orders テーブルから、qty が「3」以上のレコードを取得する")).toBe(y("orders テーブルから、customer が「山田商店」で、qty が「3」以上のレコードを取得する"));
    });
    test("足した後なら、依頼に無い数字の条件を外せる", () => {
        const t = "山田商店の注文で見積書を作ってほしい。金額は単価に数量を掛けた値", cs = [...columns, { name: "price", labelJa: "単価" }], before = y("orders テーブルから、数量 が「1000」以上のレコードを取得する");
        expect(removeInventedNumberCondition(before, t, cs)).toBe(before);
        expect(removeInventedNumberCondition(fixNameConditionColumns(before, t, cs, ["orders"], { 山田商店: "party" }), t, cs)).toBe(y("orders テーブルから、customer が「山田商店」のレコードを取得する"));
    });
    test("もうある・場合分けにある・または・名前が2つの時は足さない", () => {
        for (const s of ["orders テーブルから、customer が「山田商店」のレコードを取得する", "orders テーブルから、qty が「3」または qty が「5」のレコードを取得する"]) expect(f(s)).toBe(y(s));
        const branch = y("orders テーブルの全件を取得する", "\n      - customer が「山田商店」の場合: 明細に入れる");
        expect(fixNameConditionColumns(branch, "山田商店の注文なら入れる", columns, ["orders"], { 山田商店: "party" })).toBe(branch);
        expect(f("orders テーブルの全件を取得する", "山田商店の注文とノートの注文", { 山田商店: "party", ノート: "item" })).not.toContain("「山田商店」で、");
    });
});

describe("removeImpossibleCondition（あり得ない取得の条件）", () => {
    const columns = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }];
    const f = (cond: string, request = "ノートの注文で見積書を作って。金額は数量×単価") => removeImpossibleCondition(`  - orders テーブルから、${cond}取得する`, request, columns, ["品名", "数量", "単価", "amount"]);
    const all = "  - orders テーブルの全件を取得する", y = (c: string) => `  - orders テーブルから、${c}取得する`;
    test("帳票にだけある列・敬称だけの値の条件を外す", () => {
        for (const c of ["amount が「0」以外のレコードを", "amount が「金額」のレコードを", "amount が「0」のレコードを", "customer が「各位」のレコードを", "customer が「お客様各位」のレコードを"]) expect(f(c)).toBe(all);
        expect(f("amount が「null」または「0」のレコードを除き、id の順に")).toBe("  - orders テーブルの全件を id の順に取得する");
        expect(f("customer が「各位」のレコードを qty の順に")).toBe("  - orders テーブルの全件を qty の順に取得する");
        expect(f("item_name が「ノート」で、amount が「0」以外のレコードを")).toBe(y("item_name が「ノート」のレコードを"));
        expect(f("amount が「0」以外で、item_name が「ノート」のレコードを")).toBe(y("item_name が「ノート」のレコードを"));
    });
    test("表にある列・取引先の名前・依頼文にある数字の条件は残す", () => {
        for (const c of ["item_name が「ノート」のレコードを", "数量 が「3」以上のレコードを", "customer が「山田商店」のレコードを", "customer が「山田商店様」のレコードを", "qty が「0」でないレコードを id の順に"]) expect(f(c)).toBe(y(c));
        expect(f("amount が「500」以上のレコードを", "金額が500円以上の注文")).toBe(y("amount が「500」以上のレコードを"));
        expect(f("item_name が「ノート」で、amount が「500」以上のレコードを", "ノートの注文で、金額が５００円以上のもの")).toBe(y("item_name が「ノート」で、amount が「500」以上のレコードを"));
    });
});

describe("addMissingFieldSteps（手順から抜けた、値の決まっている差し込み）", () => {
    const pdf = '  - 帳票「請求書」のPDFを作成する', y = (...s: string[]) => ["説明: 請求先は「各位」", "アクション:", "  - orders テーブルの全件を取得する", ...s].join("\n");
    const f = (request: string, yaml = y(pdf)) => addMissingFieldSteps(yaml, request, "請求書", ["請求先", "発行日"]);
    const step = (v: string) => `  - 帳票「請求書」の差し込み「請求先」に 「${v}」 を入れる`;
    test("PDFを作る手順の前に足す", () => {
        expect(f("請求書を作ってほしい。請求先は「関係者各位」、金額は数量×単価")).toBe(y(step("関係者各位"), pdf));
        for (const t of ["請求先に「各位」と入れる", "請求先には「各位」を入れて", "請求先を「各位」にして", "請求先も「各位」にする"]) expect(f(t)).toBe(y(step("各位"), pdf));
        const quoted = y('  - "帳票「請求書」のPDFを作成する"');
        expect(f("請求先は「各位」", quoted)).toBe(y('  - "帳票「請求書」の差し込み「請求先」に 「各位」 を入れる"', '  - "帳票「請求書」のPDFを作成する"'));
        const loop = y("  - グループごとに以下を繰り返す:", "      - 帳票「請求書」のPDFを作成する");
        expect(f("請求先は「各位」", loop)).toBe(y("  - グループごとに以下を繰り返す:", "    " + step("各位"), "      - 帳票「請求書」のPDFを作成する"));
    });
    test("もうある・値が決まらない・PDFの手順が1つでない時は変えない", () => {
        for (const t of ["請求先は取引先の名前", "請求先は「御中」ではなく「各位」", "請求先が「各位」の注文", "請求先は「各位」の場合だけ印刷", "宛先は「各位」", ""]) expect(f(t)).toBe(y(pdf));
        const has = y(step("各位"), pdf), two = y(pdf, pdf), none = y();
        for (const s of [has, two, none]) expect(f("請求先は「各位」", s)).toBe(s);
    });
});

describe("差し込みの値での絞り込みと、「〜以外」", () => {
    const C = [{ name: "id" }, { name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "tax_class", labelJa: "税区分" }];
    const f = (cond: string, request: string) => removeImpossibleCondition(`  - orders テーブルから、${cond}取得する`, request, C, ["品名", "amount"], ["請求先", "発行日"]), all = "  - orders テーブルの全件を取得する";
    test("載せる行を決める言葉が別にある時は、差し込みの値での絞り込みを外す", () => {
        expect(f("customer が「営業部」のレコードを", "お茶とペンの注文を請求書に載せて印刷したい。請求先には「営業部」と入れる")).toBe(all);
        expect(f("customer が「営業部」のレコードを", "注文を全部載せた請求書。請求先は「営業部」")).toBe(all);
        expect(f("customer が「営業部」のレコードを", "ノート以外の注文で請求書を。請求先は「営業部」")).toBe(all);
        expect(f("qty が「3」以上で、customer が「営業部」のレコードを", "数量が3個以上の注文で請求書を。請求先は「営業部」")).toBe("  - orders テーブルから、qty が「3」以上のレコードを取得する");
    });
    test("値が依頼文の別の所にもある・載せる行を決める言葉が無い時は残す", () => {
        const s = "customer が「山田商店」のレコードを", keep = `  - orders テーブルから、${s}取得する`;
        expect(f(s, "山田商店の注文で請求書を。請求先は「山田商店」")).toBe(keep);
        expect(f(s, "注文を単価の安い順に並べた請求書。請求先は「山田商店」")).toBe(keep);
    });
    test("「ノート以外の注文」を、除く条件として読む", () => {
        const names = (t: string) => conditionNames(t, C, ["orders", "請求書", "請求先"]);
        for (const t of ["ノート以外の注文を載せる", "請求書を作る。「ノート」以外を載せて", "ノート以外の商品だけで請求書を"]) expect(names(t)).toEqual([{ name: "ノート", exclude: true }]);
        for (const t of ["軽減税率以外の注文を請求書に", "それ以外の注文を載せる", "ペンとお茶以外の注文を請求書に", "取引先以外を載せる"]) expect(names(t)).toEqual([]);
        const y = "アクション:\n  - orders テーブルの全件を取得する", t = "ノート以外の注文を載せる";
        for (const c of ["customer が 'ノート'", "tax_class が 'ノート'", "tax_class が「ノート」", "税区分 が「ノート」"]) expect(fixNameConditionColumns(`アクション:\n  - "orders テーブルから、${c} 以外のレコードを取得する"`, t, C, ["orders"], { ノート: "item" }, ["ノート"])).toBe(`アクション:\n  - "orders テーブルから、item_name が「ノート」 以外のレコードを取得する"`);
        expect(fixNameConditionColumns(y, t, C, ["orders"], { ノート: "item" }, ["ノート"])).toBe("アクション:\n  - orders テーブルから、item_name が「ノート」以外のレコードを取得する");
    });
});

describe("「ペンとノートの注文」（名前が2つの条件）", () => {
    const C = [{ name: "id" }, { name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "tax_class", labelJa: "税区分" }];
    const all = "アクション:\n  - orders テーブルの全件を取得する", both = "アクション:\n  - orders テーブルから、item_name が「ペン」または item_name が「ノート」のレコードを取得する";
    const names = (t: string) => conditionNames(t, C, ["orders", "請求書", "請求先", "発行日"]).map((n) => n.name);
    const f = (y: string, t: string, k: any = { ペン: "item", ノート: "item" }) => fixNameConditionColumns(y, t, C, ["orders"], k);
    test("2つの名前を読み、全件を取る手順に補う", () => {
        for (const t of ["ペンとノートの注文で請求書を作る", "請求書にペンとノートの注文を載せる", "「ペン」と「ノート」の商品を請求書に"]) { expect(names(t)).toEqual(["ペン", "ノート"]); expect(f(all, t)).toBe(both); }
    });
    test("読まない・補わない言い方", () => {
        for (const t of ["ペンとノート以外の注文を請求書に", "ペンとノートの注文は除いて請求書に", "取引先と品名の明細を請求書に", "今日と昨日の注文を請求書に", "標準税率と軽減税率の注文を請求書に", "住所と電話を入れた請求書", "入力欄が空のときは全部の商品を請求書に", "何も無いときは全部の注文を請求書に"]) expect(names(t).filter((n) => !/^(?:ペン|ノート)$/.test(n))).toEqual([]);
        expect(f(all, "ペンとノートの注文は除いて請求書に")).toBe(all);
        const t = "ペンとノートの注文で請求書を作る", has = all.replace("の全件を", "から、qty が「3」以上のレコードを");
        expect(f(has, t)).toBe(has);
        expect(f(both, t)).toBe(both);
        expect(f(all, t, { ペン: "item" })).toBe(all); // 片方しか分からない時
        expect(f(all, "山田商店とペンの注文で請求書を作る", { 山田商店: "party", ペン: "item" })).toBe(all); // 列が違う時
    });
});

describe("fixReportNames（帳票名の代わりに書かれた日本語の呼び名）", () => {
    const d = (name: string, description?: string) => ({ name, description, pages: [] }) as any;
    const inv = d("invoice", "請求書。取引先へ送る"), quo = d("quotation", "見積書。取引先へ出す");
    const c = (n: string) => `const doc = await vja.report.begin("${n}");`;
    test("使う帳票の説明にある呼び名を、帳票名に直す（begin・pdf）", () => {
        expect(fixReportNames(c("請求書"), [inv, quo], ["invoice"])).toBe(c("invoice"));
        expect(fixReportNames("const r = await vja.report.pdf('見積書', { head: {} });", [inv, quo], ["invoice", "quotation"])).toBe("const r = await vja.report.pdf('quotation', { head: {} });");
    });
    test("説明の最初の文がその呼び名の帳票を、途中に出てくるだけの帳票より優先する", () => {
        const dn = d("delivery_note", "納品書。見積書の内容を納品する");
        expect(fixReportNames(c("見積書"), [dn, quo], ["quotation"])).toBe(c("quotation"));
        expect(fixReportNames(c("見積書"), [dn, quo], ["delivery_note"])).toBe(c("見積書"));
    });
    test("正しい名前・変数の名前は変えない", () => {
        for (const s of [c("invoice"), "const doc = await vja.report.begin(name);", 'vja.app.toast("請求書");']) expect(fixReportNames(s, [inv], ["invoice"])).toBe(s);
        expect(fixReportNames(c("請求書"), [d("請求書"), inv], ["請求書"])).toBe(c("請求書"));
    });
    test("使わない帳票のこと・どれか決まらない・説明に無い時は変えない", () => {
        expect(fixReportNames(c("見積書"), [inv, quo], ["invoice"])).toBe(c("見積書"));
        expect(fixReportNames(c("見積書"), [inv], ["invoice"])).toBe(c("見積書"));
        expect(fixReportNames(c("請求書"), [inv, d("invoice2", "請求書。控え")], ["invoice"])).toBe(c("請求書"));
        expect(fixReportNames(c("請求書"), [d("invoice")], ["invoice"])).toBe(c("請求書"));
    });
});

describe("分かれた取得・条件に入った並び順（37回目）", () => {
    const C = [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }, { name: "qty", labelJa: "数量" }, { name: "price", labelJa: "単価" }];
    const K = { ノート: "item", ペン: "item" } as any, step = (s: string) => `アクション:\n  - ${s}\n  - 取得した各行を入れる`;
    const fix = (y: string, t: string, k = K) => fixNameConditionColumns(y, t, C, ["orders"], k);
    const two = 'アクション:\n  - "orders テーブルから、customer が \'ノート\' のレコードを qty の順に取得する"\n  - "orders テーブルから、customer が \'ペン\' のレコードを qty の順に取得する"\n  - 取得した各行を入れる';
    test("値だけ違う2つの取得を、1つにまとめる", () => {
        for (const t of ["ノートの注文とペンの注文を、得意先ごとに並べて", "ノートとペンの注文を、得意先ごとに並べて"]) expect(fix(two, t)).toMatch(/^アクション:\n  - "orders テーブルから、item_name が「ノート」または「ペン」\s?のレコードを qty の順に取得する"\n  - 取得した各行を入れる$/);
    });
    test("依頼に無い名前を作って分けた取得を、依頼の2つの名前に直す", () => {
        const made = two.replace("'ノート'", "'会社A'").replace("'ペン'", "'会社B'"), t = "ノートの注文とペンの注文を、会社ごとに並べて";
        const want = /^アクション:\n  - "orders テーブルから、item_name が「ノート」または「ペン」\s?のレコードを qty の順に取得する"\n  - 取得した各行を入れる$/;
        expect(fix(made, t)).toMatch(want);
        expect(fix(made.replace("  - 取得した", "  - \"orders テーブルから、customer が '会社C' のレコードを qty の順に取得する\"\n  - 取得した"), t)).toMatch(want);
        expect(fix(made, "ノートの注文とペンの注文と、会社Aの注文")).not.toContain("または");
        expect(fix(made.replace(/customer/g, "qty"), t)).not.toContain("または");
    });
    test("順番の指定がある・間に別の手順がある・条件がほかも違う時は、まとめない", () => {
        expect(fix(two, "ノートの注文とペンの注文を載せたい。ノートを先に")).not.toContain("または");
        expect(fix(two.replace('"\n  - "orders', '"\n  - 明細に入れる\n  - "orders'), "ノートの注文とペンの注文を、得意先ごとに並べて")).not.toContain("または");
        expect(fix(two.replace("qty の順", "price の順"), "ノートの注文とペンの注文を、得意先ごとに並べて")).not.toContain("または");
    });
    test("条件に入った「降順」を、並び順に直す。ほかの条件は残す", () => {
        const f = (s: string) => fixOrderCondition(step(s), C);
        expect(f("orders テーブルから、qty が「降順」のレコードを取得する")).toBe(step("orders テーブルの全件を qty の降順に取得する"));
        expect(f("orders テーブルから、数量 が「降順」のレコードを id の順に取得する")).toBe(step("orders テーブルの全件を 数量 の降順に取得する"));
        expect(f("orders テーブルから、price が「降順」で、item_name が「お茶」以外のレコードを取得する")).toBe(step("orders テーブルから、item_name が「お茶」以外のレコードを price の降順に取得する"));
        expect(f("orders テーブルから、item_name が「お茶」以外で、price が「昇順」のレコードを取得する")).toBe(step("orders テーブルから、item_name が「お茶」以外のレコードを price の昇順に取得する"));
        for (const s of ["orders テーブルから、memo が「降順」のレコードを取得する", "orders テーブルから、qty が「3」以上のレコードを取得する"]) expect(f(s)).toBe(step(s));
    });
    test("並び順だけの手順に、2つの名前の条件を足す（並び順は残す）", () => {
        expect(fix(step("orders テーブルの全件を qty の降順に取得する"), "ノートの注文とペンの注文を、数量の多い順に並べて")).toBe(step("orders テーブルから、item_name が「ノート」または「ペン」のレコードを qty の降順に取得する"));
    });
});
