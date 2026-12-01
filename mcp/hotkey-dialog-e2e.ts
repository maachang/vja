// ホットキー登録ダイアログの実機E2E（テスト専用の窓口 testHotkeyKey/testHotkeyAdd を使う）。
// 事前に VJA_TEST_MODE=1 でvjaを起動しておく（bun run mcp）。使い方: bun run mcp/hotkey-dialog-e2e.ts
// キー押下は擬似イベント（本物のキーボード入力ではない）。本物のキーが届くかはノート hotkey.md の確認キー一覧を手で確認する。
import { readFileSync } from "fs";
const base = JSON.parse(readFileSync("/home/maachang/project/vja/mcp/fixtures/prompt-integrity-test.vjaproj.json", "utf-8"));
const call = async (m: string, p: any = {}) => (await (await fetch("http://localhost:4570/" + m, { method: "POST", body: JSON.stringify(p) })).json()) as any;
let ng = 0; const chk = (l: string, c: boolean, d: any = "") => { console.log((c ? "  OK " : "  NG ") + l + (c ? "" : "  " + JSON.stringify(d))); if (!c) ng++; };
const d = JSON.parse(JSON.stringify(base));
d.forms[d.curFormIdx || 0].events = { "HotKey:Ctrl+S": "" };
await call("testApplyProjectData", { data: d });
await call("testOpenModal", { fn: "openHotkeyAddModal" });
const K = async (o: any) => await call("testHotkeyKey", o);
let r = await K({ key: "f", code: "KeyF", ctrlKey: true });          chk("Ctrl+F は登録できる", r.ok && r.value === "Ctrl+F" && r.valid && r.message === "登録できます" && r.defaultPrevented, r);
r = await K({ key: "S", code: "KeyS", ctrlKey: true, shiftKey: true }); chk("Ctrl+Shift+S は登録できる", r.value === "Ctrl+Shift+S" && r.valid, r);
r = await K({ key: "F5", code: "F5" });                                chk("F5 単独は登録できる", r.value === "F5" && r.valid, r);
r = await K({ key: "Escape", code: "Escape" });                        chk("Escape 単独は登録できる", r.value === "Escape" && r.valid, r);
r = await K({ key: "s", code: "KeyS" });                               chk("S 単独は不可", !r.valid && r.message.includes("Ctrl"), r);
r = await K({ key: "S", code: "KeyS", shiftKey: true });               chk("Shift+S は不可", !r.valid && r.message.includes("Shift"), r);
r = await K({ key: "c", code: "KeyC", ctrlKey: true });                chk("Ctrl+C は不可(登録できません)", !r.valid && r.message.includes("登録できません"), r);
r = await K({ key: "Z", code: "KeyZ", ctrlKey: true, shiftKey: true }); chk("Ctrl+Shift+Z は不可", !r.valid && r.message.includes("登録できません"), r);
r = await K({ key: "V", code: "KeyV", ctrlKey: true, shiftKey: true }); chk("Ctrl+Shift+V は不可", !r.valid && r.message.includes("登録できません"), r);
r = await K({ key: "s", code: "KeyS", ctrlKey: true });                chk("Ctrl+S は登録済みで不可", !r.valid && r.message.includes("すでに"), r);
r = await K({ key: "s", code: "KeyS", ctrlKey: true, altKey: true });  chk("Ctrl+Alt+S は不可(Alt)", !r.valid && r.message.includes("Alt"), r);
r = await K({ key: "Tab", code: "Tab" });                              chk("Tab は不可", !r.valid, r);
r = await K({ key: "Tab", code: "Tab", shiftKey: true });              chk("Shift+Tab は不可", !r.valid, r);
r = await K({ key: "ArrowLeft", code: "ArrowLeft", ctrlKey: true });   chk("Ctrl+← は不可", !r.valid, r);
r = await K({ key: "Control", code: "ControlLeft", ctrlKey: true });   chk("修飾キーだけでは何も入らない", r.ok && r.value === "", r);
// 追加
r = await K({ key: "d", code: "KeyD", ctrlKey: true });
let a = await call("testHotkeyAdd");                                   chk("Ctrl+D を追加→HotKey:Ctrl+D が一覧に入り、ダイアログが閉じる", a.ok && a.hotkeys.includes("HotKey:Ctrl+D") && a.hotkeys.includes("HotKey:Ctrl+S") && !a.dialogOpen, a);
await call("testOpenModal", { fn: "openHotkeyAddModal" });
a = await call("testHotkeyAdd");                                       chk("キー未入力で追加しても増えない（ダイアログは開いたまま）", a.ok && a.hotkeys.length === 2 && a.dialogOpen, a);
console.log(ng ? "NG " + ng + "件" : "全てOK");
