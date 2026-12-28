import { describe, expect, it } from "bun:test";
import { fixChineseGlyphs as fix, fixTextGlyphs } from "./kanji-fix";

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
        const c = `// it's 处理済\n/* "处理済 */\nvar 分类 = x ? 分类 : 0;`;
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
    it("列の名前になるキーは直す（{ 单价: 1 } と row.分类）", () => {
        expect(fix(`t.push({ 商品名: "a", 单价: 1 }); r.分类 = r.单价;`, "単価 分類")).toBe(`t.push({ 商品名: "a", 単価: 1 }); r.分類 = r.単価;`);
        expect(fix(`t.push({ 单价: 1 });`, "価格")).toBe(`t.push({ 单价: 1 });`);
    });
});

describe("仮名の表記の違いと、混ざったハングルを、依頼文にある語へ戻す", () => {
    it("片仮名と平仮名（どちら向きも）", () => {
        expect(fix(`f("リンゴ", "ばなな");`, "りんごとバナナ")).toBe(`f("りんご", "バナナ");`);
        expect(fixTextGlyphs("- 商品名: 「リンゴ」", "りんごを追加")).toBe("- 商品名: 「りんご」");
    });
    it("ハングルが混ざった語", () => {
        expect(fixTextGlyphs("- 「ばな나」、单价列", "ばなな、単価80")).toBe("- 「ばなな」、単価列");
    });
    it("依頼文に無い語、依頼文に両方の書き方がある語、2文字以下の語は触らない", () => {
        expect(fix(`f("メロン");`, "りんご")).toBe(`f("メロン");`);
        expect(fix(`f("リンゴ");`, "「りんご」を「リンゴ」に直す")).toBe(`f("リンゴ");`);
        expect(fix(`f("カラ", "モモ");`, "1から10、もも")).toBe(`f("カラ", "モモ");`);
    });
});
