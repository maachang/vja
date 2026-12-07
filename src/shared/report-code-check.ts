// AIが生成したイベントのJSが、帳票の名前（帳票・差し込み・表・列）を定義どおりに使っているかを調べる（DOM非依存の純粋関数）。
// 対象は文字列リテラルで書かれた名前だけ（変数で渡された名前は調べない）。誤りは {line, message} で返す（1始まりの行番号）。
// 【AIメモ】doc変数は「const doc = await vja.report.begin('名前')」の形から拾う。begin の名前が定義に無い時は、そのdocの中身は調べない（二重に指摘しない）。
import { buildReportSchema } from "./report-model";
import type { ReportDef } from "./report-model";

export type ReportCodeIssue = { line: number; message: string };

const lineOf = (code: string, idx: number) => code.slice(0, idx).split("\n").length;

// defs=このイベントで使う（利用帳票がON）の帳票
export const findReportCodeIssues = (code: string, defs: ReportDef[]): ReportCodeIssue[] => {
    const out: ReportCodeIssue[] = [];
    const schemas = new Map(defs.map((d) => [d.name, buildReportSchema(d)]));
    const docs = new Map<string, string>(); // doc変数名 → 帳票名
    let m: RegExpExecArray | null;
    const beginRe = /(?:(\w+)\s*=\s*await\s+)?\bvja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g;
    while ((m = beginRe.exec(code)) !== null) {
        const name = m[3];
        if (!schemas.has(name)) {
            out.push({ line: lineOf(code, m.index), message: `vja.report.begin('${name}') の帳票「${name}」は、このイベントの利用帳票にありません（使える帳票: ${defs.map((d) => d.name).join(", ") || "なし"}）` });
            continue;
        }
        if (m[1]) docs.set(m[1], name);
    }
    const fieldRe = /\b(\w+)\.field\s*\(\s*(["'`])((?:(?!\2).)*)\2/g;
    while ((m = fieldRe.exec(code)) !== null) {
        const rep = docs.get(m[1]);
        if (!rep) continue;
        const sc = schemas.get(rep)!;
        const f = m[3];
        if ((sc.computed || []).includes(f)) out.push({ line: lineOf(code, m.index), message: `${m[1]}.field('${f}') の差し込み「${f}」は税の集計で自動計算されるため、渡せません` });
        else if (!sc.fields.includes(f)) out.push({ line: lineOf(code, m.index), message: `${m[1]}.field('${f}') の差し込み「${f}」は帳票「${rep}」にありません（ある名前: ${sc.fields.join(", ") || "なし"}）` });
    }
    const cellRe = /\b(\w+)\.cell\s*\(\s*(["'`])((?:(?!\2).)*)\2(?:\s*,\s*[^,()]+,\s*(["'`])((?:(?!\4).)*)\4)?/g;
    while ((m = cellRe.exec(code)) !== null) {
        const rep = docs.get(m[1]);
        if (!rep) continue;
        const sc = schemas.get(rep)!;
        const t = sc.tables.find((x) => x.name === m![3]);
        const line = lineOf(code, m.index);
        if (!t) { out.push({ line, message: `${m[1]}.cell('${m[3]}', …) の表「${m[3]}」は帳票「${rep}」にありません（ある表: ${sc.tables.map((x) => x.name).join(", ") || "なし"}）` }); continue; }
        const c = m[5];
        if (c !== undefined && !t.columns.includes(c)) out.push({ line, message: `${m[1]}.cell('${m[3]}', …, '${c}') の列「${c}」は表「${t.name}」にありません（ある列: ${t.columns.join(", ")}）` });
    }
    return out.sort((a, b) => a.line - b.line);
};
