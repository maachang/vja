import { describe, expect, test } from "bun:test";
import { matchCellColor, parseColumnRules, validateCell } from "./datagrid-rules";

describe("parseColumnRules", () => {
    test("1行1列。列名は小文字で引く", () => {
        const r = parseColumnRules("金額: 必須, 数値, 範囲=0..1000000\nName: 長さ=10\n備考: 編集不可");
        expect(r["金額"]).toEqual({ required: true, type: "数値", min: 0, max: 1000000, maxLen: null, readonly: false, choices: null, check: false, colors: [] });
        expect(r["name"].maxLen).toBe(10);
        expect(r["備考"].readonly).toBe(true);
    });
    test("範囲は片側だけでもよい。小数も読む", () => {
        const r = parseColumnRules("a: 範囲=0.5..\nb: 範囲=..100\nc: 範囲=-1.5..1.5");
        expect([r.a.min, r.a.max]).toEqual([0.5, null]);
        expect([r.b.min, r.b.max]).toEqual([null, 100]);
        expect([r.c.min, r.c.max]).toEqual([-1.5, 1.5]);
    });
    test("知らない規則・「:」の無い行・空は無視する", () => {
        const r = parseColumnRules("x: 選択=A|B, チェック, 必須\nただの文\n\n: 必須");
        expect(Object.keys(r)).toEqual(["x"]);
        expect(r.x.required).toBe(true);
        expect(parseColumnRules("")).toEqual({});
        expect(parseColumnRules(undefined as any)).toEqual({});
    });
    test("選択（|区切り）とチェック", () => {
        const r = parseColumnRules("a: 選択=A| B |C|, 必須\nb: チェック, 編集不可\nc: 選択=");
        expect(r.a.choices).toEqual(["A", "B", "C"]);
        expect(r.a.required).toBe(true);
        expect(r.b.check).toBe(true);
        expect(r.b.readonly).toBe(true);
        expect(r.c.choices).toBe(null);
    });
    test("同じ列を複数行に分けて書ける", () => {
        const r = parseColumnRules("a: 必須\na: 整数");
        expect(r.a.required).toBe(true);
        expect(r.a.type).toBe("整数");
    });
});

describe("validateCell", () => {
    const rule = (s: string) => parseColumnRules("x: " + s).x;
    test("規則が無ければ常に通る", () => {
        expect(validateCell("abc", null)).toBe("");
    });
    test("必須: 空と空白だけはエラー。必須でなければ空は通る", () => {
        expect(validateCell("", rule("必須"))).toBe("必須です");
        expect(validateCell("  ", rule("必須"))).toBe("必須です");
        expect(validateCell("", rule("数値"))).toBe("");
        expect(validateCell(null, rule("必須"))).toBe("必須です");
    });
    test("数値・整数（桁区切りのカンマは除いて判定）", () => {
        expect(validateCell("12.5", rule("数値"))).toBe("");
        expect(validateCell("1,234", rule("数値"))).toBe("");
        expect(validateCell("abc", rule("数値"))).toBe("数値を入力してください");
        expect(validateCell("12.5", rule("整数"))).toBe("整数を入力してください");
        expect(validateCell("-3", rule("整数"))).toBe("");
        expect(validateCell(5, rule("整数"))).toBe("");
    });
    test("範囲（型の指定が無くても数値として比べる）", () => {
        expect(validateCell("50", rule("範囲=0..100"))).toBe("");
        expect(validateCell("101", rule("範囲=0..100"))).toBe("0〜100の範囲で入力してください");
        expect(validateCell("-1", rule("範囲=0.."))).toBe("0以上で入力してください");
        expect(validateCell("9", rule("範囲=..5"))).toBe("5以下で入力してください");
        expect(validateCell("x", rule("範囲=0..5"))).toBe("数値を入力してください");
    });
    test("長さ", () => {
        expect(validateCell("abcde", rule("長さ=5"))).toBe("");
        expect(validateCell("abcdef", rule("長さ=5"))).toBe("5文字以内で入力してください");
    });
    test("日付（YYYY-MM-DD、実在する日だけ）", () => {
        expect(validateCell("2026-12-19", rule("日付"))).toBe("");
        expect(validateCell("2024-02-29", rule("日付"))).toBe("");
        expect(validateCell("2026-02-29", rule("日付"))).toBe("存在しない日付です");
        expect(validateCell("2026/12/19", rule("日付"))).toBe("日付（YYYY-MM-DD）で入力してください");
    });
    test("選択: リスト外はエラー（大文字小文字・前後の空白も区別）。空は必須でなければ通る", () => {
        const q = rule("選択=A|B|C");
        expect(validateCell("A", q)).toBe("");
        expect(validateCell("D", q)).toBe("リストの中から選んでください");
        expect(validateCell("a", q)).toBe("リストの中から選んでください");
        expect(validateCell("", q)).toBe("");
        expect(validateCell("", rule("選択=A|B, 必須"))).toBe("必須です");
    });
    test("チェック: true と空だけが正しい", () => {
        const q = rule("チェック");
        expect(validateCell("true", q)).toBe("");
        expect(validateCell("", q)).toBe("");
        expect(validateCell("TRUE", q)).toBe("チェック（true）か空にしてください");
        expect(validateCell("false", q)).toBe("チェック（true）か空にしてください");
        expect(validateCell("1", q)).toBe("チェック（true）か空にしてください");
    });
    test("先頭ゼロの文字列も、数値として通るだけで値は変えない", () => {
        expect(validateCell("00123", rule("整数"))).toBe("");
    });
});

describe("色=（値による背景色）", () => {
    const col = (s: string) => parseColumnRules("x: " + s).x;
    test("色名と#rrggbb、条件の種類を読む", () => {
        const r = col("色=<0:赤, 色=>=100:緑, 色=完了:灰, 色=≠未:#fef3c7");
        expect(r.colors).toEqual([
            { op: "<", val: 0, bg: "#fecaca" },
            { op: ">=", val: 100, bg: "#bbf7d0" },
            { op: "=", val: "完了", bg: "#e5e7eb" },
            { op: "≠", val: "未", bg: "#fef3c7" },
        ]);
    });
    test("条件と色は最後の「:」で分ける（条件に時刻を書ける）", () => {
        expect(col("色=12:30:青").colors).toEqual([{ op: "=", val: "12:30", bg: "#bfdbfe" }]);   // 演算子を省くと「=」
        expect(col("色==12:30:青").colors).toEqual([{ op: "=", val: "12:30", bg: "#bfdbfe" }]);
    });
    test("読めない条件・色・「:」の無いものは無視する", () => {
        expect(col("色=<abc:赤").colors).toEqual([]);
        expect(col("色=<0:紫").colors).toEqual([]);
        expect(col("色=<0:#12345").colors).toEqual([]);
        expect(col("色=<0").colors).toEqual([]);
        expect(col("色==:赤").colors).toEqual([]);
        expect(col("必須").colors).toEqual([]);
    });
    test("同じ列を複数行に分けて書いても、書いた順に並ぶ", () => {
        const r = parseColumnRules("a: 色=<0:赤\na: 色=>=1:緑");
        expect(r.a.colors.map((c: any) => c.bg)).toEqual(["#fecaca", "#bbf7d0"]);
    });
    test("matchCellColor: 数値の比較（桁区切りのカンマは除く。数値でない値は合致しない）", () => {
        const r = col("色=<0:赤, 色=>=1000:緑");
        expect(matchCellColor("-5", r)).toBe("#fecaca");
        expect(matchCellColor("1,000", r)).toBe("#bbf7d0");
        expect(matchCellColor("50", r)).toBe("");
        expect(matchCellColor("abc", r)).toBe("");
        expect(matchCellColor("", r)).toBe("");
    });
    test("matchCellColor: 上から調べて、最初に合致したものを使う", () => {
        const r = col("色=>=100:緑, 色=>=0:黄");
        expect(matchCellColor("150", r)).toBe("#bbf7d0");
        expect(matchCellColor("50", r)).toBe("#fef08a");
    });
    test("matchCellColor: = と ≠ は文字列の完全一致（前後の空白は無視、空は≠に合致）", () => {
        const r = col("色==完了:灰, 色=≠完了:#fef3c7");
        expect(matchCellColor(" 完了 ", r)).toBe("#e5e7eb");
        expect(matchCellColor("未", r)).toBe("#fef3c7");
        expect(matchCellColor("", r)).toBe("#fef3c7");
        expect(matchCellColor("完了済", r)).toBe("#fef3c7");
    });
    test("色の規則が無ければ空文字", () => {
        expect(matchCellColor("1", null)).toBe("");
        expect(matchCellColor("1", col("必須"))).toBe("");
    });
});
