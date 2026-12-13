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
import { PDFDocument, rgb, degrees, pushGraphicsState, popGraphicsState, rectangle, clip, endPath, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { makeQrMatrix } from "../shared/qr-matrix";
import { parseMarkup, HEADING_SCALE, TEXTAREA_LINE_HEIGHT, BULLET_INDENT_MM } from "../shared/report-markup";
import {
    planPages, formatValue, normalizeReportDef, commonPageNoItem, checkReportDef, checkReportData, buildReportSchema, pageRole, parseHexColor, pageDimsMm, pageTextDefault, fillPlain, oneLineValue,
    type ReportDef, type ReportItem, type ReportTable, type ReportTextStyle,
} from "../shared/report-model";
import { calcTaxSummary, calcTaxPage, checkTaxData } from "../shared/report-tax";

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
    // 画像管理の画像（{name, data:"data:image/png;base64,..."}）。画像部品が名前で引く
    images?: { name: string; data: string }[];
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
        drawOneLine(page, font, ln, tx, ty, size, asc, tw, o);
    });
};

// 1行を描く（色・疑似太字・疑似斜体・下線・取り消し線）。tx,ty=左端とベースライン(pt)、tw=その行の文字幅(pt)
const drawOneLine = (page: PDFPage, font: PDFFont, ln: string, tx: number, ty: number, size: number, asc: number, tw: number, o: TextOpts): void => {
    const color = colorOf(o.color);
    const skew = o.italic ? { xSkew: degrees(ITALIC_DEG) } : {};
    page.drawText(ln, { x: tx, y: ty, size, font, color, ...skew });
    if (o.bold) page.drawText(ln, { x: tx + 0.2 * MM, y: ty, size, font, color, ...skew });
    // 下線は文字の少し下、取り消し線は文字の中ほど。太さは文字の大きさに比例（細すぎると見えない）
    const th = Math.max(0.3, size * 0.06);
    const deco = (yy: number) => page.drawLine({ start: { x: tx, y: yy }, end: { x: tx + tw + (o.bold ? 0.2 * MM : 0), y: yy }, thickness: th, color });
    if (o.underline) deco(ty - size * 0.12);
    if (o.strike) deco(ty + asc * 0.35);
};

interface RichSeg { text: string; font: PDFFont; size: number; st: TextOpts; w: number }
interface RichLine { segs: RichSeg[]; w: number; size: number; indent: number; marker?: RichSeg }

// テキスト部品: 本文の記法（shared/report-markup.ts）を解析して、枠(x,y,w,h mm)の中へ描く。
// 枠の幅で1文字ずつ折り返し、上詰め。行の高さは、その行で一番大きい文字サイズ×TEXTAREA_LINE_HEIGHT。
// 見出しは大きい太字、箇条書きは字下げ＋印。装飾（色・太字・斜体・下線・取り消し線・フォント・サイズ）は断片ごと。
// 枠の高さに入りきらない行は切り詰める。overflow="shrink"の時は、全部入るまで全体を縮める（最小60%。なお入らなければ切り詰め）。
// head=差し込みのデータ（{{名前}}を値に置き換える。無い名前は空）
const drawTextArea = async (
    page: PDFPage, pageHmm: number, getFont: (k: FontKind) => Promise<PDFFont>, text: string, head: Record<string, any>,
    x: number, y: number, w: number, h: number, o: TextOpts & { font: FontKind },
): Promise<void> => {
    const { blocks } = parseMarkup(text || "");
    if (!blocks.some((b) => b.runs.length)) return;
    // 使うフォントを先に読み込む（レイアウトの計算は同期にするため）
    const kinds = new Set<FontKind>([o.font]);
    for (const b of blocks) for (const r of b.runs) if (r.style.font) kinds.add(r.style.font);
    const fonts = new Map<FontKind, PDFFont>();
    for (const k of kinds) fonts.set(k, await getFont(k));
    const pad = 1 * MM;
    const left = x * MM, boxW = w * MM, boxH = h * MM;
    const top = (pageHmm - y) * MM; // 枠の上端（PDFは左下原点）
    const availW = Math.max(0, boxW - pad * 2);

    // 折り返した行を作る（scale=全体の縮小率）
    const layout = (scale: number): RichLine[] => {
        const lines: RichLine[] = [];
        for (const b of blocks) {
            const heading = b.kind === "h";
            const baseSize = o.size * scale * (heading ? HEADING_SCALE[b.level || 1] : 1);
            const indent = b.kind === "li" ? BULLET_INDENT_MM * MM : 0;
            const avail = Math.max(0, availW - indent);
            let cur: RichLine = { segs: [], w: 0, size: baseSize, indent };
            let first = true;
            const push = () => {
                // 行の高さの基準は、その行で一番大きい文字（文字が無い空行は、ブロックの基準サイズ）
                cur.size = cur.segs.length ? Math.max(...cur.segs.map((sg) => sg.size)) : baseSize;
                if (first && b.kind === "li") {
                    const f = fonts.get(o.font)!;
                    cur.marker = { text: b.marker || "・", font: f, size: baseSize, st: { size: baseSize, color: o.color }, w: f.widthOfTextAtSize(b.marker || "・", baseSize) };
                }
                lines.push(cur); first = false;
                cur = { segs: [], w: 0, size: baseSize, indent };
            };
            for (const r of b.runs) {
                const rs = r.style;
                const font = fonts.get(rs.font || o.font)!;
                const size = rs.size ? rs.size * scale : baseSize;
                const st: TextOpts = {
                    size, bold: rs.bold || heading || o.bold, italic: rs.italic || o.italic, underline: rs.underline || o.underline,
                    strike: rs.strike || o.strike, color: rs.color || o.color,
                };
                const str = r.field !== undefined ? oneLineValue(formatValue(head?.[r.field])) : r.text || "";
                for (const ch of Array.from(str)) {
                    const cw = font.widthOfTextAtSize(ch, size);
                    if (cur.segs.length && cur.w + cw > avail + EPS) push();
                    const last = cur.segs[cur.segs.length - 1];
                    if (last && last.st.size === size && last.font === font && JSON.stringify(last.st) === JSON.stringify(st)) { last.text += ch; last.w += cw; }
                    else cur.segs.push({ text: ch, font, size, st, w: cw });
                    cur.w += cw;
                }
            }
            push(); // 空のブロックも1行（空行）になる
        }
        return lines;
    };
    const heightOf = (ls: RichLine[]) => ls.reduce((a, l) => a + l.size * TEXTAREA_LINE_HEIGHT, 0);
    let scale = 1;
    let lines = layout(scale);
    if (o.overflow === "shrink") {
        while (heightOf(lines) > boxH + EPS && scale > 0.6) { scale *= 0.95; lines = layout(scale); }
    }
    let used = 0;
    lines.forEach((ln) => {
        const lineH = ln.size * TEXTAREA_LINE_HEIGHT;
        if (used + lineH > boxH + EPS && used > 0) return; // 入りきらない行は切り詰める（1行目は必ず描く）
        const lineBottom = top - used - lineH;
        used += lineH;
        if (!ln.segs.length) return; // 空行
        // 行の中で一番大きい文字に合わせて、縦中央に置く
        const big = ln.segs.reduce((a, b) => (b.size > a.size ? b : a));
        const asc0 = big.font.heightAtSize(big.size, { descender: false });
        const desc0 = big.font.heightAtSize(big.size) - asc0;
        const ty = lineBottom + (lineH - (asc0 + desc0)) / 2 + desc0;
        const avail = Math.max(0, availW - ln.indent);
        let tx = o.align === "right" ? left + pad + ln.indent + avail - ln.w : o.align === "center" ? left + pad + ln.indent + (avail - ln.w) / 2 : left + pad + ln.indent;
        if (ln.marker) drawOneLine(page, ln.marker.font, ln.marker.text, Math.max(left + pad, left + pad + ln.indent - ln.marker.w - 1 * MM), ty, ln.marker.size, ln.marker.font.heightAtSize(ln.marker.size, { descender: false }), ln.marker.w, ln.marker.st);
        for (const sg of ln.segs) {
            drawOneLine(page, sg.font, sg.text, tx, ty, sg.size, sg.font.heightAtSize(sg.size, { descender: false }), sg.w, sg.st);
            tx += sg.w;
        }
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

// 画像の値（画像管理の名前かdata URL）を、PDFへ埋め込める画像にする。PNG/JPEGのみ（pdf-libの対応形式）
const embedImage = async (doc: PDFDocument, cache: Map<string, PDFImage>, images: { name: string; data: string }[], value: string, where: string): Promise<PDFImage> => {
    let data = value;
    if (!value.startsWith("data:")) {
        const im = images.find((i) => i.name === value);
        if (!im) throw new Error(`${where}: 画像「${value}」が見つかりません（登録済み: ${images.map((i) => i.name).join(", ") || "なし"}）`);
        data = im.data;
    }
    const hit = cache.get(data);
    if (hit) return hit;
    const m = /^data:image\/(png|jpe?g);base64,(.*)$/is.exec(data);
    if (!m) throw new Error(`${where}: 画像は PNG か JPEG だけ使えます（${data.slice(0, 30)}…）`);
    const bytes = Uint8Array.from(Buffer.from(m[2], "base64"));
    const img = m[1].toLowerCase() === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    cache.set(data, img);
    return img;
};

// 画像を枠(x,y,w,h mm)へ描く。contain=収めて中央、fill=引き伸ばし、cover=枠いっぱいに拡大して余りを切る
const drawImage = (page: PDFPage, pageHmm: number, img: PDFImage, x: number, y: number, w: number, h: number, fit: "contain" | "cover" | "fill"): void => {
    let dw = w, dh = h;
    if (fit !== "fill") {
        const sc = fit === "cover" ? Math.max(w / img.width, h / img.height) : Math.min(w / img.width, h / img.height);
        dw = img.width * sc; dh = img.height * sc;
    }
    const dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
    const draw = () => page.drawImage(img, { x: dx * MM, y: (pageHmm - dy - dh) * MM, width: dw * MM, height: dh * MM });
    if (fit === "cover") {
        page.pushOperators(pushGraphicsState(), rectangle(x * MM, (pageHmm - y - h) * MM, w * MM, h * MM), clip(), endPath());
        draw();
        page.pushOperators(popGraphicsState());
    } else draw();
};

// QRコードを枠へ描く。枠の中の正方形（短い辺）に、読み取りに要る周囲の余白（4マス）つきで置く。
// 背景色(fill)は枠全体。暗いマスは、横に続く分を1つの四角にまとめて黒で塗る
const drawQr = (page: PDFPage, pageHmm: number, text: string, x: number, y: number, w: number, h: number, fill?: string): void => {
    fillRect(page, pageHmm, x, y, w, h, fill);
    const m = makeQrMatrix(text), n = m.length;
    const side = Math.min(w, h), cell = side / (n + 8);
    const ox = x + (w - side) / 2 + cell * 4, oy = y + (h - side) / 2 + cell * 4;
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n;) {
            if (!m[r][c]) { c++; continue; }
            let e = c;
            while (e < n && m[r][e]) e++;
            page.drawRectangle({ x: (ox + c * cell) * MM, y: (pageHmm - oy - (r + 1) * cell) * MM, width: (e - c) * cell * MM, height: cell * MM, color: rgb(0, 0, 0) });
            c = e;
        }
    }
};

// 帳票定義とデータからPDFのバイト列を作る。head=差し込み項目、tables=表名→行の配列。
// 定義の形（表の名前・列名の重複など）とデータの名前は、描く前に検査し、誤りはまとめてエラーにする
export const renderReportPdf = async (defIn: ReportDef, headIn: Record<string, any>, tables: Record<string, Record<string, any>[]>, opt: RenderOptions = {}): Promise<Uint8Array> => {
    const def = normalizeReportDef(defIn);
    const defErrs = checkReportDef(def);
    if (defErrs.length) throw new Error(defErrs.join("\n"));
    const dataErrs = checkReportData(buildReportSchema(def), headIn, tables);
    // 税の集計がある表: 行を検査し、自動計算した値を差し込み(head)へ足す
    const taxTables = def.pages.flatMap((p) => (p.tables || []).filter((t) => t.tax && t.name));
    for (const t of taxTables) dataErrs.push(...checkTaxData(t, tables?.[t.name || ""]));
    if (dataErrs.length) throw new Error(Array.from(new Set(dataErrs)).join("\n"));
    const head: Record<string, any> = { ...headIn };
    for (const t of taxTables) Object.assign(head, calcTaxSummary(t, tables?.[t.name || ""]));
    const platform = opt.platform || process.platform;
    const exists = opt.exists || existsSync;
    const readFile = opt.readFile || ((p: string) => new Uint8Array(readFileSync(p)));
    const plan = planPages(def.pages, (t) => (tables?.[t.name || ""] || []).length);
    const doc = await PDFDocument.create();
    const imageCache = new Map<string, PDFImage>();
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
    const itemText = (it: ReportItem, pageNo: number, pages: number, head: Record<string, any>): string => {
        if (it.type === "label" || it.type === "textarea") return it.text ?? "";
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
        // 全ページ共通のページ番号（設定があれば、ページ番号の部品を1つ足して同じ描き方で描く）
        const common = commonPageNoItem(def, layout);
        const role = pageRole(plan, pi);
        // このページの表の頁計・累計を足した差し込み（税の集計がある表だけ。書類ページの表は全行が1ページ分）
        const pageHead: Record<string, any> = { ...head };
        for (const t of layout.tables || []) {
            const all = tables?.[t.name || ""] || [];
            Object.assign(pageHead, layout.kind === "list" ? calcTaxPage(t, all, pp.from, pp.to) : calcTaxPage(t, all, 0, all.length));
        }
        for (const it of common ? [...(layout.items || []), common] : layout.items || []) {
            if ((it.showOn === "first" && !role.first) || (it.showOn === "last" && !role.last)) continue; // 一覧ページで、最初・最後のページだけに出す部品
            if (it.type === "line") {
                // flip=右上から左下へ（外接枠の左下→右上）。未指定は左上→右下
                drawLine(page, ph, it.x, it.flip ? it.y + (it.h || 0) : it.y, it.x + (it.w || 0), it.flip ? it.y : it.y + (it.h || 0), it.weight || 0.2, it.color);
            } else if (it.type === "rect") {
                const wgt = it.weight || 0.2, x2 = it.x + (it.w || 0), y2 = it.y + (it.h || 0), c = it.color;
                fillRect(page, ph, it.x, it.y, it.w || 0, it.h || 0, it.fill);
                drawLine(page, ph, it.x, it.y, x2, it.y, wgt, c); drawLine(page, ph, x2, it.y, x2, y2, wgt, c);
                drawLine(page, ph, x2, y2, it.x, y2, wgt, c); drawLine(page, ph, it.x, y2, it.x, it.y, wgt, c);
            } else if (it.type === "image") {
                // 差し込み(key)があればその値、無ければ固定(src)。差し込みの値が空なら描かない
                const where = `ページ${def.pages.indexOf(layout) + 1}の画像`;
                const v = it.key ? formatValue(pageHead?.[it.key]) : it.src || "";
                if (v) drawImage(page, ph, await embedImage(doc, imageCache, opt.images || [], v, where), it.x, it.y, it.w ?? 30, it.h ?? 30, it.fit || "contain");
            } else if (it.type === "qrcode") {
                const text = fillPlain(it.text ?? "", pageHead);
                if (!text) throw new Error(`ページ${def.pages.indexOf(layout) + 1}のQRコード: 内容が空です（差し込みの値が入っていません）`);
                drawQr(page, ph, text, it.x, it.y, it.w ?? 30, it.h ?? 30, it.fill);
            } else {
                const font = await getFont(it.font || pdef.font || "gothic");
                const size = it.size || pdef.size || 10;
                const text = itemText(it, pi + 1, plan.length, pageHead);
                // 幅・高さが無い部品（ラベル等）は、文字の大きさから決める
                const w = it.w ?? (font.widthOfTextAtSize(text, size) / MM + 2);
                const h = it.h ?? (size / MM) * 1.6;
                // テキスト部品は文章ブロック（折り返し・上詰め・行間）、それ以外は枠の中の1行（lines指定で複数行）
                const opts = {
                    size, bold: it.bold, italic: it.italic, underline: it.underline, strike: it.strike, color: it.color,
                    align: it.align, overflow: it.overflow, lines: it.lines,
                };
                if (it.type === "textarea") await drawTextArea(page, ph, getFont, text, pageHead, it.x, it.y, w, h, { ...opts, font: it.font || pdef.font || "gothic" });
                else drawTextBox(page, ph, font, text, it.x, it.y, w, h, opts);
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
