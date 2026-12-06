// QR行列がqrcode.js（フォームのQRウィジェットが使う同梱ライブラリ）と一致するかを確かめる。
import { describe, test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { makeQrMatrix } from "./qr-matrix";

// qrcode.jsは素の<script>用。内部のモデルを取り出すため、末尾の公開行に1行足して読み込む
const loadRef = (): (text: string) => boolean[][] => {
    const src = readFileSync(join(import.meta.dir, "../mainview/qrcode.js"), "utf8").replace("_g.QRCode = QRCode;", "_g.QRCode = QRCode; _g.__model = QRCodeModel; _g.__type = _getTypeNumber; _g.__L = QRErrorCorrectLevel.L;");
    // 末尾は globalThis を渡して呼ぶ形。公開行に足した __xxx は globalThis に付く
    const g: any = globalThis;
    new Function("document", "navigator", src).call(g, { documentElement: { tagName: "HTML" }, getElementById: () => null }, { userAgent: "" });
    return (text: string) => {
        const m = new g.__model(g.__type(text, g.__L), g.__L);
        m.addData(text); m.make();
        const n = m.getModuleCount();
        return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => m.isDark(r, c)));
    };
};

describe("makeQrMatrix", () => {
    const ref = loadRef();
    test("ASCIIの様々な長さで qrcode.js と全マス一致（型番1〜40にまたがる）", () => {
        for (const len of [1, 5, 12, 18, 40, 100, 150, 200, 300, 500, 800, 1200, 2000, 2900]) {
            const s = Array.from({ length: len }, (_, i) => String.fromCharCode(33 + ((i * 7 + len) % 90))).join("");
            expect(makeQrMatrix(s)).toEqual(ref(s));
        }
        for (const s of ["https://example.com/inv/12345", "INV-2026-0001", "0123456789"]) expect(makeQrMatrix(s)).toEqual(ref(s));
    });
    test("17バイトは型番1（標準の容量どおり。qrcode.jsは型番2にしてしまうためここだけ別に確かめる）", () => {
        expect(makeQrMatrix("a".repeat(17)).length).toBe(21);
        expect(makeQrMatrix("a".repeat(18)).length).toBe(25);
    });
    test("日本語はUTF-8で入る（大きさが妥当）", () => {
        const m = makeQrMatrix("請求書");
        expect(m.length).toBe(m[0].length);
        expect((m.length - 17) % 4).toBe(0);
    });
    test("入りきらない長さはエラー", () => {
        expect(() => makeQrMatrix("a".repeat(2954))).toThrow("QRコード");
    });
});
