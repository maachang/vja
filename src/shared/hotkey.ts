// src/shared/hotkey.ts
// フォームのホットキー（イベント名 "HotKey:Ctrl+S" 形式）の、キー表記の共通処理。
// デザイナー（登録ダイアログ）と、実行ウィンドウ（生成されるHTML内のキー照合）で同じ判定を使うため、
// 実行環境に依存しない純粋なものだけを置く。
//
// 【AIメモ】
// - 表記は「Ctrl+Alt+Shift+キー」の順に正規化する（例: "Ctrl+Shift+S"）。大文字小文字は区別しない入力を受け、出力は正規形。
// - 対象は「1キーだけ（F1〜F12・Escape）」「Ctrl付き」「Shift付き」「Ctrl+Shift付き」。Altは対象外
//   （WebView2ではAltの組み合わせが別イベントで届いたりホスト側に取られたりし、WebKitでもホストへ渡るため、環境によって届かない）。
// - Macでは Cmd を "Ctrl" として扱う（isMac=true のとき metaKey を見る）。
// - 英数字は KeyboardEvent.code（KeyS / Digit1）から取る（Shift/IME/配列の違いでkeyの値が変わるため）。
// - 修飾キーなしで登録できるのは F1〜F12 と Escape だけ（文字キー等は入力欄での入力を邪魔するため）。
// - 矢印・Home/End・PageUp/Down・Delete・Insert・Space・Tab は使わない（入力欄のカーソル移動・削除・選択、フォーカス移動と重なるため）。
// - 実行側へ埋め込む関数は HOTKEY_EVENT_JS（文字列）。TypeScript版と二重実装にならないよう、
//   TS側（hotkeyFromEvent）もこの文字列を評価して使う。

export const HOTKEY_PREFIX = "HotKey:";

const NAMED_KEYS = ["Escape", "Enter"];
const MODS = ["Ctrl", "Shift"];

// キー名部分を正規形にする。使えないキーはnull
const normalizeKeyName = (k: string): string | null => {
    if (/^[A-Za-z]$/.test(k)) return k.toUpperCase();
    if (/^[0-9]$/.test(k)) return k;
    const f = /^[Ff]([0-9]{1,2})$/.exec(k);
    if (f && +f[1] >= 1 && +f[1] <= 12) return "F" + (+f[1]);
    const named = NAMED_KEYS.find((n) => n.toLowerCase() === k.toLowerCase());
    return named || null;
};

// "ctrl+s" 等を正規形 "Ctrl+S" にする。書式が不正ならnull
export const normalizeHotkey = (spec: string): string | null => {
    if (typeof spec !== "string" || !spec.trim()) return null;
    const parts = spec.trim().split("+").map((s) => s.trim());
    if (parts.some((p) => !p)) return null;
    const key = normalizeKeyName(parts[parts.length - 1]);
    if (!key) return null;
    const mods = new Set<string>();
    for (const m of parts.slice(0, -1)) {
        const name = MODS.find((x) => x.toLowerCase() === m.toLowerCase());
        if (!name || mods.has(name)) return null;
        mods.add(name);
    }
    return [...MODS.filter((m) => mods.has(m)), key].join("+");
};

// 登録できるかの確認。問題があれば利用者向けの文言を、なければnullを返す
// existing: 同じフォームで登録済みのホットキー（正規形）
export const validateHotkey = (spec: string, existing: string[] = []): string | null => {
    if (typeof spec === "string" && spec.split("+").some((p) => p.trim().toLowerCase() === "alt")) {
        return "Altとの組み合わせは使えません（環境によってページに届かないため）。CtrlまたはShiftと組み合わせてください";
    }
    const n = normalizeHotkey(spec);
    if (!n) return "使えないキーです。英数字・F1〜F12・Escape・Enterと、Ctrl/Shiftの組み合わせが使えます";
    const parts = n.split("+");
    const key = parts[parts.length - 1];
    const hasMod = parts.length > 1;
    const isFnOrEsc = /^F[0-9]+$/.test(key) || key === "Escape";
    if (!hasMod && !isFnOrEsc) {
        return "文字キーなどは、Ctrl と組み合わせてください（入力欄での入力と重なるため）。単独で使えるのはF1〜F12とEscapeです";
    }
    if (hasMod && !parts.includes("Ctrl") && !isFnOrEsc) {
        return "Shiftだけとの組み合わせは使えません。Ctrl と組み合わせてください";
    }
    if (["Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+A", "Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+Z", "Ctrl+Shift+V"].includes(n)) {
        return n + " は、入力欄のコピー・貼り付け・元に戻す等に使われるため登録できません";
    }
    if (existing.some((e) => normalizeHotkey(e) === n)) return n + " は、すでに登録されています";
    return null;
};

// イベント名（"HotKey:Ctrl+S"）からホットキー部分を取り出す。ホットキーのイベントでなければnull
export const hotkeyOfEventName = (evName: string): string | null => {
    if (typeof evName !== "string" || !evName.startsWith(HOTKEY_PREFIX)) return null;
    return normalizeHotkey(evName.slice(HOTKEY_PREFIX.length));
};

// キーイベントから正規形のホットキーを作る関数（実行側のHTMLへ埋め込むJS。ES5で書く）。
// 修飾キーだけ・変換中（IME）のときは空文字を返す。
export const HOTKEY_EVENT_JS = `function _vjaEvToHotkey(e, isMac) {
  if (!e || e.isComposing) return "";
  var k = e.key;
  if (!k || k === "Control" || k === "Shift" || k === "Alt" || k === "Meta" || k === "Dead" || k === "Process") return "";
  var c = e.code || "";
  var name;
  if (/^Key[A-Z]$/.test(c)) name = c.charAt(3);
  else if (/^Digit[0-9]$/.test(c)) name = c.charAt(5);
  else if (k === " ") name = "Space";
  else if (k === "Esc") name = "Escape";
  else if (k.length === 1) name = k.toUpperCase();
  else name = k;
  var mods = [];
  if (isMac ? e.metaKey : e.ctrlKey) mods.push("Ctrl");
  if (e.shiftKey) mods.push("Shift");
  if (e.altKey) mods.unshift("Alt");
  mods.push(name);
  return mods.join("+");
}`;

// デザイナー側（登録ダイアログ）で使うTS版。実行側と同じ関数を評価して得る
export const hotkeyFromEvent: (e: any, isMac: boolean) => string =
    new Function(HOTKEY_EVENT_JS + "; return _vjaEvToHotkey;")();
