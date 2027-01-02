// AIが生成したイベントのJSが、帳票の名前（帳票・差し込み・表・列）を定義どおりに使っているかを調べる（DOM非依存の純粋関数）。
// 対象は文字列リテラルで書かれた名前だけ（変数で渡された名前は調べない）。誤りは {line, message} で返す（1始まりの行番号）。
// 【AIメモ】doc変数は「const doc = await vja.report.begin('名前')」の形から拾う。begin の名前が定義に無い時は、そのdocの中身は調べない（二重に指摘しない）。
import { buildReportSchema, tablesOf } from "./report-model";
import { blank as blankCode, boundaryConditions, closeOf, unionParts } from "./event-code-fix";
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
    for (const [doc, rep] of docs) for (const t of defs.find((d) => d.name === rep)?.pages?.flatMap((p) => tablesOf(p)) || []) {
        const cells = cellsOf(code, doc, t.name);
        if (cells.length === 0) continue;
        // 税区分が2つ以上の表は、どの行にも税区分が要る（無いとPDFを作る時にエラーになる）。1つの表は、逆に渡すとエラーになる
        const names = (t.tax?.classes || []).map((c) => c.name);
        const tax = cells.find((c) => c.col === "tax");
        const writesRow = new RegExp("\\b" + doc + "\\.row\\s*\\(").test(code);
        if (names.length >= 2 && !tax && !writesRow) out.push({ line: cells[cells.length - 1].line, message: `表「${t.name}」の税区分を渡していません（無いとPDFを作れません）。行ごとに ${doc}.cell("${t.name}", 行番号, "tax", 税区分名) を足してください。税区分名は ${names.join(" / ")} のどれかで、テーブルに税区分の列があればその値を渡します` });
        if (names.length === 1 && tax && !(t.columns || []).some((c) => c.key === "tax")) out.push({ line: tax.line, message: `表「${t.name}」は税区分が1つなので、"tax" は渡せません。この行を削除してください` });
    }
    return out.sort((a, b) => a.line - b.line);
};

// 明細へ書いている cell の一覧（列名・行番号・値が文字のままの時はその文字）
const cellsOf = (code: string, doc: string, table: string): { line: number; row: string; col: string; text?: string }[] =>
    [...code.matchAll(/\b(\w+)\.cell\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*([^,]+?)\s*,\s*(["'`])((?:(?!\5).)*)\5\s*,\s*(?:(["'`])((?:(?!\7).)*)\7\s*\))?/g)]
        .filter((m) => m[1] === doc && m[3] === table).map((m) => ({ line: lineOf(code, m.index!), row: m[4], col: m[6], text: m[8] }));

// 明細に、取得した行ではなく作り物の文字だけを入れているもの（doc.cell("明細", 0, "商品名", "分類Aの商品")）を検出する（2026-12-28）。
// source=根拠（依頼文・YAML）。文字がすべて根拠にある時（固定の1行を頼まれた）は対象外
export const findInventedReportRows = (code: string, source: string): ReportCodeIssue[] => {
    for (const m of code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)) {
        for (const table of new Set([...code.matchAll(new RegExp("\\b" + m[1] + "\\.cell\\s*\\(\\s*[\"'`]([^\"'`]*)", "g"))].map((x) => x[1]))) {
            const cells = cellsOf(code, m[1], table);
            const bad = cells.find((c) => c.text && !source.includes(c.text));
            if (bad && cells.every((c) => /^\d+$/.test(c.row) && c.text !== undefined)) return [{ line: bad.line, message: `表「${table}」に「${bad.text}」という作り物の行を入れています。テーブルか一覧から取得した行を、繰り返しで1行ずつ入れてください（削除や更新をする時は、その前に取得しておく）` }];
        }
    }
    return [];
};

// 依頼文の絞り込みの条件（「山田商店の注文」「分類がAの商品」「〜だけ」）が、コードに一つも無いものを検出する（2026-12-29）。
// 7Bが手順を「全件を取得する」にすると、他社の注文まで載った請求書が、エラーも無くできる。
// 対象は、SELECTにWHEREが無く、JSでも行を選んでいないコード。条件とみなすのは、次のどれか
//  ① 〜だけ／のみ／以外／を除いて／と同じ（帳票・PDF・印刷と、「1つだけ」等の個数に付くものは除く） ② 列の日本語名＋「がAの」「が3以上」
//  ③ 差し込みに入れる文字＋「の」（請求先に入れた「山田商店」と「山田商店の注文」）
//  ④ 「AとBの注文」「AとBを載せた」（A・Bが列や項目の名前の時は除く。「数量と単価の積」「名前と金額を載せた」）
//  ⑤ 「山田商店の注文が1件も無い時は」（「対象の注文」「今日の注文」「一覧の行」等、値とは限らない言葉は除く）
// 条件があっても、「〜を除いて」「〜以外」で除くはずの値を、取得する値に入れているもの（IN ('標準10%', '軽減8%')）も指摘する
export const findMissingFilter = (code: string, request: string, columnLabels: string[], reportNames: string[], fieldNames: string[] = []): ReportCodeIssue[] => {
    const select = code.search(/\bSELECT\b/i);
    if (select < 0 || !/\bvja\.report\.begin\b/.test(code)) return [];
    // 更新・削除のSQLにだけあるWHEREは、明細の絞り込みではない
    const reads = code.replace(/(["'`])\s*(?:DELETE|UPDATE)\b(?:(?!\1)[\s\S])*\1/gi, "");
    const excluded = request.match(/([^\s、。「」]+?)」?(?:の[^\s、。「」]{1,6})?(?:を除|以外)/)?.[1];
    if (excluded && excluded.length >= 2 && /\bWHERE\b/i.test(reads) && !/!=|<>|\bNOT\b/i.test(reads)) {
        // 明細・差し込みへ書く文字と、JSの比較の文字は、取得の条件ではない
        const conds = reads.replace(/^.*\.(?:cell|field)\s*\(.*$/gm, "").replace(/===?\s*(["'`])(?:(?!\1).)*\1/g, "");
        const bad = [...conds.matchAll(/(["'`])((?:(?!\1)[^\n])+)\1/g)].find((m) => m[2] === excluded || (/^[^\x00-\x7f]{2}/.test(m[2]) && m[2].slice(0, 2) === excluded.slice(0, 2)));
        if (bad) return [{ line: lineOf(code, select), message: `依頼文では「${excluded}」を除きますが、取得する条件に「${bad[2]}」が入っています。SELECT の WHERE を 列 != ? にして、「${bad[2]}」の行を取得しないようにしてください` }];
    }
    if (/\bWHERE\b/i.test(reads) || /\.filter\s*\(/.test(code) || /\bif\s*\(\s*!?\w+\.(?!length\b|ok\b)\w+\s*(?:[!=]==?|[<>])/.test(code)) return [];
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const notRow = new RegExp("(?:PDF|印刷|出力|[0-9０-９一二三]+(?:つ|枚|部|回|件|通|ページ)|" + reportNames.map(esc).join("|") + ")$");
    const only = [...request.matchAll(/([^\s、。]+?)(?:だけ|のみ|以外|を除|と同じ)/g)].find((m) => !notRow.test(m[1]));
    const label = columnLabels.filter(Boolean).map((l) => request.match(new RegExp(esc(l) + "が[^\\s、。]+?(?:の|以上|以下|未満|より)"))).find(Boolean);
    // 差し込みの値は、コードと依頼文（「請求先も山田商店にする」）の両方から拾う。コードが差し込みを入れ忘れた時も、作り直しの1回で両方直せるように
    const values = [...code.matchAll(/\.field\s*\(\s*(["'`])[^"'`]*\1\s*,\s*(["'`])([^"'`]+)\2\s*\)/g)].map((m) => m[3])
        .concat(fieldNames.flatMap((f) => [...request.matchAll(new RegExp(esc(f) + "」?(?:に|は|も|を)+「?([^\\s、。「」]+?)(?:」|に|と|を|で|、|。|$)", "g"))].map((m) => m[1])));
    const literal = values.map((v) => request.match(new RegExp(esc(v) + "」?の[^\\s、。をでにがは]{1,8}"))).find(Boolean);
    const names = [...columnLabels, ...fieldNames, ...reportNames].filter(Boolean);
    const notValue = (s: string) => /(?:名|名前|額|日|数|価|番号|欄|列|計|区分|税|率|順|一覧|テーブル)$/.test(s) || names.some((n) => n.includes(s) || s.includes(n));
    // 「注文ごとに1つのPDF」の「ごと」は、「注文ご」と「に1つ」ではない（2027-01-01。正しいコードに、ありえない条件を足させていた）
    // Aは区切りから「と」まで。「商品一覧表にみかんとぶどうを印刷」は、最初の助詞の後を取る（「はがき」「のり」は切らない）
    const pair = pairsOf(request).find((x) => !notValue(x.a) && !notValue(x.b));
    if (pair && !only && !label) return [{ line: lineOf(code, select), message: `依頼文の「${pair.a}と${pair.b}${pair.tail}」の条件がSQLに無く、全件を取得しています。SELECT に WHERE 列 IN (?, ?) を足し、値に「${pair.a}」と「${pair.b}」を渡して、その行だけを取得してください` }];
    const none = [...request.matchAll(/(?<=^|[、。\s])「?([^\s、。「」の]{2,})」?の[^\s、。「」のをに]{1,6}(?=が(?:[1１一]件も|(?:[1１一]|ひと)つも)?(?:無|な[いけ]))/g)]
        .find((m) => !notValue(m[1]) && !/^(?:対象|該当|条件|指定|選択|登録|今日|本日|昨日|今月|先月|今年|全|すべて|画面|入力|注文|商品|顧客|取引|売上|在庫|データ|帳票|表)/.test(m[1]));
    const found = (only || label || literal || none)?.[0];
    return found ? [{ line: lineOf(code, select), message: `依頼文にある絞り込みの条件（「${found}」）がSQLに無く、全件を取得しています。SELECT に WHERE を足して、条件に合う行だけを取得してください` }] : [];
};

// 明細の全行に同じ税区分の文字を入れているコード（doc.cell("明細", i, "tax", "標準10%")）を、行の税区分の列を渡す形に直す（2026-12-29）。
// 軽減税率の行も標準税率で計算され、税額が変わるため。税区分が2つ以上の表で、税区分の列を持つ利用テーブルが1つだけ、
// 取得がその列を含み、行の変数が1つに決まる時に限る。依頼文にその税区分名がある時（固定を頼まれた）は変えない
export const fixFixedTaxClass = (code: string, defs: ReportDef[], tables: { name: string; columns?: { name: string; labelJa?: string }[] }[], request: string): string => {
    const used = tables.filter((t) => new RegExp("\\bFROM\\s+[\"'`]?" + t.name + "\\b", "i").test(code));
    const taxCols = used.flatMap((t) => (t.columns || []).filter((c) => /税区分|税率/.test(c.labelJa || "") || /tax/i.test(c.name)).map((c) => ({ t, c })));
    if (taxCols.length !== 1) return code;
    const { t: src, c: col } = taxCols[0];
    if (!new RegExp("SELECT\\s+(?:\\*|[^;\"'`]*\\b" + col.name + "\\b)", "i").test(code)) return code;
    let out = code;
    for (const m of code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)) {
        for (const table of defs.find((d) => d.name === m[3])?.pages?.flatMap((p) => tablesOf(p)) || []) {
            const cells = cellsOf(code, m[1], table.name), tax = cells.filter((c) => c.col === "tax"), names = (table.tax?.classes || []).map((c) => c.name);
            if (names.length < 2 || tax.length !== 1 || !names.includes(tax[0].text || "") || request.includes(tax[0].text!)) continue;
            const rowVars = new Set([...code.matchAll(new RegExp("\\b" + m[1] + "\\.cell\\s*\\([^\\n]*?,\\s*(\\w+)\\.(\\w+)\\b", "g"))].filter((x) => (src.columns || []).some((c) => c.name === x[2])).map((x) => x[1]));
            if (rowVars.size !== 1) continue;
            const lines = out.split("\n");
            lines[tax[0].line - 1] = lines[tax[0].line - 1].replace(/(["'`]tax["'`]\s*,\s*)(["'`])(?:(?!\2).)*\2(?=\s*\))/, `$1${[...rowVars][0]}.${col.name}`);
            out = lines.join("\n");
        }
    }
    return out;
};

// 金額（amount）の書き忘れを足す（2026-12-29）。7Bは指摘して作り直しても足さないことがあり、金額が空の請求書ができるため。
// 依頼文の「金額は〜」の節が、表の2つの列の掛け算だけで（数量×単価、数量と単価の積）、両方の列を同じ行番号・同じ字下げで
// 「変数.列」から書いている時に限る（割引・税・定数を含む式は、findMissingReportColumns の指摘に任せる）
export const addMissingAmountCell = (code: string, defs: ReportDef[], request: string): string => {
    const calc = request.match(/金額[^、。\n]*/g)?.find((c) => /[×＊*]|掛け|かけ[るた]|(?<!見)積/.test(c));
    if (!calc || /[0-9０-９+＋－\-÷/割引税]/.test(calc)) return code;
    let out = code;
    for (const m of code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)) {
        for (const t of defs.find((d) => d.name === m[3])?.pages?.flatMap((p) => tablesOf(p)) || []) {
            const factors = (t.columns || []).filter((c) => c.key !== "amount" && calc.includes(c.key)).map((c) => c.key);
            if (factors.length !== 2 || !(t.columns || []).some((c) => c.key === "amount") || cellsOf(out, m[1], t.name).some((c) => c.col === "amount") || new RegExp("\\b" + m[1] + "\\.row\\s*\\(").test(out)) continue;
            const lines = out.split("\n");
            const found = lines.flatMap((l, i) => {
                const x = l.match(/^(\s*)(\w+)\.cell\(\s*(["'`])([^"'`]*)\3\s*,\s*([^,]+?)\s*,\s*(["'`])([^"'`]*)\6\s*,\s*([\w$]+(?:\[\w+\])?\.[\w$]+)\s*\)\s*;?\s*(?:\/\/.*)?$/);
                return x && x[2] === m[1] && x[4] === t.name && factors.includes(x[7]) ? [{ i, indent: x[1], row: x[5], value: x[8] }] : [];
            });
            if (found.length !== 2 || found[0].row !== found[1].row || found[0].indent !== found[1].indent || found[0].value === found[1].value) continue;
            lines.splice(found[1].i + 1, 0, `${found[0].indent}${m[1]}.cell("${t.name}", ${found[0].row}, "amount", ${found[0].value} * ${found[1].value});`);
            out = lines.join("\n");
        }
    }
    return out;
};

// 差し込みと表の列の取り違えを直す（2026-12-28）。
//  ① doc.cell("明細", 0, "件数", x): 「件数」が列に無く、差し込みにある → doc.field("件数", x)。これで0行目が空いた時は、i + 1 行目からの書き込みを i 行目からに直す
//  ② doc.field("取引先", x): 差し込みに無い名前が1つだけで、まだ入れていない差し込みのうち、依頼に出てくるものも1つだけ → その名前にする
//  ③ doc.field("客先", x): 帳票に「客先」が無く、相手先の差し込みが1つだけ（請求先）で、まだ入れていない → その名前にする（2026-12-31）。
//     APIの説明の使用例の「客先」を7Bが写し、必ずエラーで止まるため。ほかの名前は、写しとは言えないので②だけ
const PARTY_FIELD = /^(?:請求先|宛先|宛名|納品先|客先|取引先|得意先|顧客|お客様|会社)名?$/;
// 帳票名の代わりに書かれた日本語の呼び名を、帳票名に直す（2027-01-02。begin('請求書') → begin('invoice')）。画面で付けられる帳票名は
// 英数字だけで、日本語の呼び名は「説明」にあるため、7Bが呼び名の方を書くことがある。使う帳票（利用帳票がON）のうち、説明にその語があるものが
// ちょうど1つで、使わない帳票の名前・説明にはその語が無い時だけ直す。
// 説明の最初の文がその語だけの帳票（✨のAI作成は「請求書。…」と入れる）があれば、それを優先する（別の帳票を頼んでいるのかもしれない時は、検査の指摘に任せる）
export const fixReportNames = (code: string, all: ReportDef[], used: string[]): string =>
    code.replace(/(\bvja\.report\.(?:begin|pdf)\s*\(\s*)(["'`])((?:(?!\2).)*)\2/g, (src, head, q, name) => {
        if (!name.trim() || all.some((d) => d.name === name)) return src;
        const exact = all.filter((d) => (d.description || "").split("。")[0].trim() === name);
        const hit = exact.length > 0 ? exact : all.filter((d) => d.name.includes(name) || (d.description || "").includes(name));
        return hit.length === 1 && used.includes(hit[0].name) ? head + q + hit[0].name + q : src;
    });

export const fixReportFieldNames = (code: string, defs: ReportDef[], request: string): string => {
    let out = code;
    for (const b of code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)) {
        const doc = b[1], def = defs.find((d) => d.name === b[3]);
        if (!def) continue;
        const sc = buildReportSchema(def);
        const moved = new Set<string>();
        out = out.replace(new RegExp("\\b" + doc + "\\.cell\\s*\\(\\s*([\"'`])([^\"'`]*)\\1\\s*,\\s*\\d+\\s*,\\s*([\"'`])([^\"'`]*)\\3\\s*,", "g"), (all, _q, t, _r, col) => {
            const table = sc.tables.find((x) => x.name === t);
            if (!table || table.columns.includes(col) || !sc.fields.includes(col)) return all;
            moved.add(t);
            return `${doc}.field("${col}",`;
        });
        for (const t of moved) {
            const cells = cellsOf(out, doc, t);
            if (cells.length > 0 && cells.every((c) => /^\w+\s*\+\s*1$/.test(c.row))) out = out.replace(new RegExp("(\\b" + doc + "\\.cell\\s*\\(\\s*([\"'`])" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\2\\s*,\\s*\\w+)\\s*\\+\\s*1(?=\\s*,)", "g"), "$1");
        }
        const used = [...out.matchAll(new RegExp("\\b" + doc + "\\.field\\s*\\(\\s*([\"'`])([^\"'`]*)\\1", "g"))].map((m) => m[2]);
        const wrong = [...new Set(used.filter((f) => !sc.fields.includes(f) && !(sc.computed || []).includes(f)))];
        const rest = sc.fields.filter((f) => !used.includes(f) && request.includes(f));
        const party = sc.fields.filter((f) => PARTY_FIELD.test(f)), to = rest.length === 1 ? rest[0] : wrong[0] === "客先" && party.length === 1 && !used.includes(party[0]) ? party[0] : "";
        if (wrong.length === 1 && to) out = out.replace(new RegExp("(\\b" + doc + "\\.field\\s*\\(\\s*)([\"'`])" + wrong[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\2", "g"), `$1"${to}"`);
    }
    return out;
};

// 見出しの文字を0行目に書き、データを i + 1 行目から入れているコードを、見出しを消して i 行目からに直す（2026-12-28）。
// その表への書き込みが「見出し」か「変数 + 1」だけの時に限る（それ以外は findReportCodeIssues の指摘に任せる）。
// 0行目に空の文字を書いている時（明細の先頭に空の行が入る）も同じ（2026-12-29）。依頼文が空の行を頼んでいる時は変えない
export const fixReportHeaderRows = (code: string, defs: ReportDef[], request = ""): string => {
    const blankAsked = /空行|空の行|空白の?行|行(?:目)?を?(?:空け|あけ|空に)/.test(request);
    const docs = new Map([...code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)].map((m) => [m[1], m[3]]));
    let out = code;
    for (const [doc, rep] of docs) for (const t of defs.find((d) => d.name === rep)?.pages?.flatMap((p) => tablesOf(p)) || []) {
        const names = (t.columns || []).flatMap((c) => [c.key, c.title]).filter(Boolean);
        const lines = out.split("\n").map((l) => {
            const m = l.match(/^\s*(\w+)\.cell\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*([^,]+?)\s*,/);
            if (!m || m[1] !== doc || m[3] !== t.name) return { l, kind: new RegExp("\\b" + doc + "\\.(?:cell|row)\\s*\\(\\s*[\"'`]").test(l) && l.includes(t.name) ? "other" : "" };
            const v = l.match(/,\s*(["'`])((?:(?!\1).)*)\1\s*\)\s*;?\s*$/);
            return { l, kind: m[4] === "0" && v && (names.includes(v[2]) || (v[2] === "" && !blankAsked)) ? "head" : /^\w+\s*\+\s*1$/.test(m[4]) ? "data" : "other" };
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
// request=依頼文。あれば、実在しない値（vja.app.user.name のような、呼び出しでない vja.*）も、依頼文に無い差し込みの時は取り除く
export const removeInventedReportFields = (code: string, source: string, request = ""): string => {
    const known = source.split("\n").filter((l) => !/<[^<>\n]+>/.test(l)).join("\n");
    const docs = [...code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)].map((m) => m[1]);
    return code.split("\n").filter((line) => {
        const v = line.match(/^\s*(\w+)\.field\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*vja\.(?!const\b)[\w.]+\s*\)\s*;?\s*(?:\/\/.*)?$/);
        if (v && docs.includes(v[1]) && request && !request.includes(v[3])) return false;
        const m = line.match(/^\s*(\w+)\.field\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,\s*(["'`])((?:(?!\4).)+)\4\s*\)\s*;?\s*(?:\/\/.*)?$/);
        return !m || !docs.includes(m[1]) || m[5].includes("${") || known.includes(m[3]) || known.includes(m[5]);
    }).join("\n");
};

// 「会社別に」「取引先別の請求書」「会社別請求書」の「別」。「会社別一覧表」「商品別売上報告書」は、1つの表を指すので数えない。「1件ずつ別のPDF」「お茶だけ別のPDF」「特別に」「種別の」等は、分ける単位ではない（2027-01-01）
const BY_UNIT = "(?<=[^\\s、。「」のをにがはで])(?<!ずつ|つき|だけ|のみ|特|個|区|性|種|差|送)別(?=[にので]|(?:請求|見積|納品|領収|注文|発注|送付)(?:書|状)(?!の?(?:一覧|リスト|表|集計|合計|件数)))";
// 「1件の注文に1枚」「1つの取引先につき1つのPDF」の、1つのPDFにする単位（注文・取引先）。「1件の注文に1つの明細」は数えない（2027-01-01）
const ONE_EACH = "[1１一](?:件|行|つ|社|人|名)の([^\\s、。「」のをにがはで]{1,6}?)(?:につき|に対して|に)、?[^、。「」]{0,8}?[1１一](?:枚|通|部|つの?(?:PDF|ファイル|帳票|[^\\s、。のにごを]{1,8}書))";
// 「ごと」「別」があっても、PDFは1つの依頼（「1枚の請求書にまとめ」「取引先ごとの小計」「会社別に並べて」「分けないで」）
const GATHER = /(?<!につき|ずつ|に|に対して)[1１一]枚の[^、。]*(?:まとめ|並べ|載せ)|(?<!につき)[1１一]枚に(?:まとめ|並べ|載せ)|(?<!につき|ずつ|に|に対して)[1１一]つの(?:PDF|ファイル|帳票|[^\s、。のにごを]{1,8}書)|(?<!ずつ|に)[1１一]つに(?:まとめ|並べ|載せ)|(?:ごと|毎|別)[にの]?、?(?:並|ソート|整列|小計|合計|集計|件数|改ページ|まとめて(?:並|[1１一]枚))|分け(?:ない|ず|なく)/;
// PDFを分けて作る依頼か（「取引先ごとに請求書を作る」「注文1件につき1枚」）。「1件ずつ調べて」のように、見ていくだけのものは数えない
export const asksSeparatePdfs = (request: string): boolean =>
    (new RegExp(`${BY_UNIT}|${ONE_EACH}`).test(request) && !GATHER.test(request)) || /(?<!りん|いち)ごと|毎[にの]|別々|それぞれ|(?:件|行|枚|社|人|名)ずつ(?![^、。]{0,6}(?:調べ|見|確認|チェック|判定))|[1１一](?:件|行|社|人|名)(?:につき|に[1１一]枚)|各(?:社|取引先|得意先|顧客|会社|注文|商品|行)[^、。]*(?:PDF|[1１一]枚)|複数の?(?:PDF|ファイル)/.test(request);

// PDFを分ける依頼の、分け方（2026-12-31）。行ごと（「注文1件につき1枚」）は { row: true }、列の値ごと（「取引先ごとに」）は
// { column: 列名 }。列が決まらない時と、「ごと」でもPDFは分けない依頼（「分類ごとに並べて」「取引先ごとの小計」）は null
export const separateUnit = (request: string, columns: { name?: string; labelJa?: string }[]): { row: true } | { column: string } | null => {
    if (!asksSeparatePdfs(request) || GATHER.test(request)) return null;
    const words = [...request.matchAll(new RegExp("([^\\s、。「」のをにがはで]+?)(?:ごと|毎|" + BY_UNIT + ")|各([^\\s、。「」のをにがはで]+)|[1１一](社|人|名)(?:につき|に|ずつ|ごと)|(社|人|名)ずつ|" + ONE_EACH, "g"))].map((m) => m[1] || m[2] || m[5] || (m[3] || m[4] ? "会社" : "")).filter((w) => w && !/^(?:注文|明細|伝票|レコード)?(?:[1１一]?(?:件|行))?$/.test(w));
    for (const w of words) { const column = unitColumn(w, columns); if (column) return { column }; }
    return words.length === 0 && /(?:注文|明細|伝票|レコード|件|行)(?:ごと|毎|ずつ|別[にので])|[1１一](?:件|行)(?:につき|に[1１一]枚)|各(?:注文|明細|伝票|行)/.test(request.replace(new RegExp(ONE_EACH, "g"), (all, w) => (/^(?:注文|明細|伝票|レコード)$/.test(w) ? "1件につき1枚" : all))) ? { row: true } : null;
};

// 「取引先ごと」「会社別」「商品別」の、単位の言葉が指す列の名前。1つに決まらなければ null
const unitColumn = (w: string, columns: { name?: string; labelJa?: string }[]): string | null => {
    const party = partyColumns(columns), item = itemColumns(columns);
    const named = columns.filter((c) => c.name && (c.name === w || (c.labelJa && w.endsWith(c.labelJa))));
    if (named.length === 1) return named[0].name!;
    if (/(?:取引先|得意先|顧客|客先|お客(?:様|さま|さん)?|会社|社)$/.test(w) && party.length === 1 && party[0].name) return party[0].name;
    if (/^(?:商品|品目|品物|製品|品名|商品名)$/.test(w) && item.length === 1 && item[0].name) return item[0].name;
    return null;
};

// 「取引先ごとに並べて」「会社別に並べ替えて」の並び順を、手順に書く言葉にする（2027-01-01）。「customer の順」。
// 後に「同じ取引先の中では数量の多い順」と2つ目の並び順が1つある時は「customer の順、同じ customer の中では qty の降順」。
// 列が決まらない時と、それ以外の「順」（「順番に見て」、先に書かれた並び順）がある時は null。unit=依頼文の単位の言葉（「取引先」「会社」）
export const gatherOrder = (request: string, columns: { name?: string; labelJa?: string }[]): { unit: string; order: string } | null => {
    const m = request.match(/([^\s、。「」のをにがはで]+?)(?:ごと|毎|別)に?、?(?:まとめて|分けて)?、?(?:並|ソート|整列)/), first = m && unitColumn(m[1], columns);
    if (!m || !first) return null;
    const count = request.split("順").length - 1;
    if (count === 0) return { unit: m[1], order: `${first} の順` };
    const n = request.slice(m.index! + m[0].length).match(/([^\s、。「」のをにがはで]+)[のが]?(多い|大きい|高い|新しい|降|逆|少ない|小さい|安い|低い|古い|昇)?順(?!番)/), second = n && unitColumn(n[1], columns);
    if (count !== 1 || !n || !second || second === first) return null;
    return { unit: m[1], order: `${first} の順、同じ ${first} の中では ${second} の${/^(?:多い|大きい|高い|新しい|降|逆)$/.test(n[2] || "") ? "降順" : "順"}` };
};

// PDFを分ける・分けないの依頼と、帳票を開始する位置の食い違い（2027-01-01）。
//  ① 分ける依頼なのに、繰り返しの外で1回だけ開始している（同じ行へ上書きし、最後の1件だけのPDFになる）
//  ② 分ける依頼ではないのに、繰り返しの中で開始している（1行ずつ別のPDFになる）
// 手順は正しくても、7BがJSにする時に起きる。最初の1回だけ開始する if (!doc) の形は、②に数えない
export const findReportSplitMismatch = (code: string, request: string, columns: { name?: string; labelJa?: string }[]): ReportCodeIssue[] => {
    const b = blankCode(code), begins = [...b.matchAll(/\bvja\.report\.begin\s*\(/g)].map((m) => m.index!);
    if (begins.length === 0) return [];
    // その位置を囲むブロックの、{ の直前の文
    const heads = (at: number): string[] => [...b.slice(0, at).matchAll(/\{/g)].filter((m) => { const end = closeOf(b, m.index!); return end < 0 || end > at; }).map((m) => b.slice(0, m.index!).match(/[^;{}]*(?:\([^{}]*\)[^;{}]*)?$/)![0]);
    const isLoop = (h: string) => /\b(?:for|while)\b|\.(?:forEach|map)\s*\(/.test(h), isFunction = (h: string) => /=>\s*$|\bfunction\b/.test(h);
    const line = lineOf(code, begins[0]);
    const unit = separateUnit(request, columns);
    if (unit && begins.every((at) => !heads(at).some((h) => isLoop(h) || isFunction(h)))) {
        const how = "row" in unit ? "取得した1行につき1つのPDFですが、vja.report.begin を繰り返しの外で1回だけ呼んでいるため、PDFが1つしかできません。先に条件に合う行をすべて取得し、その行を1行ずつ回す for...of の中で、begin・cell（行番号は 0）・await doc.pdf() をすべて行ってください"
            : `${unit.column} の値1つにつき1つのPDFですが、vja.report.begin を繰り返しの外で1回だけ呼んでいるため、PDFが1つしかできません。先に条件に合う行をすべて取得し、その行を ${unit.column} の値ごとに分けてから、値ごとに回す for...of の中で、begin・cell（行番号は値ごとに0から）・await doc.pdf() をすべて行ってください`;
        return [{ line, message: `依頼は${how}` }];
    }
    const inLoop = begins.find((at) => { const h = heads(at); return h.some(isLoop) && !h.some((x) => /\bif\s*\(\s*!\s*\w+\s*\)\s*$/.test(x)); });
    // 「会社別に」「1件の注文に1枚」のように、分ける意味かもしれない言い方の時は、正しいコードを壊さないように②を指摘しない
    const maybeSplit = asksSeparatePdfs(request) || /別[にの]|分け|[1１一](?:件|社|人|名)の[^、。]{1,8}に[1１一]枚/.test(request);
    if (!maybeSplit && inLoop !== undefined) return [{ line: lineOf(code, inLoop), message: `vja.report.begin を繰り返しの中で呼んでいるため、1行ずつ別のPDFになります。依頼は1つのPDFなので、繰り返しの前で begin を1回だけ呼び、繰り返しの中では行番号を0から増やして cell だけを書き、繰り返しの後で await doc.pdf() を1回だけ呼んでください` }];
    return [];
};

// 依頼文にある絞り込みの条件（2026-12-30）。inText=その条件の値が、コードや手順の文字にあるか
//  ① 境目の値（「単価が200円未満」の200） ② 除くもの（「ペンは飛ばして」「佐藤工業を除いて」「ノート以外の注文」） ③ 「山田商店の注文を」の山田商店
// 税区分は「標準税率」と「標準10%」のように書き方が違うので、日本語の値は先頭の2文字が合えばよい
type Column = { name?: string; labelJa?: string };
const EITHER = "のどちらかに当てはまること";
const COMPANY = /(?:商店|商会|商事|工業|産業|製作所|会社|物産|建設|電機|（株）|\(株\))$/;
const partyColumns = (columns: Column[]) => columns.filter((c) => /取引先|得意先|顧客|客先|納品先|会社|customer|client/i.test(`${c.name || ""} ${c.labelJa || ""}`));
const itemColumns = (columns: Column[]) => { const party = partyColumns(columns); return columns.filter((c) => !party.includes(c) && /品名|商品名|製品名|品目|^(?:item|product)(?:_?name)?$/i.test(`${c.labelJa || c.name || ""}`)); };
// 「AとBの注文」「AとBを載せた」のAとB、その後の言葉
const pairsOf = (request: string) => [...request.matchAll(/(?<=^|[、。\s])「?([^\s、。「」とを]+)(?<!(?<!りん|いち|たま|だん)ご)」?と「?([^\s、。「」とを]{1,2}[^\s、。「」とをのにはがで]*)」?(の[^\s、。をでにがは]{1,8}|(?:だけ)?を(?:載せ|入れ|印刷|出力))/g)]
    .map((m) => ({ a: m[1].replace(/^[^にはで]{2,}?(?:には|では|に|は|で)(?=.)/, ""), b: m[2], tail: m[3] }));
// 「ペンとノートの注文」（どちらかに当てはまる注文）の2つの名前（2027-01-02）。「AとBを載せた」は帳票の項目のこともあり、
// 「ペンとお茶以外」「ペンとお茶の注文は除く」は逆の意味になるので、対象にしない。
// 助詞が混じるもの（「空のときは全部の商品」の「と＋きは全部」）も、名前ではない
const namePairs = (request: string): [string, string][] => /以外|除|抜[いき]|外[しす]|飛ば|(?:載せ|入れ|含め)(?:な|ず)/.test(request) ? []
    : pairsOf(request).filter((p) => /^の(?:注文|商品|明細|売上|取引|伝票|仕入|記録|行|データ|レコード)/.test(p.tail)).map((p): [string, string] => [p.a, p.b])
        .filter((p) => p.every((w) => !/[のはがにで]|^き/.test(w)));
const unionKey = (part: string) => part.replace(/^.*[\s「]|」$/g, "");
export const requestConditions = (requestText: string, columns: Column[], otherNames: string[]): { key: string; text: string; inText: (s: string) => boolean }[] => {
    // 「ただしお茶は除く」の「ただし」は、値に含めない
    const request = requestText.replace(/(^|[、。\s])(?:ただし|但し|なお|また|そして|それと|あと)(?=[^\s、。])/g, "$1");
    const labels = columns.map((c) => c.labelJa || "").filter(Boolean), names = [...labels, ...otherNames].filter(Boolean);
    const hasNumber = (n: number) => (s: string) => [...s.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].some((m) => Number(m[0]) === n);
    const hasWord = (w: string) => (s: string) => s.includes(w) || (/^[^\x00-\x7f]{3}/.test(w) && s.includes(w.slice(0, 2)));
    const isValue = (w: string) => !names.some((n) => n.includes(w) || w.includes(n)) && !/(?:名|名前|額|日|数|価|番号|欄|列|計|区分|順|一覧|テーブル|行|以外|目|分|用|中|済み?|もの|とき|時|場合)$/.test(w)
        && !/(?:[れしっい]た|んだ|ある|いる|(?:並べ|分け|まとめ)た)./.test(w) // 「書かれた会社」「選んだ会社」「並べた全部」
        && !/^[0-9０-９][0-9０-９,.]*[^0-9０-９]{0,3}(?:以上|以下|未満)$/.test(w) // 「120円以上で200円以下の注文」の「200円以下」（境目の値として別に見る）
        && !/^(?:対象|該当|条件|指定|選択|登録|今日|本日|昨日|明日|今月|先月|来月|今年|昨年|去年|最新|最近|最後|最初|過去|直近|未|新規|全|すべて|残り|ほか|他|その|この|それ|これ|各|複数|画面|入力|注文|商品|顧客|取引|売上|在庫|データ|帳票|表|明細|空|[0-9０-９一二三]+(?:つ|件|行|枚|回|個|円)?$)/.test(w);
    const out = boundaryConditions(request, labels).map((c) => ({ key: String(c.value), text: `「${c.text}」`, inText: hasNumber(c.value) }));
    // 会社の名前と分かる値は、相手先の列が1つに決まる時に、列も伝える（品名の列で探すことがあるため）
    const party = partyColumns(columns);
    const where = (w: string) => (party.length === 1 && party[0].name && COMPANY.test(w) ? `（列は ${party[0].name}）` : "");
    const add = (w: string, text: string) => { if (isValue(w) && !out.some((d) => d.key === w)) out.push({ key: w, text: text + where(w), inText: hasWord(w) }); };
    const word = "「?([^\\s、。「」のをがはにでと]{2,})」?", noun = "(?:注文|商品|明細|売上|取引|伝票|仕入|記録|行|データ|レコード)";
    for (const m of request.matchAll(new RegExp(`(?<=^|[、。\\sはにで])${word}(?:の${noun})?(?:は|を)(?:飛ば|除|外し|外す|抜い|抜く|(?:載せ|入れ|含め)(?:な|ず))`, "g"))) add(m[1], `「${m[1]}」を除くこと`);
    // 「軽減税率以外」は「標準10%」だけを取るコードも正しいので、税区分は見ない（findMissingFilter が見る）
    for (const m of request.matchAll(new RegExp(`(?<=^|[、。\\sはにで])「?([^\\s、。「」のをがはにでと]{2,}?)」?以外(?:の${noun})?(?=[をでにがは、]|だけ|のみ)`, "g"))) if (!/税|軽減|標準|^(?:上記|前述|下記)$/.test(m[1])) add(m[1], `「${m[1]}」を除くこと`);
    for (const m of request.matchAll(new RegExp(`(?<=^|[、。\\sはにで])${word}の${noun}(?=[をでにが、]|だけ|のみ|から|の(?:うち|中|内))`, "g"))) add(m[1], `「${m[1]}」のものだけにすること`);
    for (const [p, q] of unionParts(request)) for (const w of [p, q]) add(unionKey(w), `「${p}」と「${q}」${EITHER}`);
    for (const [p, q] of namePairs(request)) if ([p, q].every((w) => w.length >= 2 && !/\d|税|軽減|標準/.test(w) && isValue(w))) for (const w of [p, q]) add(w, `「${p}」と「${q}」${EITHER}`);
    return out;
};

// 依頼文の条件のうち、コードの条件に値が出てこないものを検出する（2026-12-30）。findMissingFilter は、WHEREか行を選ぶifが1つでも
// あれば通すので、2つある条件の片方だけが抜けた時や、関係の無いifがある時を見逃す。余計な行が、エラーも無く載る。
// 値を探すのは、画面に出す文と、明細・差し込みへ書く行を除いたコード（「200円未満の注文はありません」の200は、条件ではない）
export const findDroppedConditions = (code: string, request: string, columns: Column[], otherNames: string[]): ReportCodeIssue[] => {
    const at = code.search(/\bSELECT\b/i);
    if (at < 0 || !request.trim() || !/\bvja\.report\.begin\b/.test(code)) return [];
    const args = "(?:[^()\"'`]|\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\[\\s\\S]|[^`\\\\])*`|\\([^()]*\\))*";
    const conds = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").replace(new RegExp(`\\.(?:showDialog|showConfirm|toast|error|log|info|warn|debug|cell|field)\\s*\\(${args}\\)`, "g"), "");
    const dropped = requestConditions(request, columns, otherNames).filter((c) => !c.inText(conds)).map((c) => c.text);
    const either = dropped.filter((d) => d.endsWith(EITHER)), rest = dropped.filter((d) => !d.endsWith(EITHER)), issue = (message: string) => ({ line: lineOf(code, at), message });
    return [
        ...(rest.length === 0 ? [] : [issue(`依頼文の条件（${rest.join("、")}）がコードに無く、余計な行が帳票に載ります。SELECT の WHERE にその条件を足し、値を渡して、条件に合う行だけを取得してください`)]),
        ...(either.length === 0 ? [] : [issue(`依頼文の条件（${either[0]}）の片方がコードに無く、必要な行が帳票に載りません。SELECT の WHERE を「条件1 OR 条件2」の形にして、どちらかに当てはまる行を取得してください`)]),
    ];
};

// 手順の取得の条件が、依頼文に無い数字（「id が「1」」「qty が「0」」）で、依頼文の条件は手順のどこにも無い時、その条件を外して
// 全件の取得にする（2026-12-30）。残すと、JSを作り直しても余計な条件が残り、明細が空になる。抜けた条件は、JSの検査が指摘する。
// 依頼文の条件が手順にある時は、「有効な注文」→「active が「1」」のような読み替えかもしれないので変えない
export const removeInventedCondition = (yamlText: string, request: string, columns: Column[], otherNames: string[]): string => {
    const steps = yamlText.split("\n").filter((l) => !/^説明/.test(l)).join("\n");
    const conds = requestConditions(request, columns, otherNames);
    if (conds.length === 0 || conds.some((c) => c.inText(steps.replace(/^.*(?:差し込み|ダイアログ|トースト).*$/gm, "")))) return yamlText;
    const digits = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    return yamlText.replace(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)から、[^\s、。「」]+[ \t]*[がは][ \t]*「(\d+)」[ \t]*の?[ \t]*(?:レコード|行)を(.*取得する)/gm, (all, head, n, tail) => (new RegExp(`(?<!\\d)${n}(?!\\d)`).test(digits) ? all : `${head}の全件を${tail}`));
};

// 依頼文が値まで決めている差し込み（「請求先は「関係者各位」」）が手順のどこにも無い時に、入れる手順を「PDFを作成する」の前に足す
// （2027-01-02）。7Bは手順からよく落とし、JSを作り直しても入らないことがあるため。値が「」で書かれていて1つに決まり、帳票にその
// 差し込みがあり、PDFを作る手順が1つの時だけ。「〜ではなく」「〜の場合」等の言い方は変えない
export const addMissingFieldSteps = (yamlText: string, request: string, reportName: string, fields: string[]): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), at = Math.max(0, yamlText.search(/^アクション:/m));
    const body = yamlText.slice(at), pdfs = body.match(/^[ \t]*-.*PDF(?:を|の)作成.*$/gm) || [];
    if (pdfs.length !== 1) return yamlText;
    const add = fields.filter((f) => !body.includes(f)).flatMap((f) => {
        const said = [...request.matchAll(new RegExp(`${esc(f)}」?(?:の欄)?(?:には|は|に|も|を)[ 　]*「([^」]+)」([^、。]{0,6})`, "g"))];
        return said.length === 1 && !/ではな|でな|以外|場合|なら|とき|時|同じ/.test(said[0][2]) ? [`帳票「${reportName}」の差し込み「${f}」に 「${said[0][1]}」 を入れる`] : [];
    });
    if (add.length === 0) return yamlText;
    const [, head, quote] = pdfs[0].match(/^([ \t]*-[ \t]*)(["']?)/)!;
    return yamlText.slice(0, at) + body.replace(pdfs[0], () => [...add.map((s) => `${head}${quote}${s}${quote}`), pdfs[0]].join("\n"));
};

// 取得の手順で、並び順が条件の値になっているもの（「qty が「降順」のレコードを取得する」）を、並び順の書き方（「全件を qty の降順に取得する」）に直す
// （2027-01-02）。条件の値として読まれると、品名等の条件を補う処理が働かず、JSでは名前の条件が崩れて行が抜けるため。
// 後ろに別の並び順（「id の順に」）があっても、依頼を写した「降順」の方を残す
export const fixOrderCondition = (yamlText: string, columns: Column[]): string => {
    const names = new Set(columns.flatMap((c) => [c.name, c.labelJa]).filter(Boolean));
    return yamlText.replace(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)から、(.*?)([^\s、。「」]+)[ \t]*[がは][ \t]*「(降順|昇順)」(?:で、?|の)?[ \t]*(.*?)(レコード|行|データ)を[ \t]*(?:[^\s、。「」を]+[ \t]*の[ \t]*(?:昇|降)?順[ \t]*(?:に|で)[ \t]*)?(取得する["']?[ \t]*)$/gm, (all, head, before, col, dir, after, noun, tail) => {
        if (!names.has(col) || /「(?:降順|昇順)」/.test(before + after)) return all;
        const cond = `${before}${after}`.trim().replace(/(?:で|の|、|且つ|かつ)+$/, "").trim();
        return `${head}${cond ? `から、${cond}の${noun}を` : "の全件を"} ${col} の${dir}に${tail}`;
    });
};

// 手順の取得の条件から、あり得ない条件を外す（2027-01-02）。残すと、JSがエラーで止まるか、明細が空になるため。
//  ① 帳票にだけある列の条件（「amount が「0」以外」「amount が「金額」」）。データベースの表に無い列なので、必ずエラーになる。
//     依頼文にある数字の条件（「金額が500円以上」→「amount が「500」以上」）は、計算の条件の言い換えなので残す
//  ② 宛名の敬称だけの値（請求先は「各位」→「customer が「各位」」）。取引先の名前ではない
//  ③ 差し込みに入れる値（請求先は「営業部」→「customer が「営業部」」）。値が依頼文に1回しか出てこず、明細に載せる行を決める言葉
//     （「お茶とペンの注文」「数量が3個以上」「全部」）が別にある時だけ。無い時は、その取引先の注文という意味かもしれないので残す
// 条件が無くなったら「全件」にする（依頼文にある名前・数字の条件は、この後の処理と、JSの検査で補う）
export const removeImpossibleCondition = (yamlText: string, request: string, columns: Column[], reportColumns: string[], fields: string[] = []): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), known = new Set(columns.flatMap((c) => [c.name, c.labelJa]));
    const text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d),(?=\d{3})/g, "$1");
    const only = reportColumns.filter((c) => c && !known.has(c)).map(esc), honor = "(?:お客様|お客さま|お得意様|関係者|皆)?[ 　]*(?:各位|御中|様|さま|殿)";
    const tail = "[ \\t]*(?:以上|以下|未満|以外|より[^\\s、。「」ので]{1,3}|では?な[いく])?", or = "(?:[ \\t]*(?:または|もしくは|か)[ \\t]*「[^」]*」)*";
    const conds = [...(only.length > 0 ? [`(?:${only.join("|")})[ \\t]*[がは][ \\t]*「[^」]*」${or}${tail}`] : []), `[^\\s、。「」]+[ \\t]*[がは][ \\t]*「${honor}」${tail}`];
    const chosen = /全部|全て|すべて|全件/.test(request) || requestConditions(request, columns, fields).length > 0 || /[^\s、。「」とのをがはにで]{2,}」?と「?[^\s、。「」とのをがはにで]{2,}」?の(?:注文|商品|明細|売上|取引|伝票|仕入|記録)/.test(request);
    const filled = !chosen ? [] : fields.flatMap((f) => [...request.matchAll(new RegExp(`${esc(f)}」?(?:の欄)?(?:には|は|に|も|を)[ 　]*「([^」]+)」`, "g"))].map((m) => m[1])).filter((v) => request.split(v).length === 2);
    if (filled.length > 0) conds.push(`[^\\s、。「」]+[ \\t]*[がは][ \\t]*「(?:${filled.map(esc).join("|")})」${tail}`);
    const bad = `(?:${conds.join("|")})`, and = "[ \\t]*(?:且つ|かつ|で|、)[ \\t]*、?[ \\t]*", end = "(?=[ \\t]*の?[ \\t]*(?:レコード|行|データ)を)";
    const keep = (s: string) => [...s.matchAll(/「(\d+(?:\.\d+)?)」/g)].some((m) => new RegExp(`(?<![\\d.])${esc(m[1])}(?![\\d.])`).test(text));
    return yamlText.replace(/^[ \t]*-.*から、.*(?:レコード|行|データ)を.*取得する.*$/gm, (step) => step
        .replace(new RegExp(`(から、[ \\t]*)${bad}[ \\t]*の?[ \\t]*(?:レコード|行|データ)を(?:除き、?|除いて、?)?[ \\t]*`), (all) => (keep(all) ? all : "の全件を"))
        .replace(new RegExp(`(?<=[」上下満外いく])${and}${bad}${end}`, "g"), (all) => (keep(all) ? all : ""))
        .replace(new RegExp(`(から、[ \\t]*)${bad}${and}(?=[^\\s、。「」]+[ \\t]*[がは])`), (all, head) => (keep(all) ? all : head))
        .replace(/の全件を(?=[^取 ])/, "の全件を "));
};

// 取得の手順が、表を「注文の全件」「注文の明細 テーブルから」「注文の中から」と日本語で呼んでいる時に、実際の表の名前へ直す（2027-01-01）。
// 条件を直す処理は「orders テーブル」の形を見るので、日本語のままだと働かないため。利用テーブルも取得の手順も1つだけで、
// 画面の部品（一覧等）から取る手順ではなく、依頼文が「一覧」と言っていない時に限る
export const fixStepTableName = (yamlText: string, request: string, tableNames: string[], widgetNames: string[]): string => {
    const steps = yamlText.match(/^[ \t]*-.*取得する["']?[ \t]*:?[ \t]*$/gm) || [];
    if (tableNames.length !== 1 || steps.length !== 1 || /一覧(?!表)/.test(request)) return yamlText;
    const m = steps[0].match(/^([ \t]*-[ \t]*["']?)([^\s、。「」]+?)(?:[ \t]*テーブル)?(?:の中|の明細)?(から、?(?:全件を)?|の全件を|の全行データを)[ \t]*(.*)$/);
    if (!m || /[A-Za-z]|入力|選択|画面|ファイル|行$/.test(m[2]) || [...tableNames, ...widgetNames].some((n) => steps[0].includes(n))) return yamlText;
    return yamlText.replace(steps[0], () => `${m[1]}${tableNames[0]} テーブル${/^から、?$/.test(m[3]) ? "から、" : "の全件を"}${/^取得/.test(m[4]) || /^から、?$/.test(m[3]) ? "" : " "}${m[4]}`);
};

// 手順から抜けた数字の条件（「単価が150円以上の注文を、取引先ごとに」→「orders テーブルの全件を取得する」）を、取得の手順に補う（2027-01-01）。
// 抜けると、検査の指摘でJSを作り直すことになり、その時に「price >= ?」へ値を渡し忘れることがあるため。
// 取得の手順が全件の1つだけで、依頼文の条件の数字が手順のどこにも無く、条件がすべて「列の日本語名＋数字＋以上・以下等」と読め、
// 列がその表にある時に限る。除く条件（「200円以上は除く」）と、「または」「ＡかＢ」の依頼は変えない
export const addDroppedNumberConditions = (yamlText: string, request: string, tables: { name?: string; columns?: Column[] }[]): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d),(?=\d{3})/g, "$1");
    const labels = [...new Set(tables.flatMap((t) => t.columns || []).map((c) => c.labelJa || "").filter(Boolean))].sort((p, q) => q.length - p.length);
    // 7Bが条件を「入力チェック: 単価が200円以下」に書くことがあるので、見るのはアクションの欄だけ
    const steps = yamlText.slice(Math.max(0, yamlText.search(/^アクション:/m))).split("\n").filter((l) => !/^説明/.test(l)), all = /^([ \t]*-[ \t]*["']?(\S+)[ \t]*テーブル)の全件を(.*取得する.*)$/gm;
    const found = [...yamlText.matchAll(all)], gets = steps.filter((l) => /^[ \t]*-.*取得する/.test(l));
    if (labels.length === 0 || found.length !== 1 || gets.length !== 1 || /または|もしくは|あるいは|どちらか|いずれか/.test(text) || unionParts(text).length > 0) return yamlText;
    const bound = "(以上|以下|未満|を?超え(?:て|る)?|より[ 　も]*(?:大き|多|高|上|小さ|少な|安|低|下)[いくな]?)", one = `(\\d+(?:\\.\\d+)?)[円個本冊点枚]?${bound}`;
    const columns = tables.find((t) => t.name === found[0][2])?.columns || [], conds: { column: string; n: string; op: string }[] = [];
    for (const m of text.matchAll(new RegExp(`(?<!(?:[×xX*＊]|かける|掛ける|[にと])[ 　]*)(${labels.map(esc).join("|")})[がはの]?[ 　]*${one}(?:(?:で|かつ|、)*${one})?(?=([^、。]{0,12}))`, "g"))) {
        const column = columns.filter((c) => c.labelJa === m[1]);
        if (column.length !== 1 || !column[0].name || /除|外し|外す|飛ば|以外|ない|なけれ|か、?$|^か/.test(m[6])) return yamlText;
        for (const [n, w] of [[m[2], m[3]], [m[4], m[5]]]) if (n) conds.push({ column: column[0].name, n, op: /^(?:以上|以下|未満)$/.test(w) ? w : /超|大き|多|高|上/.test(w) ? "より大きい" : "より小さい" });
    }
    if (conds.length === 0 || conds.length !== boundaryConditions(text, labels).length || conds.some((c) => new RegExp(`(?<![\\d.])${esc(c.n)}(?![\\d.])`).test(steps.join("\n")))) return yamlText;
    const joined = conds.map((c, i) => `${c.column} が「${c.n}」${i < conds.length - 1 ? (c.op.endsWith("い") ? c.op.slice(0, -1) + "く " : c.op + "で ") : c.op + (c.op.endsWith("い") ? "" : "の")}`).join("");
    return yamlText.replace(all, (_, head, _t, tail) => `${head}から、${joined}レコードを${tail}`);
};

// 依頼文の「数量×単価が550円以上」を、手順が列ごとの条件（「qty が「550」以上で price が「550」以上」）に分けた誤りを、
// 1つの条件（「qty×price が「550」以上」）に直す（2027-01-01）。分けると、1件も見つからないか、違う行が載るため。
// 「金額が550円以上」も、依頼文に「金額は数量×単価」とあり、金額という列が無ければ同じに扱う。
// 手順が初めから「price × qty が「550」以上」と書けている時（列の前が掛け算の記号）は触らない。
// 依頼文が、計算の外でも列を同じ数字で名指ししている時（「単価が550円以上」）と、「または」の条件は変えない
export const fixProductCondition = (yamlText: string, request: string, columns: Column[]): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d),(?=\d{3})/g, "$1");
    const named = columns.filter((c) => c.name && c.labelJa), label = named.map((c) => esc(c.labelJa!)).sort((p, q) => q.length - p.length).join("|");
    if (!label) return yamlText;
    const product = `(${label})[ 　]*(?:[×xX*＊]|かける|掛ける|[にと])[ 　]*(${label})(?:を(?:掛け|かけ)(?:た|合わせた)|の積)?(?:金額|額|値|もの)?`;
    // 「金額は数量×単価」の金額を、計算の言い方に置き換えて読む
    const def = text.match(new RegExp(`(?:^|[、。\\s])([^\\s、。「」のをにがはで]{1,6})は[ 　]*(${product})`));
    if (def && !named.some((c) => c.labelJa === def[1])) text = text.replace(new RegExp(`(^|[、。\\sのでは])${esc(def[1])}が(?=[ 　]*\\d)`, "g"), (all, head) => `${head}${def[2]}が`);
    let out = yamlText;
    for (const m of text.matchAll(new RegExp(`${product}[がはの]?[ 　]*(\\d+(?:\\.\\d+)?)[円個本]?(?:以上|以下|未満|を?超え|より)`, "g"))) {
        const pair = [m[1], m[2]].map((l) => named.filter((c) => c.labelJa === l)), n = m[3];
        if (m[1] === m[2] || pair.some((p) => p.length !== 1)) continue;
        const rest = text.replace(m[0], "");
        if ([m[1], m[2]].some((l) => new RegExp(`${esc(l)}[^、。\\d]{0,3}${n}(?!\\d)`).test(rest.replace(new RegExp(product, "g"), "")))) continue;
        const [a, b] = pair.map((p) => p[0].name!), names = pair.flatMap((p) => [p[0].name!, p[0].labelJa!]).map(esc).join("|");
        const cond = `(?<![\\w×*＊]|[×*＊][ \\t]*)(?:${names})[ \\t]*[がは][ \\t]*([「"']?${esc(n)}[」"']?[ \\t]*(?:以上|以下|未満|より[^\\s、。「」ので]{1,3}))`;
        out = out.replace(/^[ \t]*-.*から、.*(?:レコード|行)を.*取得する.*$/gm, (step) => /または|もしくは|あるいは/.test(step) ? step
            : step.replace(new RegExp(`${cond}(?:[ \\t]*(?:且つ|かつ|で|、)[ \\t]*、?[ \\t]*${cond})?`), (all, first, last) => `${a}×${b} が${(last || first).replace(/^(?=\d)/, " ")}`));
    }
    return out;
};

// 手順の取得の条件が2つ以上ある時、依頼文が計算（「金額は数量×単価」）でしか触れていない列に、依頼文に無い数字の条件
// （「qty が「3」以上で price が「0」以下の」）が付いていたら、それだけを外す（2027-01-01）。「「0」以下」「「0」未満」だと、明細が空になるため。
// 「未払いの」→「paid が「0」」のような読み替えを壊さないよう、等しい条件（「0」のレコード）と、計算の外でも触れている列は残す。
// 「有料の」「ゼロ円でない」等の、0 と読み替える言葉がある依頼と、「または」でつないだ条件も変えない
export const removeInventedNumberCondition = (yamlText: string, request: string, columns: Column[]): string => {
    if (/有料|無料|ただの|ゼロ|零|マイナス|プラス|赤字|黒字|在庫|売り?切れ|品切れ/.test(request)) return yamlText;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d),(?=\d{3})/g, "$1");
    const labels = columns.map((c) => c.labelJa || "").filter(Boolean).map(esc).join("|");
    if (!labels) return yamlText;
    // 計算の言い方（「数量×単価」「数量に単価を掛けた額」「単価と数量の積」）を除いた依頼文
    const plain = text.replace(new RegExp(`(?:${labels})[ 　]*(?:[×xX*＊]|かける|掛ける|[にと])[ 　]*(?:${labels})(?:を(?:掛け|かけ)|の積)?`, "g"), "");
    const names = columns.filter((c) => c.name && c.labelJa && text.includes(c.labelJa) && !plain.includes(c.labelJa)).flatMap((c) => [c.name!, c.labelJa!]).map(esc);
    if (names.length === 0) return yamlText;
    const cond = `(?:${names.join("|")})[ \\t]*[がは][ \\t]*[「"']?(\\d+(?:\\.\\d+)?)[」"']?[ \\t]*(?:以上|以下|未満|以外|より[^\\s、。「」ので]{1,3}|では?な[いく])`;
    const and = "[ \\t]*(?:且つ|かつ|で|、)[ \\t]*、?[ \\t]*", invented = (n: string) => !new RegExp(`(?<![\\d.])${esc(n)}(?![\\d.])`).test(text);
    return yamlText.replace(/^[ \t]*-.*から、.*(?:レコード|行)を.*取得する.*$/gm, (step) => /または|もしくは|あるいは/.test(step) ? step : step
        .replace(new RegExp(`(?<=(?:「[^」]*」|[がは][ \\t]*\\d+[ \\t]*)[^\\s「」、]*?)${and}${cond}(?=[ \\t]*(?:の?[ \\t]*(?:レコード|行)|且つ|かつ|で|、))`, "g"), (all, n) => (invented(n) ? "" : all))
        .replace(new RegExp(`(から、[ \\t]*)${cond}${and}(?=[^\\s、。「」]+[ \\t]*[がは])`), (all, head, n) => (invented(n) ? head : all)));
};

// 依頼文が税に触れていないのに、手順の取得の条件に入った税区分の条件（「qty が「3」以上且つ tax_class が「一般」の」）を外す（2026-12-31）。
// 残すと、明細が空になるか、ほかの税区分の行が抜ける。税区分以外の文字の条件は、言い換え（「未払いの」→「status が「未入金」」）かも
// しれないので触らない
export const removeInventedTaxCondition = (yamlText: string, request: string, columns: Column[]): string => {
    if (/税|軽減|標準|[%％]|パーセント/.test(request)) return yamlText;
    const cols = columns.filter((c) => /税区分|税率/.test(c.labelJa || "") || /tax/i.test(c.name || "")).flatMap((c) => [c.name, c.labelJa]).filter((n): n is string => !!n);
    if (cols.length === 0) return yamlText;
    const cond = `(?:${cols.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})[ \\t]*[がは][ \\t]*「[^」]*」(?:以外|でない|ではない)?`;
    const and = "[ \\t]*(?:且つ|かつ|および|及び|で、?|、)[ \\t]*";
    return yamlText.replace(/^[ \t]*-.*(?:レコード|行)を.*取得する.*$/gm, (step) => step
        .replace(new RegExp(`(「[^」]*」[^\\s「」、]*?)${and}${cond}(?=[ \\t]*の?[ \\t]*(?:レコード|行))`), "$1")
        .replace(new RegExp(`(から、[ \\t]*)${cond}${and}(?=[^\\s、。「」]+[ \\t]*[がは])`), "$1")
        .replace(new RegExp(`(テーブル)から、[ \\t]*${cond}[ \\t]*の?[ \\t]*(?:レコード|行)を`), "$1の全件を"));
};

// 依頼文の「値段・価格」「個数」を、表の列の日本語名（「単価」「数量」）に置き換える（2027-01-01）。数字の条件を直す処理が、列の名前でしか
// 依頼文を読めないため。その言葉を含む名前の列がある時（「販売価格」と「仕入価格」）と、当てはまる列が1つに決まらない時は、置き換えない
export const normalizeColumnWords = (request: string, columns: Column[]): string =>
    ([[/お?値段|価格/g, /単価|値段|価格|^(?:unit_?)?price$/i], [/個数/g, /^(?:数量|個数)$|^(?:qty|quantity)$/i]] as const).reduce((text, [word, column]) => {
        const hit = columns.filter((c) => c.labelJa && (column.test(c.labelJa) || column.test(c.name || "")));
        return hit.length !== 1 ? text : text.replace(word, (w) => (columns.some((c) => (c.labelJa || "").includes(w.replace(/^お/, ""))) ? w : hit[0].labelJa!));
    }, request);

// 手順の条件の、数字の列の取り違え（「単価が200円以下」→「qty が「200」以下」）を、依頼文が名指しした列に直す（2027-01-01）。
// 条件の違う行が載ったPDFが、エラーも⚠も無くできるため（条件の検査は、数字があるかだけを見る）。
// 依頼文で「列の日本語名＋数字＋以上・以下等」とつながり（「単価が100円を超えて200円以下」の200も単価）、その数字の列が1つに決まり、
// 手順の列と同じ表にある時に限る。「数量×単価が550円以上」のような計算の結果と、依頼文が手順の列も同じ数字で名指ししている時は変えない
export const fixNumberConditionColumns = (yamlText: string, request: string, tables: { columns?: Column[] }[]): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(\d),(?=\d{3})/g, "$1");
    const columns = tables.flatMap((t) => t.columns || []), labels = [...new Set(columns.map((c) => c.labelJa || "").filter(Boolean))].sort((p, q) => q.length - p.length);
    if (labels.length === 0) return yamlText;
    const bound = "(?:以上|以下|未満|を?超え(?:て|る)?|より[ 　も]*(?:大き|多|高|上|小さ|少な|安|低|下)[いくな]?)", one = `(\\d+(?:\\.\\d+)?)[円個本冊点枚]?${bound}`;
    const asked = new Map<number, Set<string>>();
    for (const m of text.matchAll(new RegExp(`(?<!(?:[×xX*＊]|かける|掛ける)[ 　]*)(${labels.map(esc).join("|")})[がはの]?[ 　]*${one}(?:(?:で|かつ|、)*${one})?`, "g")))
        for (const n of [m[2], m[3]]) if (n) asked.set(Number(n), (asked.get(Number(n)) || new Set()).add(m[1]));
    return yamlText.replace(/^[ \t]*-.*$/gm, (step) => step.replace(/([^\s、。「」"']+)([ \t]*[がは][ \t]*[「"']?(\d+(?:\.\d+)?)[」"']?[ \t]*(?:以上|以下|未満|を?超え|より))/g, (all, name, tail, n) => {
        const want = [...(asked.get(Number(n)) || [])], table = tables.filter((t) => (t.columns || []).some((c) => c.name === name || c.labelJa === name));
        const now = table.flatMap((t) => t.columns || []).find((c) => c.name === name || c.labelJa === name);
        if (want.length !== 1 || table.length !== 1 || !now || now.labelJa === want[0] || (now.labelJa && new RegExp(`${esc(now.labelJa)}[^、。\\d]{0,3}${n}(?!\\d)`).test(text))) return all;
        const right = (table[0].columns || []).filter((c) => c.labelJa === want[0]);
        return right.length === 1 && right[0].name ? (name === now.name ? right[0].name : want[0]) + tail : all;
    }));
};

// 「ノートの注文」の「ノート」を、手順が取引先の列で探す誤り（明細が空になる）への対応（2026-12-31）。7Bは、手順と一緒に書くと
// 列を取り違えるが、「取引先か品名か」だけを聞くと答えられる。依頼文の条件の名前と、それが取引先か品名か（会社と分かる名前だけ。
// ほかは undefined で、AIに聞く）を返す。取引先の列と品名の列が1つずつの時だけ。依頼文が列を名指ししている名前は除く
export type NameKind = "party" | "item";
const nameColumns = (columns: Column[]) => {
    const party = partyColumns(columns), item = itemColumns(columns);
    return party.length === 1 && item.length === 1 && party[0].name && item[0].name ? { party: party[0], item: item[0] } : null;
};
export const conditionNames = (request: string, columns: Column[], otherNames: string[]): { name: string; kind?: NameKind; exclude?: true }[] => {
    const cols = nameColumns(columns);
    if (!cols) return [];
    const all = columns.flatMap((c) => [c.name, c.labelJa]).filter((n): n is string => !!n);
    return requestConditions(request, columns, otherNames)
        .filter(({ key: k }) => !/\d|税|軽減|標準/.test(k) && !all.some((n) => new RegExp(`${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \t]*[がは][ \t]*「?${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(request)))
        .map(({ key: name, text }) => ({ name, ...(COMPANY.test(name) ? { kind: "party" as const } : {}), ...(text.includes("を除くこと") ? { exclude: true as const } : {}) }));
};

// 上の答え（kinds）で、手順の取得の条件の列を直す。
//  ① 「customer が「ノート」」→「item_name が「ノート」」。値が「ノートの注文」になっていれば「ノート」にする。値が 'ノート' と書かれて
//     いれば「ノート」に直してから見る。税区分の列（「tax_class が 'ペン' 以外」）も、名前の値が入ることは無いので直す
//  ② 「佐藤工業の注文とお茶の注文」は、「customer が「佐藤工業」または item_name が「お茶」」の形にする。取得の手順が1つで、
//     ほかの条件が無い時だけ。2つの名前の列が同じで、どちらも手順にある時は、そのままでよい
//     「ペンとノートの注文」も、2つの名前の列が同じで、ほかに名前が無い時は、同じ形で補う
//  ③ 除く名前（excluded。「ノートは載せないで」）が手順のどこにも無い時は、「item_name が「ノート」以外」を取得の条件に足す。7Bは
//     手順を作る時に除く条件をよく落とし、JSを作り直しても入らないことがあるため。取得の手順が1つで、「または」が無い時だけ
//  ④ 絞り込む名前（「山田商店の注文で」）が1つだけで、取得の手順にも「〜の場合」にも無い時は、「customer が「山田商店」」を足す（2027-01-01）。
//     差し込み（請求先）に同じ名前があっても、絞り込みにはならないので、数えない
//  ⑤ 「ノートの注文とペンの注文を、得意先ごとに並べて」の取得が、値だけ違う2つの手順（ノートを取得・ペンを取得）に分かれている時は、
//     「item_name が「ノート」または「ペン」」の1つの手順にまとめる（2027-01-02）。分かれたままだと、全体の並び順にならないため。
//     「会社ごとに」から、依頼に無い名前（「会社A」「会社B」）を作って分けている時も、依頼の2つの名前に直す。
//     「ノートを先に」のように順番の指定がある時と、2つの手順の間に別の手順がある時は、まとめない
const mergeSplitFetch = (yamlText: string, request: string, kinds: Record<string, NameKind>, nameCols: (string | undefined)[], columnOf: (name: string) => string | undefined): string => {
    const pairs = [...unionParts(request).map((p) => p.map(unionKey)), ...namePairs(request)].filter(([p, q]) => p !== q && kinds[p] && kinds[p] === kinds[q]);
    if (pairs.length === 0 || /先に|後に|続け|次に|最初に|最後に|その後|それぞれ|別々/.test(request)) return yamlText;
    const STEP = /^([ \t]*-[ \t]*["']?\S+[ \t]*テーブルから、)([^\s、。「」]+)[ \t]*[がは][ \t]*[「'"]([^「」'"]+)[」'"][ \t]*(の?[ \t]*(?:レコード|行|データ)を.*取得する["']?)[ \t]*$/;
    const lines = yamlText.split("\n"), out: string[] = [], same = (a: RegExpMatchArray, b: RegExpMatchArray | null) => !!b && [1, 2, 4].every((k) => a[k] === b[k]);
    for (let i = 0; i < lines.length; i++) {
        const first = lines[i].match(STEP), group = first ? [first] : [];
        while (first) { const next = lines[i + group.length]?.match(STEP) ?? null; if (!same(first, next)) break; group.push(next!); }
        const values = [...new Set(group.map((m) => m[3]))], pair = values.length < 2 ? undefined
            : pairs.find((p) => values.length === 2 && values.every((v) => p.includes(v))) || (pairs.length === 1 && nameCols.includes(first![2]) && !values.some((v) => request.includes(v)) ? pairs[0] : undefined);
        if (!pair) { out.push(lines[i]); continue; }
        out.push(`${first![1]}${values.every((v) => pair.includes(v)) ? first![2] : columnOf(pair[0])} が「${pair[0]}」または「${pair[1]}」${first![4]}`);
        i += group.length - 1;
    }
    return out.join("\n");
};
export const fixNameConditionColumns = (yamlText: string, request: string, columns: Column[], tableNames: string[], kinds: Record<string, NameKind>, excluded: string[] = []): string => {
    const cols = nameColumns(columns);
    if (!cols) return yamlText;
    const FETCH = /^[ \t]*-.*取得する["']?[ \t]*$/gm;
    const tax = columns.flatMap((c) => (/税区分|^tax_?class$/i.test(`${c.labelJa || c.name || ""}`) ? [c.name, c.labelJa] : []));
    const swapped = mergeSplitFetch(yamlText.replace(FETCH, (step) => step.replace(/([がは][ \t]*)(['"])([^'"「」]+)\2/g, (all, head, _q, name) => (kinds[name] ? `${head.trimEnd()}「${name}」` : all)).replace(/「([^」]+?)の(?:注文|商品|明細|売上|取引|伝票|仕入|記録|行|データ|レコード)」/g, (all, name) => (kinds[name] ? `「${name}」` : all)).replace(/([^\s、。「」]+?)([ \t]*[がは][ \t]*「([^」]+)」)/g, (all, col, tail, value) => {
        const right = kinds[value] && cols[kinds[value]], wrong = right === cols.party ? cols.item : cols.party;
        return !right ? all : col === wrong.name || (col && tax.includes(col)) ? right.name + tail : col === wrong.labelJa ? (right.labelJa || right.name) + tail : all;
    })), request, kinds, [cols.party, cols.item].flatMap((c) => [c.name, c.labelJa]), (n) => cols[kinds[n]].name);
    const steps = swapped.match(FETCH) || [];
    const body = swapped.split("\n").filter((l) => !/^説明/.test(l)).join("\n"), lost = excluded.filter((n) => kinds[n] && !body.includes(n));
    if (lost.length > 0 && steps.length === 1 && tableNames.length === 1 && !/または|もしくは/.test(steps[0])) {
        const add = lost.map((n) => `${cols[kinds[n]].name} が「${n}」以外`).join("で、"), step = steps[0];
        const fixed = /「[^」]*」/.test(step)
            ? step.replace(/(「[^」]*」[^\s「」、]*?)(?:の)?([ \t]*(?:レコード|行|データ)を)/, (_all, cond, tail) => `${/ない$|い$/.test(cond) ? cond.replace(/い$/, "く") : cond + "で"}、${add}の${tail.trim()}`)
            : /全件|全行|全て|すべて|一覧|テーブル/.test(step) ? step.replace(/^([ \t]*-[ \t]*["']?).*?(を[^を]*取得する)/, (_all, head, tail) => `${head}${tableNames[0]} テーブルから、${add}のレコード${tail}`) : step;
        return swapped.replace(step, () => fixed);
    }
    const only = Object.keys(kinds), from = steps[0]?.match(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)(?:から、(?=.*(?:レコード|行)を)|の全件を)(.*)$/);
    if (only.length === 1 && !excluded.includes(only[0]) && steps.length === 1 && tableNames.length === 1 && from && from[1].includes(tableNames[0]) && !/または|もしくは/.test(steps[0]) && unionParts(request).length === 0 && namePairs(request).length === 0
        && !swapped.split("\n").some((l) => (l === steps[0] || /場合/.test(l)) && l.includes(only[0]))) {
        const cond = `${cols[kinds[only[0]]].name} が「${only[0]}」`;
        return swapped.replace(steps[0], () => `${from[1]}から、${cond}${steps[0].includes("の全件を") ? "のレコードを" : "で、"}${from[2]}`);
    }
    const pair = unionParts(request).map((p) => p.map(unionKey)).find(([p, q]) => kinds[p] && kinds[q])
        || namePairs(request).find(([p, q]) => kinds[p] && kinds[p] === kinds[q] && only.length === 2);
    if (!pair || steps.length !== 1 || tableNames.length !== 1) return swapped;
    const step = steps[0], values = [...step.matchAll(/「([^」]*)」/g)].map((m) => m[1]), conds = pair.map((v) => `${cols[kinds[v]].name} が「${v}」`);
    // 条件が無く、並び順だけがある手順（「全件を qty の降順に取得する」）は、並び順を残して条件を足す
    const sorted = step.match(/^([ \t]*-[ \t]*["']?\S+[ \t]*テーブル)の全件を[ \t]*([^\s、。「」を]+[ \t]*の(?:昇|降)?順に取得する.*)$/);
    if (sorted && sorted[1].includes(tableNames[0])) return swapped.replace(step, () => `${sorted[1]}から、${kinds[pair[0]] === kinds[pair[1]] ? `${cols[kinds[pair[0]]].name} が「${pair[0]}」または「${pair[1]}」` : conds.join("または ")}のレコードを ${sorted[2]}`);
    if (values.some((v) => !pair.includes(v)) || /以外|でない|ではない|且つ|かつ|順/.test(step) || conds.every((c) => step.includes(c)) || (kinds[pair[0]] === kinds[pair[1]] && pair.every((v) => values.includes(v)))) return swapped;
    return swapped.replace(step, () => `${step.match(/^[ \t]*/)![0]}- ${tableNames[0]} テーブルから、${conds.join("または ")}のレコードを取得する`);
};

// 計算で出る値（合計・消費税等）を、帳票に無い差し込みへ書いている行を取り除く（2026-12-30）。必ずエラーで止まり、PDFができないため。
// 帳票の表が自動で計算する差し込み（「明細_sum_all」等）へ書いている行も同じ。依頼文が合計等を頼んでいる時は、黙って消さずに
// findReportCodeIssues の指摘に任せる。「客先」等、ほかの差し込みの取り違えかもしれない名前も触らない
export const removeUnknownTotalFields = (code: string, defs: ReportDef[], request: string): string => {
    const total = /合計|小計|総額|総計|税額|消費税/;
    let out = code;
    for (const b of code.matchAll(/(\w+)\s*=\s*await\s+vja\.report\.begin\s*\(\s*(["'`])((?:(?!\2).)*)\2/g)) {
        const def = defs.find((d) => d.name === b[3]);
        if (!def) continue;
        const sc = buildReportSchema(def);
        out = out.split("\n").filter((l) => {
            const m = l.replace(/\/\/.*$/, "").match(/^\s*(\w+)\.field\s*\(\s*(["'`])((?:(?!\2).)*)\2\s*,[^;]*\)\s*;?\s*$/);
            if (!m || m[1] !== b[1]) return true;
            return !((sc.computed || []).includes(m[3]) || (!sc.fields.includes(m[3]) && total.test(m[3]) && !total.test(request)));
        }).join("\n");
    }
    return out;
};
