import { describe, expect, it } from "bun:test";
import { fixChineseGlyphs as fix } from "./kanji-fix";

describe("fixChineseGlyphs（生成JSの文字列に混ざった中国語の字体を戻す）", () => {
    const yaml = "- 分類が「未処理」の場合: 分類を「処理済」に UPDATE する";
    it("YAMLにある語へ戻す（3種類の引用符）", () => {
        expect(fix(`f(["处理済", '未处理', \`分类=\${x}\`]);`, yaml)).toBe(`f(["処理済", '未処理', \`分類=\${x}\`]);`);
    });
    it("依頼文・YAMLに無い語は触らない", () => {
        expect(fix(`f("处分");`, yaml)).toBe(`f("处分");`);
        expect(fix(`f("处理済");`, "")).toBe(`f("处理済");`);
    });
    it("依頼文・YAMLが中国語の字体で書いている語は触らない", () => {
        expect(fix(`f("处理");`, "「处理」と「処理」を区別する")).toBe(`f("处理");`);
    });
    it("コメント・変数名は触らない。コメントの引用符で文字列を取り違えない", () => {
        const c = `// it's 处理済\n/* "处理済 */\nvar x = rows[0].分类;`;
        expect(fix(c, yaml)).toBe(c);
        expect(fix(`// it's\nf("处理済");`, yaml)).toBe(`// it's\nf("処理済");`);
    });
    it("候補が複数ある字は、依頼文・YAMLにある方を選ぶ。両方あれば触らない", () => {
        expect(fix(`f("历史");`, "歴史を表示")).toBe(`f("歴史");`);
        expect(fix(`f("发");`, "発と髪")).toBe(`f("发");`);
    });
    it("日本で使う異体字（髙など）は変えない。依頼文にその字があれば「增」も変えない", () => {
        const c = `f("処理済", "髙橋", "增田");`;
        expect(fix(c, yaml + "高橋 增田")).toBe(c);
    });
});
