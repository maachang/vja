// イベントJS生成（フロント）で、任意APIのカテゴリを「自動/ON/OFF」のどれで扱うかを決める（DOM非依存の純粋関数）。
// 状態: apiOptOverrides の配列。"form" = 人がON、"-form" = 人がOFF、どちらも無い = 自動（YAMLと追加指示に語があればON）。
// 【AIメモ】hint が undefined のときは、自動のカテゴリを「語が当たった」ものとして扱う（検証など、本文が無い呼び出しで
// 自動のカテゴリを無効と誤判定しないため）。人がOFFにしたものだけが、常に無効。

export const API_OFF_PREFIX = "-";

// 状態の配列を、{on, off} に分ける
export const splitApiOptState = (state: string[] | undefined): { on: Set<string>; off: Set<string> } => {
    const on = new Set<string>(), off = new Set<string>();
    for (const e of state || []) {
        if (e.startsWith(API_OFF_PREFIX)) off.add(e.slice(API_OFF_PREFIX.length)); else on.add(e);
    }
    return { on, off };
};

// 1つのカテゴリを、人の選択（"自動"/"ON"/"OFF"）に直して状態へ入れる（元の配列は変えない）
export const setApiOptMode = (state: string[] | undefined, key: string, mode: "自動" | "ON" | "OFF"): string[] => {
    const out = (state || []).filter((e) => e !== key && e !== API_OFF_PREFIX + key);
    if (mode === "ON") out.push(key);
    else if (mode === "OFF") out.push(API_OFF_PREFIX + key);
    return out;
};

export type ResolveApiOptInput = {
    state: string[] | undefined;         // 人が選んだ状態
    when: Record<string, RegExp>;        // カテゴリ名→語（無いカテゴリは自動でONにならない）
    hint: string | undefined;            // YAML本文＋追加指示。undefinedなら、自動は「ON」扱い
    keys: string[];                      // 対象のカテゴリ名の全部
    locked?: (key: string) => boolean;   // 常にONにするカテゴリ（OFFにできない）
    available?: (key: string) => boolean; // 使えないカテゴリ（クラウド設定が無い等）は、自動ではONにしない
};

// このイベントで有効なカテゴリの集合
export const resolveApiOptEnabled = (i: ResolveApiOptInput): Set<string> => {
    const { on, off } = splitApiOptState(i.state);
    const out = new Set<string>();
    for (const key of i.keys) {
        if (i.locked?.(key)) { out.add(key); continue; }
        if (off.has(key)) continue;
        if (on.has(key)) { out.add(key); continue; }
        if (i.available && !i.available(key)) continue;
        if (i.hint === undefined) { out.add(key); continue; }
        const re = i.when[key];
        if (re && re.test(i.hint)) out.add(key);
    }
    return out;
};
