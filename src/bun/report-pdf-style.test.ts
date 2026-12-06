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
