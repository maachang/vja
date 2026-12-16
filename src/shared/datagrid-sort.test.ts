import { describe, test, expect } from "bun:test";
import { buildSortView } from "./datagrid-sort";

const col = (rows: any[], keys: any[]) => buildSortView(rows, keys).map((i) => rows[i]);

describe("buildSortView", () => {
    test("キー無しは元の順", () => {
        expect(buildSortView([{ a: "b" }, { a: "a" }], [])).toEqual([0, 1]);
    });
    test("数値は数として比べる（10は2より後）", () => {
        const r = [{ n: "10" }, { n: "2" }, { n: "1,000" }];
        expect(col(r, [{ label: "n", dir: 1 }]).map((x) => x.n)).toEqual(["2", "10", "1,000"]);
        expect(col(r, [{ label: "n", dir: -1 }]).map((x) => x.n)).toEqual(["1,000", "10", "2"]);
    });
    test("日付は日付として比べる", () => {
        const r = [{ d: "2026/12/1" }, { d: "2026-02-15" }, { d: "2025/12/31" }];
        expect(col(r, [{ label: "d", dir: 1 }]).map((x) => x.d)).toEqual(["2025/12/31", "2026-02-15", "2026/12/1"]);
    });
    test("日本語は五十音の順", () => {
        const r = [{ s: "みかん" }, { s: "りんご" }, { s: "ぶどう" }, { s: "あんず" }];
        expect(col(r, [{ label: "s", dir: 1 }]).map((x) => x.s)).toEqual(["あんず", "ぶどう", "みかん", "りんご"]);
    });
    test("空は昇順でも降順でも最後", () => {
        const r = [{ s: "" }, { s: "b" }, {}, { s: "a" }];
        expect(col(r, [{ label: "s", dir: 1 }]).map((x) => x.s)).toEqual(["a", "b", "", undefined]);
        expect(col(r, [{ label: "s", dir: -1 }]).map((x) => x.s)).toEqual(["b", "a", "", undefined]);
    });
    test("同じ値は元の順（安定）、複数キー", () => {
        const r = [{ g: "x", n: "2", id: 1 }, { g: "y", n: "1", id: 2 }, { g: "x", n: "1", id: 3 }, { g: "x", n: "2", id: 4 }];
        expect(col(r, [{ label: "g", dir: 1 }]).map((x) => x.id)).toEqual([1, 3, 4, 2]);
        expect(col(r, [{ label: "g", dir: 1 }, { label: "n", dir: -1 }]).map((x) => x.id)).toEqual([1, 4, 3, 2]);
    });
    test("列名の大文字小文字は区別しない・文字と数が混じる列は文字列順", () => {
        const r = [{ Name: "b" }, { Name: "10" }, { Name: "a" }];
        expect(col(r, [{ label: "name", dir: 1 }]).map((x) => x.Name)).toEqual(["10", "a", "b"]);
    });
    test("No列に値が無ければ元の順で並ぶ", () => {
        const r = [{ a: 1 }, { a: 2 }, { a: 3 }];
        expect(buildSortView(r, [{ label: "No", dir: 1 }])).toEqual([0, 1, 2]);
        expect(buildSortView(r, [{ label: "No", dir: -1 }])).toEqual([2, 1, 0]);
    });
    test("元データは変えない", () => {
        const r = [{ a: "b" }, { a: "a" }]; buildSortView(r, [{ label: "a", dir: 1 }]);
        expect(r).toEqual([{ a: "b" }, { a: "a" }]);
    });
});
