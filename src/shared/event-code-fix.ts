// AIが生成したイベントのJSの、直し方が1つに決まる誤りをコードで直す（DOM非依存の純粋関数。標準モデルの7Bで確認したもの。2026-12-28）。
// 【AIメモ】AIへのやり直しは1回だけで、やり直した結果に別の誤りが出ることがある。正しい形が決まるものは、やり直しを使わずここで直す。
//  直してよいか決まらない形（return を含む等）は、触らずそのまま返す。

// 文字列・コメントの中身を同じ長さの空白に置き換える（かっこの対応を数えるため）。${…}の中も空白にする
const blank = (code: string): string =>
    code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g, (s) => s.replace(/[^\n]/g, " "));

// open の位置の { に対応する } の位置（無ければ -1）
const closeOf = (b: string, open: number): number => {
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
