// 画面の基本の処理（登録・更新・削除・編集・戻る）で、標準モデルの7Bが毎回同じ形で間違える所をコードで直す（DOM非依存の純粋関数。2027-01-02）。
// 【AIメモ】小さな業務アプリを通しで作って見つけたもの。どれもエラーが出ないまま、違う行が消える・値が保存されない・アプリが終わる。
//  直し方が1つに決まる時だけ直す。依頼文にその通りの指示がある時（「画面を閉じる」「ラベルの文字を」等）は触らない。

import { blank, closeOf } from "./event-code-fix";

export type StepWidget = { name: string; tag: string; x?: number; y?: number; w?: number; h?: number; text?: string };
export type StepTable = { name: string; description?: string; columns: { name: string; labelJa?: string; type?: string; pk?: boolean; managed?: boolean }[] };
export type StepForm = { name: string; title?: string };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (s: string, flag = "g") => new RegExp(`(?<![A-Za-z0-9_])${esc(s)}(?![A-Za-z0-9_])`, flag);
const has = (text: string, name: string) => word(name, "").test(text);
const isInput = (w: StepWidget) => !["button", "label", "datagrid", "image", "groupBox", "progressbar", "progress", "qrcode", "markdown"].includes(w.tag);
// 名前の先頭の種別（txt・lbl等）と、_・大文字小文字の差を除いた語（txtCompanyName・company_name → companyname）
const stem = (s: string) => s.replace(/^[a-z]{2,4}(?=[A-Z])/, "").replace(/_/g, "").toLowerCase();

// 見出しのラベル→その入力欄。名前の語が同じか、同じ行のすぐ右にある入力欄を組とみなす（どちらも1つに決まる時だけ）
export const labelPairs = (widgets: StepWidget[]): Map<string, string> => {
    const inputs = widgets.filter(isInput), pairs = new Map<string, string>();
    for (const l of widgets.filter((w) => w.tag === "label")) {
        const same = inputs.filter((i) => stem(i.name) === stem(l.name));
        const mid = (w: StepWidget) => (w.y ?? 0) + (w.h ?? 0) / 2;
        const right = (w: StepWidget) => (w.x ?? 0) >= (l.x ?? 0) + (l.w ?? 0) - 4 && Math.abs(mid(w) - mid(l)) <= 12;
        const next = same.length ? same : [l].filter((w) => w.w && w.h && (w.text || "").trim()).flatMap(() =>
            widgets.filter((w) => w !== l && right(w)).sort((a, b) => (a.x ?? 0) - (b.x ?? 0)).slice(0, 1).filter(isInput));
        if (next.length === 1) pairs.set(l.name, next[0].name);
    }
    return pairs;
};

// 依頼文がラベルそのものを指しているか
const asksLabel = (request: string, label: string) => has(request, label) || /ラベル|見出し/.test(request);

// 手順が、入力欄の代わりに見出しのラベルを読み書きしている時に、入力欄へ直す（「取引先名」という見出しの文字で検索していた）
export const fixLabelAsInput = (yaml: string, request: string, widgets: StepWidget[]): string => {
    let out = yaml;
    for (const [label, input] of labelPairs(widgets)) {
        if (asksLabel(request, label) || !has(out, label)) continue;
        out = out.replace(new RegExp(word(label).source + "(\\s*)のテキスト", "g"), `${input}$1の値`).replace(word(label), input);
    }
    return out;
};

// JSも同じように直す。手順（利用者が書いた物を含む）がそのラベルを指している時は触らない
export const fixLabelAsInputInCode = (code: string, request: string, yaml: string, widgets: StepWidget[]): string => {
    let out = code;
    for (const [label, input] of labelPairs(widgets)) {
        if (asksLabel(request + "\n" + yaml, label)) continue;
        out = out.replace(new RegExp(`(\\bvja\\.widget\\.(?:get|set|getValue|setValue|getText|setText)\\s*\\(\\s*(["'\`]))${esc(label)}\\2`, "g"), `$1${input}$2`);
    }
    return out;
};

// 依頼文の「〜画面に戻る」の画面（1つに決まる時だけ）
const backTarget = (request: string, forms: StepForm[], current: string): StepForm | null => {
    const hit = forms.filter((f) => f.name !== current && [f.title, f.name].some((n) => n && new RegExp(esc(n) + "\\s*(?:の?画面|フォーム)?\\s*(?:に|へ)(?:もど|戻)").test(request)));
    // 「社員一覧画面に戻る」は、「一覧」と「社員一覧」の両方に当たる。長い名前の方を採る
    const title = (f: StepForm) => f.title || f.name, long = hit.sort((a, b) => title(b).length - title(a).length);
    return long.length && long.slice(1).every((f) => title(f).length < title(long[0]).length && title(long[0]).includes(title(f))) ? long[0] : null;
};

// 「取引先一覧画面に戻る」の依頼で、手順が「画面を閉じる」（アプリが終わる）や「戻るボタンのクリック」になっている時に、その画面を開く手順へ直す
export const fixReturnStep = (yaml: string, request: string, forms: StepForm[], current: string, widgets: StepWidget[]): string => {
    const to = backTarget(request, forms, current);
    if (!to || /閉じ|終了/.test(request)) return yaml;
    const go = `${(to.title || to.name).replace(/画面$/, "")}画面（${to.name}）を開く`;
    const backs = widgets.filter((w) => w.tag === "button" && /戻/.test(w.text || "") && !has(request, w.name)).map((w) => esc(w.name));
    const click = backs.length && !/クリック|ボタン/.test(request) ? `|["']?(?:${backs.join("|")})\\s*のクリックを呼び出す["']?` : "";
    return yaml.replace(new RegExp(`^([ \\t]*-[ \\t]*|正常終了:[ \\t]*)(?:["']?(?:この)?(?:画面|ウィンドウ|フォーム)を閉じる["']?${click})[ \\t]*$`, "gm"), (_, head) => head + go);
};

// 列→入力欄。入力欄の名前の語が列名と同じか、見出しの文字が列の日本語名と同じもの。主キーは「取引先ID」のように名前・見出しがIDで終わる欄
export const columnInputs = (widgets: StepWidget[], table: StepTable): { column: string; input: string; pk: boolean }[] => {
    const inputs = widgets.filter(isInput), pairs = labelPairs(widgets);
    const caption = (i: StepWidget) => widgets.filter((l) => pairs.get(l.name) === i.name).map((l) => (l.text || "").replace(/[\s:：*＊]/g, ""))[0] || "";
    const base = stem(table.name).replace(/ies$/, "y").replace(/s$/, "");
    return table.columns.filter((c) => !c.managed).flatMap((c) => {
        const byName = inputs.filter((i) => stem(i.name) === stem(c.name) || (c.pk && stem(i.name) === base + stem(c.name)));
        const hit = byName.length ? byName : inputs.filter((i) => c.labelJa && caption(i) === c.labelJa);
        return hit.length === 1 ? [{ column: c.name, input: hit[0].name, pk: !!c.pk }] : [];
    });
};

// 入力画面で、自動で番号が付く主キー（整数）の入力欄の名前。見出しが「ID」で終わる時だけ（「社員番号」等は利用者が決める番号）。
// 主キー自身の見出し（日本語名。無ければ「ID」・列名・「テーブルの説明＋ID」）の欄に限る。注文の画面の「取引先ID」は他の表のID。1つに決まらなければ空文字
export const findAutoIdInput = (widgets: StepWidget[], t: StepTable): string => {
    const pk = t.columns.find((c) => c.pk && /^INT/i.test(c.type || "")), label = pk ? pk.labelJa || "ID" : "";
    if (!pk || !/(?:ID|ＩＤ)$/i.test(label)) return "";
    const pairs = labelPairs(widgets), names = pk.labelJa ? [label] : [label, pk.name, (t.description || "") + "ID"];
    const ids = widgets.filter((l) => pairs.has(l.name) && names.some((n) => n.toLowerCase() === (l.text || "").replace(/[\s:：*＊]/g, "").toLowerCase())).map((l) => pairs.get(l.name)!);
    return ids.length === 1 ? ids[0] : "";
};

// 「customers テーブルに INSERT する」とだけ書かれた手順へ、画面の入力欄と対応する列をすべて書き足す（7Bは、手順に名前が出た列しか保存しない）。
// 依頼文が保存する列を決めている時（「会社名だけ」「電話番号を更新」）と、手順に列が書かれている時は触らない。
// 入力欄の値を保存するとは限らない登録（一覧の全行・CSVの取り込み・決まった値の登録・繰り返しの中）も触らない
export const addSaveColumns = (yaml: string, request: string, tables: StepTable[], widgets: StepWidget[]): string => {
    if (/だけ|のみ|一覧の|全行|各行|表の|CSV|ファイル|取り込|読み込|インポート|コピー|複製|「[^」]*」[^。]*件/i.test(request) || /繰り返/.test(yaml)) return yaml;
    let out = yaml;
    for (const t of tables) {
        const map = columnInputs(widgets, t), values = map.filter((m) => !m.pk), id = map.find((m) => m.pk);
        if (values.length < 2 || t.columns.some((c) => c.labelJa && new RegExp(esc(c.labelJa) + "\\s*を[^、。]{0,8}(?:更新|保存|登録|追加|変更|書き換え)").test(request))) continue;
        const list = values.map((m) => `${m.column} は ${m.input} の値`).join("、");
        const name = `(?<=-[ \\t]*["']?|(?:なら|れば|場合:?)[、 \\t]*)${esc(t.name)}[ \\t]*テーブル`;
        out = out.replace(new RegExp(`(${name}(?:に|へ))(?:新しい)?(?:レコードを|行を)?[ \\t]*(?:INSERT|追加|登録)[ \\t]*する(?=["']?[ \\t]*$)`, "gm"), `$1 INSERT する（${list}）`);
        out = out.replace(new RegExp(`${name}の(?:該当(?:する)?)?(?:レコード|行)を[ \\t]*(?:UPDATE|更新)[ \\t]*する(?=["']?[ \\t]*$)`, "gm"), (all) =>
            id ? `${t.name} テーブルの ${id.column} が ${id.input} の値のレコードを UPDATE する（${list}）` : `${all}（${list}）`);
    }
    return out;
};

// 「IDを受け取っていたら、その内容を入力欄に表示する」の依頼で、受け取り方（前の画面のパラメータ）を手順に書き、表示する欄の書き方と抜けを直す。
// key=前の画面が渡している名前（分からない時は customers → customerId）
export const fixReceivedId = (yaml: string, request: string, tables: StepTable[], widgets: StepWidget[], keys: string[]): string => {
    const ID = "(?:ID|id|ＩＤ|番号|コード)";
    if (tables.length !== 1 || keys.length > 1 || /パラメータ/.test(yaml) || !/表示|反映|読み込/.test(request)) return yaml;
    if (!new RegExp(`${ID}[^。]{0,8}(?:受け取|渡され|渡って|引き継)|(?:受け取った|渡された|引き継いだ)[^。、]{0,12}${ID}`).test(request)) return yaml;
    const t = tables[0], map = columnInputs(widgets, t), pk = t.columns.find((c) => c.pk), pkIn = map.find((m) => m.pk)?.input;
    if (!pk) return yaml;
    const single = t.name.replace(/ies$/, "y").replace(/s$/, "").replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const key = keys[0] || single + pk.name[0].toUpperCase() + pk.name.slice(1);
    const read = new RegExp(`^([ \\t]*-[ \\t]*)(?:.*${ID}[ \\t]*を(?:受け取る|取得する)${pkIn ? `|${esc(pkIn)} の(?:入力)?値を取得する` : ""})["']?[ \\t]*$`, "m");
    if (!read.test(yaml)) return yaml;
    let out = yaml.replace(read, (_, head) => `${head}前の画面から渡されたパラメータ「${key}」を受け取る`);
    if (pkIn) out = out.replace(new RegExp(`${esc(pk.name)} が ${esc(pkIn)} の(?:入力)?値`, "g"), `${pk.name} がパラメータ「${key}」の値`);
    // IDの欄はまだ空なので、条件と検索に使っている所も、受け取った値にする
    if (pkIn) out = out.replace(new RegExp(`${esc(pkIn)} の(?:入力)?値(?=が空|と一致|に一致|と同じ)`, "g"), `パラメータ「${key}」の値`);
    // 欄へ表示する手順は「txtX に 列 の値を設定する」にそろえる（向きが逆・欄から欄への写しなど、7Bの書き方がばらつく）
    const lines = out.split("\n"), sets: number[] = [];
    lines.forEach((l, i) => {
        const hit = map.filter((c) => has(l, c.input)), head = l.match(/^[ \t]*-[ \t]*/);
        if (hit.length !== 1 || !head || /場合|取得/.test(l.replace(/取得した/g, "")) || !/設定する|表示する|反映する|入れる|セットする/.test(l)) return;
        lines[i] = `${head[0]}${hit[0].input} に ${hit[0].column} の値を設定する`;
        sets.push(i);
    });
    if (!sets.length) return lines.join("\n");
    const head = lines[sets[0]].match(/^[ \t]*-[ \t]*/)![0], body = sets.map((i) => lines[i]).join("\n");
    lines.splice(sets[sets.length - 1] + 1, 0, ...map.filter((c) => !has(body, c.input)).map((c) => `${head}${c.input} に ${c.column} の値を設定する`));
    // 読み込む手順が抜けていたら足す
    if (!lines.some((l) => /^[ \t]*-/.test(l) && new RegExp(`${esc(t.name)}[ \\t]*テーブル`).test(l))) lines.splice(sets[0], 0, `${head}${t.name} テーブルから ${pk.name} がパラメータ「${key}」の値のレコードを1件取得する`);
    return lines.join("\n");
};

// 表で選んだ行の「何番目か」（getSelectedIndex の値）を、そのままSQLの主キーの値に使っているコードを、選んだ行の主キーの値に直す。
// 番号とIDは別物で、違う行を削除・更新する（2行目を選んで、idが1の行が消えた）
export const fixRowIndexAsId = (code: string, tables: StepTable[]): string => {
    const pks = new Set(tables.flatMap((t) => t.columns.filter((c) => c.pk).map((c) => c.name.toLowerCase())));
    const sels = [...code.matchAll(/\b(?:var|let|const)\s+([\w$]+)\s*=\s*vja\.widget\.getSelectedIndex\s*\(\s*(["'`])([^"'`]+)\2\s*\)\s*(\[\s*0\s*\])?\s*;/g)];
    if (sels.length !== 1 || !pks.size) return code;
    const [, v, , grid, first] = sels[0], V = esc(v), rows = `vja.widget.get("${grid}")`;
    // 主キーだけを条件にした、値が1つのSQL（変数に入れた物か、その場に書いた物）
    const sqlRe = /^(["'`])((?:DELETE|UPDATE|SELECT)\b[^"'`?]*?\bWHERE\s+(?:\w+\.)?(\w+)\s*)(=\s*\?|IN\s*\(\s*\?\s*\))(\s*;?\s*)\1$/i;
    const edits: [number, number, string][] = [];
    for (const m of code.matchAll(/vja\.db\.(?:query|execute)\s*\(\s*([\w$]+|"[^"]*"|'[^']*'|`[^`]*`)\s*,\s*(\[[^;]*?\]|[\w$]+)\s*\)/g)) {
        const params = m[2].trim();
        // 繰り返しの中の [V[i]] と、for (const x of V) の [x]
        const nth = !first && (params.match(new RegExp(`^\\[\\s*(${V}\\s*\\[\\s*[A-Za-z_$][\\w$]*\\s*\\])\\s*\\]$`)) || [])[1];
        const each = !first && (params.match(/^\[\s*([A-Za-z_$][\w$]*)\s*\]$/) || [])[1];
        const loop = each && new RegExp(`for\\s*\\(\\s*(?:var|let|const)\\s+${esc(each)}\\s+of\\s+${V}\\s*\\)`).test(code.slice(0, m.index)) ? each : "";
        const one = first ? `\\[\\s*${V}\\s*\\]` : `\\[\\s*${V}\\s*\\[\\s*0\\s*\\]\\s*\\]`;
        const all = !first && new RegExp(`^(?:\\[\\s*(?:\\.\\.\\.\\s*)?${V}\\s*\\]|${V})$`).test(params);
        if (!all && !nth && !loop && !new RegExp(`^${one}$`).test(params)) continue;
        // SQLの文字列の位置（変数なら、その直前の代入）
        let at = m.index! + m[0].indexOf(m[1]), sql = m[1];
        if (/^[\w$]+$/.test(sql)) {
            const defs = [...code.slice(0, m.index).matchAll(new RegExp(`(?<![\\w$.])${esc(sql)}\\s*=\\s*("[^"]*"|'[^']*'|\`[^\`]*\`)`, "g"))], d = defs[defs.length - 1];
            if (!d) continue;
            at = d.index! + d[0].length - d[1].length; sql = d[1];
        }
        const s = sql.match(sqlRe);
        if (!s || !pks.has(s[3].toLowerCase())) continue;
        const pAt = m.index! + m[0].lastIndexOf(m[2]);
        if (all) {
            edits.push([at, at + sql.length, "`" + s[2] + "IN (${" + v + '.map(() => "?").join(", ")})`'], [pAt, pAt + m[2].length, `${v}.map((i) => ${rows}[i].${s[3]})`]);
        } else edits.push([pAt, pAt + m[2].length, `[${rows}[${nth || loop || (first ? v : v + "[0]")}].${s[3]}]`]);
    }
    let out = code;
    for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
    return out;
};

// JSが開こうとしている画面が実在しない時（「顧客マスター登録画面」を CustomerMasterForm と書く）、依頼文にタイトルがある画面の名前に直す。
// 実在しない名前が1種類で、依頼文に出るタイトルの画面が1つだけの時。「顧客マスター登録」の中の「顧客マスター」は数えない
export const fixUnknownForm = (code: string, request: string, forms: StepForm[]): string => {
    const re = /(vja\.(?:form\.)?navigate\s*\(\s*)(["'`])([^"'`$]+)\2/g, names = new Set(forms.map((f) => f.name));
    const unknown = new Set([...code.matchAll(re)].map((m) => m[3]).filter((n) => !names.has(n)));
    if (unknown.size !== 1) return code;
    let rest = request;
    const own = forms.filter((f) => (f.title || "").trim().length >= 2).sort((x, y) => y.title!.length - x.title!.length).filter((f, _, all) => {
        // 「商品一覧」の中の「一覧」や、「一覧を更新する」のように画面を指していない語は数えない
        const t = f.title!.trim(), found = new RegExp(`(?<![一-龠々ァ-ヶー\\w])${esc(t)}[」』>＞]?(?:\\s*(?:の)?(?:画面|フォーム)|[へに](?:戻|もど|移|進|遷|切|行)|を(?:開|ひら))`).test(rest);
        if (found && all.filter((g) => g.title!.trim() === t).at(-1) === f) rest = rest.split(t).join("／"); // 同じタイトルの画面は、どれも数えてから取り除く
        return found;
    });
    return own.length === 1 ? code.replace(re, (all, a, q, n) => (names.has(n) ? all : a + q + own[0].name + q)) : code;
};

// 表で選んだ行の「何番目か」を、そのまま次の画面へ渡しているコード（vja.form.setParam）を、手順にある列の値を渡すように直す。
// 手順が「選択行の id を取得する」でも、7Bは番号を渡すことがある（2行目を選んで編集すると、idが1のデータが開く）。
// 列は手順の「選択行の（列名）」から取る。列が1つに決まらない時と、手順や依頼が行の番号を求めている時は変えない
export const fixRowIndexAsParam = (code: string, yaml: string, request: string, tables: StepTable[]): string => {
    const cols = [...new Set([...yaml.matchAll(/選択(?:した|された|中の|している)?行の\s*["'「]?([A-Za-z_]\w*)/g)].map((m) => m[1]))];
    const sels = [...code.matchAll(/\b(?:var|let|const)\s+([\w$]+)\s*=\s*vja\.widget\.getSelectedIndex\s*\(\s*(["'`])([^"'`]+)\2\s*\)\s*(\[\s*0\s*\])?\s*;/g)];
    if (cols.length !== 1 || sels.length !== 1 || !tables.some((t) => t.columns.some((c) => c.name === cols[0])) || /番号|何行目|何番目|インデックス/.test(yaml + request)) return code;
    const [, v, , grid, first] = sels[0], index = first ? esc(v) : `${esc(v)}\\s*\\[\\s*0\\s*\\]`, value = `vja.widget.get("${grid}")[${first ? v : v + "[0]"}].${cols[0]}`;
    const param = (x: string) => new RegExp(`(vja\\.form\\.setParam\\s*\\(\\s*(?:"[^"]*"|'[^']*'|\`[^\`]*\`)\\s*,\\s*)${x}(\\s*\\))`, "g");
    const out = code.replace(param(index), (_, a, b) => a + value + b);
    // 別の変数に入れてから渡している時は、その代入を直す。その変数を行の番号としても使っていれば変えない
    return out.replace(new RegExp(`(\\b(?:var|let|const)\\s+([\\w$]+)\\s*=\\s*)${index}(\\s*;)`, "g"), (all, a, x, b) =>
        param(esc(x)).test(code) && !new RegExp(`\\[\\s*${esc(x)}\\s*\\]\\s*[.[]`).test(code) ? a + value + b : all);
};

// 他の画面が、この画面を開く時に渡している名前（vja.form.setParam の第1引数）。values=他の画面が持つ文字列（イベントのJSを含む）
export const passedKeys = (values: string[], current: string): string[] => [...new Set(values
    .filter((v) => new RegExp(`vja\\.form\\.navigate\\s*\\(\\s*["'\`]${esc(current)}["'\`]`).test(v))
    .flatMap((v) => [...v.matchAll(/vja\.form\.setParam\s*\(\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1])))];

// 手順が『「…」とダイアログを表示して処理を終了する』なのに、コードが注意を出した後に続きへ進む時、そこで終わらせる（return を足す）。
// if (空) { 注意 } else { 登録 } の後ろに画面の移動が書かれ、未入力でも一覧へ移っていた。続きの処理が無い時は変えない
export const addMissingReturn = (code: string, yaml: string): string => {
    let out = code;
    for (const [, msg] of yaml.matchAll(/「([^」]+)」と(?:ダイアログ|メッセージ)?を?[^\n]{0,8}表示して(?:処理を)?(?:終了|中断|中止)する/g)) {
        const b = blank(out), re = new RegExp(`vja\\.app\\.showDialog\\s*\\(\\s*(["'\`])${esc(msg)}\\1\\s*\\)[ \\t]*;?`, "g");
        for (const m of [...out.matchAll(re)].reverse()) {
            const end = m.index! + m[0].length, rest = b.slice(end).match(/^\s*\}/);
            if (!rest) continue; // 注意の後に同じかっこの中で何かしている（return を含む）
            // if の { か（else・for・関数の中は対象外）。続く else … を飛ばした先に処理があるか
            let open = m.index!, depth = 0;
            for (open--; open >= 0 && !(b[open] === "{" && depth === 0); open--) { if (b[open] === "}") depth++; else if (b[open] === "{") depth--; }
            if (open < 0 || !/\)\s*$/.test(b.slice(0, open)) || !/(?:^|[;{}\n])\s*(?:\}\s*else\s+)?if\s*\([^\n]*\)\s*$/.test(b.slice(0, open))) continue;
            // 外側に繰り返しや関数があると return の意味が変わるので、いちばん外の if だけを対象にする
            if ((b.slice(0, open).match(/\{/g) || []).length !== (b.slice(0, open).match(/\}/g) || []).length) continue;
            let at = end + rest[0].length;
            for (let e; (e = b.slice(at).match(/^\s*else\b[^{;]*\{/));) { const c = closeOf(b, at + e[0].length - 1); if (c < 0) break; at = c + 1; }
            if (!/[\w$]/.test(b.slice(at))) continue;
            out = out.slice(0, end) + (/;$/.test(m[0]) ? "" : ";") + "\n    return;" + out.slice(end);
        }
    }
    return out;
};

// 「await vja.db.query(…)[0]」を「(await vja.db.query(…))[0]」に直す。元の形は、結果を待つ前の物から1件目を取るので、必ず値が無くなる
export const fixAwaitIndex = (code: string): string => {
    let out = code;
    for (const m of [...blank(code).matchAll(/(?<!\()\bawait\s+vja\.db\.query\s*\(/g)].reverse()) {
        const b = blank(out), open = m.index! + m[0].length - 1;
        let i = open, n = 0;
        for (; i < b.length; i++) { if (b[i] === "(") n++; else if (b[i] === ")" && --n === 0) break; }
        if (i < b.length && /^\s*\[/.test(b.slice(i + 1))) out = out.slice(0, m.index) + "(" + out.slice(m.index, i + 1) + ")" + out.slice(i + 1);
    }
    return out;
};

// 自動で番号が付く主キー（INTEGER）へ、入力欄の値をそのまま入れる登録を「値 || null」に直す。空欄の "" は型が違うエラーになり、登録できない。
// null なら番号が自動で付き、入力した番号があればそれを使う
export const fixEmptyKeyInsert = (code: string, tables: StepTable[]): string => {
    let out = code;
    const sqls = [...code.matchAll(/(["'`])\s*INSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\([\s?,]*\)\s*;?\s*\1/gi)];
    for (const m of sqls.reverse()) {
        const pk = tables.find((t) => t.name.toLowerCase() === m[2].toLowerCase())?.columns.find((c) => c.pk && /^INT/i.test(c.type || ""));
        const at = pk ? m[3].split(",").map((c) => c.trim().toLowerCase()).indexOf(pk.name.toLowerCase()) : -1;
        if (at < 0) continue;
        // SQLの次に出てくる [ … ]（値の並び）
        const b = blank(out), open = b.indexOf("[", m.index! + m[0].length);
        if (open < 0 || open - m.index! - m[0].length > 200) continue;
        const cuts = [open]; let n = 0, i = open;
        for (; i < b.length; i++) { if ("([{".includes(b[i])) n++; else if (")]}".includes(b[i]) && --n === 0) break; else if (b[i] === "," && n === 1) cuts.push(i); }
        cuts.push(i);
        const last = out.slice(cuts[cuts.length - 2] + 1, i).trim() === "" ? cuts.length - 2 : cuts.length - 1;
        if (last !== m[3].split(",").length) continue;
        const raw = out.slice(cuts[at] + 1, cuts[at + 1]), v = raw.trim();
        if (!/^(?:[A-Za-z_$][\w$]*|vja\.widget\.get\([^()]*\))$/.test(v) || v === "null") continue;
        out = out.slice(0, cuts[at] + 1) + raw.replace(v, () => `${v} || null`) + out.slice(cuts[at + 1]);
    }
    return out;
};
