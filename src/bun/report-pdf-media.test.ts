// src/bun/report-pdf-media.test.ts
// 帳票の画像部品・QRコード部品のテスト。【AIメモ】PDFをpdftoppmで画像にして画素を調べる（report-pdf-style.test.tsと同じ方式）。
import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { deflateSync } from "zlib";
import { renderReportPdf, resolveFontFile } from "./report-pdf";
import { checkReportDef, buildReportSchema, type ReportDef } from "../shared/report-model";
import { makeQrMatrix } from "../shared/qr-matrix";

const hasFont = (() => { try { resolveFontFile(process.platform, "gothic"); return true; } catch { return false; } })();
const hasPpm = !spawnSync("pdftoppm", ["-v"]).error;
const t = hasFont && hasPpm ? test : test.skip;
const DPI = 100, PX = DPI / 25.4;

const raster = async (def: ReportDef, head: any = {}, images: any[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), "vja-md-"));
    try {
        writeFileSync(join(dir, "a.pdf"), await renderReportPdf(def, head, {}, { images }));
        spawnSync("pdftoppm", ["-r", String(DPI), "-f", "1", "-l", "1", "-singlefile", join(dir, "a.pdf"), join(dir, "o")]);
        const buf = readFileSync(join(dir, "o.ppm"));
        const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(buf.subarray(0, 40).toString("latin1"))!;
        const w = Number(m[1]), off = m[0].length;
        return {
            px: (xmm: number, ymm: number): [number, number, number] => { const i = off + (Math.round(ymm * PX) * w + Math.round(xmm * PX)) * 3; return [buf[i], buf[i + 1], buf[i + 2]]; },
        };
    } finally { rmSync(dir, { recursive: true, force: true }); }
};
const one = (items: any[]): ReportDef => ({ name: "x", page: { size: "A4" }, pages: [{ kind: "doc", items }] });

// 単色のPNG（w×h）をdata URLにする
const crc = (b: Buffer): number => { let c, crcv = 0xffffffff; for (let n = 0; n < b.length; n++) { c = (crcv ^ b[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
};
const png = (w: number, h: number, rgb: [number, number, number]): string => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
    const raw = Buffer.concat(Array.from({ length: h }, () => row));
    const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    return "data:image/png;base64," + file.toString("base64");
};
const isRed = (p: number[]) => p[0] > 200 && p[1] < 60 && p[2] < 60;
const isWhite = (p: number[]) => p[0] > 240 && p[1] > 240 && p[2] > 240;
const isBlack = (p: number[]) => p[0] < 60 && p[1] < 60 && p[2] < 60;

describe("画像部品", () => {
    const red = png(40, 20, [255, 0, 0]); // 横長2:1
    t("固定の画像(src=画像管理の名前)が枠に描かれる", async () => {
        const img = await raster(one([{ type: "image", src: "logo", x: 20, y: 20, w: 40, h: 40 }]), {}, [{ name: "logo", data: red }]);
        expect(isRed(img.px(40, 40))).toBe(true);
        expect(isWhite(img.px(10, 10))).toBe(true);
    });
    t("contain: 縦横比を保って枠の中央に収める（横長を正方形の枠に入れると上下が余る）", async () => {
        const img = await raster(one([{ type: "image", src: "logo", x: 20, y: 20, w: 40, h: 40 }]), {}, [{ name: "logo", data: red }]);
        expect(isRed(img.px(40, 40))).toBe(true);
        expect(isWhite(img.px(40, 22))).toBe(true); // 上が余る
        expect(isRed(img.px(22, 40))).toBe(true);   // 左右は枠いっぱい
    });
    t("fill: 枠いっぱいに引き伸ばす", async () => {
        const img = await raster(one([{ type: "image", src: "logo", fit: "fill", x: 20, y: 20, w: 40, h: 40 }]), {}, [{ name: "logo", data: red }]);
        expect(isRed(img.px(40, 22))).toBe(true);
    });
    t("cover: 枠いっぱいに拡大し、はみ出しは枠の外へ描かない", async () => {
        const img = await raster(one([{ type: "image", src: "logo", fit: "cover", x: 20, y: 20, w: 40, h: 40 }]), {}, [{ name: "logo", data: red }]);
        expect(isRed(img.px(40, 22))).toBe(true);
        expect(isWhite(img.px(15, 40))).toBe(true); // 枠の左外は描かない
        expect(isWhite(img.px(65, 40))).toBe(true);
    });
    t("差し込み(key): データの値の画像を描く。値が空なら描かない", async () => {
        const def = one([{ type: "image", key: "seal", x: 20, y: 20, w: 40, h: 40 }]);
        const withImg = await raster(def, { seal: "stamp" }, [{ name: "stamp", data: red }]);
        expect(isRed(withImg.px(40, 40))).toBe(true);
        const none = await raster(def, {}, []);
        expect(isWhite(none.px(40, 40))).toBe(true);
        const direct = await raster(def, { seal: red }, []); // data URLを直接渡してもよい
        expect(isRed(direct.px(40, 40))).toBe(true);
    });
    test("登録の無い画像名・PNG/JPEG以外はエラー（名前の一覧つき）", async () => {
        const def = one([{ type: "image", src: "nothing", x: 20, y: 20, w: 40, h: 40 }]);
        // フォントの有無に関係なく、描く前に画像解決で失敗するようフォントを使わない帳票にしている
        await expect(renderReportPdf(def, {}, {}, { images: [{ name: "a", data: "data:image/png;base64,AA==" }] })).rejects.toThrow("「nothing」が見つかりません（登録済み: a）");
        await expect(renderReportPdf(def, {}, {}, { images: [{ name: "nothing", data: "data:image/gif;base64,R0lGOD==" }] })).rejects.toThrow("PNG か JPEG");
    });
    test("定義の検査: srcもkeyも無い画像・不正なfitはエラー。keyは差し込みの名称に数える", () => {
        expect(checkReportDef(one([{ type: "image", x: 0, y: 0, w: 10, h: 10 }]))).toEqual([expect.stringContaining("画像（src）か差し込み名（key）")]);
        expect(checkReportDef(one([{ type: "image", src: "a", fit: "none", x: 0, y: 0 }])).join()).toContain("収め方(fit)");
        expect(buildReportSchema(one([{ type: "image", key: "seal", x: 0, y: 0 }])).fields).toEqual(["seal"]);
    });
});

describe("QRコード部品", () => {
    t("暗いマスが黒で描かれ、周囲に4マスの余白が残る", async () => {
        const text = "https://example.com/inv/1";
        const m = makeQrMatrix(text), n = m.length;
        const side = 40, cell = side / (n + 8);
        const img = await raster(one([{ type: "qrcode", text, x: 20, y: 20, w: side, h: side }]));
        // 左上の位置検出パターンの角（行0,列0は必ず暗い）
        expect(isBlack(img.px(20 + cell * 4.5, 20 + cell * 4.5))).toBe(true);
        expect(isWhite(img.px(20 + cell * 2, 20 + cell * 2))).toBe(true); // 余白
        // 全マスを照合
        let bad = 0;
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
            const p = img.px(20 + cell * (4.5 + c), 20 + cell * (4.5 + r));
            if (isBlack(p) !== m[r][c]) bad++;
        }
        expect(bad).toBe(0);
    });
    t("枠が長方形なら短い辺の正方形で中央に置く。背景色(fill)は枠全体", async () => {
        const img = await raster(one([{ type: "qrcode", text: "ABC", fill: "#FFFF00", x: 20, y: 20, w: 60, h: 30 }]));
        const y = img.px(22, 22);
        expect(y[0] > 240 && y[1] > 240 && y[2] < 60).toBe(true); // 左端の余りも背景色
    });
    t("{{差し込み}}はデータの値に置き換わる", async () => {
        const def = one([{ type: "qrcode", text: "NO-{{no}}", x: 20, y: 20, w: 40, h: 40 }]);
        const a = await raster(def, { no: "1" });
        const m = makeQrMatrix("NO-1"), n = m.length, cell = 40 / (n + 8);
        expect(isBlack(a.px(20 + cell * 4.5, 20 + cell * 4.5))).toBe(true);
    });
    test("内容が空・全部差し込みで値が無い・長すぎるはエラー。{{名}}は差し込みの名称に数える", async () => {
        expect(checkReportDef(one([{ type: "qrcode", text: " ", x: 0, y: 0 }])).join()).toContain("内容(text)が空");
        expect(buildReportSchema(one([{ type: "qrcode", text: "A{{x}}B{{y}}{{x}}", x: 0, y: 0 }])).fields).toEqual(["x", "y"]);
        await expect(renderReportPdf(one([{ type: "qrcode", text: "{{x}}", x: 0, y: 0 }]), {}, {})).rejects.toThrow("内容が空です");
        await expect(renderReportPdf(one([{ type: "qrcode", text: "a".repeat(3000), x: 0, y: 0 }]), {}, {})).rejects.toThrow("QRコードに入る長さを超えて");
    });
});
