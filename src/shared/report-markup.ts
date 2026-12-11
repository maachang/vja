// src/shared/report-markup.ts
// 帳票のテキスト部品（type:"textarea"）の本文の記法を解析する（DOMにもpdf-libにも依存しない純粋な関数）。
// PDF描画（bun/report-pdf.ts）・デザイナーの表示とプレビュー（bridge.ts経由でwindow.parseReportMarkup）・
// 定義の検査（report-model.ts）が、同じこの解析を使う。
//
// 【記法】（Markdownの基本＋定番のBBCode形式。人はデザイナーのポップアップの装飾ボタンで入れるので、覚えなくてよい）
//   行頭: `# `/`## `/`### ` = 見出し1〜3、`- ` = 箇条書き、`1. ` = 番号付き（番号はそのまま表示）。それ以外は段落。空行は空の1行。
//   行内: `**太字**` `*斜体*` `~~取り消し線~~`（同じ記号でオン・オフ）、`[u]下線[/u]`、`[color=#FF0000]色[/color]`、
//         `[font=gothic|mincho|mono]…[/font]`、`[size=14]…[/size]`、`{{差し込み名}}`（実行時のデータに置き換わる）。
//   `\` の次が記法の記号か数字のとき、その1文字を文字そのものとして扱う（`\*` `\[` `\{` `\#` `\-`）。それ以外（`\n`等）は`\`も文字として残す。
//
// 【AIメモ】
// - 閉じ忘れは、その行の終わりまで効く（エラーにしない）。値が不正なタグ（色が#RRGGBBでない・フォントが3種以外・サイズが1〜200でない）は、
//   文字のまま表示し、errorsに入れる（checkReportDefが描画前に弾く）。対応する開きの無い閉じタグも errors。
// - 見出しの大きさ・太字、箇条書きの字下げは、描画側（PDF・デザイナー）が blocks の kind/level から決める。解析は文字と見た目の指定だけ。
// - 差し込みの書式（桁区切り等）は持たない（{{名前}}はデータをそのまま文字にする）。
export type MarkupFont = "gothic" | "mincho" | "mono";

export interface MarkupStyle {
    bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
    color?: string; font?: MarkupFont; size?: number;
}
export interface MarkupRun { text?: string; field?: string; style: MarkupStyle }
export interface MarkupBlock {
    kind: "p" | "h" | "li";
    level?: 1 | 2 | 3;   // 見出しの段（kind=h）
    marker?: string;     // 箇条書きの印（kind=li。"・" または "1." など）
    runs: MarkupRun[];
}

// 見出しの文字サイズの倍率・行間（行の中で一番大きい文字サイズの倍率。ワープロの1.4倍に近い値）・箇条書きの字下げ(mm)。
// PDF描画とデザイナーの表示で共通に使う（デザイナーには window.REPORT_MARKUP として渡す）
export const HEADING_SCALE: Record<number, number> = { 1: 1.6, 2: 1.3, 3: 1.15 };
export const TEXTAREA_LINE_HEIGHT = 1.4;
export const BULLET_INDENT_MM = 5;

const FONTS = ["gothic", "mincho", "mono"];
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// `\`の直後がこの文字のときだけエスケープ（次の1文字を文字そのものにする）。`\n`のように英字などが続くときは、`\`も文字として残す
const ESCAPABLE = /[\\*~\[\]{}#\-0-9]/;
const TAG_RE = /^\[(\/?)(u|color|font|size)(?:=([^\]]*))?\]/;

const parseInline = (s: string, errors: string[]): MarkupRun[] => {
    const runs: MarkupRun[] = [];
    let bold = false, italic = false, strike = false, u = 0;
    const colors: string[] = [], fonts: MarkupFont[] = [], sizes: number[] = [];
    let buf = "";
    const style = (): MarkupStyle => {
        const st: MarkupStyle = {};
        if (bold) st.bold = true;
        if (italic) st.italic = true;
        if (u > 0) st.underline = true;
        if (strike) st.strike = true;
        if (colors.length) st.color = colors[colors.length - 1];
        if (fonts.length) st.font = fonts[fonts.length - 1];
        if (sizes.length) st.size = sizes[sizes.length - 1];
        return st;
    };
    const same = (a: MarkupStyle, b: MarkupStyle) => JSON.stringify(a) === JSON.stringify(b);
    const flush = () => {
        if (!buf) return;
        const st = style(), last = runs[runs.length - 1];
        if (last && last.text !== undefined && same(last.style, st)) last.text += buf;
        else runs.push({ text: buf, style: st });
        buf = "";
    };
    for (let i = 0; i < s.length;) {
        const ch = s[i];
        // `\`の次が記法の記号（と数字）のときだけエスケープ。それ以外（`\n`等）は`\`を文字として残す（2026-12-11）
        if (ch === "\\" && i + 1 < s.length && ESCAPABLE.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
        if (ch === "{" && s[i + 1] === "{") {
            const end = s.indexOf("}}", i + 2);
            const name = end > 0 ? s.slice(i + 2, end).trim() : "";
            if (end > 0 && name) { flush(); runs.push({ field: name, style: style() }); i = end + 2; continue; }
        }
        if (ch === "*" && s[i + 1] === "*") { flush(); bold = !bold; i += 2; continue; }
        if (ch === "~" && s[i + 1] === "~") { flush(); strike = !strike; i += 2; continue; }
        if (ch === "*") { flush(); italic = !italic; i++; continue; }
        if (ch === "[") {
            const m = TAG_RE.exec(s.slice(i));
            if (m) {
                const close = m[1] === "/", name = m[2], val = m[3];
                const lit = (msg: string) => { errors.push(msg); buf += m[0]; i += m[0].length; };
                if (close) {
                    flush();
                    const ok = name === "u" ? u > 0 : name === "color" ? colors.length > 0 : name === "font" ? fonts.length > 0 : sizes.length > 0;
                    if (!ok) { errors.push(`[/${name}] に対応する開きタグがありません`); i += m[0].length; continue; }
                    if (name === "u") u--; else if (name === "color") colors.pop(); else if (name === "font") fonts.pop(); else sizes.pop();
                    i += m[0].length; continue;
                }
                if (name === "u") { flush(); u++; i += m[0].length; continue; }
                if (name === "color") {
                    if (!COLOR_RE.test(val || "")) { lit(`[color=${val ?? ""}] の色が不正です（#RRGGBB の形式）`); continue; }
                    flush(); colors.push(val!); i += m[0].length; continue;
                }
                if (name === "font") {
                    if (!FONTS.includes(val || "")) { lit(`[font=${val ?? ""}] のフォントが不正です（${FONTS.join("/")}）`); continue; }
                    flush(); fonts.push(val as MarkupFont); i += m[0].length; continue;
                }
                const n = Number(val);
                if (!(val && Number.isFinite(n) && n >= 1 && n <= 200)) { lit(`[size=${val ?? ""}] のサイズが不正です（1〜200）`); continue; }
                flush(); sizes.push(n); i += m[0].length; continue;
            }
        }
        buf += ch; i++;
    }
    flush();
    return runs;
};

// 本文を、行ごとのブロックに解析する。errors=不正なタグ・対応しない閉じタグ（重複なし）
export const parseMarkup = (text: string): { blocks: MarkupBlock[]; errors: string[] } => {
    const errors: string[] = [];
    const blocks: MarkupBlock[] = [];
    for (const line of String(text ?? "").split(/\r?\n/)) {
        let m: RegExpExecArray | null;
        if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) blocks.push({ kind: "h", level: m[1].length as 1 | 2 | 3, runs: parseInline(m[2], errors) });
        else if ((m = /^-\s+(.*)$/.exec(line))) blocks.push({ kind: "li", marker: "・", runs: parseInline(m[1], errors) });
        else if ((m = /^(\d+)\.\s+(.*)$/.exec(line))) blocks.push({ kind: "li", marker: m[1] + ".", runs: parseInline(m[2], errors) });
        else blocks.push({ kind: "p", runs: parseInline(line, errors) });
    }
    return { blocks, errors: Array.from(new Set(errors)) };
};

// 本文の中の差し込み名（重複なし、出てくる順）
export const markupFields = (text: string): string[] => {
    const out: string[] = [];
    for (const b of parseMarkup(text).blocks) for (const r of b.runs) if (r.field && !out.includes(r.field)) out.push(r.field);
    return out;
};
