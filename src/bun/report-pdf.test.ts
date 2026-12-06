// src/bun/report-pdf.test.ts
// 帳票PDF生成（フォント解決・描画・RPCハンドラ）のユニットテスト。
// 【AIメモ】描画のテストは、この環境にある日本語フォント（resolveFontFile）で実際にPDFを作る。フォントが無い環境ではスキップする。
import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PDFDocument } from "pdf-lib";
import { fontCandidates, resolveFontFile, renderReportPdf } from "./report-pdf";
import { makeReportPdfHandler } from "./report-handlers";
import type { ReportDef } from "../shared/report-model";

const hasFont = (() => { try { resolveFontFile(process.platform, "gothic"); return true; } catch { return false; } })();
const t = hasFont ? test : test.skip;

const cols = [
    { key: "name", title: "品名", w: 90 },
    { key: "qty", title: "数量", w: 25, align: "right" as const },
    { key: "price", title: "単価", w: 35, align: "right" as const, format: "comma" as const },
];
const table = (rows: number) => ({ x: 20, y: 60, headerH: 8, rowH: 8, rows, columns: cols, grid: true });
const def: ReportDef = {
    name: "請求書",
    page: { size: "A4" },
    layouts: {
        only: { items: [{ type: "label", text: "請求書", x: 20, y: 20, size: 20, bold: true }, { type: "field", key: "to", x: 20, y: 40, w: 100, h: 8 }], table: table(4) },
        first: { items: [{ type: "label", text: "請求書", x: 20, y: 20, size: 20, bold: true }, { type: "field", key: "to", x: 20, y: 40, w: 100, h: 8 }, { type: "pageno", x: 150, y: 280, w: 40, h: 6, align: "right" }], table: table(5) },
        rest: { items: [{ type: "pageno", x: 150, y: 280, w: 40, h: 6, align: "right" }], table: { ...table(15), y: 20 } },
        last: { items: [{ type: "pageno", x: 150, y: 280, w: 40, h: 6, align: "right" }, { type: "field", key: "total", format: "comma", x: 150, y: 200, w: 40, h: 8, align: "right" }], table: { ...table(8), y: 20 } },
    },
};
const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `商品${i + 1}`, qty: i + 1, price: 1200 * (i + 1) }));
const pagesOf = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

describe("フォント解決", () => {
    test("OSごとに候補があり、TrueType系が先頭にある", () => {
        expect(fontCandidates("win32", "gothic", { WINDIR: "C:\\Windows" })[0]).toContain("meiryo.ttc");
        expect(fontCandidates("darwin", "gothic")[0]).toContain("ヒラギノ角ゴシック");
        expect(fontCandidates("linux", "gothic")[0]).toContain("ipag.ttf");
        expect(fontCandidates("linux", "mincho")[0]).toContain("ipam.ttf");
    });
    test("最初に存在する候補を選ぶ", () => {
        const c = fontCandidates("linux", "gothic");
        expect(resolveFontFile("linux", "gothic", (p) => p === c[2])).toBe(c[2]);
    });
    test("1つも無ければ、探した場所を書いたエラー", () => {
        expect(() => resolveFontFile("linux", "gothic", () => false)).toThrow(/日本語フォント\(gothic\)が見つかりません.*ipag\.ttf/);
    });
});

describe("renderReportPdf", () => {
    t("1ページで終わる（only=4行）", async () => {
        const bytes = await renderReportPdf(def, { to: "株式会社テスト 御中" }, rowsOf(3));
        expect(await pagesOf(bytes)).toBe(1);
    });
    t("行数に応じてページが増える（first5+rest15+last8）", async () => {
        expect(await pagesOf(await renderReportPdf(def, {}, rowsOf(7)))).toBe(2);   // first5 + last2
        expect(await pagesOf(await renderReportPdf(def, {}, rowsOf(14)))).toBe(3);  // first5 + rest9 + last0
        expect(await pagesOf(await renderReportPdf(def, {}, rowsOf(35)))).toBe(4);  // first5 + rest15 + rest15 + last0
    });
    t("用紙の向きと大きさがPDFに反映される", async () => {
        const d2: ReportDef = { ...def, page: { size: "A4", orient: "landscape" } };
        const doc = await PDFDocument.load(await renderReportPdf(d2, {}, rowsOf(1)));
        const { width, height } = doc.getPage(0).getSize();
        expect(Math.round(width / 72 * 25.4)).toBe(297);
        expect(Math.round(height / 72 * 25.4)).toBe(210);
    });
    t("未対応の用紙・レイアウト無しはエラー", async () => {
        await expect(renderReportPdf({ ...def, page: { size: "A9" } }, {}, [])).rejects.toThrow("未対応の用紙サイズ");
        await expect(renderReportPdf({ name: "x", layouts: {} }, {}, [])).rejects.toThrow("1つもありません");
    });
    test("フォントが無い環境では、探した場所を書いたエラーで失敗する（PDFを黙って作らない）", async () => {
        await expect(renderReportPdf(def, {}, [], { exists: () => false })).rejects.toThrow("日本語フォント");
    });
    t("PDFの文字が、日本語を含めて取り出せる（pdftotextがあれば）", async () => {
        const { spawnSync } = await import("child_process");
        if (spawnSync("pdftotext", ["-v"]).error) return;
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const { writeFileSync } = await import("fs");
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, { to: "株式会社テスト 御中" }, rowsOf(3)));
            const out = spawnSync("pdftotext", ["-layout", join(dir, "a.pdf"), "-"], { encoding: "utf-8" }).stdout;
            expect(out).toContain("請求書");
            expect(out).toContain("株式会社テスト 御中");
            expect(out).toContain("商品3");
            expect(out).toContain("3,600"); // 1200*3 の桁区切り
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe("renderReportPdf: 文字の収まり", () => {
    const textOf = async (d: ReportDef, head: Record<string, any> = {}) => {
        const { spawnSync } = await import("child_process");
        if (spawnSync("pdftotext", ["-v"]).error) return null;
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const { writeFileSync } = await import("fs");
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(d, head, []));
            return spawnSync("pdftotext", ["-layout", join(dir, "a.pdf"), "-"], { encoding: "utf-8" }).stdout as string;
        } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    t("幅を指定しないラベルは、末尾が欠けない（浮動小数点の誤差で切り詰めない）", async () => {
        const d: ReportDef = { name: "x", layouts: { first: { items: [
            { type: "label", text: "請 求 書", x: 20, y: 20, size: 22, bold: true },
            { type: "label", text: "合計", x: 20, y: 40, size: 11 },
            { type: "label", text: "ご請求金額の合計", x: 20, y: 60, size: 17 },
        ] } } };
        const out = await textOf(d);
        if (out === null) return;
        expect(out).toContain("請 求 書");
        expect(out).toContain("合計");
        expect(out).toContain("ご請求金額の合計");
    });
    t("幅を指定した枠は、はみ出した分を切り詰める。縮小指定は最小60%まで縮める", async () => {
        const d: ReportDef = { name: "x", layouts: { first: { items: [
            { type: "field", key: "a", x: 20, y: 20, w: 30, h: 7, size: 10 },
            { type: "field", key: "b", x: 20, y: 40, w: 30, h: 7, size: 10, overflow: "shrink" },
        ] } } };
        const out = await textOf(d, { a: "あいうえおかきくけこさしすせそ", b: "あいうえお" });
        if (out === null) return;
        expect(out).not.toContain("あいうえおかきくけこさしすせそ"); // 切り詰められる
        expect(out).toContain("あいうえお");                       // 縮小で収まる
    });
    t("複数行(lines)は、枠の幅で折り返し、行数の上限を超えた分は切り詰める", async () => {
        const d: ReportDef = { name: "x", layouts: { first: { items: [
            { type: "field", key: "n", x: 20, y: 20, w: 20, h: 30, size: 10, lines: 2 },
        ] } } };
        const out = await textOf(d, { n: "あいうえおかきくけこさしすせそたちつてと" });
        if (out === null) return;
        const lines = out.split("\n").filter((l) => /[あ-ん]/.test(l));
        expect(lines.length).toBe(2);
        expect(out).not.toContain("たちつてと");
    });
});

describe("makeReportPdfHandler", () => {
    const reports = [def];
    test("存在しない帳票名は、登録済みの名前を添えたエラー", async () => {
        const r = await makeReportPdfHandler(() => reports)({ name: "納品書" });
        expect(r.ok).toBe(false);
        expect(r.error).toContain("納品書");
        expect(r.error).toContain("請求書");
    });
    test("rowsが配列でないとエラー", async () => {
        const r = await makeReportPdfHandler(() => reports)({ name: "請求書", rows: "x" as any });
        expect(r.ok).toBe(false);
    });
    t("defを渡すと、登録済みの帳票ではなくその定義で描く（デザイナーのプレビュー）", async () => {
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const p1 = join(dir, "d.pdf");
            // reportsは空でも、defがあれば作れる
            const r = await makeReportPdfHandler(() => [])({ name: "未保存", def: { ...def, name: "未保存" }, head: { to: "A" }, rows: rowsOf(2), savePath: p1 });
            expect(r).toEqual({ ok: true, path: p1 });
            expect(existsSync(p1)).toBe(true);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    t("保存先を指定するとそこへ書き、省略すると一時ファイルへ書いてパスを返す", async () => {
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const h = makeReportPdfHandler(() => reports);
            const p1 = join(dir, "sub", "a.pdf");
            const r1 = await h({ name: "請求書", head: { to: "A" }, rows: rowsOf(2), savePath: p1 });
            expect(r1).toEqual({ ok: true, path: p1 });
            expect(existsSync(p1)).toBe(true);
            const r2 = await h({ name: "請求書", rows: rowsOf(2) });
            expect(r2.ok).toBe(true);
            expect(r2.path).toMatch(/vja-report-.*\.pdf$/);
            expect(readFileSync(r2.path!).subarray(0, 4).toString()).toBe("%PDF");
            rmSync(r2.path!, { force: true });
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
