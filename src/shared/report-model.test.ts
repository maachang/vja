// src/shared/report-model.test.ts
// 帳票モデルの用紙サイズ・レイアウト選択・ページ割り当て・書式のユニットテスト
import { describe, test, expect } from "bun:test";
import { pageSizeMm, resolveLayout, planPages, formatValue, type ReportDef } from "./report-model";

const T = (rows: number) => ({ x: 10, y: 50, headerH: 8, rowH: 8, rows, columns: [{ key: "a", title: "A", w: 50 }] });
const full: ReportDef["layouts"] = {
    only: { table: T(4) }, first: { table: T(5) }, rest: { table: T(15) }, last: { table: T(8) },
};
const plan = (layouts: ReportDef["layouts"], n: number) => planPages(layouts, n).map((p) => `${p.kind}:${p.from}-${p.to}`);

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

describe("resolveLayout: 省略時の代わり", () => {
    test("firstだけなら、全ての種類がfirst", () => {
        const f = { table: T(5) };
        for (const k of ["only", "first", "rest", "last"] as const) expect(resolveLayout({ first: f }, k)).toBe(f);
    });
    test("restが無ければfirst、lastが無ければrest、onlyが無ければlast→first", () => {
        const first = { table: T(5) }, rest = { table: T(15) }, last = { table: T(8) };
        expect(resolveLayout({ first, last }, "rest")).toBe(first);
        expect(resolveLayout({ first, rest }, "last")).toBe(rest);
        expect(resolveLayout({ first, rest, last }, "only")).toBe(last);
        expect(resolveLayout({ first, rest }, "only")).toBe(first);
    });
});

describe("planPages: first=5行/rest=15行/last=8行/only=4行", () => {
    test("1ページで終わる（only=4行以下）", () => {
        expect(plan(full, 0)).toEqual(["only:0-0"]);
        expect(plan(full, 4)).toEqual(["only:0-4"]);
    });
    test("onlyに入らず、firstに入る行数は first＋集計だけの last（行0）", () => {
        expect(plan(full, 5)).toEqual(["first:0-5", "last:5-5"]);
    });
    test("残りがlastに入る", () => {
        expect(plan(full, 7)).toEqual(["first:0-5", "last:5-7"]);
        expect(plan(full, 13)).toEqual(["first:0-5", "last:5-13"]);
    });
    test("残りがlastに入り切らないと、途中のページ(rest)を挟む", () => {
        expect(plan(full, 14)).toEqual(["first:0-5", "rest:5-14", "last:14-14"]);
        expect(plan(full, 20)).toEqual(["first:0-5", "rest:5-20", "last:20-20"]);
        expect(plan(full, 22)).toEqual(["first:0-5", "rest:5-20", "last:20-22"]);
        expect(plan(full, 35)).toEqual(["first:0-5", "rest:5-20", "rest:20-35", "last:35-35"]);
    });
    test("全ての明細行が、順に1回ずつ割り当たる", () => {
        for (let n = 0; n < 80; n++) {
            const ps = planPages(full, n);
            let pos = 0;
            for (const p of ps) { expect(p.from).toBe(pos); pos = p.to; }
            expect(pos).toBe(n);
        }
    });
});

describe("planPages: lastが無い定義（first=5行/rest=15行）", () => {
    const L: ReportDef["layouts"] = { first: { table: T(5) }, rest: { table: T(15) } };
    test("firstに入る行数なら1ページ", () => { expect(plan(L, 5)).toEqual(["only:0-5"]); });
    test("超えたら途中のページを重ねる（空の最終ページは作らない）", () => {
        expect(plan(L, 6)).toEqual(["first:0-5", "rest:5-6"]);
        expect(plan(L, 20)).toEqual(["first:0-5", "rest:5-20"]);
        expect(plan(L, 21)).toEqual(["first:0-5", "rest:5-20", "rest:20-21"]);
    });
});

describe("planPages: 不正な定義", () => {
    test("レイアウトが1つも無い", () => { expect(() => planPages({}, 3)).toThrow("1つもありません"); });
    test("途中のページの明細行数が0で、行が余る", () => {
        expect(() => planPages({ first: { table: T(2) }, rest: { table: T(0) } }, 5)).toThrow("明細行数が0");
    });
});

describe("formatValue", () => {
    test("comma: 桁区切り。数値文字列も対象、数値でなければそのまま", () => {
        expect(formatValue(1234567, "comma")).toBe("1,234,567");
        expect(formatValue("1200", "comma")).toBe("1,200");
        expect(formatValue("abc", "comma")).toBe("abc");
        expect(formatValue("", "comma")).toBe("");
    });
    test("書式なしは文字列化、null/undefinedは空", () => {
        expect(formatValue(12)).toBe("12");
        expect(formatValue(null)).toBe("");
        expect(formatValue(undefined, "comma")).toBe("");
    });
});
