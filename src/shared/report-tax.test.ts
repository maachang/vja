import { describe, expect, test } from "bun:test";
import { calcTaxPage, calcTaxSummary, checkTaxData, checkTaxDef, taxFieldNames } from "./report-tax";
import { checkReportDef } from "./report-model";
import type { ReportTable } from "./report-model";

const col = (key: string) => ({ key, title: key, w: 30 });
const tbl = (tax: any, extra: Partial<ReportTable> = {}): ReportTable => ({ name: "meisai", x: 0, y: 0, headerH: 7, rowH: 7, rows: 5, columns: [col("amount")], tax, ...extra } as ReportTable);
const one = (o: any = {}) => ({ classes: [{ name: "標準", rate: 10 }], mode: "exclusive", rounding: "floor", ...o });
const two = (o: any = {}) => ({ classes: [{ name: "標準", rate: 10 }, { name: "軽減", rate: 8 }], mode: "exclusive", rounding: "floor", ...o });

describe("税の集計: 計算", () => {
    test("一律10%・外税: 小計・税額・合計", () => {
        const r = calcTaxSummary(tbl(one()), [{ amount: 1000 }, { amount: 234 }]);
        expect(r).toEqual({ meisai_sum_notax_標準: 1234, meisai_sum_tax_標準: 123, meisai_sum_notax: 1234, meisai_sum_tax: 123, meisai_sum_all: 1357 });
    });
    test("端数処理: 1234×10%=123.4 → 切り捨て123・四捨五入123・切り上げ124", () => {
        const f = (rounding: string) => calcTaxSummary(tbl(one({ rounding })), [{ amount: 1234 }]).meisai_sum_tax;
        expect([f("floor"), f("round"), f("ceil")]).toEqual([123, 123, 124]);
    });
    test("四捨五入は.5で切り上げ（1250×10%=125 / 15×10%=1.5→2 / 14→1.4→1）", () => {
        const f = (a: number) => calcTaxSummary(tbl(one({ rounding: "round" })), [{ amount: a }]).meisai_sum_tax;
        expect([f(15), f(14), f(1250)]).toEqual([2, 1, 125]);
    });
    test("混在: 区分ごとに合計してから、区分ごとに1回だけ端数処理（行ごとではない）", () => {
        // 軽減8%: 99+99=198 → 15.84 → 切り捨て15（行ごとなら7+7=14）
        const rows = [{ amount: 99, tax: "軽減" }, { amount: 99, tax: "軽減" }, { amount: 1000, tax: "標準" }];
        const r = calcTaxSummary(tbl(two()), rows);
        expect(r.meisai_sum_tax_軽減).toBe(15);
        expect(r.meisai_sum_tax_標準).toBe(100);
        expect(r.meisai_sum_notax).toBe(1198);
        expect(r.meisai_sum_tax).toBe(115);
        expect(r.meisai_sum_all).toBe(1313);
    });
    test("内税: 税込×税率÷(100+税率)。税抜=税込−税額", () => {
        // 1100円(10%) → 税額100、税抜1000
        const r = calcTaxSummary(tbl(one({ mode: "inclusive" })), [{ amount: 1100 }]);
        expect(r).toMatchObject({ meisai_sum_tax: 100, meisai_sum_notax: 1000, meisai_sum_all: 1100 });
        // 1000円(8%混在) → 1000×8/108=74.07 → 切り捨て74
        const r2 = calcTaxSummary(tbl(two({ mode: "inclusive" })), [{ amount: 1000, tax: "軽減" }]);
        expect(r2).toMatchObject({ meisai_sum_tax_軽減: 74, meisai_sum_notax_軽減: 926, meisai_sum_all: 1000 });
    });
    test("行が0件でも0で返る・金額は「1,200」形式の文字列も可・小数の税率", () => {
        expect(calcTaxSummary(tbl(one()), []).meisai_sum_all).toBe(0);
        expect(calcTaxSummary(tbl(one()), [{ amount: "1,200" }]).meisai_sum_tax).toBe(120);
        // スイスVAT 7.7%: 1000×7.7%=77
        expect(calcTaxSummary(tbl({ classes: [{ name: "標準", rate: 7.7 }], mode: "exclusive", rounding: "floor" }), [{ amount: 1000 }]).meisai_sum_tax).toBe(77);
    });
    test("負の金額（値引き）: 絶対値で端数処理して符号を戻す（切り捨ては0方向）", () => {
        expect(calcTaxSummary(tbl(one()), [{ amount: -1234 }]).meisai_sum_tax).toBe(-123);
        expect(calcTaxSummary(tbl(one({ rounding: "ceil" })), [{ amount: -1234 }]).meisai_sum_tax).toBe(-124);
    });
    test("税の集計なしの表は空", () => { expect(calcTaxSummary(tbl(undefined), [{ amount: 1 }])).toEqual({}); });
    test("自動計算の名前の一覧", () => {
        expect(taxFieldNames(tbl(two()))).toEqual(["meisai_sum_notax", "meisai_sum_tax", "meisai_sum_all", "meisai_sum_notax_標準", "meisai_sum_tax_標準", "meisai_sum_notax_軽減", "meisai_sum_tax_軽減", "meisai_page_sum", "meisai_page_cum"]);
        expect(taxFieldNames(tbl(undefined))).toEqual([]);
    });
});

describe("税の集計: データの検査", () => {
    test("区分が1つ: taxがあるとエラー、無ければ正常", () => {
        expect(checkTaxData(tbl(one()), [{ amount: 1 }])).toEqual([]);
        expect(checkTaxData(tbl(one()), [{ amount: 1, tax: "標準" }])[0]).toContain("一律");
    });
    test("区分が2つ以上: taxが無い・一覧にない区分名はエラー（使える区分を添える）", () => {
        const e = checkTaxData(tbl(two()), [{ amount: 1 }, { amount: 1, tax: "特別" }, { amount: 1, tax: "軽減" }]);
        expect(e.length).toBe(2);
        expect(e[0]).toContain("0行目"); expect(e[0]).toContain("標準, 軽減");
        expect(e[1]).toContain("1行目"); expect(e[1]).toContain("特別");
    });
    test("amountが無い・数値でない・小数はエラー", () => {
        const e = checkTaxData(tbl(one()), [{}, { amount: "abc" }, { amount: 1.5 }, { amount: null }]);
        expect(e.length).toBe(4);
    });
    test("calcTaxSummaryは不正な行を例外で知らせる", () => {
        expect(() => calcTaxSummary(tbl(two()), [{ amount: 1 }])).toThrow("税区分");
    });
});

describe("税の集計: 定義の検査", () => {
    test("正しい設定はエラーなし", () => { expect(checkTaxDef(tbl(two()))).toEqual([]); });
    test("区分なし・空の名前・重複・税率の範囲・modeとrounding・amount列なし", () => {
        expect(checkTaxDef(tbl({ ...one(), classes: [] })).join()).toContain("1つもありません");
        expect(checkTaxDef(tbl({ ...one(), classes: [{ name: "", rate: 10 }] })).join()).toContain("名前が不正");
        expect(checkTaxDef(tbl({ ...one(), classes: [{ name: "a b", rate: 10 }] })).join()).toContain("名前が不正");
        expect(checkTaxDef(tbl({ ...one(), classes: [{ name: "a", rate: 10 }, { name: "a", rate: 8 }] })).join()).toContain("重複");
        expect(checkTaxDef(tbl({ ...one(), classes: [{ name: "a", rate: 101 }] })).join()).toContain("税率");
        expect(checkTaxDef(tbl(one({ mode: "x" }))).join()).toContain("mode");
        expect(checkTaxDef(tbl(one({ rounding: "x" }))).join()).toContain("rounding");
        expect(checkTaxDef(tbl(one(), { columns: [col("price")] })).join()).toContain("amount");
    });
    test("checkReportDefから検査される", () => {
        const def: any = { name: "r", pages: [{ kind: "list", items: [], tables: [tbl(one({ mode: "x" }))] }] };
        expect(checkReportDef(def).join()).toContain("mode");
    });
});

describe("calcTaxPage（頁計・累計）", () => {
    const rows = [100, -30, 200, 400, 50].map((n) => ({ amount: n }));
    test("そのページの分の合計と、そのページまでの累計", () => {
        expect(calcTaxPage(tbl(one()), rows, 0, 2)).toEqual({ meisai_page_sum: 70, meisai_page_cum: 70 });
        expect(calcTaxPage(tbl(one()), rows, 2, 4)).toEqual({ meisai_page_sum: 600, meisai_page_cum: 670 });
        expect(calcTaxPage(tbl(one()), rows, 4, 5)).toEqual({ meisai_page_sum: 50, meisai_page_cum: 720 });
    });
    test("行が0件は0、税の集計なしの表は空", () => {
        expect(calcTaxPage(tbl(one()), [], 0, 0)).toEqual({ meisai_page_sum: 0, meisai_page_cum: 0 });
        expect(calcTaxPage(tbl(undefined), rows, 0, 2)).toEqual({});
    });
});
