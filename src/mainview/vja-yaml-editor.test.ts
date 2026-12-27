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
    let add: (y: string) => string;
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
    it("テーブルが書いてある・UPDATE以外・利用テーブルが複数か無しなら変えない", () => {
        for (const s of [y("t1 テーブルの該当レコードの 分類 を「B」に UPDATE する"), y("他テーブルの分類を「B」に UPDATE する"), y("分類を「B」に変更する"), y("分類を「B」に UPDATE する", "  - t1\n  - t2\n"), "アクション:\n  - 分類を「B」に UPDATE する"]) expect(add(s)).toBe(s);
    });
});
