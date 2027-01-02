// 画面間の値の受け渡し（vja.form.setParam / getParam / back）のテスト。画面を移るとHTMLが読み直されるので、画面ごとに実行環境を作り直して確かめる
import { beforeEach, expect, test } from "bun:test";
import { readFileSync } from "fs";

const SRC = readFileSync(import.meta.dir + "/vja-runtime.js", "utf8").replace(/^import .*$/gm, ""); // importした関数は、ここでは使わない
let session: Map<string, string>, moved: string[];
// 1つの画面を開く（vja-runtime.js を読み直し、前の画面の値を受け取る）
const open = async (name: string, inputs: Record<string, any> = {}) => {
    const win: any = { vja: {}, addEventListener() {} };
    const doc: any = { title: "題名", readyState: "complete", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };
    new Function("window", "document", "location", "parseCsvLine", "parseTsv", "console", SRC)(win, doc, { pathname: `/p/${encodeURIComponent(name)}.html` }, null, null, { ...console, log() {} });
    const vja = win.vja;
    vja.session = { get: async (k: string) => session.get(k) ?? null, set: async (k: string, v: string) => { session.set(k, v); }, delete: async (k: string) => { session.delete(k); } };
    vja.project = { navigate: async (f: string) => { moved.push(f); } };
    vja.widget.getAllInputs = () => ({ ...inputs });
    vja.widget.setAllInputs = (v: any) => Object.assign(inputs, v);
    await vja.form._restoreState();
    return vja.form;
};
beforeEach(() => { session = new Map(); moved = []; });

test("setParam の値が、次の画面だけに届く", async () => {
    const list = await open("一覧");
    list.setParam("id", 7);
    await list.navigate("入力");
    const form = await open("入力");
    expect(form.getParam("id")).toBe(7);
    await form.navigate("一覧");
    expect((await open("一覧")).getAllParams()).toEqual({});
});

test("back で、前の画面の名前・入力内容・受け取った値に戻る", async () => {
    const menu = await open("Menu");
    menu.setParam("mode", "x");
    await menu.navigate("一覧");
    await (await open("一覧", { txt: "検索中" })).navigate("入力");
    await (await open("入力")).back();
    expect(moved.at(-1)).toBe("一覧");
    const inputs = { txt: "" }, again = await open("一覧", inputs);
    expect(inputs.txt).toBe("検索中");
    expect(again.getParam("mode")).toBe("x");
    await again.back();
    expect(moved.at(-1)).toBe("Menu");
});

test("save: false で移った画面は、back の戻り先にならない", async () => {
    await (await open("A")).navigate("B");
    await (await open("B")).navigate("C", { save: false });
    await (await open("C")).back();
    expect(moved.at(-1)).toBe("A");
});
