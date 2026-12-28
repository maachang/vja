import { describe, expect, it, beforeAll } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

describe("keepEnabledNamesInYaml（作り直したYAMLから抜けた利用テーブル・利用帳票の補完）", () => {
    let keep: (y: string, t: string[], r: string[]) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        (0, eval)(readFileSync(join(import.meta.dir, "vja-yaml-editor.js"), "utf-8"));
        keep = g.keepEnabledNamesInYaml;
    });
    const body = "説明: 一覧を表示する\nアクション:\n  - 全件を取得する";

    it("行が無ければ、テーブルと帳票の行を足す", () => {
        expect(keep(body, ["items", "users"], ["請求書"])).toBe("利用テーブル:\n  - items\n  - users\n利用帳票:\n  - 請求書\n" + body);
    });
    it("すでに書かれていれば変えない", () => {
        const y = "説明: x\n利用テーブル:\n  - items\nアクション:\n  - y";
        expect(keep(y, ["items"], [])).toBe(y);
    });
    it("AIが書いた別の名前は残し、抜けた名前だけを足す", () => {
        expect(keep("利用テーブル:\n  - orders\nアクション:\n  - y", ["items"], [])).toBe("利用テーブル:\n  - orders\n  - items\nアクション:\n  - y");
    });
    it("何もONでなければ変えない", () => {
        expect(keep(body, [], [])).toBe(body);
    });
});

describe("addTableNameToUpdateSteps（テーブル名の無いUPDATEの手順の補完）", () => {
    let add: (y: string, tables?: any[]) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        (0, eval)(readFileSync(join(import.meta.dir, "vja-yaml-editor.js"), "utf-8"));
        add = g.addTableNameToUpdateSteps;
    });
    const y = (step: string, tables = "  - t1\n") => "利用テーブル:\n" + tables + "説明: 分類 を「B」に UPDATE する\nアクション:\n  - g の全行データを取得する\n  - 各行に対して以下を繰り返す:\n      - " + step + "\n";
    it("利用テーブルが1つなら、手順だけに補う（条件の見出しは残す）", () => {
        expect(add(y('名前 を "★" + 名前 に UPDATE する'))).toBe(y('t1 テーブルの該当レコードの 名前 を "★" + 名前 に UPDATE する'));
        expect(add(y("分類が「A」の場合: 分類 を 「B」 に UPDATE する"))).toBe(y("分類が「A」の場合: t1 テーブルの該当レコードの 分類 を 「B」 に UPDATE する"));
    });
    it("利用テーブルが複数なら、更新する列を持つテーブルが1つだけの時に補う", () => {
        const two = "  - t1\n  - t2\n", col = (name: string, labelJa: string) => ({ name, labelJa });
        const defs = [{ name: "t1", columns: [col("name", "名前"), col("category", "分類")] }, { name: "t2", columns: [col("name", "名前"), col("rank", "ランク")] }, { name: "t3", columns: [col("category", "分類")] }];
        expect(add(y("分類が「A」の場合: 分類 を 「B」 に UPDATE する", two), defs)).toBe(y("分類が「A」の場合: t1 テーブルの該当レコードの 分類 を 「B」 に UPDATE する", two));
        expect(add(y("rank を 「B」 に UPDATE する", two), defs)).toBe(y("t2 テーブルの該当レコードの rank を 「B」 に UPDATE する", two));
        // どちらにもある列・どちらにも無い列・テーブルが書いてある行は変えない
        for (const s of ["名前 を 「B」 に UPDATE する", "備考 を 「B」 に UPDATE する", "得意先テーブルの 分類 を 「B」 に UPDATE する", "t2 の 分類 を 「B」 に UPDATE する"]) expect(add(y(s, two), defs)).toBe(y(s, two));
    });
    it("テーブルが書いてある・UPDATE以外・利用テーブルが複数か無しなら変えない", () => {
        for (const s of [y("t1 テーブルの該当レコードの 分類 を「B」に UPDATE する"), y("他テーブルの分類を「B」に UPDATE する"), y("分類を「B」に変更する"), y("分類を「B」に UPDATE する", "  - t1\n  - t2\n"), "アクション:\n  - 分類を「B」に UPDATE する"]) expect(add(s)).toBe(s);
    });
});

describe("addMatchKeyToSteps（依頼文の「同じid」が、YAMLで「該当レコード」になる）", () => {
    let fix: (y: string, req: string, grid?: string[]) => string;
    const col = (name: string, labelJa?: string) => ({ name, labelJa });
    const defs = [{ name: "t1", description: "商品", columns: [col("id"), col("name", "名前"), col("code", "商品コード")] }, { name: "t2", description: "得意先", columns: [col("id"), col("name", "名前"), col("rank", "ランク")] }];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        (0, eval)(readFileSync(join(import.meta.dir, "vja-yaml-editor.js"), "utf-8"));
        fix = (y, req, grid = ["id", "name", "code"]) => g.addMatchKeyToSteps(y, req, defs, grid);
    });
    const y = (rec: string, step = "得意先", first = "g の全行データを取得する") => "利用テーブル:\n  - t1\n  - t2\nアクション:\n  - " + first + "\n  - 各行に対して以下を繰り返す:\n      - " + step + "テーブルの" + rec + "の rank を '済' に UPDATE する\n";
    it("依頼文にある列で突き合わせるように直す", () => {
        for (const r of ["得意先テーブルの同じidのランクも「済」に", "idが同じ得意先のランクを「済」に", "「id」が一致する得意先のランクを「済」に"]) expect(fix(y("該当レコード"), r)).toBe(y(" id が同じレコード"));
        expect(fix(y("該当レコード", "商品"), "同じ商品コードの商品を更新")).toBe(y(" 商品コード が同じレコード", "商品"));
    });
    it("列名が違う突き合わせは、テーブル側と一覧側の列を書く。1つに決まらなければ変えない", () => {
        const grid = ["id", "name", "customer_id"], want = y(" id が一覧の customer_id と同じレコード");
        for (const r of ["一覧のcustomer_idと同じidの得意先のランクを更新", "一覧のcustomer_idと、得意先テーブルのidが同じ行を更新", "得意先テーブルの、idが一覧のcustomer_idと同じ行を更新", "「customer_id」と「id」が一致する得意先を更新"]) expect(fix(y("該当レコード"), r, grid)).toBe(want);
        expect(fix(y("該当レコード"), "一覧と同じidの得意先を更新", grid)).toBe(y(" id が同じレコード"));
        expect(fix(y("該当レコード"), "customer_idと同じnameの得意先を更新", ["id", "name"])).toBe(y("該当レコード"));
        expect(fix(y("該当レコード"), "得意先番号と同じidの得意先を更新", ["id", "name"])).toBe(y("該当レコード"));
        for (const r of ["一覧の行と、idが同じ得意先を更新", "商品テーブルと同じidの得意先を更新"]) expect(fix(y("該当レコード"), r, grid)).toBe(y(" id が同じレコード"));
        expect(fix(y("該当レコード"), "idと同じnameの得意先を更新", ["id", "name"])).toBe(y("該当レコード"));
    });
    it("依頼文に無い・列が2つ・片方に無い列・一覧に無い列・一覧を読まない手順では変えない", () => {
        for (const r of ["得意先のランクを「済」に", "同じidか、名前が同じ得意先を更新", "同じ商品コードの得意先を更新", "同じvalidの得意先を更新", ""]) expect(fix(y("該当レコード"), r)).toBe(y("該当レコード"));
        expect(fix(y("該当レコード"), "同じidの得意先を更新", ["name"])).toBe(y("該当レコード"));
        expect(fix(y("該当レコード", "得意先", "txt の値を取得する"), "同じidの得意先を更新")).toBe(y("該当レコード", "得意先", "txt の値を取得する"));
    });
});
