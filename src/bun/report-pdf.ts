// src/bun/report-pdf.ts
// 帳票定義＋データ → PDF（pdf-lib）。座標はmm（shared/report-model.ts）、pt変換はここだけで行う。
// 設計は .claude/notes/report.md を参照（段階1）。
//
// 【AIメモ】
// - フォントは同梱しない。帳票の定義は抽象名(gothic/mincho/mono)だけを持ち、OSの候補ファイルから探す（fontCandidates）。
//   見つからなければ、探した場所を書いたエラーにする（黙って別の字体にしない）。
// - `.ttc`はpdf-libへそのまま渡すと失敗する（createSubset is not a function）。fontkit.createで1書体を選ぶラッパーを
//   registerFontkitへ渡して埋め込む（2026-12-06の実験）。TrueType系はOK、OpenType/CFF系（Noto CJK等）は
//   ビューアが警告を出すので、候補の並びはTrueType系を先にしている。Macの候補は未確認（実機が要る）。
// - 太字は疑似（同じ文字を少しずらして重ね描き）。pdf-libに太字の機能が無いため。
//   斜体も疑似（日本語のOSフォントには斜体版が無いので、文字を12度傾けて描く xSkew）。
//   下線・取り消し線は、描いた文字の幅に合わせて線を別に引く（複数行・縮小の時も、描いた行ごとの幅）。
// - 色は "#RRGGBB"（shared/report-model.ts の parseHexColor）。検査済みの前提で、不正なら黒にする。
// - 描く順は 塗りつぶし → 文字 → 罫線（塗りが文字や罫線を隠さないように）。
// - 描画の時だけpdf-libを使う。レイアウトの計算（ページ割り当て）は shared/report-model.ts の純粋関数。
import { PDFDocument, rgb, degrees, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
    planPages, formatValue, normalizeReportDef, checkReportDef, checkReportData, buildReportSchema, parseHexColor, pageDimsMm, pageTextDefault,
    type ReportDef, type ReportItem, type ReportTable, type ReportTextStyle,
} from "../shared/report-model";

const MM = 72 / 25.4; // 1mm = 2.8346pt

export type FontKind = "gothic" | "mincho" | "mono";

// OSごとの日本語フォント候補（TrueType系を先に）。monoは日本語を含めるため、等幅の日本語フォントを優先する
export const fontCandidates = (platform: string, kind: FontKind, env: Record<string, string | undefined> = process.env): string[] => {
    if (platform === "win32") {
        const d = join(env.WINDIR || "C:\\Windows", "Fonts");
        const f = (n: string) => join(d, n);
        if (kind === "mincho") return [f("msmincho.ttc"), f("yumin.ttf"), f("meiryo.ttc")];
        if (kind === "mono") return [f("msgothic.ttc"), f("meiryo.ttc")];
        return [f("meiryo.ttc"), f("msgothic.ttc"), f("YuGothR.ttc")];
    }
    if (platform === "darwin") {
        const s = "/System/Library/Fonts/";
        if (kind === "mincho") return [s + "ヒラギノ明朝 ProN.ttc", "/Library/Fonts/Arial Unicode.ttf", s + "ヒラギノ角ゴシック W3.ttc"];
        return [s + "ヒラギノ角ゴシック W3.ttc", "/Library/Fonts/Arial Unicode.ttf", s + "ヒラギノ丸ゴ ProN W4.ttc"];
    }
    // Linux
    const gothic = [
        "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf",
        "/usr/share/fonts/truetype/takao-gothic/TakaoGothic.ttf",
        "/usr/share/fonts/truetype/fonts-japanese-gothic.ttf",
        "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    ];
    const mincho = [
        "/usr/share/fonts/opentype/ipafont-mincho/ipam.ttf",
        "/usr/share/fonts/truetype/takao-mincho/TakaoMincho.ttf",
        "/usr/share/fonts/truetype/fonts-japanese-mincho.ttf",
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
    ];
    if (kind === "mincho") return [...mincho, ...gothic];
    // mono: 日本語を含む等幅のフォントは標準では少ないため、ゴシックを使う
    return gothic;
};

// 候補のうち最初に存在するファイルを返す（無ければ、探した場所を書いたエラー）
export const resolveFontFile = (platform: string, kind: FontKind, exists: (p: string) => boolean = existsSync, env?: Record<string, string | undefined>): string => {
    const cands = fontCandidates(platform, kind, env);
    const hit = cands.find((p) => exists(p));
    if (!hit) throw new Error(`日本語フォント(${kind})が見つかりません。探した場所: ${cands.join(", ")}`);
    return hit;
};

// .ttc（フォントを複数まとめた形式）なら先頭の書体を選び、単体のフォントならそのまま返す薄いラッパー
const kitWrapper: any = {
    create: (bytes: Uint8Array) => {
        const f: any = (fontkit as any).create(bytes);
        return f?.fonts ? (fontkit as any).create(bytes, f.fonts[0].postscriptName) : f;
    },
};

export interface RenderOptions {
    platform?: string;
    exists?: (p: string) => boolean;
    readFile?: (p: string) => Uint8Array;
    env?: Record<string, string | undefined>;
}

// 幅の判定には、浮動小数点の誤差分の許容(EPS)を持たせる。幅を指定しないラベルは「文字幅ちょうど」の枠になり、
// 許容が無いと誤差だけで末尾が欠けた（2026-12-06、「請 求 書」が「請 求」になった）
const EPS = 0.01;
const fitClip = (font: PDFFont, text: string, size: number, maxW: number): string => {
    if (font.widthOfTextAtSize(text, size) <= maxW + EPS) return text;
    let s = text;
    while (s.length > 0 && font.widthOfTextAtSize(s, size) > maxW + EPS) s = s.slice(0, -1);
    return s;
};

// 文字を1文字ずつ数えて折り返す（日本語は単語の区切りが無いため）。改行文字は尊重する
const wrapChars = (font: PDFFont, text: string, size: number, maxW: number, maxLines: number): string[] => {
    const out: string[] = [];
    for (const para of text.split(/\r?\n/)) {
        let cur = "";
        for (const ch of Array.from(para)) {
            if (cur && font.widthOfTextAtSize(cur + ch, size) > maxW + EPS) { out.push(cur); cur = ch; if (out.length >= maxLines) return out; }
            else cur += ch;
        }
        out.push(cur);
        if (out.length >= maxLines) return out.slice(0, maxLines);
    }
    return out.slice(0, maxLines);
};

interface TextOpts {
    size: number; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string;
    align?: "left" | "center" | "right"; overflow?: "clip" | "shrink"; lines?: number;
}

const colorOf = (c?: string) => { const v = parseHexColor(c); return v ? rgb(v[0], v[1], v[2]) : rgb(0, 0, 0); };
const ITALIC_DEG = 12;

// 枠(x,y,w,h mm、左上原点)の中へ文字を描く。単一行は縦中央。はみ出しは切り詰め/縮小、複数行は折り返し
const drawTextBox = (page: PDFPage, pageHmm: number, font: PDFFont, text: string, x: number, y: number, w: number, h: number, o: TextOpts): void => {
    if (!text) return;
    const pad = 1 * MM;
    const left = x * MM, boxW = w * MM, boxH = h * MM;
    const bottom = (pageHmm - y - h) * MM; // PDFは左下原点
    const availW = Math.max(0, boxW - pad * 2);
    const nLines = Math.max(1, Math.floor(o.lines || 1));
    let size = o.size;
    let lines: string[];
    if (nLines > 1) {
        lines = wrapChars(font, text, size, availW, nLines);
    } else {
        const one = text.replace(/\r?\n/g, " ");
        if (o.overflow === "shrink") {
            while (size > o.size * 0.6 && font.widthOfTextAtSize(one, size) > availW + EPS) size *= 0.95;
        }
        lines = [fitClip(font, one, size, availW)];
    }
    const cellH = boxH / lines.length;
    const asc = font.heightAtSize(size, { descender: false });
    const desc = font.heightAtSize(size) - asc;
    lines.forEach((ln, i) => {
        const tw = font.widthOfTextAtSize(ln, size);
        const tx = o.align === "right" ? left + boxW - pad - tw : o.align === "center" ? left + (boxW - tw) / 2 : left + pad;
        // i行目のセル（上から数える）の縦中央に合わせる
        const cellBottom = bottom + boxH - cellH * (i + 1);
        const ty = cellBottom + (cellH - (asc + desc)) / 2 + desc;
        const color = colorOf(o.color);
        const skew = o.italic ? { xSkew: degrees(ITALIC_DEG) } : {};
        page.drawText(ln, { x: tx, y: ty, size, font, color, ...skew });
        if (o.bold) page.drawText(ln, { x: tx + 0.2 * MM, y: ty, size, font, color, ...skew });
        // 下線は文字の少し下、取り消し線は文字の中ほど。太さは文字の大きさに比例（細すぎると見えない）
        const th = Math.max(0.3, size * 0.06);
        const deco = (yy: number) => page.drawLine({ start: { x: tx, y: yy }, end: { x: tx + tw + (o.bold ? 0.2 * MM : 0), y: yy }, thickness: th, color });
        if (o.underline) deco(ty - size * 0.12);
        if (o.strike) deco(ty + asc * 0.35);
    });
};

const drawLine = (page: PDFPage, pageHmm: number, x1: number, y1: number, x2: number, y2: number, weightMm: number, color?: string): void => {
    page.drawLine({
        start: { x: x1 * MM, y: (pageHmm - y1) * MM }, end: { x: x2 * MM, y: (pageHmm - y2) * MM },
        thickness: weightMm * MM, color: colorOf(color),
    });
};

// 塗りつぶし（x,y,w,h mm、左上原点）
const fillRect = (page: PDFPage, pageHmm: number, x: number, y: number, w: number, h: number, color?: string): void => {
    if (!color || w <= 0 || h <= 0) return;
    page.drawRectangle({ x: x * MM, y: (pageHmm - y - h) * MM, width: w * MM, height: h * MM, color: colorOf(color) });
};

// 帳票定義とデータからPDFのバイト列を作る。head=差し込み項目、tables=表名→行の配列。
// 定義の形（表の名前・列名の重複など）とデータの名前は、描く前に検査し、誤りはまとめてエラーにする
export const renderReportPdf = async (defIn: ReportDef, head: Record<string, any>, tables: Record<string, Record<string, any>[]>, opt: RenderOptions = {}): Promise<Uint8Array> => {
    const def = normalizeReportDef(defIn);
    const defErrs = checkReportDef(def);
    if (defErrs.length) throw new Error(defErrs.join("\n"));
    const dataErrs = checkReportData(buildReportSchema(def), head, tables);
    if (dataErrs.length) throw new Error(dataErrs.join("\n"));
    const platform = opt.platform || process.platform;
    const exists = opt.exists || existsSync;
    const readFile = opt.readFile || ((p: string) => new Uint8Array(readFileSync(p)));
    const plan = planPages(def.pages, (t) => (tables?.[t.name || ""] || []).length);
    const doc = await PDFDocument.create();
    const fonts = new Map<FontKind, PDFFont>();
    const getFont = async (kind: FontKind): Promise<PDFFont> => {
        let f = fonts.get(kind);
        if (!f) {
            const file = resolveFontFile(platform, kind, exists, opt.env);
            doc.registerFontkit(kitWrapper);
            f = await doc.embedFont(readFile(file), { subset: true });
            fonts.set(kind, f);
        }
        return f;
    };
    const itemText = (it: ReportItem, pageNo: number, pages: number): string => {
        if (it.type === "label") return it.text ?? "";
        if (it.type === "field") return formatValue(head?.[it.key || ""], it.format);
        if (it.type === "pageno") return (it.format || "{page} / {pages}").replace("{page}", String(pageNo)).replace("{pages}", String(pages));
        return "";
    };

    for (let pi = 0; pi < plan.length; pi++) {
        const pp = plan[pi];
        const layout = def.pages[pp.pageIndex];
        // 用紙の寸法と既定の文字は、ページごと（未指定は帳票全体の値）
        const { w: pw, h: ph } = pageDimsMm(def, layout);
        const pdef = pageTextDefault(def, layout);
        const page = doc.addPage([pw * MM, ph * MM]);
        for (const it of layout.items || []) {
            if (it.type === "line") {
                drawLine(page, ph, it.x, it.y, it.x + (it.w || 0), it.y + (it.h || 0), it.weight || 0.2, it.color);
            } else if (it.type === "rect") {
                const wgt = it.weight || 0.2, x2 = it.x + (it.w || 0), y2 = it.y + (it.h || 0), c = it.color;
                fillRect(page, ph, it.x, it.y, it.w || 0, it.h || 0, it.fill);
                drawLine(page, ph, it.x, it.y, x2, it.y, wgt, c); drawLine(page, ph, x2, it.y, x2, y2, wgt, c);
                drawLine(page, ph, x2, y2, it.x, y2, wgt, c); drawLine(page, ph, it.x, y2, it.x, it.y, wgt, c);
            } else {
                const font = await getFont(it.font || pdef.font || "gothic");
                const size = it.size || pdef.size || 10;
                const text = itemText(it, pi + 1, plan.length);
                // 幅・高さが無い部品（ラベル等）は、文字の大きさから決める
                const w = it.w ?? (font.widthOfTextAtSize(text, size) / MM + 2);
                const h = it.h ?? (size / MM) * 1.6;
                drawTextBox(page, ph, font, text, it.x, it.y, w, h, {
                    size, bold: it.bold, italic: it.italic, underline: it.underline, strike: it.strike, color: it.color,
                    align: it.align, overflow: it.overflow, lines: it.lines,
                });
            }
        }
        for (const t of layout.tables || []) {
            if (!Array.isArray(t.columns) || !t.columns.length) continue;
            const all = tables?.[t.name || ""] || [];
            // 書類ページの表は、渡された行をそのまま(行数の上限は検査済み)。一覧ページの表は、このページの分だけ
            await drawTable(page, ph, t, layout.kind === "list" ? all.slice(pp.from, pp.to) : all, getFont, pdef);
        }
    }
    return await doc.save();
};

const drawTable = async (
    page: PDFPage, pageHmm: number, t: ReportTable, rows: Record<string, any>[],
    getFont: (k: FontKind) => Promise<PDFFont>, defStyle?: { font?: FontKind; size?: number },
): Promise<void> => {
    // 見出し・本文それぞれの文字: 表の指定 > 帳票全体の既定 > 組み込み（ゴシック・9pt）
    const styleOf = (st?: ReportTextStyle) => ({
        font: st?.font || defStyle?.font || "gothic" as FontKind,
        size: st?.size || defStyle?.size || 9,
    });
    const hs = t.headerStyle || {}, bs = t.bodyStyle || {};
    const hf = await getFont(styleOf(hs).font), bf = await getFont(styleOf(bs).font);
    const totalW = t.columns.reduce((s, c) => s + c.w, 0);
    const cap = Math.max(0, Math.floor(t.rows || 0));
    const bodyTop = t.y + t.headerH;
    const bottomY = bodyTop + t.rowH * cap;
    // 塗りつぶし（文字・罫線より先に）: 見出しの背景、縞（odd=1,3,5行目=添字0,2,4 / even=2,4,6行目=添字1,3,5。空の行も塗る）
    fillRect(page, pageHmm, t.x, t.y, totalW, t.headerH, t.headerFill);
    if (t.stripe === "odd" || t.stripe === "even") {
        const first = t.stripe === "odd" ? 0 : 1;
        for (let r = first; r < cap; r += 2) fillRect(page, pageHmm, t.x, bodyTop + t.rowH * r, totalW, t.rowH, t.stripeColor || "#F0F0F0");
    }
    // 列見出し
    let cx = t.x;
    for (const c of t.columns) {
        drawTextBox(page, pageHmm, hf, c.title || "", cx, t.y, c.w, t.headerH, {
            size: styleOf(hs).size, align: "center", bold: hs.bold, italic: hs.italic, underline: hs.underline, strike: hs.strike, color: hs.color,
        });
        cx += c.w;
    }
    // 明細（行数の上限まで。空の行も罫線は引く）
    rows.slice(0, cap).forEach((row, ri) => {
        let x = t.x;
        for (const c of t.columns) {
            drawTextBox(page, pageHmm, bf, formatValue(row?.[c.key], c.format), x, bodyTop + t.rowH * ri, c.w, t.rowH, {
                size: styleOf(bs).size, align: c.align || "left", bold: bs.bold, italic: bs.italic, underline: bs.underline, strike: bs.strike, color: bs.color,
            });
            x += c.w;
        }
    });
    if (t.grid !== false) {
        const gc = t.gridColor;
        // 横線: 上端、見出しの下、各行の下
        drawLine(page, pageHmm, t.x, t.y, t.x + totalW, t.y, 0.2, gc);
        for (let r = 0; r <= cap; r++) {
            const yy = bodyTop + t.rowH * r;
            drawLine(page, pageHmm, t.x, yy, t.x + totalW, yy, 0.2, gc);
        }
        // 縦線
        let vx = t.x;
        drawLine(page, pageHmm, vx, t.y, vx, bottomY, 0.2, gc);
        for (const c of t.columns) { vx += c.w; drawLine(page, pageHmm, vx, t.y, vx, bottomY, 0.2, gc); }
    }
};
