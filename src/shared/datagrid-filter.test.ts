import { describe, test, expect } from "bun:test";
import { buildFilterView, distinctValues } from "./datagrid-filter";
import { buildSortView } from "./datagrid-sort";

const rows = [{ g: "x", n: "りんご" }, { g: "y", n: "みかん" }, { g: "x", n: "Apple" }, { g: "", n: "ぶどう" }, {}];
describe("buildFilterView", () => {
    test("条件なしは全行", () => { expect(buildFilterView(rows, [], "", ["g", "n"])).toEqual([0, 1, 2, 3, 4]); });
    test("値チェック（空も選べる）", () => {
        expect(buildFilterView(rows, [{ label: "g", vals: ["x"] }], "", ["g", "n"])).toEqual([0, 2]);
        expect(buildFilterView(rows, [{ label: "G", vals: [""] }], "", ["g", "n"])).toEqual([3, 4]);
        expect(buildFilterView(rows, [{ label: "g", vals: [] }], "", ["g", "n"])).toEqual([]);
    });
    test("簡易検索は部分一致・大文字小文字を区別しない・全列", () => {
        expect(buildFilterView(rows, [], "APP", ["g", "n"])).toEqual([2]);
        expect(buildFilterView(rows, [], "y", ["g", "n"])).toEqual([1]);
        expect(buildFilterView(rows, [], "ん", ["g", "n"])).toEqual([0, 1]);
    });
    test("値チェックと簡易検索はどちらも満たす行だけ", () => {
        expect(buildFilterView(rows, [{ label: "g", vals: ["x"] }], "ん", ["g", "n"])).toEqual([0]);
    });
    test("数値の値も文字として一致する", () => {
        expect(buildFilterView([{ a: 10 }, { a: 2 }], [{ label: "a", vals: ["10"] }], "", ["a"])).toEqual([0]);
    });
    test("絞り込んだ行だけを並べ替える（base）", () => {
        const idx = buildFilterView(rows, [{ label: "g", vals: ["x", "y"] }], "", ["g", "n"]);
        expect(buildSortView(rows, [{ label: "n", dir: 1 }], idx)).toEqual([2, 1, 0]);
    });
});
describe("distinctValues", () => {
    test("重複なし・五十音と数の順・空は別扱い", () => {
        expect(distinctValues([{ a: "10" }, { a: "2" }, { a: "10" }, { a: "" }, {}], "A")).toEqual({ values: ["2", "10"], hasBlank: true });
        expect(distinctValues([{ a: "b" }], "a")).toEqual({ values: ["b"], hasBlank: false });
        // 全部が数なら数の順（負の数・桁区切り）。文字が混ざれば文字の順
        expect(distinctValues([{ a: -26 }, { a: "1,200" }, { a: 48 }, { a: -100 }, { a: "1.5" }], "a").values).toEqual(["-100", "-26", "1.5", "48", "1,200"]);
        expect(distinctValues([{ a: "b" }, { a: "10" }, { a: "2" }], "a").values).toEqual(["2", "10", "b"]);
    });
});
