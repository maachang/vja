import { describe, expect, test } from "bun:test";
import { normalizeHotkey, validateHotkey, hotkeyOfEventName, hotkeyFromEvent } from "./hotkey";

describe("normalizeHotkey", () => {
    test("大文字小文字・順序を正規形にする", () => {
        expect(normalizeHotkey("ctrl+s")).toBe("Ctrl+S");
        expect(normalizeHotkey("Shift+Ctrl+f5")).toBe("Ctrl+Shift+F5");
        expect(normalizeHotkey("shift+ctrl+a")).toBe("Ctrl+Shift+A");
        expect(normalizeHotkey("escape")).toBe("Escape");
        expect(normalizeHotkey("ctrl+enter")).toBe("Ctrl+Enter");
    });
    test("不正な書式はnull", () => {
        for (const s of ["", "Ctrl+", "+S", "Ctrl+Ctrl+S", "Foo+S", "F13", "F0", "Ctrl+/", "Ctrl+SS", "Ctrl", "Alt+S", "Ctrl+Alt+S", "Ctrl+ArrowLeft", "Ctrl+Home", "Ctrl+Delete", "Ctrl+Tab", "Shift+Tab", "Tab", "Ctrl+Space", "Ctrl+PageDown", "Ctrl+Insert"]) expect(normalizeHotkey(s)).toBeNull();
    });
});

describe("validateHotkey", () => {
    test("F1〜F12・Escape・Ctrl/Alt組み合わせはOK", () => {
        for (const s of ["F5", "Escape", "Ctrl+S", "Ctrl+1", "Ctrl+Shift+S", "Shift+F5", "Ctrl+Enter"]) expect(validateHotkey(s)).toBeNull();
    });
    test("修飾キーなしの文字キー・Shiftだけは不可", () => {
        expect(validateHotkey("S")).toContain("Ctrl");
        expect(validateHotkey("Enter")).toContain("Ctrl");
        expect(validateHotkey("Shift+S")).toContain("Shift");
    });
    test("Altとの組み合わせは不可（環境によってページに届かないため）", () => {
        for (const s of ["Alt+S", "Ctrl+Alt+S", "alt+1", "Alt+F4"]) expect(validateHotkey(s)).toContain("Alt");
    });
    test("カーソル移動・削除・フォーカス移動のキーは不可", () => {
        for (const s of ["Ctrl+ArrowLeft", "Ctrl+Home", "Ctrl+Delete", "Tab", "Shift+Tab", "Ctrl+Tab"]) expect(validateHotkey(s)).not.toBeNull();
    });
    test("入力欄で使うキーは不可", () => {
        for (const s of ["Ctrl+C", "ctrl+v", "Ctrl+X", "Ctrl+A", "Ctrl+Z", "Ctrl+Y"]) expect(validateHotkey(s)).toContain("登録できません");
        expect(validateHotkey("Ctrl+Shift+Z")).toContain("登録できません");
        expect(validateHotkey("Ctrl+Shift+V")).toContain("登録できません");
        expect(validateHotkey("Ctrl+Shift+X")).toBeNull();
    });
    test("登録済みは不可（表記ゆれも同じ扱い）", () => {
        expect(validateHotkey("ctrl+s", ["Ctrl+S"])).toContain("すでに");
        expect(validateHotkey("Ctrl+D", ["Ctrl+S"])).toBeNull();
    });
});

describe("hotkeyOfEventName", () => {
    test("HotKey:…だけを拾う", () => {
        expect(hotkeyOfEventName("HotKey:ctrl+s")).toBe("Ctrl+S");
        expect(hotkeyOfEventName("KeyDown")).toBeNull();
        expect(hotkeyOfEventName("HotKey:???")).toBeNull();
    });
});

describe("hotkeyFromEvent", () => {
    const ev = (o: any) => ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
    test("Ctrl+Sは小文字のkeyでも英字コードから大文字Sにする", () => {
        expect(hotkeyFromEvent(ev({ key: "s", code: "KeyS", ctrlKey: true }), false)).toBe("Ctrl+S");
        expect(hotkeyFromEvent(ev({ key: "S", code: "KeyS", ctrlKey: true, shiftKey: true }), false)).toBe("Ctrl+Shift+S");
    });
    test("MacではCmd(metaKey)をCtrlとして扱い、本物のCtrlは無視する", () => {
        expect(hotkeyFromEvent(ev({ key: "s", code: "KeyS", metaKey: true }), true)).toBe("Ctrl+S");
        expect(hotkeyFromEvent(ev({ key: "s", code: "KeyS", ctrlKey: true }), true)).toBe("S");
    });
    test("Altを押している間は、Altなしのホットキーと一致しない（Ctrl+Alt+SがCtrl+Sとして動かない）", () => {
        const r = hotkeyFromEvent(ev({ key: "å", code: "KeyA", altKey: true }), true);
        expect(r).toBe("Alt+A");
        expect(r).not.toBe(normalizeHotkey("A")!);
        expect(hotkeyFromEvent(ev({ key: "s", code: "KeyS", ctrlKey: true, altKey: true }), false)).not.toBe("Ctrl+S");
    });
    test("F5・Escape・数字・空白", () => {
        expect(hotkeyFromEvent(ev({ key: "F5", code: "F5" }), false)).toBe("F5");
        expect(hotkeyFromEvent(ev({ key: "Esc" }), false)).toBe("Escape");
        expect(hotkeyFromEvent(ev({ key: "1", code: "Digit1", ctrlKey: true }), false)).toBe("Ctrl+1");
        expect(hotkeyFromEvent(ev({ key: " ", code: "Space", ctrlKey: true }), false)).toBe("Ctrl+Space");
    });
    test("修飾キーだけ・変換中は空文字", () => {
        expect(hotkeyFromEvent(ev({ key: "Control", ctrlKey: true }), false)).toBe("");
        expect(hotkeyFromEvent(ev({ key: "a", code: "KeyA", isComposing: true }), false)).toBe("");
    });
    test("実行側の照合: 生成される正規形と、イベントから作った値が一致する", () => {
        const spec = normalizeHotkey("ctrl+s");
        expect(hotkeyFromEvent(ev({ key: "s", code: "KeyS", ctrlKey: true }), false)).toBe(spec!);
    });
});
