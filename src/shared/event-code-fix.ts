// AIが生成したイベントのJSの、直し方が1つに決まる誤りをコードで直す（DOM非依存の純粋関数。標準モデルの7Bで確認したもの。2026-12-28）。
// 【AIメモ】AIへのやり直しは1回だけで、やり直した結果に別の誤りが出ることがある。正しい形が決まるものは、やり直しを使わずここで直す。
//  直してよいか決まらない形（return を含む等）は、触らずそのまま返す。

// 文字列・コメントの中身を同じ長さの空白に置き換える（かっこの対応を数えるため）。${…}の中も空白にする
export const blank = (code: string): string =>
    code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g, (s) => s.replace(/[^\n]/g, " "));

// open の位置の { に対応する } の位置（無ければ -1）
export const closeOf = (b: string, open: number): number => {
    for (let i = open, n = 0; i < b.length; i++) {
        if (b[i] === "{") n++;
        else if (b[i] === "}" && --n === 0) return i;
    }
    return -1;
};

// rows.forEach(async (row, i) => { … await … }) を for...of にする。forEachは中の処理の終わりを待たないので、
// 帳票の明細が空のままPDFを作る、更新が終わる前に「完了」と出る、失敗してもcatchに来ない、が起きる
export const fixAsyncForEach = (code: string): string => {
    let out = code;
    const re = /(^|[;{}\n])([ \t]*)((?:[\w$]+)(?:\.[\w$]+)*)\.forEach\(\s*async\s*(?:\(\s*([\w$]+)\s*(?:,\s*([\w$]+)\s*)?\)|([\w$]+))\s*=>\s*\{/g;
    for (let from = 0; ;) {
        const b = blank(out);
        re.lastIndex = from;
        const m = re.exec(b);
        if (!m) return out;
        const open = m.index + m[0].length - 1, close = closeOf(b, open);
        const end = close < 0 ? null : b.slice(close + 1).match(/^\s*\)[ \t]*;?/);
        // 中の return は、for...of では関数ごと抜けてしまう
        if (!end || /\breturn\b/.test(b.slice(open, close))) { from = open; continue; }
        const v = m[4] || m[6];
        const head = m[5] ? `for (const [${m[5]}, ${v}] of ${m[3]}.entries()) {` : `for (const ${v} of ${m[3]}) {`;
        out = out.slice(0, m.index) + m[1] + m[2] + head + out.slice(open + 1, close + 1) + out.slice(close + 1 + end[0].length);
        from = m.index + m[1].length + m[2].length + head.length;
    }
};

// 1行ごとに帳票を新しく作る繰り返し（「注文1件につき1枚」）で、行番号に繰り返しの番号を使っているものを、0行目に直す（2026-12-31）。
// （for (let i…) { const doc = await vja.report.begin(…); doc.cell("明細", i, …) } → doc.cell("明細", 0, …)）。
// 2枚目以降の明細の先頭に、空の行ができるため。その帳票への書き込みが、どれも同じ番号の時だけ。中の繰り返しが同じ名前の番号を使う時は変えない
export const fixRowNoOfNewReport = (code: string): string => {
    const b = blank(code), edits: { at: number; len: number }[] = [];
    const LOOP = /\bfor\s*\(\s*(?:let|var)\s+([\w$]+)\s*=\s*0\s*;[^{};]*;[^{};]*\)\s*\{|\bfor\s*\(\s*(?:const|let|var)\s*\[\s*([\w$]+)\s*,\s*[\w$]+\s*\]\s+of\s+[^{};]*\.entries\(\)\s*\)\s*\{/g;
    for (const m of b.matchAll(LOOP)) {
        const v = (m[1] || m[2]).replace(/\$/g, "\\$&"), open = m.index! + m[0].length - 1, end = closeOf(b, open);
        if (end < 0) continue;
        const body = b.slice(open, end), begins = [...body.matchAll(/(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)];
        if (begins.length !== 1 || /\bfor\s*\(|\bwhile\s*\(|\.(?:forEach|map|entries)\s*\(/.test(body.slice(1))) continue;
        const doc = begins[0][1].replace(/\$/g, "\\$&");
        const cells = [...body.matchAll(new RegExp(`(?<![\\w$.])${doc}\\.(?:cell|row)\\s*\\(\\s*,?\\s*`, "g"))].map((c) => {
            const at = open + c.index!, a = code.slice(at).match(new RegExp(`^${doc}\\.(?:cell|row)\\s*\\(\\s*(["'\`])(?:(?!\\1).)*\\1\\s*,\\s*(?=${v}\\s*,)`));
            return a ? { at: at + a[0].length, len: (m[1] || m[2]).length } : null;
        });
        if (cells.length > 0 && cells.every((c) => c)) edits.push(...(cells as { at: number; len: number }[]));
    }
    return edits.sort((p, q) => q.at - p.at).reduce((t, e) => t.slice(0, e.at) + "0" + t.slice(e.at + e.len), code);
};

// アプリに無い lodash の _.groupBy(rows, "customer") を、普通のJSに直す（2026-12-31）。「_ is not defined」で必ず止まるため。
// 分ける基準が列名か、(x) => x.customer の形の時だけ。コードが自分で _ を用意している時は変えない
export const fixLodashGroupBy = (code: string): string => {
    const b = blank(code);
    if (/\b(?:const|let|var|function)\s+_(?![\w$])|(?<![\w$.])_\s*=(?!=)|\(\s*_\s*[,)]|,\s*_\s*[,)]|(?<![\w$.])_\s*=>/.test(b)) return code;
    return code.replace(/(?<![\w$.])_\.groupBy\(\s*([\w$]+(?:\.[\w$]+)*)\s*,\s*(?:(["'`])([A-Za-z_$][\w$]*)\2|\(?\s*([\w$]+)\s*\)?\s*=>\s*([\w$]+)\.([\w$]+))\s*\)/g, (all, list, _q, name, arg, used, prop, at) =>
        b[at] !== "_" || (arg && arg !== used) ? all : `${list}.reduce((groups, x) => { (groups[x.${name || prop}] ||= []).push(x); return groups; }, {})`);
};

// 帳票の明細の行番号に、行のデータの値（row.id）を使っているものを、何行目かに直す
// （doc.cell("明細", row.id, …) → rows.indexOf(row)）。idは0からの連番ではないので、明細に空の行ができる
export const fixReportRowNumbers = (code: string): string => {
    const docs = [...code.matchAll(/([\w$]+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)].map((m) => m[1]);
    if (docs.length === 0) return code;
    const from = new Map<string, Set<string>>();
    const add = (v: string, list: string) => from.set(v, (from.get(v) || new Set()).add(list));
    for (const m of code.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s+([\w$]+)\s+of\s+([\w$]+)\s*\)/g)) add(m[1], m[2]);
    for (const m of code.matchAll(/([\w$]+)\.forEach\(\s*(?:async\s*)?\(?\s*([\w$]+)\s*(?:,\s*[\w$]+\s*)?\)?\s*=>/g)) add(m[2], m[1]);
    return code.replace(/\b([\w$]+)(\.(?:cell|row)\s*\(\s*(["'`])(?:(?!\3).)*\3\s*,\s*)([\w$]+)\.id\b(?=\s*,)/g, (all, doc, mid, _q, v) => {
        const lists = [...(from.get(v) || [])];
        return docs.includes(doc) && lists.length === 1 ? `${doc}${mid}${lists[0]}.indexOf(${v})` : all;
    });
};

// 表の部品の値（行の配列）に付けた .items / .rows / .data を取り除く（vja.widget.get("表").items → vja.widget.get("表")）。
// 配列にこの名前の値は無く、必ずundefinedになって次の行で止まる。gridNames=表の部品の名前。
// 変数は、表の値を1回だけ入れたものに限る（別の値を入れ直す変数は触らない）
export const fixGridArrayAccess = (code: string, gridNames: string[]): string => {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (gridNames.length === 0) return code;
    const get = `\\bvja\\.widget\\.get\\s*\\(\\s*(["'\`])(?:${gridNames.map(esc).join("|")})\\1\\s*\\)`;
    const tail = "\\s*\\??\\.\\s*(?:items|rows|data)\\b(?!\\s*(?:\\(|=[^=]))";
    let out = code.replace(new RegExp(`(${get.replace("\\1", "\\2")})${tail}`, "g"), "$1");
    const b = blank(out);
    const names = [...out.matchAll(new RegExp(`\\b(?:var|let|const)\\s+([\\w$]+)\\s*=\\s*(?:await\\s+)?${get.replace("\\1", "\\2")}\\s*(?:\\|\\|\\s*\\[\\s*\\]\\s*)?(?:;|\\n)`, "g"))]
        .map((m) => m[1]).filter((v) => (b.match(new RegExp(`(?<![\\w$.])${esc(v)}\\s*=(?![=>])|[(,]\\s*${esc(v)}\\s*(?:,[^()]*)?\\)\\s*=>|(?<![\\w$.])${esc(v)}\\s*=>`, "g")) || []).length === 1);
    for (const v of new Set(names)) {
        // 文字列・コメントの中は変えない（位置は空白にしたコードで探す）
        const hits = [...blank(out).matchAll(new RegExp(`(?<![\\w$.])${esc(v)}(${tail})`, "g"))];
        for (const h of hits.reverse()) out = out.slice(0, h.index! + v.length) + out.slice(h.index! + h[0].length);
    }
    return out;
};

// 「分類がBの商品を…」の依頼で、入力欄を読んで「B」の時だけ検索するコードを、固定の値で検索する形に直す
// （var c = vja.widget.get("edtCategory"); if (c === "B") { …query(sql, [c]) } → var c = "B";）。入力欄が空だと何も起きないため。
// 対象は、その変数を1つの固定の文字とだけ比べ、同じ変数か同じ文字を [ ] の中（SQLの値）にも使い、文字が依頼文にあり、
// 依頼文に入力・選択などの語が無い時に限る。
// 比べる文字が無くても、YAMLの手順が「category が「A」のレコードを取得する」と固定の値を決めていて、SQLの値がその列の1つだけなら、
// 同じように直す（2026-12-29）。不要になる「入力が空なら終わる」の判定も外す
export const fixFixedConditionInput = (code: string, request: string, yamlText = ""): string => {
    if (!request.trim() || /入力|選択|選ん|欄|画面|フォーム/.test(request) || !/\bvja\.db\.query\s*\(/.test(code)) return code;
    const steps = [...yamlText.matchAll(/^[ \t]*-.*?([A-Za-z_]\w*)[ \t]*[がは][ \t]*「([^」]+)」[ \t]*の(?:レコード|行|データ).*取得する/gm)];
    const [col, value] = steps.length === 1 ? [steps[0][1], steps[0][2]] : ["", ""];
    const oneCond = col && request.includes(value) && (code.match(/\?(?=[^"'`\n]*["'`])/g) || []).length === 1 && new RegExp(`\\bWHERE\\s+${col}\\s*=\\s*\\?`, "i").test(code);
    const guards: string[] = [];
    const out = code.replace(/\b((?:var|let|const)\s+([\w$]+)\s*=\s*)vja\.widget\.get\s*\(\s*(["'`])[^"'`]*\3\s*\)(?=\s*;)/g, (all, head, v) => {
        const e = v.replace(/\$/g, "\\$&");
        const cmp = new Set([...code.matchAll(new RegExp(`(?<![\\w$.])${e}\\s*[!=]==?\\s*(["'\`])([^"'\`]+)\\1`, "g"))].map((m) => m[2]));
        const lit = [...cmp][0];
        if (cmp.size === 0 && oneCond && new RegExp(`\\[\\s*${e}\\s*,?\\s*\\]`).test(code)) {
            guards.push(e);
            return head + JSON.stringify(value);
        }
        const used = cmp.size === 1 && (new RegExp(`\\[[^\\]"'\`]*(?<![\\w$.])${e}(?![\\w$])[^\\]"'\`]*\\]`).test(code) || new RegExp(`\\[\\s*(["'\`])${lit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1\\s*,?\\s*\\]`).test(code));
        return used && request.includes(lit) ? head + JSON.stringify(lit) : all;
    });
    return guards.reduce((s, e) => s.replace(new RegExp(`^[ \\t]*if\\s*\\(\\s*!${e}\\s*\\)\\s*\\{[^{}]*\\breturn\\b[^{}]*\\}[ \\t]*\\n?`, "gm"), ""), out);
};

// 境目の値の書き方（「200以上」「100円より高く」）。1=値 2=言い方。「1件以上」等の件数と、「1万円以上」等の漢数字の付く値は対象外
const BOUNDARY = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)(["'」』]?\s*(?![件行万千百億])[^\s\d、。,.「」以未よを超]{0,3}?["'」』]?\s*)(以上|以下|未満|を?超え|より[ 　も]*(?:大き|多|高|上|小さ|少な|安|低|下))/g;
const isUpper = (word: string): boolean => /以上|未満|小さ|少な|安|低|より.*下/.test(word);
const half = (s: string): string => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
// 値 → 境目が大きい側か（「200以上」「200未満」はtrue、「200以下」「200より大きい」はfalse、両方の書き方がある値はnull）
const boundariesOf = (text: string): Map<number, boolean | null> => {
    const map = new Map<number, boolean | null>();
    for (const m of half(text).matchAll(BOUNDARY)) {
        const n = Number(m[1].replace(/,/g, "")), up = isUpper(m[3]);
        map.set(n, map.has(n) && map.get(n) !== up ? null : up);
    }
    return map;
};

// 依頼文にある、境目の値の条件（value=値、text=「単価が200円未満」。labels=列の日本語名）
export const boundaryConditions = (request: string, labels: string[]): { value: number; text: string }[] =>
    [...half(request).matchAll(BOUNDARY)].map((m) => {
        const before = half(request).slice(Math.max(0, m.index! - 12), m.index!);
        const col = labels.filter((l) => l && before.includes(l)).sort((p, q) => before.lastIndexOf(q) - before.lastIndexOf(p))[0];
        return { value: Number(m[1].replace(/,/g, "")), text: (col ? before.slice(before.lastIndexOf(col)) : "") + m[0] + (/超え$/.test(m[3]) ? "る" : /き|高|多|安|低|な$/.test(m[3].slice(-1)) ? "い" : "") };
    });

// AIが書いた手順の「150以上」を、依頼文の「150円を超える」に合わせて「150より大きい」にする（2026-12-30）。
// 7Bは「より高い・超える・より多い」を「以上」と書くことがあり、ちょうど150の行が余計に載るため。
// 手順を作った直後だけに使う（人が書き直した手順には使わない）。依頼文に両方の書き方がある値は触らない
export const fixBoundaryWords = (yamlText: string, request: string): string => {
    const upper = boundariesOf(request);
    if (upper.size === 0) return yamlText;
    return yamlText.replace(new RegExp(BOUNDARY.source + "(い|く|る|て)?(の|である|で(?!す|は))?", "g"), (all, num, mid, word, tail = "", post = "") => {
        const up = upper.get(Number(num.replace(/,/g, "")));
        if (up === undefined || up === null || isUpper(word) === up) return all;
        const than = (w: string) => mid + "より" + w + (post === "で" ? "く" : "い");
        if (word === "以上") return num + than("大き");
        if (word === "以下") return num + mid + "未満" + tail + post;
        if (word === "未満") return num + mid + "以下" + tail + post;
        // 「150より大きい」→「150以上の」、「150より大きく」→「150以上で」
        return num + mid + (/大き|多|高|上|超/.test(word) ? "以上" : "以下") + (tail === "く" || tail === "て" ? "で" : "の");
    });
};

// 1度だけ値を入れた変数の、中身が始まる位置（別の値を入れ直す・足す変数は -1）
const valueAt = (code: string, b: string, v: string): number => {
    const e = v.replace(/\$/g, "\\$&"), sets = [...b.matchAll(new RegExp(`(?<![\\w$.])${e}\\s*(?:=(?![=>])|[-+*/]=|\\+\\+|--|\\.(?:push|unshift|splice)\\b|\\[[^\\]]*\\]\\s*=(?!=))`, "g"))];
    if (sets.length !== 1 || !sets[0][0].endsWith("=")) return -1;
    const at = sets[0].index! + sets[0][0].length;
    return at + code.slice(at).search(/\S|$/);
};
type SqlUse = { sql: string; at: number; list?: { at: number; text: string; items: string[]; name?: string } };
// コードの中のSQLの文字列と、一緒に渡している値の配列（query・execute へ、SQLと値を直接か変数で渡しているもの）
const sqlUses = (code: string, b: string): SqlUse[] => [...code.matchAll(/(["'`])\s*(?:SELECT|UPDATE|DELETE)\b(?:\\[\s\S]|(?!\1)[^\\])*\1/gi)].map((m) => {
    const sql = m[0], at = m.index!, end = at + sql.length;
    let arg = -1; // 2つ目の引数の位置
    const direct = code.slice(end).match(/^\s*,\s*/), name = code.slice(0, at).match(/([\w$]+)\s*=\s*$/)?.[1];
    if (direct) arg = end + direct[0].length;
    else if (name && valueAt(code, b, name) === at) {
        const call = code.match(new RegExp(`\\.(?:query|execute)\\s*\\(\\s*${name.replace(/\$/g, "\\$&")}\\s*,\\s*`));
        if (call) arg = call.index! + call[0].length;
    }
    if (arg < 0) return { sql, at };
    const v = code.slice(arg).match(/^([A-Za-z_$][\w$]*)\s*[,)]/)?.[1], from = v ? valueAt(code, b, v) : arg;
    const list = from < 0 ? null : code.slice(from).match(/^\[([^[\](){}]*)\]/);
    return list ? { sql, at, list: { at: from, text: list[0], items: list[1].split(",").map((s) => s.trim()).filter(Boolean), name: v } } : { sql, at };
});
// 値の配列の1つが、決まった数字・文字ならその中身（変数なら、1度だけ入れた値を見る）
const literalOf = (code: string, b: string, item: string): string | undefined => {
    const at = /^[A-Za-z_$][\w$]*$/.test(item) ? valueAt(code, b, item) : -1;
    const m = (at >= 0 ? code.slice(at) : item + ";").match(/^(?:(["'])((?:(?!\1)[^\\\n])*)\1|(\d+(?:\.\d+)?))\s*(?:[;\n]|$)/);
    return m ? m[2] ?? m[3] : undefined;
};

// 「単価が200以上」を price > 200 と書く等、境目の値を含む・含まないの取り違えを直す（2026-12-30）。
// ちょうど200の行が、エラーも無く抜ける・余計に載るため。7Bは、同じ手順でも前後の文しだいで「以上」を > と書く。
// text=依頼文・YAML・追加指示。「200以上」「200未満」なら境目の200は大きい側（>= と <）、「200以下」「200より大きい」なら小さい側（<= と >）。
// 両方の書き方がある値（依頼文とYAMLが食い違う時や、手順を人が書き直した時も）は、どちらが正しいか決まらないので触らない。
// 直すのは、JSの比較（.length と for の行を除く）と、SQLの 列 > 200 ／ 列 > ? ／ 列 BETWEEN ? AND ?（値が数字に決まる時）
export const fixBoundaryCompare = (code: string, text: string): string => {
    const upper = boundariesOf(text);
    if (upper.size === 0) return code;
    const fixOp = (op: string, n: number): string => {
        const up = upper.get(n);
        return up === undefined || up === null ? op : op[0] === ">" ? (up ? ">=" : ">") : (up ? "<" : "<=");
    };
    const edits: { at: number; len: number; op: string }[] = [];
    const push = (at: number, op: string, n: number) => { const to = fixOp(op, n); if (to !== op) edits.push({ at, len: op.length, op: to }); };
    const LIT = /([\w$)\]]\s*)([<>]=?)(\s*)(\d+(?:\.\d+)?)(?![\w.])/g;
    // JSの比較。文字列・コメントの中（<b>200</b> 等）は見ない
    const b = blank(code);
    for (const m of b.matchAll(LIT)) {
        const line = b.slice(b.lastIndexOf("\n", m.index) + 1, m.index! + m[1].length);
        if (!/\.length\s*$/.test(line) && !/\bfor\s*\(/.test(line)) push(m.index! + m[1].length, m[2], Number(m[4]));
    }
    // SQL
    for (const { sql, at, list } of sqlUses(code, b)) {
        for (const x of sql.matchAll(LIT)) push(at + x.index! + x[1].length, x[2], Number(x[4]));
        // 列 BETWEEN 100 AND 200 は両端を含む。含まない端がある時だけ、列 > 100 AND 列 <= 200 の形にする
        const between = (x: RegExpMatchArray, lo?: number, hi?: number) => {
            if (lo === undefined || hi === undefined || (upper.get(lo) !== false && upper.get(hi) !== true)) return;
            edits.push({ at: at + x.index!, len: x[0].length, op: `${x[1]} ${fixOp(">=", lo)} ${x[2]} AND ${x[1]} ${fixOp("<=", hi)} ${x[3]}` });
        };
        const ranges = [...sql.matchAll(/(?<![\w.]|\bNOT\s+)((?!NOT\b)[\w.]+)\s+BETWEEN\s+(\?|\d+(?:\.\d+)?)\s+AND\s+(\?|\d+(?:\.\d+)?)(?![\w.])/gi)];
        for (const x of ranges) if (x[2] !== "?" && x[3] !== "?") between(x, Number(x[2]), Number(x[3]));
        const marks = [...sql.matchAll(/([<>]=?)?(\s*)\?/g)];
        if (!marks.some((x) => x[1]) && !ranges.some((x) => x[2] === "?" && x[3] === "?")) continue;
        if (list?.items.length !== marks.length) continue;
        const nums = list.items.map((x) => { const v = literalOf(code, b, x); return v !== undefined && /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : undefined; });
        marks.forEach((x, i) => { if (x[1] && nums[i] !== undefined) push(at + x.index!, x[1], nums[i]!); });
        for (const x of ranges) if (x[2] === "?" && x[3] === "?") {
            const k = (sql.slice(0, x.index).match(/\?/g) || []).length;
            between(x, nums[k], nums[k + 1]);
        }
    }
    return edits.sort((p, q) => q.at - p.at).reduce((s, e) => s.slice(0, e.at) + e.op + s.slice(e.at + e.len), code);
};

// 条件に合う行だけを明細へ書く繰り返しで、行番号に繰り返しの番号を使っているものを、書いた行だけを数える番号に直す（2026-12-30）
// （rows.forEach((x, i) => { if (x.price > 100) { doc.cell("明細", i, …) } }) → let rowNo = 0; … doc.cell("明細", rowNo, …); rowNo++;）。
// 飛ばした行の番号が空き、明細の途中に空の行ができるため。continue（forEachではreturn）で飛ばす形も同じ。
// 対象は、その表への書き込みがすべて同じ { } の中にあり、行番号が0から始まる繰り返しの番号（か 一覧.indexOf(行)）だけの時。
// 行番号に、実在しない doc.rowCount 等（undefinedになり、エラーで止まる）を使っているものも、同じ番号に直す。
// 後に合計の行を足す等、ほかの行番号でも書いている表は触らない。依頼文が空の行を頼んでいる時も変えない
export const fixSkippedReportRows = (code: string, request = ""): string => {
    if (/空行|空の行|空白の?行|行(?:目)?を?(?:空け|あけ|空に)/.test(request)) return code;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const docs = [...new Set([...code.matchAll(/([\w$]+)\s*=\s*await\s+vja\.report\.begin\s*\(/g)].map((m) => m[1]))];
    let out = code;
    for (const doc of docs) {
        const call = new RegExp(`(?<![\\w$.])${esc(doc)}\\.(?:cell|row)\\s*\\(`, "g");
        const tables = new Set([...out.matchAll(new RegExp(call.source + `\\s*(["'\`])((?:(?!\\1).)*)\\1`, "g"))].map((m) => m[2]));
        for (const table of tables) {
            const b = blank(out);
            const calls = [...b.matchAll(call)].map((m) => {
                const at = m.index! + m[0].length, a = out.slice(at).match(/^\s*(["'`])((?:(?!\1).)*)\1\s*,\s*([\w$]+(?:\.indexOf\(\s*[\w$]+\s*\)|\.\w+(?:\(\s*(?:(["'])[^"'()]*\4\s*)?\))?)?)\s*(?=,)/);
                return { at: m.index!, name: a?.[2], row: a?.[3], rowAt: a ? at + a[0].lastIndexOf(a[3]) : -1 };
            });
            // 表の名前か行番号が読み取れない書き込みがある時は、どの表か分からないので触らない
            const mine = calls.filter((c) => c.name === table);
            if (calls.some((c) => c.name === undefined) || mine.some((c) => c.row !== mine[0].row)) continue;
            // その位置を囲む { の並び（内側が後ろ）
            const opens = (pos: number): number[] => {
                const st: number[] = [];
                for (let i = 0; i < pos; i++) { if (b[i] === "{") st.push(i); else if (b[i] === "}") st.pop(); }
                return st;
            };
            const st = opens(mine[0].at), block = st[st.length - 1];
            if (block === undefined || mine.some((c) => opens(c.at).pop() !== block)) continue;
            // 外側へたどり、その番号の繰り返しを探す。間にあってよいのは if / else だけ
            const fake = new RegExp(`^${esc(doc)}\\.(?!(?:size|isLimited)\\b)`).test(mine[0].row!);
            if (!fake && /\.(?!indexOf\()/.test(mine[0].row!)) continue;
            const ix = mine[0].row!.match(/^([\w$]+)\.indexOf\(\s*([\w$]+)\s*\)$/), v = esc(ix ? ix[2] : mine[0].row!), list = ix ? esc(ix[1]) : "";
            const loops = ix
                ? [`for\\s*\\(\\s*(?:const|let|var)\\s+${v}\\s+of\\s+${list}\\s*\\)`, `(?<![\\w$.])${list}\\.forEach\\(\\s*\\(?\\s*${v}\\s*(?:,\\s*[\\w$]+\\s*)?\\)?\\s*=>`]
                : [`for\\s*\\(\\s*(?:let|var)\\s+${v}\\s*=\\s*0\\s*;[^{};]*;[^{};]*\\)`, `for\\s*\\(\\s*const\\s*\\[\\s*${v}\\s*,\\s*[\\w$]+\\s*\\]\\s+of\\s+[^{};]*\\.entries\\(\\)\\s*\\)`, `\\.forEach\\(\\s*\\(\\s*[\\w$]+\\s*,\\s*${v}\\s*\\)\\s*=>`];
            if (fake) loops.splice(0, 9, `for\\s*\\((?:[^(){}]|\\([^(){}]*\\))*\\)`, `\\.forEach\\(\\s*(?:\\([^(){}]*\\)|[\\w$]+)\\s*=>`);
            const loopRe = new RegExp(`(?:${loops.join("|")})\\s*$`);
            let loop = -1, at = -1;
            for (let k = st.length - 1; k >= 0; k--) {
                const head = b.slice(0, st[k]), m = head.match(loopRe);
                if (m) { loop = st[k]; at = m.index!; break; }
                if (!/\belse\s*$/.test(head) && !/\bif\s*\((?:[^(){};]|\((?:[^(){};]|\([^(){};]*\))*\))*\)\s*$/.test(head)) break;
            }
            if (loop < 0) continue;
            const end = closeOf(b, block), first = Math.min(...mine.map((c) => c.at));
            // 書いた後に抜ける文があると、番号を増やせない。帳票を行ごとに作り直す形も対象外
            if (end < 0 || /\b(?:continue|return|break)\b/.test(b.slice(first, end)) || new RegExp(`(?<![\\w$.])${esc(doc)}\\s*=(?!=)`).test(b.slice(loop, closeOf(b, loop)))) continue;
            const skip = /^\.|^[\w$]+\.forEach/.test(b.slice(at)) ? "return" : "continue";
            if (!fake && block === loop && !new RegExp(`\\bif\\s*\\([^{};]*\\)\\s*(?:\\{[^{}]*)?\\b${skip}\\b`).test(b.slice(loop, first))) continue;
            // 繰り返しの文の先頭（直前の ; { } の次）。else の後ろや、式の途中には入れられない
            const from = Math.max(b.lastIndexOf(";", at - 1), b.lastIndexOf("{", at - 1), b.lastIndexOf("}", at - 1)) + 1;
            const start = from + b.slice(from).search(/\S/);
            if (/^(?:else\b|[).,])/.test(b.slice(start))) continue;
            let name = "rowNo";
            for (let k = 2; new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(out); k++) name = "rowNo" + k;
            const pad = (p: number) => out.slice(out.lastIndexOf("\n", p - 1) + 1).match(/^[ \t]*/)![0];
            const edits = [{ at: start, len: 0, to: `let ${name} = 0;\n${pad(start)}` }, { at: end, len: 0, to: `${/[;}]\s*$/.test(b.slice(0, end)) ? "" : ";"} ${name}++;\n${pad(end)}` }, ...mine.map((c) => ({ at: c.rowAt, len: c.row!.length, to: name }))];
            out = edits.sort((p, q) => q.at - p.at).reduce((s, e) => s.slice(0, e.at) + e.to + s.slice(e.at + e.len), out);
        }
    }
    return out;
};

// SQLへ値を直接書いたのに、渡す値の配列にも残っているもの（"… customer = '山田商店' AND qty >= ?" に ["山田商店", 3]）から、
// 余った値を外す（2026-12-30）。数が合わず、必ずエラーで止まるため。余りの数と、SQLに直接書かれた値の数がちょうど合う時だけ
export const fixExtraSqlParams = (code: string): string => {
    const b = blank(code), edits: { at: number; len: number; to: string }[] = [];
    for (const { sql, list } of sqlUses(code, b)) {
        if (!list || (list.name && (b.match(new RegExp(`(?<![\\w$.])${list.name.replace(/\$/g, "\\$&")}(?![\\w$])`, "g")) || []).length !== 2)) continue;
        const inner = sql.slice(1, -1), marks = inner.replace(/'[^']*'|"[^"]*"/g, "").split("?").length - 1;
        const extra = list.items.filter((x) => {
            const v = literalOf(code, b, x);
            return v !== undefined && v !== "" && (/^\d/.test(v) && !/["']/.test(x) ? new RegExp(`[=<>]\\s*${v.replace(".", "\\.")}(?![\\w.])`).test(inner) : inner.includes(`'${v}'`) || inner.includes(`"${v}"`));
        });
        if (list.items.length <= marks || list.items.length - extra.length !== marks) continue;
        edits.push({ at: list.at, len: list.text.length, to: `[${list.items.filter((x) => !extra.includes(x)).join(", ")}]` });
    }
    return edits.sort((p, q) => q.at - p.at).reduce((s, e) => s.slice(0, e.at) + e.to + s.slice(e.at + e.len), code);
};

// 依頼文の「Ａの注文とＢの注文」の、ＡとＢ
export const unionParts = (request: string): [string, string][] =>
    [...request.matchAll(/([^、。\n]+?)の(注文|商品|明細|売上|取引|伝票|仕入|記録|行|データ|レコード)と、?([^、。\n]+?)の\2/g)].map((m) => [m[1], m[3]]);

// 「単価200円の注文と数量2個の注文」（どちらかに当てはまる注文）を、price = 200 AND qty = 2（両方に当てはまる注文）と書く誤りを、
// OR に直す（2026-12-31）。1行も当たらず、明細が空になるため。SQLの WHERE か JSの条件がちょうど2つで、2つの値が、
// 依頼文の「Ａの注文」と「Ｂの注文」に1つずつ分かれている時だけ
export const fixUnionCondition = (code: string, request: string): string => {
    const text = request.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const pairs = unionParts(text);
    if (pairs.length === 0) return code;
    const has = (s: string, v: string) => (/^\d/.test(v) ? [...s.matchAll(/\d+(?:\.\d+)?/g)].some((m) => Number(m[0]) === Number(v)) : s.includes(v));
    const split = (v?: string, w?: string) => !!v && !!w && pairs.some(([p, q]) => (has(p, v) && !has(q, v) && has(q, w) && !has(p, w)) || (has(q, v) && !has(p, v) && has(p, w) && !has(q, w)));
    const unquote = (v: string) => v.replace(/^(["'])(.*)\1$/, "$2");
    const b = blank(code), edits: { at: number; len: number; to: string }[] = [];
    const VAL = `(\\?|\\d+(?:\\.\\d+)?|'[^']*')`, ONE = `[\\w.]+\\s*(?:=|[<>]=?)\\s*${VAL}`;
    for (const { sql, at, list } of sqlUses(code, b)) {
        const m = sql.match(new RegExp(`(\\bWHERE\\s+${ONE}\\s+)AND(\\s+)${ONE}(?=\\s*(?:ORDER\\b|LIMIT\\b|;|["'\`]?$))`, "i"));
        if (!m) continue;
        let k = (sql.slice(0, m.index).match(/\?/g) || []).length;
        const marks = (sql.match(/\?/g) || []).length;
        const value = (v: string) => (v !== "?" ? unquote(v) : list && list.items.length === marks ? literalOf(code, b, list.items[k++]) : undefined);
        const v = value(m[2]), w = value(m[4]);
        if (split(v, w)) edits.push({ at: at + m.index! + m[1].length, len: 3, to: "OR" });
    }
    const LIT = `(\\d+(?:\\.\\d+)?|"[^"\\n]*"|'[^'\\n]*')`, CMP = `[\\w$]+(?:\\.[\\w$]+)+\\s*(?:===?|[<>]=?)\\s*${LIT}`;
    for (const m of code.matchAll(new RegExp(`((?:\\(|=>|\\breturn)\\s*${CMP}\\s*)&&\\s*${CMP}(?=\\s*[);])`, "g"))) {
        const at = m.index! + m[1].length;
        if (b.slice(at, at + 2) === "&&" && split(unquote(m[2]), unquote(m[3]))) edits.push({ at, len: 2, to: "||" });
    }
    return edits.sort((p, q) => q.at - p.at).reduce((s, e) => s.slice(0, e.at) + e.to + s.slice(e.at + e.len), code);
};
