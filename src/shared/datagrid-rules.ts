// datagridの「列の規則」の解析と、セルの検証。DOMに依存しない純粋な処理（bun testで確かめる）。
// 実行時JSへは、各関数の本文を文字列として埋め込む（events-js.ts）ため、外部の変数・importに依存しないこと。
// 書き方: 1行が1列。「列名: 規則, 規則…」（列名は大文字小文字を区別しない。区切りは半角の「:」と「,」）
//   必須 / 数値 / 整数 / 日付（YYYY-MM-DD）/ 範囲=最小..最大（片側は省略可。数値として比べる）/ 長さ=最大文字数 / 編集不可
//   選択=A|B|C（プルダウン。区切りは「|」。選択肢に「,」は使えない）/ チェック（チェックボックス。値は true か空）
//   色=条件:色（値による背景色。条件は <n >n <=n >=n =文字（=は省ける）≠文字、色は 赤/緑/青/黄/灰 か #rrggbb。条件と色は最後の「:」で分ける。条件に「,」は使えない。複数書いたら上から調べて、最初に合致したものを使う）
//   集計=合計/平均/件数/最小/最大（表の最下部に集計行を出す。絞り込み後の見えている行が対象）
//   知らない規則は無視する
export const parseColumnRules = (text: string) => {
    const out: Record<string, any> = {};
    String(text || "").split("\n").forEach((line) => {
        const i = line.indexOf(":");
        if (i <= 0) return;
        const key = line.slice(0, i).trim().toLowerCase();
        if (!key) return;
        const r = out[key] || (out[key] = { required: false, type: "", min: null, max: null, maxLen: null, readonly: false, choices: null, check: false, colors: [], agg: "" });
        line.slice(i + 1).split(",").forEach((tok) => {
            const t = tok.trim();
            if (t === "必須") r.required = true;
            else if (t === "数値" || t === "整数" || t === "日付") r.type = t;
            else if (t === "編集不可") r.readonly = true;
            else if (t === "チェック") r.check = true;
            else {
                const m = /^(範囲|長さ|選択|色|集計)\s*=\s*(.*)$/.exec(t);
                if (!m) return;
                if (m[1] === "色") {
                    // 条件と色は、最後の「:」で分ける。条件か色が読めないものは無視する
                    const k = m[2].lastIndexOf(":");
                    if (k <= 0) return;
                    const cm = /^(<=|>=|<|>|=|≠)?\s*(.*)$/.exec(m[2].slice(0, k).trim());   // 演算子を省いた条件は「=」（色=完了:灰）
                    const name = m[2].slice(k + 1).trim();
                    const names: Record<string, string> = { 赤: "#fecaca", 緑: "#bbf7d0", 青: "#bfdbfe", 黄: "#fef08a", 灰: "#e5e7eb" };
                    const bg = names[name] || (/^#[0-9a-fA-F]{6}$/.test(name) ? name : "");
                    if (!cm || !bg) return;
                    const op = cm[1] || "=", raw = cm[2].trim();
                    if (op === "=" || op === "≠") { if (raw !== "") r.colors.push({ op: op, val: raw, bg: bg }); }
                    else if (raw !== "" && isFinite(Number(raw))) r.colors.push({ op: op, val: Number(raw), bg: bg });
                } else if (m[1] === "集計") {
                    const a = m[2].trim();
                    if (["合計", "平均", "件数", "最小", "最大"].indexOf(a) >= 0) r.agg = a;
                } else if (m[1] === "選択") {
                    const ch = m[2].split("|").map((x) => x.trim()).filter((x) => x !== "");
                    if (ch.length) r.choices = ch;
                } else if (m[1] === "長さ") {
                    const n = parseInt(m[2]);
                    if (n > 0) r.maxLen = n;
                } else {
                    const p = m[2].split("..");
                    const num = (s: string) => (s && s.trim() !== "" && isFinite(Number(s)) ? Number(s) : null);
                    if (p.length === 2) { r.min = num(p[0]); r.max = num(p[1]); }
                }
            }
        });
    });
    return out;
};
// セルの値を規則で検査して、エラーの理由（文字列）を返す。問題なければ空文字。値は変えない。
// 空の値は、必須の時だけエラー（それ以外の規則は、空なら検査しない）。数値は桁区切りのカンマを除いて判定する
export const validateCell = (value: any, rule: any): string => {
    if (!rule) return "";
    const s = value == null ? "" : String(value);
    const t = s.trim();
    if (t === "") return rule.required ? "必須です" : "";
    if (rule.maxLen != null && s.length > rule.maxLen) return rule.maxLen + "文字以内で入力してください";
    if (rule.check) return s === "true" ? "" : "チェック（true）か空にしてください";
    if (rule.choices && rule.choices.indexOf(s) < 0) return "リストの中から選んでください";
    if (rule.type === "日付") {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
        if (!m) return "日付（YYYY-MM-DD）で入力してください";
        const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        const dt = new Date(Date.UTC(y, mo - 1, d));
        if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "存在しない日付です";
        return "";
    }
    if (rule.type === "数値" || rule.type === "整数" || rule.min != null || rule.max != null) {
        const u = t.replace(/,/g, "");
        const isInt = rule.type === "整数";
        if (isInt ? !/^[+-]?\d+$/.test(u) : !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(u)) return isInt ? "整数を入力してください" : "数値を入力してください";
        const n = Number(u);
        if ((rule.min != null && n < rule.min) || (rule.max != null && n > rule.max)) {
            if (rule.min != null && rule.max != null) return rule.min + "〜" + rule.max + "の範囲で入力してください";
            return rule.min != null ? rule.min + "以上で入力してください" : rule.max + "以下で入力してください";
        }
    }
    return "";
};
// セルの値で決まる背景色を返す（合致するものが無ければ空文字）。値は変えない。
// 数値の比較（< > <= >=）は、値が数値（桁区切りのカンマは除く）の時だけ成り立つ。= と ≠ は文字列の完全一致（前後の空白は無視。空の値は「≠」に合致する）
export const matchCellColor = (value: any, rule: any): string => {
    if (!rule || !rule.colors || !rule.colors.length) return "";
    const s = value == null ? "" : String(value).trim();
    const u = s.replace(/,/g, "");
    const isNum = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(u);
    const n = isNum ? Number(u) : NaN;
    for (let i = 0; i < rule.colors.length; i++) {
        const c = rule.colors[i];
        let hit = false;
        if (c.op === "=") hit = s === c.val;
        else if (c.op === "≠") hit = s !== c.val;
        else if (isNum) hit = c.op === "<" ? n < c.val : c.op === ">" ? n > c.val : c.op === "<=" ? n <= c.val : n >= c.val;
        if (hit) return c.bg;
    }
    return "";
};

// 値の一覧を集計して、表示用の文字列を返す。空の値は飛ばす。件数は空でない値の数。他は数値（桁区切りのカンマは除く）だけが対象
// 数値が1つも無い時は、合計は 0、他は空。小数は最大3桁に丸める
export const aggregateValues = (values: any[], kind: string): string => {
    let count = 0, sum = 0, n = 0, min = Infinity, max = -Infinity;
    for (let i = 0; i < values.length; i++) {
        const s = values[i] == null ? "" : String(values[i]).trim();
        if (s === "") continue;
        count++;
        const u = s.replace(/,/g, "");
        if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(u)) continue;
        const x = Number(u);
        n++; sum += x;
        if (x < min) min = x;
        if (x > max) max = x;
    }
    const fix = (x: number) => String(Math.round(x * 1000) / 1000);
    if (kind === "件数") return String(count);
    if (kind === "合計") return fix(sum);
    if (!n) return "";
    if (kind === "平均") return fix(sum / n);
    if (kind === "最小") return fix(min);
    if (kind === "最大") return fix(max);
    return "";
};
