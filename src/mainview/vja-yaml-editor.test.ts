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
