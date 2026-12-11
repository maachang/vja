import { describe, test, expect } from "bun:test";
import { parseMarkup, markupFields } from "./report-markup";

const runsOf = (t: string, i = 0) => parseMarkup(t).blocks[i].runs;

describe("ブロック", () => {
    test("見出し・箇条書き・番号・段落・空行", () => {
        const b = parseMarkup("# 大\n## 中\n### 小\n- 項目\n1. 一\n本文\n\n#見出しでない").blocks;
        expect(b.map((x) => x.kind + (x.level ?? "") + (x.marker ?? ""))).toEqual(["h1", "h2", "h3", "li・", "li1.", "p", "p", "p"]);
        expect(b[6].runs).toEqual([]);              // 空行は空のブロック
        expect(b[7].runs[0].text).toBe("#見出しでない"); // 記号の後に空白が無ければ見出しではない
    });
    test("CRLFでも行に分かれる", () => {
        expect(parseMarkup("a\r\nb").blocks.length).toBe(2);
    });
});

describe("行内の装飾", () => {
    test("太字・斜体・取り消し線は同じ記号でオン・オフ", () => {
        const r = runsOf("a**b***c*~~d~~e");
        expect(r.map((x) => [x.text, !!x.style.bold, !!x.style.italic, !!x.style.strike])).toEqual([
            ["a", false, false, false], ["b", true, false, false], ["c", false, true, false], ["d", false, false, true], ["e", false, false, false],
        ]);
    });
    test("下線・色・フォント・サイズ。入れ子は内側が終わると外側に戻る", () => {
        const r = runsOf("[color=#FF0000]赤[size=20]大[/size]赤2[/color]黒[u]下[/u][font=mincho]明[/font]");
        expect(r.map((x) => x.text)).toEqual(["赤", "大", "赤2", "黒", "下", "明"]);
        expect(r[0].style).toEqual({ color: "#FF0000" });
        expect(r[1].style).toEqual({ color: "#FF0000", size: 20 });
        expect(r[2].style).toEqual({ color: "#FF0000" });
        expect(r[3].style).toEqual({});
        expect(r[4].style).toEqual({ underline: true });
        expect(r[5].style).toEqual({ font: "mincho" });
    });
    test("閉じ忘れは行の終わりまで効き、エラーにならない。次の行には続かない", () => {
        const p = parseMarkup("**太字のまま\n普通");
        expect(p.errors).toEqual([]);
        expect(p.blocks[0].runs[0].style.bold).toBe(true);
        expect(p.blocks[1].runs[0].style.bold).toBeUndefined();
    });
    test("バックスラッシュで記号を文字にする", () => {
        expect(runsOf("\\*星\\* \\[u] \\{{x}}")[0].text).toBe("*星* [u] {{x}}");
    });
    test("記号でも数字でもない文字が続く`\\`は、文字として残す（`\\n`は`\\n`のまま）", () => {
        expect(runsOf("a\\nb")[0].text).toBe("a\\nb");
        expect(runsOf("\\\\n")[0].text).toBe("\\n"); // `\\`はエスケープ（`\`1文字になる）
        expect(runsOf("\\1.")[0].text).toBe("1.");
    });
});

describe("差し込み", () => {
    test("{{名前}}は差し込みの断片になり、前後の装飾を引き継ぐ", () => {
        const r = runsOf("合計: **{{合計}}**円");
        expect(r.map((x) => x.text ?? "{" + x.field + "}")).toEqual(["合計: ", "{合計}", "円"]);
        expect(r[1].style.bold).toBe(true);
    });
    test("markupFields: 出てくる順・重複なし・空の名前や閉じていない{{は差し込みにしない", () => {
        expect(markupFields("{{客先}} {{ 合計 }}\n- {{客先}} {{}} {{未完")).toEqual(["客先", "合計"]);
    });
});

describe("エラー", () => {
    test("値が不正なタグは文字のまま表示し、errorsに入る", () => {
        const p = parseMarkup("[color=red]赤[/color] [font=arial]x[/font] [size=0]y[/size] [size=abc]z");
        expect(p.errors.length).toBeGreaterThanOrEqual(3);
        expect(p.errors.some((e) => e.includes("color=red"))).toBe(true);
        expect(p.errors.some((e) => e.includes("font=arial"))).toBe(true);
        expect(p.errors.some((e) => e.includes("size=0"))).toBe(true);
        expect(p.blocks[0].runs.map((r) => r.text).join("")).toContain("[color=red]赤"); // 文字のまま残る
    });
    test("開きの無い閉じタグはエラー", () => {
        expect(parseMarkup("a[/u]b").errors[0]).toContain("[/u]");
    });
    test("正しい記法はエラーなし", () => {
        expect(parseMarkup("# 題\n- **a** [u]b[/u] [color=#00ff00]c[/color] {{d}}").errors).toEqual([]);
    });
});
