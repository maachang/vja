import { describe, expect, test } from "bun:test";
import { deleteEventFields, getEventField, isFormFieldKey, setEventField } from "./event-fields";

describe("event-fields: 保存キーの形（既存のプロジェクトデータの形を変えない）", () => {
    test("ウィジェット", () => {
        const w: any = { events: {}, jsCode: {} };
        setEventField({ type: "widget", widget: w }, "Click", "yaml", "Y");
        setEventField({ type: "widget", widget: w }, "Click", "js", "J");
        setEventField({ type: "widget", widget: w }, "Click", "doc", "D");
        setEventField({ type: "widget", widget: w }, "Click", "explain", "E");
        setEventField({ type: "widget", widget: w }, "Click", "explainHash", "H");
        expect(w).toEqual({ events: { Click: "Y" }, jsCode: { Click: "J" }, docCode: { Click: "D" }, explainCode: { Click: "E" }, explainHash: { Click: "H" } });
    });
    test("フォーム", () => {
        const f: any = {};
        const o = { type: "form", form: f } as const;
        (["yaml", "js", "doc", "explain", "explainHash"] as const).forEach((k, i) => setEventField(o, "Load", k, "v" + i));
        expect(f.events).toEqual({ Load: "v0", _js_Load: "v1", _doc_Load: "v2", _explain_Load: "v3", _explainhash_Load: "v4" });
    });
    test("アプリイベント", () => {
        const a: any = {};
        const o = { type: "app", appEvents: a } as const;
        (["yaml", "js", "doc", "explain", "explainHash"] as const).forEach((k, i) => setEventField(o, "onStart", k, "v" + i));
        expect(a).toEqual({ onStart_yaml: "v0", onStart: "v1", onStart_doc: "v2", onStart_explain: "v3", onStart_explainhash: "v4" });
    });
});

describe("event-fields: 読み出し・削除・列挙", () => {
    test("無ければ空文字（入れ物が無くても落ちない）", () => {
        expect(getEventField({ type: "widget", widget: {} }, "Click", "js")).toBe("");
        expect(getEventField({ type: "form", form: {} }, "Load", "doc")).toBe("");
        expect(getEventField({ type: "app", appEvents: {} }, "onStart", "yaml")).toBe("");
    });
    test("削除は付随値をすべて消し、他のイベントは消さない", () => {
        const f: any = { events: { Load: "Y", _js_Load: "J", _doc_Load: "D", _explain_Load: "E", _explainhash_Load: "H", Unload: "Y2", _js_Unload: "J2" } };
        deleteEventFields({ type: "form", form: f }, "Load");
        expect(f.events).toEqual({ Unload: "Y2", _js_Unload: "J2" });
        const w: any = { events: { Click: "Y", Change: "Y2" }, jsCode: { Click: "J" }, docCode: { Click: "D" }, explainCode: { Click: "E" }, explainHash: { Click: "H" } };
        deleteEventFields({ type: "widget", widget: w }, "Click");
        expect(w).toEqual({ events: { Change: "Y2" }, jsCode: {}, docCode: {}, explainCode: {}, explainHash: {} });
        const a: any = { onStart_yaml: "Y", onStart: "J", onStart_doc: "D", onStart_explain: "E", onStart_explainhash: "H", onExit: "X" };
        deleteEventFields({ type: "app", appEvents: a }, "onStart");
        expect(a).toEqual({ onExit: "X" });
    });
    test("付随キーの判定（HotKeyイベント名・通常のイベント名は付随キーではない）", () => {
        for (const k of ["_js_Load", "_doc_Load", "_explain_Load", "_explainhash_Load", "_js_HotKey:Ctrl+S"]) expect(isFormFieldKey(k)).toBe(true);
        for (const k of ["Load", "KeyDown", "HotKey:Ctrl+S", "Unload"]) expect(isFormFieldKey(k)).toBe(false);
    });
});
