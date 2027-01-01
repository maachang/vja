// src/bun/report-pdf.test.ts
// 帳票PDF生成（フォント解決・描画・RPCハンドラ）のユニットテスト。
// 【AIメモ】描画のテストは、この環境にある日本語フォント（resolveFontFile）で実際にPDFを作る。フォントが無い環境ではスキップする。
import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PDFDocument } from "pdf-lib";
import { fontCandidates, resolveFontFile, renderReportPdf } from "./report-pdf";
import { makeReportPdfHandler, makeReportSchemaHandler } from "./report-handlers";
import type { ReportDef } from "../shared/report-model";

const hasFont = (() => { try { resolveFontFile(process.platform, "gothic"); return true; } catch { return false; } })();
const t = hasFont ? test : test.skip;

const cols = [
    { key: "品名", title: "品名", w: 90 },
    { key: "数量", title: "数量", w: 25, align: "right" as const },
    { key: "単価", title: "単価", w: 35, align: "right" as const, format: "comma" as const },
];
const table = (name: string, rows: number, y = 60) => ({ name, x: 20, y, headerH: 8, rowH: 8, rows, columns: cols, grid: true });
const pageno = { type: "pageno" as const, x: 150, y: 280, w: 40, h: 6, align: "right" as const };
// 1=書類(タイトル・客先・振込先3行) 2=一覧(明細。1ページ5件) 3=書類(合計)
const def: ReportDef = {
    name: "請求書",
    page: { size: "A4" },
    pages: [
        { kind: "doc", items: [{ type: "label", text: "請求書", x: 20, y: 20, size: 20, bold: true }, { type: "field", key: "客先", x: 20, y: 40, w: 100, h: 8 }, pageno], tables: [table("振込先", 3)] },
        { kind: "list", items: [pageno], tables: [table("明細", 5, 20)] },
        { kind: "doc", items: [pageno, { type: "field", key: "合計", format: "comma", x: 150, y: 100, w: 40, h: 8, align: "right" }] },
    ],
};
const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ 品名: `商品${i + 1}`, 数量: i + 1, 単価: 1200 * (i + 1) }));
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
    t("明細が0〜5行なら3ページ（書類・一覧1ページ・書類）", async () => {
        expect(await pagesOf(await renderReportPdf(def, { 客先: "A" }, { 明細: rowsOf(3) }))).toBe(3);
        expect(await pagesOf(await renderReportPdf(def, {}, {}))).toBe(3);
        expect(await pagesOf(await renderReportPdf(def, {}, { 明細: rowsOf(5) }))).toBe(3);
    });
    t("明細が1ページの件数(5)を超えると、一覧ページが繰り返される", async () => {
        expect(await pagesOf(await renderReportPdf(def, {}, { 明細: rowsOf(6) }))).toBe(4);
        expect(await pagesOf(await renderReportPdf(def, {}, { 明細: rowsOf(12) }))).toBe(5);
        expect(await pagesOf(await renderReportPdf(def, {}, { 明細: rowsOf(1000) }))).toBe(2 + 200);
    });
    t("用紙の向きと大きさがPDFに反映される", async () => {
        const d2: ReportDef = { ...def, page: { size: "A4", orient: "landscape" } };
        const doc = await PDFDocument.load(await renderReportPdf(d2, {}, {}));
        const { width, height } = doc.getPage(0).getSize();
        expect(Math.round(width / 72 * 25.4)).toBe(297);
        expect(Math.round(height / 72 * 25.4)).toBe(210);
    });
    t("未対応の用紙・ページ定義無し・名前の誤りはエラー（誤りはまとめて返る）", async () => {
        await expect(renderReportPdf({ ...def, page: { size: "A9" } }, {}, {})).rejects.toThrow("未対応の用紙サイズ");
        await expect(renderReportPdf({ name: "x", pages: [] }, {}, {})).rejects.toThrow("1つもありません");
        await expect(renderReportPdf(def, { 客先2: "A" }, { 明細2: [] })).rejects.toThrow(/差し込み「客先2」.*\n.*表「明細2」/);
        await expect(renderReportPdf(def, {}, { 振込先: [{}, {}, {}, {}] })).rejects.toThrow("3行までです");
    });
    test("フォントが無い環境では、探した場所を書いたエラーで失敗する（PDFを黙って作らない）", async () => {
        await expect(renderReportPdf(def, {}, {}, { exists: () => false })).rejects.toThrow("日本語フォント");
    });
    t("旧形式(layouts)の定義も、読み替えて描ける", async () => {
        const old: any = { name: "旧", layouts: { first: { items: [], table: { x: 20, y: 20, headerH: 8, rowH: 8, rows: 3, columns: cols } } } };
        expect(await pagesOf(await renderReportPdf(old, {}, { 明細: rowsOf(7) }))).toBe(3);
    });
    t("PDFの文字が、日本語を含めて取り出せる。通しページ番号が出る（pdftextがあれば）", async () => {
        const { spawnSync } = await import("child_process");
        if (spawnSync("pdftotext", ["-v"]).error) return;
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const { writeFileSync } = await import("fs");
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, { 客先: "株式会社テスト 御中", 合計: 7200 }, { 明細: rowsOf(7), 振込先: [{ 品名: "○○銀行" }] }));
            const out = spawnSync("pdftotext", ["-layout", join(dir, "a.pdf"), "-"], { encoding: "utf-8" }).stdout;
            expect(out).toContain("請求書");
            expect(out).toContain("株式会社テスト 御中");
            expect(out).toContain("○○銀行");
            expect(out).toContain("商品7");
            expect(out).toContain("3,600"); // 1200*3 の桁区切り
            expect(out).toContain("7,200"); // 合計(3ページ目の書類)
            expect(out).toContain("1 / 4");
            expect(out).toContain("4 / 4");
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
            writeFileSync(join(dir, "a.pdf"), await renderReportPdf(d, head, {}));
            return spawnSync("pdftotext", ["-layout", join(dir, "a.pdf"), "-"], { encoding: "utf-8" }).stdout as string;
        } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    t("幅を指定しないラベルは、末尾が欠けない（浮動小数点の誤差で切り詰めない）", async () => {
        const d: ReportDef = { name: "x", pages: [{ kind: "doc", items: [
            { type: "label", text: "請 求 書", x: 20, y: 20, size: 22, bold: true },
            { type: "label", text: "合計", x: 20, y: 40, size: 11 },
            { type: "label", text: "ご請求金額の合計", x: 20, y: 60, size: 17 },
        ] }] };
        const out = await textOf(d);
        if (out === null) return;
        expect(out).toContain("請 求 書");
        expect(out).toContain("合計");
        expect(out).toContain("ご請求金額の合計");
    });
    t("幅を指定した枠は、はみ出した分を切り詰める。縮小指定は最小60%まで縮める", async () => {
        const d: ReportDef = { name: "x", pages: [{ kind: "doc", items: [
            { type: "field", key: "a", x: 20, y: 20, w: 30, h: 7, size: 10 },
            { type: "field", key: "b", x: 20, y: 40, w: 30, h: 7, size: 10, overflow: "shrink" },
        ] }] };
        const out = await textOf(d, { a: "あいうえおかきくけこさしすせそ", b: "あいうえお" });
        if (out === null) return;
        expect(out).not.toContain("あいうえおかきくけこさしすせそ"); // 切り詰められる
        expect(out).toContain("あいうえお");                       // 縮小で収まる
    });
    t("差し込みの値の改行は空白になる（テキスト部品でも。値で行は増えない）", async () => {
        const d: ReportDef = { name: "x", pages: [{ kind: "doc", items: [
            { type: "textarea", text: "備考:{{n}}", x: 20, y: 20, w: 100, h: 30, size: 10 },
        ] }] };
        const out = await textOf(d, { n: "あいう\nえおか\r\nきくけ" });
        if (out === null) return;
        expect(out).toContain("備考:あいう えおか きくけ");
    });
    t("複数行(lines)は、枠の幅で折り返し、行数の上限を超えた分は切り詰める", async () => {
        const d: ReportDef = { name: "x", pages: [{ kind: "doc", items: [
            { type: "field", key: "n", x: 20, y: 20, w: 20, h: 30, size: 10, lines: 2 },
        ] }] };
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
    test("tablesがオブジェクトでない・表の行が配列でないとエラー", async () => {
        const h = makeReportPdfHandler(() => reports);
        expect((await h({ name: "請求書", tables: [] as any })).ok).toBe(false);
        const r = await h({ name: "請求書", tables: { 明細: "x" as any } });
        expect(r.ok).toBe(false);
        expect(r.error).toContain("配列");
    });
    test("名前の誤りは、有効な名前を添えたエラーになり、ファイルは作られない", async () => {
        const r = await makeReportPdfHandler(() => reports)({ name: "請求書", head: { 客先2: "A" }, tables: { 明細: [{ 品名2: 1 }] } });
        expect(r.ok).toBe(false);
        expect(r.error).toContain("ある名前: 客先");
        expect(r.error).toContain("ある列: 品名, 数量, 単価");
    });
    t("保存先を省略して同時に30個作っても、名前が重ならず全部残る", async () => {
        const h = makeReportPdfHandler(() => reports);
        const made = await Promise.all(Array.from({ length: 30 }, () => h({ name: "請求書", tables: { 明細: rowsOf(1) } })));
        const paths = new Set(made.map((r) => r.path!));
        try {
            expect(made.every((r) => r.ok)).toBe(true);
            expect(paths.size).toBe(30);
            expect([...paths].every((p) => existsSync(p))).toBe(true);
        } finally { paths.forEach((p) => rmSync(p, { force: true })); }
    });
    t("defを渡すと、登録済みの帳票ではなくその定義で描く（デザイナーのプレビュー）", async () => {
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const p1 = join(dir, "d.pdf");
            // reportsは空でも、defがあれば作れる
            const r = await makeReportPdfHandler(() => [])({ name: "未保存", def: { ...def, name: "未保存" }, head: { 客先: "A" }, tables: { 明細: rowsOf(2) }, savePath: p1 });
            expect(r).toEqual({ ok: true, path: p1 });
            expect(existsSync(p1)).toBe(true);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    t("保存先を指定するとそこへ書き(同名は上書き)、省略すると一時ファイルへ書いてパスを返す", async () => {
        const dir = mkdtempSync(join(tmpdir(), "vja-rpt-"));
        try {
            const h = makeReportPdfHandler(() => reports);
            const p1 = join(dir, "sub", "a.pdf");
            const r1 = await h({ name: "請求書", head: { 客先: "A" }, tables: { 明細: rowsOf(2) }, savePath: p1 });
            expect(r1).toEqual({ ok: true, path: p1 });
            expect(existsSync(p1)).toBe(true);
            const r1b = await h({ name: "請求書", tables: { 明細: rowsOf(7) }, savePath: p1 }); // 上書き
            expect(r1b.ok).toBe(true);
            const r2 = await h({ name: "請求書", tables: { 明細: rowsOf(2) } });
            expect(r2.ok).toBe(true);
            expect(r2.path).toMatch(/vja-report-.*\.pdf$/);
            expect(readFileSync(r2.path!).subarray(0, 4).toString()).toBe("%PDF");
            rmSync(r2.path!, { force: true });
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe("makeReportSchemaHandler", () => {
    test("帳票の名前一覧を返す。未登録の名前はエラー", async () => {
        const h = makeReportSchemaHandler(() => [def]);
        const r: any = await h({ name: "請求書" });
        expect(r.ok).toBe(true);
        expect(r.schema.fields).toEqual(["客先", "合計"]);
        expect(r.schema.tables.map((x: any) => `${x.name}:${x.limit}`)).toEqual(["振込先:3", "明細:-1"]);
        expect((await h({ name: "x" })).ok).toBe(false);
    });
});
