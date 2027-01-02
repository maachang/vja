import { describe, expect, it, beforeAll } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

describe("arrangeAiFormItems", () => {
    let arrange: (items: any[], w: number, h: number) => any[];
    beforeAll(() => {
        (globalThis as any).window = globalThis;
        eval(readFileSync(join(import.meta.dir, "vja-form-layout-fix.js"), "utf-8"));
        arrange = (globalThis as any).arrangeAiFormItems;
    });

    const btn = (name: string, x: number, y = 400) => ({ tag: "button", name, x, y, w: 85, h: 28 });

    it("同じ行の複数ボタンを右端から10px間隔で詰め直す", () => {
        const r = arrange([btn("a", 20), btn("b", 30), btn("c", 40)], 768, 600);
        expect(r.map((b) => b.x)).toEqual([768 - 20 - 85 * 3 - 20, 768 - 20 - 85 * 2 - 10, 768 - 20 - 85]);
    });

    it("単独ボタンは動かさない", () => {
        expect(arrange([btn("a", 100)], 768, 600)[0].x).toBe(100);
    });

    it("幅が足りない場合はボタン幅を縮め、左端が余白を割らない", () => {
        const r = arrange([btn("a", 0), btn("b", 0), btn("c", 0)], 200, 600);
        expect(r[0].x).toBeGreaterThanOrEqual(20);
        expect(r[2].x + r[2].w).toBe(180);
    });

    it("重なったウィジェットを下へずらす", () => {
        const a = { tag: "inputtype", name: "a", x: 20, y: 20, w: 100, h: 28 };
        const b = { tag: "inputtype", name: "b", x: 20, y: 30, w: 100, h: 28 };
        const r = arrange([a, b], 768, 600);
        expect(r[0].y).toBe(20);
        expect(r[1].y).toBe(48);
    });

    it("ずらすとフォームから出る場合は動かさない", () => {
        const a = { tag: "inputtype", name: "a", x: 20, y: 20, w: 100, h: 28 };
        const b = { tag: "inputtype", name: "b", x: 20, y: 30, w: 100, h: 28 };
        expect(arrange([a, b], 768, 60)[1].y).toBe(30);
    });

    it("datagridは動かさず、他が避ける", () => {
        const b = { tag: "inputtype", name: "b", x: 20, y: 60, w: 100, h: 28 };
        const g = { tag: "datagrid", name: "g", x: 20, y: 50, w: 700, h: 100 };
        const r = arrange([b, g], 768, 600);
        expect(r[1].y).toBe(50);
        expect(r[0].y).toBe(150);
    });

    it("ラベル+入力のペアは同じ行なら垂直中央揃えされ、ずれる時は一緒に動く", () => {
        const l = { tag: "label", name: "l", x: 20, y: 20, w: 90, h: 24 };
        const i = { tag: "inputtype", name: "i", x: 115, y: 16, w: 160, h: 28 };
        const r = arrange([l, i], 768, 600);
        expect(r[0].y).toBe(18);
        const blocker = { tag: "datagrid", name: "g", x: 0, y: 0, w: 768, h: 40 };
        const r2 = arrange([l, i, blocker], 768, 600);
        expect(r2[1].y - r2[0].y).toBe(-2); // 相対位置が保たれる
        expect(r2[1].y).toBeGreaterThanOrEqual(40);
    });

    it("数値でない要素は触らず、入力配列は破壊しない", () => {
        const bad = { tag: "button", name: "x", x: "abc" };
        const src = [bad, btn("a", 1), btn("b", 2)];
        const r = arrange(src, 768, 600);
        expect(r[0].x).toBe("abc");
        expect(src[1].x).toBe(1);
    });
});

describe("ensureAiFormButtons", () => {
    let ensure: (items: any[], yaml: string, w: number, h: number) => any[];
    beforeAll(() => {
        (globalThis as any).window = globalThis;
        eval(readFileSync(join(import.meta.dir, "vja-form-layout-fix.js"), "utf-8"));
        ensure = (globalThis as any).ensureAiFormButtons;
    });
    const yaml = "説明: x\n\nアクション項目:\n  - 新規登録\n  - 検索ボタン\n";
    const grid = { tag: "datagrid", name: "tbl", x: 10, y: 14, w: 470, h: 238 };

    it("ボタンが無ければ全アクションを補い、日本語から英語名を付ける", () => {
        const r = ensure([grid], yaml, 480, 360);
        const b = r.filter((i) => i.tag === "button");
        expect(b.map((i) => i.text)).toEqual(["新規登録", "検索"]);
        expect(b.map((i) => i.name)).toEqual(["btnAdd", "btnSearch"]);
        expect(b[0].y).toBe(252 + 10);
    });
    it("既に有るボタンは補わず、不足分だけ既存ボタンの左隣へ置く", () => {
        const add = { tag: "button", name: "btnAdd", text: "新規登録", x: 300, y: 300, w: 85, h: 28 };
        const r = ensure([grid, add], yaml, 480, 360);
        expect(r.length).toBe(3);
        expect(r[2]).toMatchObject({ text: "検索", y: 300, x: 205 });
    });
    it("アクション項目が無ければ何も足さない・入力は破壊しない", () => {
        const src = [grid];
        expect(ensure(src, "説明: x", 480, 360)).toEqual(src);
        ensure(src, yaml, 480, 360);
        expect(src.length).toBe(1);
    });
    it("下に収まらない場合は下端余白の位置に置く", () => {
        const tall = { ...grid, h: 340 };
        expect(ensure([tall], "アクション項目:\n  - 戻る\n", 480, 360)[1].y).toBe(360 - 28 - 14);
    });
});

describe("arrangeListForm（ウィザードの一覧画面の配置）", () => {
    let arrange: (items: any[], w: number, h: number) => any[] | null;
    beforeAll(() => {
        (globalThis as any).window = globalThis;
        eval(readFileSync(join(import.meta.dir, "vja-form-layout-fix.js"), "utf-8"));
        arrange = (globalThis as any).arrangeListForm;
    });
    const grid = { tag: "datagrid", name: "grid", x: 272, y: 24, w: 512, h: 396 };
    const field = (n: number) => [{ tag: "label", name: "lbl" + n, text: "会社名" + n, x: 16, y: 28, w: 92, h: 24 }, { tag: "inputtype", name: "txt" + n, x: 116, y: 24, w: 160, h: 28 }];
    const btns = ["メニューへ", "削除", "検索", "新規登録", "編集"].map((text, i) => ({ tag: "button", name: "btn" + i, text, x: i * 90, y: 550, w: 85, h: 28 }));
    const hits = (r: any[], w: number, h: number) => r.flatMap((a, i) => [
        ...(a.x < 0 || a.y < 0 || a.x + a.w > w || a.y + a.h > h ? [a.name + "が枠外"] : []),
        ...r.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => a.name + "×" + b.name)]);

    it("検索欄は表の上、表は幅いっぱい、ボタンは表の下（新規登録・編集・削除が左、メニューへが右端）", () => {
        const r = arrange([...field(1), grid, ...btns], 800, 600)!, at = (k: string) => r.find((w) => w.text === k || w.name === k);
        expect(at("txt1").y + 28).toBeLessThan(at("grid").y);
        expect(at("検索").y).toBe(at("txt1").y);
        expect([at("grid").x, at("grid").w]).toEqual([16, 768]);
        const foot = r.filter((w) => w.tag === "button" && w.y > at("grid").y + at("grid").h).sort((a, b) => a.x - b.x);
        expect(foot.map((b) => b.text)).toEqual(["新規登録", "編集", "削除", "メニューへ"]);
        expect(at("メニューへ").x + at("メニューへ").w).toBe(784);
        expect(hits(r, 800, 600)).toEqual([]);
    });
    it("検索欄が多い時・小さい画面でも、重ならず枠に収まる", () => {
        for (const n of [0, 1, 2, 3, 4]) for (const [w, h] of [[800, 600], [640, 420], [480, 360]]) {
            const r = arrange([...Array.from({ length: n }, (_, i) => field(i)).flat(), grid, ...btns], w, h)!;
            expect(hits(r, w, h)).toEqual([]);
        }
    });
    it("表が1つでない時は並べない", () => {
        expect(arrange(field(1), 800, 600)).toBe(null);
        expect(arrange([grid, { ...grid, name: "grid2" }], 800, 600)).toBe(null);
    });
    it("定義に無い入力欄・見出し・ボタンは取り除く。定義にある検索欄は残す", () => {
        const keep = (items: any[], y: string) => (globalThis as any).keepListItemsInYaml(items, y).map((w: any) => w.text || w.name);
        const y = (f: string) => "入力項目:\n  - 注文一覧: datagrid\n" + f + "\nアクション項目:\n  - 検索\n  - 新規登録\n";
        const items = [...field(1), { tag: "label", name: "l", text: "検索" }, grid, ...["検索", "追加", "新規登録"].map((text) => ({ tag: "button", name: text, text }))];
        expect(keep(items, y(""))).toEqual(["grid", "検索", "新規登録"]);
        expect(keep(items, y("  - 会社名1: inputtype text\n"))).toEqual(["会社名1", "txt1", "grid", "検索", "新規登録"]);
        expect(keep(items, y("  - キーワード: inputtype text\n"))).toEqual(["会社名1", "txt1", "grid", "検索", "新規登録"]);
        expect(keep([items[1], grid], y("  - キーワード: inputtype text\n"))).toEqual(["txt1", "grid"]);
    });
    it("表の列名がテーブルに無い時、表示名が同じ列の名前に直す。決まらない列は変えない", () => {
        const t = { name: "stocks", description: "在庫", columns: [{ name: "id", pk: true }, { name: "product_id", labelJa: "商品ID" }, { name: "amount", labelJa: "在庫数" }] };
        const fix = (cols: string[][]) => (globalThis as any).fixListColumns([{ tag: "datagrid", columns: cols.map(([name, displayName]) => ({ name, displayName, width: 50 })) }], t)[0].columns.map((c: any) => c.name);
        expect(fix([["stockId", "在庫ID"], ["itemId", "商品ID"], ["stockQty", "在庫数"]])).toEqual(["id", "product_id", "amount"]);
        expect(fix([["id", "ID"], ["product_name", "商品名"], ["amount", "在庫数"], ["qty", "在庫数"]])).toEqual(["id", "product_name", "amount", "qty"]);
    });
});
