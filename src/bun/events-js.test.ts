import { describe, expect, test } from "bun:test";
import { buildEventsJs } from "./events-js";
import { hotkeyFromEvent } from "../shared/hotkey";

// 生成されたイベントJSを、偽のDOM上で実行して確かめる。
// 実行ウィンドウの本物のキー入力は自動化できないため、「こう押された」というキーイベントを作って渡す
// （ホットキーの照合そのものは、実行側の埋め込み関数が行うので、その結果を確認する）。
const mkForm = (events: Record<string, string>, widgets: any[] = []): any => ({ cfg: { name: "F1" }, widgets, events });

type Run = { listeners: Record<string, Function[]>; runs: any[][]; win: any; };
// 生成JSの「DOMContentLoaded内の処理」を、偽のdocumentで実行する
const runGenerated = (form: any, isMac = false, appEvents: any = {}): Run => {
    const js = buildEventsJs(form, [form], appEvents);
    const start = js.indexOf("document.addEventListener('DOMContentLoaded', function() {");
    expect(start).toBeGreaterThan(-1);
    const inner = js.slice(start).replace("document.addEventListener('DOMContentLoaded', function() {", "").replace(/\}\);\s*$/, "");
    const listeners: Record<string, Function[]> = {};
    const runs: any[][] = [];
    const doc: any = {
        addEventListener: (t: string, f: Function) => (listeners[t] ||= []).push(f),
        getElementById: () => null,
        createElement: () => ({ style: {} }),
        body: { appendChild: () => { } },
    };
    const fake: any = { platform: isMac ? "MacIntel" : "Linux" };
    const win: any = {};
    new Function("document", "_vjaRun", "_vjaB64", "navigator", "window", inner)(
        doc, (...a: any[]) => runs.push(a.slice(0, 2).concat(a[3] ?? null)), {}, fake, win,
    );
    return { listeners, runs, win };
};
const press = (r: Run, o: any) => {
    let prevented = false;
    const ev = { key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, preventDefault: () => { prevented = true; }, ...o };
    r.runs.length = 0;
    (r.listeners["keydown"] || []).forEach((f) => f(ev));
    return { runs: r.runs.map((x) => JSON.stringify(x)), prevented };
};

describe("buildEventsJs: ホットキー", () => {
    const form = mkForm({
        "HotKey:ctrl+s": "x", "_js_HotKey:ctrl+s": "1;",
        "HotKey:F5": "x", "_js_HotKey:F5": "1;",
        "HotKey:Ctrl+Q": "x", "_js_HotKey:Ctrl+Q": "",       // JSが空は登録しない
        "HotKey:Alt+S": "x", "_js_HotKey:Alt+S": "1;",        // 使えない書式は無視
        "HotKey:bad": "x", "_js_HotKey:bad": "1;",
        "KeyDown": "x", "_js_KeyDown": "1;",
    });
    test("Ctrl+SとF5が実行され、ブラウザ標準の動作が止まる。表記ゆれ(ctrl+s)も正規形で照合される", () => {
        const r = runGenerated(form);
        const s = press(r, { key: "s", code: "KeyS", ctrlKey: true });
        expect(s.prevented).toBe(true);
        expect(s.runs).toContain(JSON.stringify(["form", "HotKey:ctrl+s", { type: "hotKey", hotkey: "Ctrl+S" }]));
        const f = press(r, { key: "F5", code: "F5" });
        expect(f.prevented).toBe(true);
        expect(f.runs).toContain(JSON.stringify(["form", "HotKey:F5", { type: "hotKey", hotkey: "F5" }]));
    });
    test("別のキー・修飾キーの違い・長押し・Altつきでは実行されない（フォームのKeyDownは別に動く）", () => {
        const r = runGenerated(form);
        for (const o of [
            { key: "s", code: "KeyS" },                                     // 単独のS
            { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true },      // Ctrl+Shift+S
            { key: "s", code: "KeyS", ctrlKey: true, altKey: true },        // Ctrl+Alt+S
            { key: "F5", code: "F5", repeat: true },                        // 長押し
            { key: "q", code: "KeyQ", ctrlKey: true },                      // JSが空のCtrl+Q
            { key: "s", code: "KeyS", altKey: true },                       // Alt+S（無視された登録）
        ]) {
            const p = press(r, o);
            expect(p.prevented).toBe(false);
            expect(p.runs.filter((x) => x.includes("HotKey"))).toEqual([]);
        }
    });
    test("書式が不正なHotKeyは、通常のイベント（dom名 hotkey:xxx）として登録されない", () => {
        const r = runGenerated(form);
        expect(Object.keys(r.listeners).filter((k) => k.startsWith("hotkey"))).toEqual([]);
        expect(Object.keys(r.listeners)).toContain("keydown");
    });
    test("MacではCmd(metaKey)がCtrlとして照合され、本物のCtrlは一致しない", () => {
        const r = runGenerated(form, true);
        expect(press(r, { key: "s", code: "KeyS", metaKey: true }).prevented).toBe(true);
        expect(press(r, { key: "s", code: "KeyS", ctrlKey: true }).prevented).toBe(false);
    });
    test("生成側の正規形と、キーイベントからの変換結果が同じ文字列になる（デザイナーの登録ダイアログと同じ関数）", () => {
        expect(hotkeyFromEvent({ key: "s", code: "KeyS", ctrlKey: true } as any, false)).toBe("Ctrl+S");
    });
    test("ホットキーが無いフォームでは、ホットキー用の関数を出力しない", () => {
        const js = buildEventsJs(mkForm({ "KeyDown": "x", "_js_KeyDown": "1;" }), []);
        expect(js).not.toContain("_vjaEvToHotkey");
    });
});

describe("buildEventsJs: 付随キー（依頼文・解説等）", () => {
    test("フォームのeventsに_doc_/_explain_/_explainhash_のキーがあっても、イベントとして生成しない（JSのあるイベントだけ生成する）", () => {
        const js = buildEventsJs(mkForm({
            "KeyDown": "x", "_js_KeyDown": "console.log(1);", "_doc_KeyDown": "依頼", "_explain_KeyDown": "解説", "_explainhash_KeyDown": "abc",
            "Unload": "x", "_doc_Unload": "依頼だけ（JSなし）", "_explain_Unload": "解説だけ",
        }), []);
        expect(js).toContain("form.KeyDown");
        expect(js).not.toContain("form.Unload");
        expect(js).not.toContain("_explain_");
        expect(js).not.toContain("_doc_");
    });
});

describe("buildEventsJs: 既存のイベント", () => {
    test("フォームのLoadは直接実行し、KeyDownはdocumentのkeydownに登録する", () => {
        const form = mkForm({ "Load": "x", "_js_Load": "1;", "KeyDown": "x", "_js_KeyDown": "1;" });
        const r = runGenerated(form);
        expect(r.runs.map((x) => x.slice(0, 2).join(":"))).toContain("form:Load");
        expect(Object.keys(r.listeners)).toContain("keydown");
    });
    test("JSが空のイベントは登録しない", () => {
        const form = mkForm({ "Click": "x", "_js_Click": "" });
        const r = runGenerated(form);
        expect(Object.keys(r.listeners)).not.toContain("click");
    });
});

describe("buildEventsJs: アプリ共通ホットキー", () => {
    const app = { onStart: "x;", onStart_yaml: "y", "HotKey:F1": "vja.form.navigate('H');", "HotKey:F1_yaml": "y", "HotKey:Ctrl+Q": "", "HotKey:F2": "z;" };
    test("全フォームで登録され、押すと実行・標準動作を止める。onStart等と付随キーは対象外・JS空は登録しない", () => {
        const r = runGenerated(mkForm({}), false, app);
        expect(press(r, { key: "F1", code: "F1" })).toEqual({ runs: [JSON.stringify(["form", "HotKey:F1", { type: "hotKey", hotkey: "F1" }])], prevented: true });
        expect(press(r, { key: "F2", code: "F2" }).runs.length).toBe(1);
        expect(press(r, { key: "q", code: "KeyQ", ctrlKey: true }).runs.length).toBe(0);
    });
    test("フォームが同じキーを登録（JSあり）していれば、フォーム側だけが動く", () => {
        const r = runGenerated(mkForm({ "HotKey:F1": "y", "_js_HotKey:F1": "f;" }), false, app);
        expect(press(r, { key: "F1", code: "F1" }).runs.length).toBe(1);
    });
});

describe("buildEventsJs: FileDrop（ファイルドロップ）", () => {
    const mk = () => runGenerated(mkForm({ "FileDrop": "y", "_js_FileDrop": "x;" }));
    const fire = (r: Run, type: string, o: any) => {
        let prevented = false;
        r.runs.length = 0;
        (r.listeners[type] || []).forEach((f) => f({ dataTransfer: { types: ["Files"], files: [] }, relatedTarget: null, preventDefault: () => { prevented = true; }, ...o }));
        return { runs: r.runs.map((x) => JSON.stringify(x)), prevented };
    };
    const file = (name: string) => ({ name, size: 3, type: "text/csv" });
    test("ファイルを落とすと実行され、vja.drop用にファイルが保存される。標準動作は止める", () => {
        const r = mk();
        expect(fire(r, "dragover", {}).prevented).toBe(true);
        const o = fire(r, "drop", { dataTransfer: { types: ["Files"], files: [file("a.csv"), file("b.csv")] } });
        expect(o.prevented).toBe(true);
        expect(o.runs).toEqual([JSON.stringify(["form", "FileDrop", { type: "fileDrop", files: [file("a.csv"), file("b.csv")] }])]);
        expect(r.win._vjaDropFiles.map((f: any) => f.name)).toEqual(["a.csv", "b.csv"]);
    });
    test("ファイル以外のドラッグ（テキスト等）には反応しない", () => {
        const r = mk();
        expect(fire(r, "dragover", { dataTransfer: { types: ["text/plain"], files: [] } }).prevented).toBe(false);
        const o = fire(r, "drop", { dataTransfer: { types: ["text/plain"], files: [] } });
        expect(o.runs.length).toBe(0);
        expect(o.prevented).toBe(false);
    });
    test("JSが空なら登録しない", () => {
        const r = runGenerated(mkForm({ "FileDrop": "y" }));
        expect((r.listeners["drop"] || []).length).toBe(0);
    });
});
