import { describe, expect, it, beforeAll } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

describe("ensureWizardFormActions（ウィザード生成画面の必須ボタン補完）", () => {
    let ensure: (y: string, kind: string, titles?: string[]) => string;
    beforeAll(() => {
        (globalThis as any).window = globalThis;
        eval(readFileSync(join(import.meta.dir, "vja-wizard-actions.js"), "utf-8"));
        ensure = (globalThis as any).ensureWizardFormActions;
    });
    // 「アクション項目:」の項目名一覧
    const acts = (y: string) => {
        const m = y.match(/アクション項目:\n((?:  - .*\n?)*)/);
        return m ? m[1].split("\n").filter(Boolean).map((l) => l.replace(/^  - /, "")) : [];
    };

    const inputYaml = "説明: 商品登録\n\n入力項目:\n  - 商品名: inputtype text\n\n参照テーブル:\n  - items\n\nアクション項目:\n  - 戻る";
    const listYaml = "説明: 一覧\n\n入力項目:\n  - 商品一覧: datagrid\n  - 商品名: inputtype text\n\n参照テーブル:\n  - items\n\nアクション項目:\n  - 新規登録";

    it("入力画面: 登録が無ければ戻るの前へ足す", () => {
        expect(acts(ensure(inputYaml, "input"))).toEqual(["登録", "戻る"]);
    });
    it("入力画面: 保存があれば登録は足さない / 戻るが無ければ足す", () => {
        expect(acts(ensure("入力項目:\n  - a: inputtype text\n\nアクション項目:\n  - 保存", "input"))).toEqual(["保存", "戻る"]);
    });
    it("入力画面: アクション項目が無ければセクションごと新設する", () => {
        const out = ensure("入力項目:\n  - a: inputtype text\n\n参照テーブル:\n  - t", "input");
        expect(acts(out)).toEqual(["登録", "戻る"]);
        expect(out).toContain("参照テーブル:\n  - t");
    });
    it("一覧画面: datagrid以外の入力項目があれば検索を先頭へ足す", () => {
        expect(acts(ensure(listYaml, "list"))).toEqual(["検索", "新規登録", "編集", "削除"]);
    });
    it("一覧画面: datagridだけなら検索は足さない", () => {
        const y = "入力項目:\n  - 一覧: datagrid\n\nアクション項目:\n  - 新規登録";
        expect(acts(ensure(y, "list"))).toEqual(["新規登録", "編集", "削除"]);
    });
    it("一覧画面: 検索・新規登録・編集・削除が既にあれば変更しない", () => {
        const y = listYaml.replace("  - 新規登録", "  - 検索ボタン\n  - 新規登録ボタン\n  - 修正\n  - 選んだ行を削除");
        expect(ensure(y, "list")).toBe(y);
    });
    it("一覧画面: 「メニューへ」は、メニュー画面がある時だけ最後に足す。戻るがあれば足さない", () => {
        expect(acts(ensureAny(listYaml, "list", [], true)).at(-1)).toBe("メニューへ");
        expect(acts(ensureAny(listYaml, "list", [], false))).not.toContain("メニューへ");
        expect(acts(ensureAny(listYaml.replace("  - 新規登録", "  - 新規登録\n  - 戻る"), "list", [], true))).not.toContain("メニューへ");
        expect(acts(ensureAny(inputYaml, "input", [], true))).not.toContain("メニューへ");
    });
    it("メニュー: 一覧ごとの遷移ボタンが無ければ足す（「一覧」は除く）", () => {
        const y = "説明: メニュー\n\nアクション項目:\n  - 日次入力\n  - 品目マスター\n  - 終了";
        const out = ensure(y, "menu", ["日次入力一覧", "入力履歴一覧", "品目マスター一覧"]);
        expect(acts(out)).toEqual(["日次入力", "品目マスター", "終了", "入力履歴"]);
    });
    it("メニュー: 全て揃っていれば変更しない", () => {
        const y = "アクション項目:\n  - 日次入力\n  - 品目マスター";
        expect(ensure(y, "menu", ["日次入力一覧", "品目マスター一覧"])).toBe(y);
    });
    it("メニュー: 「商品」は「商品マスター一覧」へのボタンとみなす。どちらの一覧か決まらない時は足す", () => {
        const y = "アクション項目:\n  - 商品\n  - 終了";
        expect(ensure(y, "menu", ["商品マスター一覧"])).toBe(y);
        expect(acts(ensure(y, "menu", ["商品マスター一覧", "商品分類一覧"]))).toEqual(["商品", "終了", "商品マスター", "商品分類"]);
    });
    it("一覧画面: 入力項目に書かれたボタンはアクションへ移し、検索欄と数えない", () => {
        const out = ensure("入力項目:\n  - 注文一覧: datagrid\n  - 新規登録: button\n  - CSV出力: button\n\nアクション項目:\n  - 新規登録", "list");
        expect(fields(out)).toEqual(["  - 注文一覧: datagrid"]);
        expect(acts(out)).toEqual(["新規登録", "CSV出力", "編集", "削除"]);
    });
    it("入力画面: 自動で番号が付くIDの欄が無ければ先頭へ足す。社員番号のような主キーには足さない", () => {
        const add = (y: string, pk: any) => fields((globalThis as any).ensureWizardIdField(y, { name: "memos", description: "メモ", columns: [{ name: "id", type: "INTEGER", pk: true, ...pk }, { name: "body", type: "TEXT" }] }))[0];
        const y = "入力項目:\n  - 内容: textarea\n\nアクション項目:\n  - 登録";
        expect(add(y, {})).toBe("  - ID: inputtype number");
        expect(add(y, { labelJa: "メモID" })).toBe("  - メモID: inputtype number");
        expect(add(y, { labelJa: "社員番号" })).toBe("  - 内容: textarea");
        expect(add(y, { type: "TEXT" })).toBe("  - 内容: textarea");
        expect(add(y.replace("  - 内容", "  - メモID: inputtype text\n  - 内容"), {})).toBe("  - メモID: inputtype text");
    });
    it("kind不明・未指定は何もしない", () => {
        expect(ensure(inputYaml, "")).toBe(inputYaml);
        expect(ensure(inputYaml, "other")).toBe(inputYaml);
    });

    const ensureAny = (...a: any[]) => (globalThis as any).ensureWizardFormActions(...a);
    const fields = (y: string) => (y.match(/入力項目:\n((?:  - .*\n?)*)/)?.[1] || "").split("\n").filter(Boolean);

    it("一覧画面: datagridが無ければ入力項目の先頭へ「一覧: datagrid」を補う", () => {
        const y = "説明: x\n\n入力項目:\n  - 検索条件: inputtype text\n\n参照テーブル:\n  - t\n\nアクション項目:\n  - 新規登録\n  - 検索";
        expect(fields(ensure(y, "list"))).toEqual(["  - 一覧: datagrid", "  - 検索条件: inputtype text"]);
    });
    it("一覧画面: 入力項目セクションが無ければ説明の次へ新設する", () => {
        const out = ensure("説明: x\n\n参照テーブル:\n  - t\n\nアクション項目:\n  - 新規登録", "list");
        expect(fields(out)).toEqual(["  - 一覧: datagrid"]);
        expect(out.indexOf("入力項目:")).toBeGreaterThan(out.indexOf("説明:"));
        expect(out.indexOf("入力項目:")).toBeLessThan(out.indexOf("参照テーブル:"));
    });
    it("一覧画面: datagridが既にあれば変更しない / 入力画面・メニューには補わない", () => {
        expect(ensure(listYaml, "list")).toContain("商品一覧: datagrid");
        expect(fields(ensure(listYaml, "list")).filter((l) => /datagrid/.test(l)).length).toBe(1);
        expect(ensure(inputYaml, "input")).not.toContain("datagrid");
    });
});
