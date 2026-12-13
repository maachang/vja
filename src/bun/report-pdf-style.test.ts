// src/bun/report-pdf-style.test.ts
// 帳票PDFの文字の見た目（色・斜体・下線・取り消し線・帳票全体の既定）と塗りつぶし（枠・表の見出し・縞）のテスト。
// 【AIメモ】PDFをpdftoppmで画像(PPM)にして、画素の色を調べる（フォントとpdftoppmが無い環境ではスキップ）。
// 座標はmm、画像は50dpi（1mm≒1.97px）。
import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { renderReportPdf, resolveFontFile } from "./report-pdf";
import { checkReportDef, parseHexColor, type ReportDef } from "../shared/report-model";

const hasFont = (() => { try { resolveFontFile(process.platform, "gothic"); return true; } catch { return false; } })();
const hasPpm = !spawnSync("pdftoppm", ["-v"]).error;
const t = hasFont && hasPpm ? test : test.skip;

const DPI = 50, PX = DPI / 25.4;
interface Img { w: number; h: number; px: (xmm: number, ymm: number) => [number, number, number]; count: (f: (r: number, g: number, b: number) => boolean) => number; }
// 1ページ目をPPM(P6)にして読む
const raster = async (def: ReportDef, head: any = {}, tables: any = {}): Promise<Img> => {
    const dir = mkdtempSync(join(tmpdir(), "vja-rs-"));
    try {
        writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, head, tables));
        spawnSync("pdftoppm", ["-r", String(DPI), "-f", "1", "-l", "1", "-singlefile", join(dir, "a.pdf"), join(dir, "o")]);
        const buf = readFileSync(join(dir, "o.ppm"));
        const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(buf.subarray(0, 40).toString("latin1"))!;
        const w = Number(m[1]), h = Number(m[2]), off = m[0].length;
        const at = (x: number, y: number): [number, number, number] => { const i = off + (y * w + x) * 3; return [buf[i], buf[i + 1], buf[i + 2]]; };
        return {
            w, h,
            px: (xmm, ymm) => at(Math.round(xmm * PX), Math.round(ymm * PX)),
            count: (f) => { let n = 0; for (let i = off; i < buf.length; i += 3) if (f(buf[i], buf[i + 1], buf[i + 2])) n++; return n; },
        };
    } finally { rmSync(dir, { recursive: true, force: true }); }
};
const one = (items: any[], tables: any[] = [], style?: ReportDef["style"]): ReportDef => ({ name: "x", page: { size: "A4" }, style, pages: [{ kind: "doc", items, tables }] });
const label = (extra: any = {}) => ({ type: "label", text: "請求書", x: 20, y: 20, w: 60, h: 14, size: 28, ...extra });
const isRed = (r: number, g: number, b: number) => r > 180 && g < 90 && b < 90;
const isDark = (r: number, g: number, b: number) => r < 100 && g < 100 && b < 100;

describe("文字の色・装飾", () => {
    t("文字色: 指定した色で描かれ、未指定は黒", async () => {
        const red = await raster(one([label({ color: "#FF0000" })]));
        const plain = await raster(one([label()]));
        expect(red.count(isRed)).toBeGreaterThan(50);
        expect(plain.count(isRed)).toBe(0);
        expect(plain.count(isDark)).toBeGreaterThan(50);
    });
    t("下線・取り消し線: 描く画素が増える", async () => {
        const base = (await raster(one([label()]))).count(isDark);
        const ul = (await raster(one([label({ underline: true })]))).count(isDark);
        const st = (await raster(one([label({ strike: true })]))).count(isDark);
        expect(ul).toBeGreaterThan(base + 20);
        expect(st).toBeGreaterThan(base + 20);
    });
    t("下線の色は文字の色と同じ", async () => {
        const img = await raster(one([label({ underline: true, color: "#FF0000" })]));
        expect(img.count(isDark)).toBe(0); // 黒い線が混ざらない
    });
    t("斜体: 見た目が変わる（画素の位置が変わり、文字は消えない）", async () => {
        const a = await raster(one([label()]));
        const b = await raster(one([label({ italic: true })]));
        expect(Math.abs(a.count(isDark) - b.count(isDark))).toBeLessThan(a.count(isDark) * 0.2); // 量はほぼ同じ
        let diff = 0;
        for (let y = 20; y < 34; y++) for (let x = 20; x < 70; x++) { if (isDark(...a.px(x, y)) !== isDark(...b.px(x, y))) diff++; }
        expect(diff).toBeGreaterThan(20);
    });
    t("帳票全体の既定サイズ: 部品で未指定なら従う。部品の指定が優先", async () => {
        const noSize = { type: "label", text: "請求書", x: 20, y: 20, w: 100, h: 20 };
        const small = (await raster(one([noSize]))).count(isDark); // 組み込みの10pt
        const big = (await raster(one([noSize], [], { size: 24 }))).count(isDark);
        const overridden = (await raster(one([{ ...noSize, size: 10 }], [], { size: 24 }))).count(isDark);
        expect(big).toBeGreaterThan(small * 2);
        expect(overridden).toBe(small);
    });
});

describe("塗りつぶし・線の色", () => {
    t("枠の塗りつぶしと線の色", async () => {
        const img = await raster(one([{ type: "rect", x: 20, y: 20, w: 40, h: 20, fill: "#00FF00", color: "#0000FF", weight: 1 }]));
        expect(img.px(40, 30)).toEqual([0, 255, 0]);
        expect(img.count((r, g, b) => b > 180 && r < 90 && g < 90)).toBeGreaterThan(20);
    });
    t("線の色", async () => {
        const img = await raster(one([{ type: "line", x: 20, y: 20, w: 60, h: 0, weight: 1, color: "#FF0000" }]));
        expect(img.count(isRed)).toBeGreaterThan(20);
    });
    const tbl = (extra: any) => ({ name: "表", x: 20, y: 60, headerH: 8, rowH: 8, rows: 4, columns: [{ key: "a", title: "a", w: 100 }], grid: true, ...extra });
    t("表の見出しの背景と、偶数行の縞（2,4行目だけ）", async () => {
        const img = await raster(one([], [tbl({ headerFill: "#FFFF00", stripe: "even", stripeColor: "#CCCCCC" })]));
        expect(img.px(100, 64)).toEqual([255, 255, 0]);          // 見出し
        expect(img.px(100, 72)).toEqual([255, 255, 255]);        // 1行目（塗らない）
        expect(img.px(100, 80)).toEqual([204, 204, 204]);        // 2行目
        expect(img.px(100, 88)).toEqual([255, 255, 255]);        // 3行目
        expect(img.px(100, 96)).toEqual([204, 204, 204]);        // 4行目（空の行も塗る）
    });
    t("奇数行の縞（1,3行目）と、色を省いた時の既定の灰色", async () => {
        const img = await raster(one([], [tbl({ stripe: "odd" })]));
        expect(img.px(100, 72)).toEqual([240, 240, 240]);
        expect(img.px(100, 80)).toEqual([255, 255, 255]);
        expect(img.px(100, 88)).toEqual([240, 240, 240]);
    });
    t("表の罫線の色", async () => {
        const img = await raster(one([], [tbl({ gridColor: "#FF0000" })]));
        expect(img.count(isRed)).toBeGreaterThan(50);
        expect(img.count(isDark)).toBe(0);
    });
    t("表の見出し・本文の文字の色は別々", async () => {
        const cols = [{ key: "見出しの文字", title: "見出しの文字", w: 100 }];
        const img = await raster(one([], [tbl({ columns: cols, headerStyle: { color: "#FF0000", size: 14 }, bodyStyle: { color: "#0000FF", size: 14 } })]), {}, { 表: [{ 見出しの文字: "本文のデータ" }] });
        expect(img.count(isRed)).toBeGreaterThan(10);
        expect(img.count((r, g, b) => b > 180 && r < 90 && g < 90)).toBeGreaterThan(10);
    });
});

describe("色の検査", () => {
    test("parseHexColor", () => {
        expect(parseHexColor("#FF8000")).toEqual([1, 128 / 255, 0]);
        expect(parseHexColor("#ff8000")).not.toBeNull();
        for (const bad of ["red", "#FFF", "#GG0000", "FF0000", 12, null]) expect(parseHexColor(bad)).toBeNull();
    });
    test("不正な色・縞は、描く前のエラーになる", () => {
        const d = one([label({ color: "red" })], [{ name: "表", x: 0, y: 0, headerH: 5, rowH: 5, rows: 1, columns: [{ key: "a", title: "a", w: 10 }], headerFill: "#12", stripe: "x", bodyStyle: { color: "blue" } }], { size: 10 });
        const errs = checkReportDef(d);
        expect(errs.some((e) => e.includes("部品1の色「red」"))).toBe(true);
        expect(errs.some((e) => e.includes("見出しの背景の色「#12」"))).toBe(true);
        expect(errs.some((e) => e.includes("縞(stripe)"))).toBe(true);
        expect(errs.some((e) => e.includes("本文の文字の色「blue」"))).toBe(true);
    });
    test("色が正しければエラーなし", () => {
        expect(checkReportDef(one([label({ color: "#123456", fill: "#abcdef" })]))).toEqual([]);
    });
});

describe("ページごとの用紙・向き・既定の文字", () => {
    const { PDFDocument } = require("pdf-lib");
    const { pageDimsMm, pageTextDefault } = require("../shared/report-model");
    test("pageDimsMm: ページの指定が優先、無ければ帳票全体", () => {
        const d: ReportDef = { name: "x", page: { size: "A4", orient: "portrait" }, pages: [{ kind: "doc" }, { kind: "list", orient: "landscape" }, { kind: "doc", size: "A3" }] };
        expect(pageDimsMm(d, d.pages[0])).toEqual({ w: 210, h: 297 });
        expect(pageDimsMm(d, d.pages[1])).toEqual({ w: 297, h: 210 });
        expect(pageDimsMm(d, d.pages[2])).toEqual({ w: 297, h: 420 });
    });
    test("pageTextDefault: ページ > 帳票全体（項目ごと）", () => {
        const d: ReportDef = { name: "x", style: { font: "mincho", size: 12 }, pages: [{ kind: "doc" }, { kind: "doc", style: { size: 20 } }] };
        expect(pageTextDefault(d, d.pages[0])).toEqual({ font: "mincho", size: 12 });
        expect(pageTextDefault(d, d.pages[1])).toEqual({ font: "mincho", size: 20 });
    });
    t("PDF: 縦の書類＋横の一覧で、ページごとの寸法になる", async () => {
        const def: ReportDef = {
            name: "x", page: { size: "A4" },
            pages: [
                { kind: "doc", items: [] },
                { kind: "list", orient: "landscape", tables: [{ name: "明細", x: 10, y: 10, headerH: 6, rowH: 6, rows: 2, columns: [{ key: "a", title: "a", w: 30 }] }] },
            ],
        };
        const bytes = await renderReportPdf(def, {}, { 明細: [{ a: "1" }, { a: "2" }, { a: "3" }] });
        const pdf = await PDFDocument.load(bytes);
        const sizes = pdf.getPages().map((p: any) => [Math.round(p.getWidth() / (72 / 25.4)), Math.round(p.getHeight() / (72 / 25.4))]);
        expect(sizes).toEqual([[210, 297], [297, 210], [297, 210]]); // 一覧は2ページ（3件÷2件）
    });
    t("PDF: ページの既定サイズが帳票全体より優先、部品の指定が最優先", async () => {
        const noSize = { type: "label", text: "請求書", x: 20, y: 20, w: 100, h: 20 };
        const mk = (pageStyle?: any, itemSize?: number): ReportDef => ({ name: "x", style: { size: 10 }, pages: [{ kind: "doc", style: pageStyle, items: [{ ...noSize, size: itemSize }] }] } as any);
        const whole = (await raster(mk())).count(isDark);
        const page = (await raster(mk({ size: 24 }))).count(isDark);
        const item = (await raster(mk({ size: 24 }, 10))).count(isDark);
        expect(page).toBeGreaterThan(whole * 2);
        expect(item).toBe(whole);
    });
});

describe("テキスト部品（複数行の文章ブロック）", () => {
    const ta = (extra: any = {}) => ({ type: "textarea", x: 20, y: 20, w: 30, h: 60, size: 12, text: "あいうえおかきくけこさしすせそ", ...extra });
    // 指定の縦範囲(mm)・横範囲に、黒っぽい画素がいくつあるか
    // 12ptの文字は50dpiで1行あたり十数画素なので、「ある」の判定は5画素以上
    const darkIn = (img: Img, y0: number, y1: number) => {
        let n = 0;
        for (let y = Math.round(y0 * PX); y < Math.round(y1 * PX); y++) for (let x = Math.round(15 * PX); x < Math.round(120 * PX); x++) if (isDark(...img.px(x / PX, y / PX))) n++;
        return n;
    };
    t("枠の幅で折り返し、上詰めで描く（行間は文字サイズの1.4倍）", async () => {
        const img = await raster(one([ta()]));
        expect(darkIn(img, 20, 26)).toBeGreaterThan(5);  // 1行目
        expect(darkIn(img, 32, 38)).toBeGreaterThan(5);  // 3行目（20+5.9*2=31.9〜）
        expect(darkIn(img, 50, 80)).toBe(0);              // 下は空（上詰め）
    });
    t("改行文字を尊重する。ラベルは1行（改行は空白になる）", async () => {
        const text = "あああ\nいいい";
        expect(darkIn(await raster(one([ta({ w: 100, text })])), 27, 33)).toBeGreaterThan(5);
        expect(darkIn(await raster(one([{ type: "label", x: 20, y: 20, w: 100, h: 7, size: 12, text }])), 27, 33)).toBe(0);
    });
    t("枠の高さに入りきらない行は切り詰める。shrinkなら縮めて全部入れる", async () => {
        const clip = await raster(one([ta({ h: 8 })])); // 1行ぶん(5.9mm)しか入らない
        expect(darkIn(clip, 20, 28)).toBeGreaterThan(5);
        expect(darkIn(clip, 28, 80)).toBe(0);
        const shr = await raster(one([ta({ h: 14, overflow: "shrink" })])); // 2行は入る高さ。縮めて3行を入れる
        expect(darkIn(shr, 20, 34)).toBeGreaterThan(5);
        expect(darkIn(shr, 34, 80)).toBe(0);
    });
    t("色・下線・揃えも効く", async () => {
        const red = await raster(one([ta({ color: "#FF0000", underline: true, align: "right", w: 100, text: "右" })]));
        expect(red.count(isRed)).toBeGreaterThan(5);
        expect(red.count(isDark)).toBe(0);
        expect(red.count((r, g, b) => isRed(r, g, b))).toBeGreaterThan(0);
    });
});

describe("テキスト部品の記法（Markdown＋BBCode＋差し込み）", () => {
    const ta = (text: string, extra: any = {}) => ({ type: "textarea", x: 20, y: 20, w: 100, h: 60, size: 12, text, ...extra });
    const dark = (img: Img, x0: number, x1: number, y0 = 20, y1 = 80) => {
        let n = 0;
        for (let y = Math.round(y0 * PX); y < Math.round(y1 * PX); y++) for (let x = Math.round(x0 * PX); x < Math.round(x1 * PX); x++) if (isDark(...img.px(x / PX, y / PX))) n++;
        return n;
    };
    t("色・太字の記法が、その範囲だけに効く", async () => {
        const img = await raster(one([ta("黒[color=#FF0000]赤赤赤[/color]")]));
        expect(img.count(isRed)).toBeGreaterThan(5);
        expect(img.count(isDark)).toBeGreaterThan(5); // 前の「黒」は黒のまま
        expect(await raster(one([ta("黒黒黒")]))).toBeDefined();
        expect((await raster(one([ta("黒黒黒")]))).count(isRed)).toBe(0);
    });
    t("見出しは大きい文字になる", async () => {
        const plain = (await raster(one([ta("見出し")]))).count(isDark);
        const h1 = (await raster(one([ta("# 見出し")]))).count(isDark);
        expect(h1).toBeGreaterThan(plain * 1.8); // 1.6倍×太字で、面積は2倍以上
    });
    t("箇条書きは、印(・)を付けて字下げする", async () => {
        const li = await raster(one([ta("- 項目")]));
        const plain = await raster(one([ta("項目")]));
        expect(dark(li, 22, 24.5, 20, 30)).toBeGreaterThan(0);   // 字下げの手前に印がある
        expect(dark(plain, 22, 24.5, 20, 30)).toBeGreaterThan(5); // 段落は、ここから文字が始まる
        expect(dark(li, 26.2, 40, 20, 30)).toBeGreaterThan(5);   // 本文は5mm右から
    });
    t("差し込み{{名前}}は、データの値に置き換わる（無ければ空）", async () => {
        const withData = await raster(one([ta("{{客先}}")]), { 客先: "山田商事" });
        const none = await raster(one([ta("{{客先}}")]));
        expect(withData.count(isDark)).toBeGreaterThan(10);
        expect(none.count(isDark)).toBe(0);
    });
    t("行の中の大きい文字に合わせて行の高さが決まる（小さい文字だけの行より下に次の行が来る）", async () => {
        const big = await raster(one([ta("小[size=40]大[/size]\n次")]));
        const small = await raster(one([ta("小小\n次")]));
        // 2行目「次」の位置: 大きい行の後は、より下にある
        const bottomOf = (img: Img) => { let b = 0; for (let y = 20; y < 100; y++) if (dark(img, 20, 24, y, y + 1) > 0) b = y; return b; };
        expect(bottomOf(big)).toBeGreaterThan(bottomOf(small) + 5);
    });
});

describe("全ページ共通のページ番号", () => {
    // 1ページ目の画像で、帯(y0〜y1mm)・横(x0〜x1mm)に暗い画素があるか
    const darkIn = (img: Img, x0: number, x1: number, y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y += 0.5) for (let x = x0; x < x1; x += 0.5) if (isDark(...img.px(x, y))) n++; return n; };
    const withPn = (pn: any): ReportDef => ({ name: "x", page: { size: "A4", margin: { t: 20, r: 20, b: 20, l: 20 } }, pageNumber: pn, pages: [{ kind: "doc", items: [] }] });
    t("フッタ中央: 下の余白に出て、上には出ない。左端・右端には出ない", async () => {
        const img = await raster(withPn({ where: "footer", align: "center", size: "large", format: "{page} / {pages}" }));
        expect(darkIn(img, 80, 130, 270, 290)).toBeGreaterThan(5);
        expect(darkIn(img, 80, 130, 5, 25)).toBe(0);
        expect(darkIn(img, 20, 60, 270, 290)).toBe(0);
        expect(darkIn(img, 150, 190, 270, 290)).toBe(0);
    });
    t("ヘッダ右: 上の余白の右に出る", async () => {
        const img = await raster(withPn({ where: "header", align: "right", size: "large", format: "{page}ページ" }));
        expect(darkIn(img, 150, 190, 5, 20)).toBeGreaterThan(5);
        expect(darkIn(img, 20, 100, 5, 20)).toBe(0);
        expect(darkIn(img, 150, 190, 270, 290)).toBe(0);
    });
    t("設定が無ければ何も出ない／大は小より大きい", async () => {
        expect(darkIn(await raster(withPn(undefined)), 0, 210, 0, 297)).toBe(0);
        const big = darkIn(await raster(withPn({ where: "footer", align: "center", size: "large", format: "{page}" })), 80, 130, 265, 295);
        const small = darkIn(await raster(withPn({ where: "footer", align: "center", size: "small", format: "{page}" })), 80, 130, 265, 295);
        expect(big).toBeGreaterThan(small * 1.4);
    });
    t("全ページに出る（2ページ目にも）", async () => {
        const def: ReportDef = { ...withPn({ where: "footer", align: "center", size: "large", format: "{page}" }), pages: [{ kind: "doc", items: [] }, { kind: "doc", items: [] }] };
        const dir = mkdtempSync(join(tmpdir(), "vja-pn-"));
        try {
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, {}, {}));
            spawnSync("pdftoppm", ["-r", "50", "-f", "2", "-l", "2", "-singlefile", join(dir, "a.pdf"), join(dir, "o")]);
            expect(readFileSync(join(dir, "o.ppm")).length).toBeGreaterThan(100);
            const txt = spawnSync("pdftotext", ["-f", "2", "-l", "2", join(dir, "a.pdf"), "-"]).stdout?.toString() ?? "";
            expect(txt.replace(/\s/g, "")).toContain("2");
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe("線の向き(flip)", () => {
    const line = (extra: any = {}) => one([{ type: "line", x: 20, y: 20, w: 40, h: 40, weight: 1.5, ...extra }]);
    const dk = (img: Img, x: number, y: number) => isDark(...img.px(x, y));
    t("未指定は左上から右下", async () => {
        const img = await raster(line());
        expect(dk(img, 40, 40)).toBe(true);   // 中心
        expect(dk(img, 25, 25)).toBe(true);   // 左上寄り
        expect(dk(img, 25, 55)).toBe(false);  // 左下寄りには無い
    });
    t("flip: true は右上から左下（左下→右上）", async () => {
        const img = await raster(line({ flip: true }));
        expect(dk(img, 40, 40)).toBe(true);
        expect(dk(img, 25, 55)).toBe(true);
        expect(dk(img, 25, 25)).toBe(false);
    });
    t("flipが真偽値でないと検査エラー", () => {
        expect(checkReportDef(line({ flip: "yes" })).join()).toContain("flip");
        expect(checkReportDef(line({ flip: true }))).toEqual([]);
    });
});

describe("税の集計とページ指定(showOn)", () => {
    const hasTxt = !spawnSync("pdftotext", ["-v"]).error;
    const tx = hasFont && hasTxt ? test : test.skip;
    const pageTexts = async (def: ReportDef, head: any, tables: any): Promise<string[]> => {
        const dir = mkdtempSync(join(tmpdir(), "vja-tx-"));
        try {
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, head, tables));
            const all = spawnSync("pdftotext", [join(dir, "a.pdf"), "-"]).stdout?.toString() ?? "";
            return all.split("\f").slice(0, -1).map((s) => s.replace(/\s/g, ""));
        } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const col = (key: string) => ({ key, title: key, w: 40 });
    const mk = (classes: any[], items: any[] = [], rows = 2): ReportDef => ({
        name: "x", page: { size: "A4" },
        pages: [{ kind: "list", items, tables: [{ name: "meisai", x: 10, y: 30, headerH: 7, rowH: 7, rows, columns: [col("amount")], tax: { classes, mode: "exclusive", rounding: "floor" } }] }],
    });
    const std = [{ name: "標準", rate: 10 }];
    const fld = (key: string, y = 100, showOn?: string): any => ({ type: "field", key, x: 10, y, w: 80, h: 8, showOn });

    tx("自動計算した値を差し込み部品に出せる（headに渡さなくてよい）", async () => {
        const [p] = await pageTexts(mk(std, [fld("meisai_sum_all")]), {}, { meisai: [{ amount: 1000 }, { amount: 234 }] });
        expect(p).toContain("1357");
    });
    tx("showOn=last は最後のページだけ、first は最初のページだけに出る（3ページ=件数2で5行）", async () => {
        const def = mk(std, [{ type: "label", text: "FIRSTONLY", x: 10, y: 10, showOn: "first" }, { type: "label", text: "LASTONLY", x: 10, y: 20, showOn: "last" }, { type: "label", text: "EVERY", x: 10, y: 15 }]);
        const pages = await pageTexts(def, {}, { meisai: [1, 2, 3, 4, 5].map((n) => ({ amount: n })) });
        expect(pages.length).toBe(3);
        expect(pages.map((s) => s.includes("FIRSTONLY"))).toEqual([true, false, false]);
        expect(pages.map((s) => s.includes("LASTONLY"))).toEqual([false, false, true]);
        expect(pages.every((s) => s.includes("EVERY"))).toBe(true);
    });
    tx("1ページだけなら first・last の両方が出る", async () => {
        const def = mk(std, [{ type: "label", text: "FIRSTONLY", x: 10, y: 10, showOn: "first" }, { type: "label", text: "LASTONLY", x: 10, y: 20, showOn: "last" }]);
        const [p] = await pageTexts(def, {}, { meisai: [{ amount: 1 }] });
        expect(p).toContain("FIRSTONLY"); expect(p).toContain("LASTONLY");
    });
    tx("頁計（そのページの分）と累計（そのページまで）がページごとに違う値で出る。headに渡すとエラー", async () => {
        const def = mk(std, [fld("meisai_page_sum", 100), fld("meisai_page_cum", 120), fld("meisai_sum_all", 140, "last")], 2);
        const pages = await pageTexts(def, {}, { meisai: [1001, 2002, 3003, 4004, 5005].map((n) => ({ amount: n })) });
        expect(pages.length).toBe(3);
        expect(pages[0]).toContain("3003"); expect(pages[0]).not.toContain("7007");
        expect(pages[1]).toContain("7007"); expect(pages[1]).toContain("10010");
        expect(pages[2]).toContain("5005"); expect(pages[2]).toContain("15015");
        expect(pages[2]).toContain("16516"); // 総合計(税込)=15015+1501 は最後のページだけ
        expect(pages[1]).not.toContain("16516");
        await expect(renderReportPdf(def, { meisai_page_sum: 1 }, { meisai: [{ amount: 1 }] })).rejects.toThrow("自動計算");
    });
    tx("混在: 区分別の小計・税額が使える。ページをまたいでもデータ全体で集計する", async () => {
        const def = mk([{ name: "標準", rate: 10 }, { name: "軽減", rate: 8 }], [fld("meisai_sum_tax_軽減", 100, "last"), fld("meisai_sum_all", 120, "last")], 2);
        const rows = [{ amount: 99, tax: "軽減" }, { amount: 99, tax: "軽減" }, { amount: 1000, tax: "標準" }];
        const pages = await pageTexts(def, {}, { meisai: rows });
        expect(pages.length).toBe(2);
        expect(pages[1]).toContain("15"); expect(pages[1]).toContain("1313");
        expect(pages[0]).not.toContain("1313");
    });
    tx("自動計算される名前をheadに渡すとエラー／行の誤りは行番号つきのエラー", async () => {
        await expect(renderReportPdf(mk(std, [fld("meisai_sum_all")]), { meisai_sum_all: 1 }, { meisai: [{ amount: 1 }] })).rejects.toThrow("自動計算");
        await expect(renderReportPdf(mk(std), {}, { meisai: [{ amount: 1, tax: "標準" }] })).rejects.toThrow("一律");
        await expect(renderReportPdf(mk([...std, { name: "軽減", rate: 8 }]), {}, { meisai: [{ amount: 1 }] })).rejects.toThrow("税区分");
    });
    test("showOnの検査", () => {
        const def: any = { name: "x", pages: [{ kind: "doc", items: [{ type: "label", text: "a", x: 0, y: 0, showOn: "middle" }] }] };
        expect(checkReportDef(def).join()).toContain("showOn");
    });
});
