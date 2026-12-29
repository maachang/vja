import { describe, expect, test } from "bun:test";
import { findInventedReportRows, findReportCodeIssues, fixReportFieldNames, fixReportHeaderRows, removeInventedReportFields } from "./report-code-check";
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
    test("見出しの行と +1 をまとめて直す。ほかの書き込みが混ざる時は変えない", () => {
        const H = 'doc.cell("明細", 0, "name", "商品名");\ndoc.cell("明細", 0, "分類", "分類");\n', D = (n: string) => `for (var i = 0; i < a.length; i++) {\n  doc.cell("明細", ${n}, "name", a[i].name);\n}`;
        expect(fixReportHeaderRows(B + H + D("i + 1"), [def])).toBe(B + D("i"));
        for (const c of [B + H + D("i"), B + D("i + 1"), B + H + D("i + 1") + '\ndoc.cell("明細", 9, "name", total);']) expect(fixReportHeaderRows(c, [def])).toBe(c);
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
