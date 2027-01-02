// src/bun/project-runner.test.ts
// アプリイベント（OnStart/OnExit）の実行環境（_runAppEventCode経由のvja.*）のユニットテスト。
// 【AIメモ】project-runner.tsは`electrobun/bun`をトップレベルでimportしており、そのままだとハングするため、
//   importの前に`mock.module`で空のスタブへ差し替える（import順を変えないこと。staticなimportにするとモックが間に合わない）。
//   ウィンドウ（実機の表示）に関わる部分は対象外。DBは実際のSQLiteを一時ディレクトリに作る。
import { describe, test, expect, beforeEach, afterEach, mock, spyOn } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// ウィンドウを開いた時点で行う確認（openProjectWindowのテストが設定する）
let _onOpen: () => void = () => { };
const _boxes: any[] = []; // 表示したお知らせ
let _fireClose: () => void = () => { }; // 最後に開いたウィンドウを閉じた時の通知
mock.module("electrobun/bun", () => ({
    BrowserWindow: class {
        webview = { setNavigationRules: () => { }, loadURL: () => { } };
        constructor() { _onOpen(); }
        on(_name: string, fn: () => void) { _fireClose = fn; }
    },
    BrowserView: { defineRPC: () => ({}) },
    Utils: { showMessageBox: async (o: any) => { _boxes.push(o); return { response: 0 }; } },
}));
const runner = await import("./project-runner");
const { closeProjectDb, getProjectDb } = await import("./db-manager");

let _dir: string;
const tables = [{
    name: "items",
    columns: [
        { name: "id", type: "INTEGER", notNull: false, pk: true, index: false },
        { name: "name", type: "TEXT", notNull: false, pk: false, index: false },
    ],
}];
const setup = (onStartCode: string) => {
    runner.setProjectData({
        forms: [], tables: tables as any, name: "t", dbDir: join(_dir, "db"), extRuntime: "",
        cloudInfras: [], onStartCode, onExitCode: "", vjaPass: "",
    });
};
// 実際の起動と同じ順（DBの準備→OnStart）で動かす
const start = async () => { await runner.prepareProjectDb(); await runner.runOnStart(); };
const rows = () => getProjectDb(join(_dir, "db")).query("SELECT id, name FROM items ORDER BY id").all() as any[];

beforeEach(() => {
    _dir = mkdtempSync(join(tmpdir(), "vja-project-runner-test-"));
    runner._session.clear();
});
afterEach(() => {
    closeProjectDb();
    rmSync(_dir, { recursive: true, force: true });
});

describe("アプリイベントのvja.db.importCsv / importJson", () => {
    test("importCsvでCSVファイルの内容がテーブルに入る", async () => {
        const csv = join(_dir, "items.csv");
        writeFileSync(csv, "id,name\r\n1,りんご\r\n2,みかん\r\n");
        setup(`await vja.db.importCsv('items', ${JSON.stringify(csv)});`);
        await start();
        expect(rows()).toEqual([{ id: 1, name: "りんご" }, { id: 2, name: "みかん" }]);
    });

    test("importJsonでJSONファイルの内容がテーブルに入る", async () => {
        const json = join(_dir, "items.json");
        writeFileSync(json, JSON.stringify([{ id: 1, name: "りんご" }, { id: 2, name: "みかん" }]));
        setup(`await vja.db.importJson('items', ${JSON.stringify(json)});`);
        await start();
        expect(rows()).toEqual([{ id: 1, name: "りんご" }, { id: 2, name: "みかん" }]);
    });

    test("存在しないファイルなら実行エラーとして記録され、runOnStart自体は落ちない", async () => {
        const err = spyOn(console, "error").mockImplementation(() => { });
        setup(`await vja.db.importCsv('items', ${JSON.stringify(join(_dir, "none.csv"))});`);
        await start();
        expect(rows()).toEqual([]);
        expect(err.mock.calls.some((c) => String(c[0]).includes("onStart 実行エラー"))).toBe(true);
        err.mockRestore();
    });
});

describe("アプリイベントのvja.session.clear", () => {
    test("ユーザーのキーは消え、内部キー(__始まり)は残る", async () => {
        setup(`vja.session.set('a', '1'); vja.session.set('__mine', 'x'); vja.session.clear(); vja.session.set('after', vja.session.get('a') === null ? 'cleared' : 'kept');`);
        await start();
        expect(runner._session.get("a")).toBeUndefined();
        expect(runner._session.get("after")).toBe("cleared");
        expect(runner._session.get("__mine")).toBe("x");
        expect(runner._session.get("__onStart_done__")).toBe("1");
    });

    test("OnStart内でsession.clearを呼んでも、runOnStartの二重実行防止が外れない", async () => {
        setup(`vja.db.execute("INSERT INTO items (name) VALUES ('x')"); vja.session.clear();`);
        await start();
        await start();
        expect(rows().length).toBe(1);
    });
});

describe("ドキュメント(プロンプト)と実行環境のズレ防止", () => {
    // 2026-10-21: vja-back-api-full.eng.mdに載っているvja.db.importCsv/importJson・session.clearが、実行環境に無かった
    // （project runnerへ統合した524451bで失われ、プロンプトとモックだけに残っていた）。名前の一致を機械的に確認する。
    test("プロンプトに載っているバック側APIは、実行環境のvjaに全て存在する", async () => {
        const { readFileSync } = await import("fs");
        const doc = readFileSync(join(import.meta.dir, "../mainview/prompts/vja-back-api-full.eng.md"), "utf-8");
        const documented = [...doc.matchAll(/^(?:await )?vja\.(\w+)\.(\w+):/gm)].map((m) => m[1] + "." + m[2]);
        expect(documented.length).toBeGreaterThan(5);
        // 実行環境のvjaが持つ名前を、OnStartのコードからセッションへ書き出して取り出す
        setup(`const names = []; for (const ns of Object.keys(vja)) for (const k of Object.keys(vja[ns])) names.push(ns + '.' + k); vja.session.set('names', JSON.stringify(names));`);
        await start();
        const actual: string[] = JSON.parse(runner._session.get("names") || "[]");
        const missing = documented.filter((n) => !actual.includes(n));
        expect(missing).toEqual([]);
    });
});

describe("runDbTransaction", () => {
    test("全て成功したら確定する", async () => {
        setup("");
        await start();
        runner.runDbTransaction([{ sql: "INSERT INTO items VALUES(?,?)", params: [1, "りんご"] }, { sql: "UPDATE items SET name='みかん'" }]);
        expect(rows()).toEqual([{ id: 1, name: "みかん" }]);
    });
    test("途中で失敗したら例外になり、それまでの変更も取り消す", async () => {
        setup("");
        await start();
        runner.runDbTransaction([{ sql: "INSERT INTO items VALUES(1,'りんご')" }]);
        const err = spyOn(console, "error").mockImplementation(() => {});
        try {
            expect(() => runner.runDbTransaction([{ sql: "DELETE FROM items" }, { sql: "INSERT INTO no_table VALUES(1)" }])).toThrow("no_table");
            expect(err).toHaveBeenCalledTimes(1);
        } finally { err.mockRestore(); }
        expect(rows()).toEqual([{ id: 1, name: "りんご" }]);
    });
});

describe("prepareProjectDb", () => {
    test("OnStartより前に、テーブルの作成とマスターCSVの取り込みが終わる", async () => {
        const data = Buffer.from(Bun.gzipSync(Buffer.from("id,name\n1,りんご\n2,みかん\n"))).toString("base64");
        runner.setProjectData({
            forms: [], tables: [{ ...tables[0], masterCsv: { data } }] as any, name: "t", dbDir: join(_dir, "db"), extRuntime: "",
            cloudInfras: [], onStartCode: "vja.session.set('ran', '1');", onExitCode: "", vjaPass: "",
        });
        await runner.prepareProjectDb();
        expect(runner._session.get("ran")).toBeUndefined();
        expect(rows()).toHaveLength(2);
        // 2回目は、データが入っているので取り込み直さない
        await runner.prepareProjectDb();
        expect(rows()).toHaveLength(2);
    });
});

// OnStartと最初のフォームのLoadの順番。ウィンドウを開くとLoadが動くため、開く前にOnStartが終わっていること
describe("openProjectWindow", () => {
    test("作り変えられなかったテーブルがある時だけ、お知らせを出す", async () => {
        _boxes.length = 0;
        await open("vja.db.execute(\"INSERT INTO items (id, name) VALUES (1, 'りんご')\");");
        expect(_boxes).toHaveLength(0);
        runner.setProjectData({
            forms: [], tables: [{ ...tables[0], columns: [...tables[0].columns, { name: "price", type: "INTEGER", notNull: true, pk: false, index: false }] }] as any, name: "t", dbDir: join(_dir, "db"), extRuntime: "",
            cloudInfras: [], onStartCode: "", onExitCode: "", vjaPass: "",
        });
        await runner.openProjectWindow(join(_dir, "f.html"), 100, 100);
        expect(_boxes).toHaveLength(1);
        expect(_boxes[0].detail).toContain("【items】必須の列「price」");
        expect(rows()).toEqual([{ id: 1, name: "りんご" }]);
    });
    const open = async (onStartCode: string, onError?: (r: any) => void) => {
        const seen: any[] = [];
        _onOpen = () => { seen.push([runner._session.get("k"), rows().length]); };
        setup(onStartCode);
        try { await runner.openProjectWindow(join(_dir, "f.html"), 100, 100, undefined, onError); }
        finally { _onOpen = () => { }; }
        return seen;
    };

    test("時間のかかるOnStartでも、終わってからウィンドウを開く", async () => {
        const seen = await open(`await new Promise((r) => setTimeout(r, 50));
            vja.db.execute("INSERT INTO items (name) VALUES ('x')"); vja.session.set("k", "v");`);
        expect(seen).toEqual([["v", 1]]);
    });

    test("前回のOnExitが終わる前に再実行しても、OnStartの値が消えない", async () => {
        await open("");
        runner.setProjectData({
            forms: [], tables: tables as any, name: "t", dbDir: join(_dir, "db"), extRuntime: "", cloudInfras: [],
            onStartCode: "", onExitCode: "await new Promise((r) => setTimeout(r, 50));", vjaPass: "",
        });
        _fireClose();
        await open(`vja.session.set("k", "v");`);
        await new Promise((r) => setTimeout(r, 100));
        expect(runner._session.get("k")).toBe("v");
    });

    test("OnStartが失敗しても、エラーを報告してウィンドウを開く", async () => {
        const err = spyOn(console, "error").mockImplementation(() => { });
        const reports: any[] = [];
        const seen = await open(`vja.session.set("k", "v"); null.foo;`, (r) => reports.push(r));
        err.mockRestore();
        expect(seen).toEqual([["v", 0]]);
        expect(reports.map((r) => [r.widgetName, r.eventName])).toEqual([["appev", "onStart"]]);
    });
});

// 帳票定義（reports）の保持（.claude/notes/report.md 段階0）。渡した値が保持され、省略・不正値は空配列になる
describe("setProjectData: reports", () => {
    const base = () => ({ forms: [], tables: [] as any, name: "t", dbDir: "", extRuntime: "", cloudInfras: [], onStartCode: "", onExitCode: "", vjaPass: "" });
    test("渡したreportsが保持される", () => {
        const reports = [{ id: "r1", name: "請求書" }];
        runner.setProjectData({ ...base(), reports });
        expect(runner._currentProjectReports).toEqual(reports);
    });
    test("省略または配列でない値は空配列になる（前の値が残らない）", () => {
        runner.setProjectData({ ...base(), reports: [{ id: "r1" }] });
        runner.setProjectData(base());
        expect(runner._currentProjectReports).toEqual([]);
        runner.setProjectData({ ...base(), reports: "x" as any });
        expect(runner._currentProjectReports).toEqual([]);
    });
});
