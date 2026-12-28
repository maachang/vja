// AIが生成したイベントのJSが、帳票の名前（帳票・差し込み・表・列）を定義どおりに使っているかを調べる（DOM非依存の純粋関数）。
// 対象は文字列リテラルで書かれた名前だけ（変数で渡された名前は調べない）。誤りは {line, message} で返す（1始まりの行番号）。
// 【AIメモ】doc変数は「const doc = await vja.report.begin('名前')」の形から拾う。begin の名前が定義に無い時は、そのdocの中身は調べない（二重に指摘しない）。
import { buildReportSchema, tablesOf } from "./report-model";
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
    // 見出しの文字（列名・見出し）を、データの1行目として書いている（7B。2026-12-28）。見出しは帳票が描くため、明細が1行ずれる
    const headRe = /\b(\w+)\.cell\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*0\s*,\s*(["'`])(?:(?!\4).)*\4\s*,\s*(["'`])((?:(?!\5).)*)\5\s*\)/g;
    while ((m = headRe.exec(code)) !== null) {
        const def = defs.find((d) => d.name === docs.get(m![1]));
        const t = def?.pages?.flatMap((p) => tablesOf(p)).find((x) => x.name === m![3]);
        const v = m[6];
        if (t && (t.columns || []).some((c) => c.key === v || c.title === v)) out.push({ line: lineOf(code, m.index), message: `表「${t.name}」の見出し「${v}」を、データとして書いています。見出しは帳票が自動で描くので、この行を削除し、データは0行目から入れてください（行番号に +1 しない）` });
    }
    return out.sort((a, b) => a.line - b.line);
};

// 見出しの文字を0行目に書き、データを i + 1 行目から入れているコードを、見出しを消して i 行目からに直す（2026-12-28）。
// その表への書き込みが「見出し」か「変数 + 1」だけの時に限る（それ以外は findReportCodeIssues の指摘に任せる）
export const fixReportHeaderRows = (code: string, defs: ReportDef[]): string => {
    const docs = new Map([...code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)].map((m) => [m[1], m[3]]));
    let out = code;
    for (const [doc, rep] of docs) for (const t of defs.find((d) => d.name === rep)?.pages?.flatMap((p) => tablesOf(p)) || []) {
        const names = (t.columns || []).flatMap((c) => [c.key, c.title]).filter(Boolean);
        const lines = out.split("\n").map((l) => {
            const m = l.match(/^\s*(\w+)\.cell\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*([^,]+?)\s*,/);
            if (!m || m[1] !== doc || m[3] !== t.name) return { l, kind: new RegExp("\\b" + doc + "\\.(?:cell|row)\\s*\\(\\s*[\"'`]").test(l) && l.includes(t.name) ? "other" : "" };
            const v = l.match(/,\s*(["'`])((?:(?!\1).)*)\1\s*\)\s*;?\s*$/);
            return { l, kind: m[4] === "0" && v && names.includes(v[2]) ? "head" : /^\w+\s*\+\s*1$/.test(m[4]) ? "data" : "other" };
        });
        if (!lines.some((x) => x.kind === "head") || !lines.some((x) => x.kind === "data") || lines.some((x) => x.kind === "other")) continue;
        out = lines.filter((x) => x.kind !== "head").map((x) => (x.kind === "data" ? x.l.replace(/(,\s*\w+)\s*\+\s*1(?=\s*,)/, "$1") : x.l)).join("\n");
    }
    return out;
};

// 帳票の差し込みへ、根拠の無い文字を入れている行（doc.field('作成者', 'ユーザー名')）を取り除く。7Bは、依頼に無い差し込みを
// 作り物の値で埋めることがあり、そのまま印刷される（2026-12-28）。空欄のほうがよい。
// source=根拠（依頼文・YAML・追加指示）。その差し込みの名前か、値の文字が根拠にあれば残す。YAMLの <ユーザー名> は、AIが
// 値の代わりに書いた仮の文字なので、その行ごと根拠に数えない。対象は、値が文字だけの1行の文に限る
export const removeInventedReportFields = (code: string, source: string): string => {
    const known = source.split("\n").filter((l) => !/<[^<>\n]+>/.test(l)).join("\n");
    const docs = [...code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)].map((m) => m[1]);
    return code.split("\n").filter((line) => {
        const m = line.match(/^\s*(\w+)\.field\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*(["'`])((?:(?!\4).)+)\4\s*\)\s*;?\s*(?:\/\/.*)?$/);
        return !m || !docs.includes(m[1]) || m[5].includes("${") || known.includes(m[3]) || known.includes(m[5]);
    }).join("\n");
};
