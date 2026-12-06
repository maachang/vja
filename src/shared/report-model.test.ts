// src/shared/report-model.test.ts
// 帳票モデルの用紙サイズ・旧形式の読み替え・定義の検査・名前の照合・ページ割り当て・書式のユニットテスト
import { describe, test, expect } from "bun:test";
import {
    pageSizeMm, normalizeReportDef, checkReportDef, buildReportSchema, checkReportData, planPages, formatValue,
    type ReportDef, type ReportTable,
} from "./report-model";

const T = (name: string, rows: number, cols = ["品名", "金額"]): ReportTable => ({
    name, x: 10, y: 50, headerH: 8, rowH: 8, rows, columns: cols.map((c) => ({ key: c, title: c, w: 50 })),
});
// 1=書類(振込先3行) 2=一覧(明細。1ページ5件) 3=書類(合計)
const def: ReportDef = {
    name: "請求書",
    pages: [
        { kind: "doc", items: [{ type: "field", key: "客先", x: 0, y: 0 }], tables: [T("振込先", 3, ["銀行名"])] },
        { kind: "list", items: [{ type: "field", key: "請求番号", x: 0, y: 0 }], tables: [T("明細", 5)] },
        { kind: "doc", items: [{ type: "field", key: "請求番号", x: 0, y: 0 }, { type: "field", key: "合計", x: 0, y: 10 }] },
    ],
};

describe("pageSizeMm", () => {
    test("A4縦・横、自由指定", () => {
        expect(pageSizeMm({ size: "A4" })).toEqual({ w: 210, h: 297 });
        expect(pageSizeMm({ size: "a4", orient: "landscape" })).toEqual({ w: 297, h: 210 });
        expect(pageSizeMm({ size: { w: 100, h: 150 } })).toEqual({ w: 100, h: 150 });
        expect(pageSizeMm(undefined)).toEqual({ w: 210, h: 297 });
    });
    test("未対応の用紙はエラー", () => {
        expect(() => pageSizeMm({ size: "A9" })).toThrow("未対応の用紙サイズ");
    });
});

describe("normalizeReportDef: 旧形式の読み替え", () => {
    test("新形式はそのまま", () => {
        expect(normalizeReportDef(def)).toBe(def);
    });
    test("onlyがあれば書類ページ1つ（表の名前は「明細」）", () => {
        const old = { name: "x", layouts: { only: { items: [{ type: "label", text: "a", x: 0, y: 0 }], table: { x: 0, y: 0, headerH: 5, rowH: 5, rows: 4, columns: [] } }, first: {} } };
        const n = normalizeReportDef(old);
        expect(n.pages.length).toBe(1);
        expect(n.pages[0].kind).toBe("doc");
        expect(n.pages[0].tables?.[0].name).toBe("明細");
        expect((n as any).layouts).toBeUndefined();
    });
    test("onlyが無ければ、firstを一覧ページ1つ（表が無ければ書類ページ）", () => {
        const a = normalizeReportDef({ name: "x", layouts: { first: { table: { x: 0, y: 0, headerH: 5, rowH: 5, rows: 5, columns: [] } }, rest: {} } });
        expect(a.pages.map((p) => p.kind)).toEqual(["list"]);
        const b = normalizeReportDef({ name: "x", layouts: { first: { items: [] } } });
        expect(b.pages.map((p) => p.kind)).toEqual(["doc"]);
    });
});

describe("checkReportDef", () => {
    test("正しい定義はエラー無し", () => {
        expect(checkReportDef(def)).toEqual([]);
    });
    test("ページが無い・表の名前なし・重複・一覧ページに表が2つ・列名重複", () => {
        expect(checkReportDef({ name: "x", pages: [] }).length).toBe(1);
        const e = checkReportDef({
            name: "x",
            pages: [
                { kind: "doc", tables: [{ ...T("A", 1), name: undefined }, T("B", 1, ["c", "c"])] },
                { kind: "list", tables: [T("B", 1), T("C", 1)] },
            ],
        });
        expect(e.join("\n")).toContain("名前がありません");
        expect(e.join("\n")).toContain("列名「c」が重複");
        expect(e.join("\n")).toContain("表の名前「B」が重複");
        expect(e.join("\n")).toContain("一覧ページなので、表は1つだけ");
    });
});

describe("buildReportSchema", () => {
    test("差し込みの名称（重複なし）と、表の名前・列名・行数(一覧は-1)", () => {
        const s = buildReportSchema(def);
        expect(s.fields).toEqual(["客先", "請求番号", "合計"]);
        expect(s.tables).toEqual([
            { name: "振込先", columns: ["銀行名"], limit: 3, kind: "doc" },
            { name: "明細", columns: ["品名", "金額"], limit: -1, kind: "list" },
        ]);
    });
});

describe("checkReportData", () => {
    const s = buildReportSchema(def);
    test("正しいデータはエラー無し", () => {
        expect(checkReportData(s, { 客先: "A" }, { 明細: [{ 品名: "a", 金額: 1 }], 振込先: [{ 銀行名: "x" }] })).toEqual([]);
        expect(checkReportData(s, undefined, undefined)).toEqual([]);
    });
    test("存在しない差し込み・表・列は、有効な名前を添えて、まとめて返す", () => {
        const e = checkReportData(s, { 客先2: "A" }, { 明細2: [], 明細: [{ 品名2: 1 }] }).join("\n");
        expect(e).toContain("差し込み「客先2」はありません（ある名前: 客先, 請求番号, 合計）");
        expect(e).toContain("表「明細2」はありません（ある表: 振込先, 明細）");
        expect(e).toContain("表「明細」に列「品名2」はありません（ある列: 品名, 金額）");
    });
    test("行数固定の表は上限を超えるとエラー、一覧の表は何行でもよい", () => {
        expect(checkReportData(s, {}, { 振込先: [{}, {}, {}, {}] }).join("\n")).toContain("3行までです");
        expect(checkReportData(s, {}, { 明細: Array.from({ length: 1000 }, () => ({})) })).toEqual([]);
    });
    test("行が配列でない・オブジェクトでない", () => {
        expect(checkReportData(s, {}, { 明細: "x" as any }).join("")).toContain("配列");
        expect(checkReportData(s, {}, { 明細: [1 as any] }).join("")).toContain("オブジェクトではありません");
    });
});

describe("planPages: 書類=1ページ、一覧=件数に応じて繰り返し", () => {
    const plan = (n: number) => planPages(def.pages, () => n).map((p) => `${p.pageIndex}:${p.from}-${p.to}`);
    test("行が0でも、一覧は1ページ", () => {
        expect(plan(0)).toEqual(["0:0-0", "1:0-0", "2:0-0"]);
    });
    test("1ページの件数(5)以内なら1ページ、超えると次のページ", () => {
        expect(plan(5)).toEqual(["0:0-0", "1:0-5", "2:0-0"]);
        expect(plan(6)).toEqual(["0:0-0", "1:0-5", "1:5-6", "2:0-0"]);
        expect(plan(12)).toEqual(["0:0-0", "1:0-5", "1:5-10", "1:10-12", "2:0-0"]);
    });
    test("全ての行が、順に1回ずつ割り当たる", () => {
        for (let n = 0; n < 60; n++) {
            const ps = planPages(def.pages, () => n).filter((p) => p.pageIndex === 1);
            let pos = 0;
            for (const p of ps) { expect(p.from).toBe(pos); pos = p.to; }
            expect(pos).toBe(n);
        }
    });
    test("ページ定義が無い・一覧の件数が0はエラー", () => {
        expect(() => planPages([], () => 0)).toThrow("1つもありません");
        expect(() => planPages([{ kind: "list", tables: [T("明細", 0)] }], () => 3)).toThrow("件数(rows)が0");
    });
});

describe("formatValue", () => {
    test("桁区切り・非数値・空", () => {
        expect(formatValue(1234567, "comma")).toBe("1,234,567");
        expect(formatValue("1,200", "comma")).toBe("1,200");
        expect(formatValue("abc", "comma")).toBe("abc");
        expect(formatValue(null)).toBe("");
        expect(formatValue(12)).toBe("12");
    });
});

describe("テキスト部品の本文の差し込み", () => {
    const d = (text: string): ReportDef => ({ name: "x", pages: [{ kind: "doc", items: [{ type: "field", key: "客先", x: 0, y: 0 }, { type: "textarea", x: 0, y: 10, w: 50, h: 20, text }] }] });
    test("本文の{{名前}}も差し込みの名称に数える（同じ名前は1つ）", () => {
        expect(buildReportSchema(d("{{客先}}様\n{{合計}}円 {{合計}}")).fields).toEqual(["客先", "合計"]);
    });
    test("本文の不正なタグは、定義の検査でエラーになる", () => {
        const errs = checkReportDef(d("[color=red]赤[/color] [size=0]"));
        expect(errs.some((e) => e.includes("テキスト") && e.includes("color=red"))).toBe(true);
        expect(errs.some((e) => e.includes("size=0"))).toBe(true);
        expect(checkReportDef(d("# 題\n**ok** {{客先}}"))).toEqual([]);
    });
    test("本文にある名前以外のデータは、照合でエラーになる", () => {
        const sch = buildReportSchema(d("{{合計}}"));
        expect(checkReportData(sch, { 合計: 1 }, {})).toEqual([]);
        expect(checkReportData(sch, { 税: 1 }, {})[0]).toContain("「税」はありません");
    });
});

// 全ページ共通のページ番号（ヘッダ/フッタ）
import { commonPageNoItem, PAGENO_FORMATS, PAGENO_SIZES, checkReportDef as _chk, type ReportDef as _RD } from "./report-model";
describe("全ページ共通のページ番号", () => {
    const base = (pn?: any, margin?: any): _RD => ({ name: "x", page: { size: "A4", margin }, pageNumber: pn, pages: [{ kind: "doc", items: [] }] });
    test("設定が無ければ出さない", () => { expect(commonPageNoItem(base(), base().pages[0])).toBeNull(); });
    test("フッタ: 下の余白の真ん中に中心。余白が小さい時は端から5mm", () => {
        const d = base({ where: "footer", align: "center", size: "medium", format: "{page} / {pages}" }, { t: 10, r: 15, b: 20, l: 15 });
        const it = commonPageNoItem(d, d.pages[0])!;
        expect(it).toMatchObject({ type: "pageno", x: 15, w: 180, h: 6, align: "center", size: 10, format: "{page} / {pages}" });
        expect(it.y).toBeCloseTo(297 - 6 - 7); // 余白20の真ん中=10mm、枠の中心がそこ→下端から7mm
        const small = base({ where: "footer", align: "right", size: "small", format: "{page}" }, { b: 4 });
        expect(commonPageNoItem(small, small.pages[0])!.y).toBeCloseTo(297 - 6 - 5);
        expect(commonPageNoItem(small, small.pages[0])!.size).toBe(PAGENO_SIZES.small);
    });
    test("ヘッダ: 上の余白の中。ページごとの用紙の向きに従う", () => {
        const d = base({ where: "header", align: "left", size: "large", format: "{page}" }, { t: 30, l: 10, r: 10 });
        const it = commonPageNoItem(d, d.pages[0])!;
        expect(it.y).toBeCloseTo(12); // 30/2-3
        const land = commonPageNoItem(d, { kind: "doc", orient: "landscape", items: [] })!;
        expect(land.w).toBe(297 - 20);
    });
    test("検査: 不正な場所・揃え・大きさ・書式はエラー", () => {
        expect(_chk(base({ where: "footer", align: "center", size: "medium", format: "{page}" }))).toEqual([]);
        expect(_chk(base({ where: "side", align: "center", size: "medium", format: "{page}" })).join()).toContain("場所");
        expect(_chk(base({ where: "footer", align: "mid", size: "huge", format: "x" })).join()).toMatch(/揃え.*大きさ.*format|揃え/s);
        expect(_chk(base({ where: "footer", align: "left", size: "huge", format: "x" })).length).toBe(2);
    });
    test("表示の種類は4つ（現在のページだけ／現在/全ページ数、それぞれ「ページ」付き）", () => {
        expect(PAGENO_FORMATS.map((f) => f.value)).toEqual(["{page}", "{page} / {pages}", "{page}ページ", "{page} / {pages} ページ"]);
    });
});
