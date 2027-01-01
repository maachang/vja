import { describe, expect, it, beforeAll } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

describe("buildTablesCtxText（管理系カラムの除外）", () => {
    let build: (t: any[], ex?: boolean) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.defaultValueForType = () => "''";
        (0, eval)(readFileSync(join(import.meta.dir, "vja-ai-gen-core.js"), "utf-8"));
        build = g.buildTablesCtxText;
    });
    const tables = [{ name: "t", columns: [{ name: "id", type: "INTEGER", pk: true }, { name: "title", type: "TEXT" }, { name: "created_at", type: "TEXT", managed: true }] }];

    it("省略時は管理系も含めて全カラムを出す（イベントJS生成用）", () => {
        expect(build(tables)).toContain("created_at");
    });
    it("excludeManaged=trueなら管理系を除き、表示系は残す（画面生成用）", () => {
        const s = build(tables, true);
        expect(s).not.toContain("created_at");
        expect(s).toContain("title");
        expect(s).toContain("id");
    });
});

describe("stripTsTypeAnnotations（変数宣言の型注釈の除去）", () => {
    let strip: (c: string) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.defaultValueForType = () => "''";
        (0, eval)(readFileSync(join(import.meta.dir, "vja-ai-gen-core.js"), "utf-8"));
        strip = g.stripTsTypeAnnotations;
    });

    it("型注釈付きの宣言から型を取り除く", () => {
        expect(strip("var params: any[] = [];")).toBe("var params = [];");
        expect(strip("let sql: string = 'a';")).toBe("let sql = 'a';");
        expect(strip("const rows: Record<string, any>[] = [];")).toBe("const rows = [];");
    });
    it("名前の後ろの[]を取り除く", () => {
        expect(strip("var params[] = [];")).toBe("var params = [];");
    });
    it("初期値なしの型注釈付き宣言も直す", () => {
        expect(strip("var x: number;")).toBe("var x;");
    });
    it("通常のコード（三項演算子・オブジェクト・配列の添字）は変えない", () => {
        const src = "var a = b ? c : d;\nvar o = { k: 1 };\nvar x = arr[0];\nparams = [];";
        expect(strip(src)).toBe(src);
    });
});

describe("fixByteMojibake（バイトがU+FF00+値で返る文字化けの自動復元）", () => {
    let fix: (t: string) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.defaultValueForType = () => "''";
        (0, eval)(readFileSync(join(import.meta.dir, "vja-ai-gen-core.js"), "utf-8"));
        fix = g.fixByteMojibake;
    });
    // 実機(Foundry Local 0.11.0)で出た化けの例（ASCIIはそのまま、0x80以上のバイトがU+FF00+値）
    it("実際の化けた出力を元に戻す", () => {
        expect(fix("  - ￣ﾃﾭ￣ﾃﾼ￣ﾃﾇ￣ﾂﾣ￣ﾃﾳ￣ﾂﾰ￣ﾂﾒ￨ﾡﾨ￧ﾤﾺ￣ﾁﾙ￣ﾂﾋ")).toBe("  - ローディングを表示する");
        expect(fix("  - tableView ￣ﾁﾮ￥ﾆﾅ￥ﾮﾹ￣ﾂﾒ horse_info ￣ﾃﾆ￣ﾃﾼ￣ﾃﾖ￣ﾃﾫ￣ﾁﾫ￨ﾡﾨ￧ﾤﾺ￣ﾁﾙ￣ﾂﾋ"))
            .toBe("  - tableView の内容を horse_info テーブルに表示する");
    });
    // 返答の化け方を再現する（0x80以上のバイトをU+FF00+値にする）
    const garble = (s: string) => Array.from(Buffer.from(s, "utf-8"), (b) => b < 0x80 ? String.fromCharCode(b) : String.fromCharCode(0xFF00 + b)).join("");
    it("4バイトの文字（絵文字・常用外の漢字）も戻す", () => {
        expect(fix(garble("🤖 AIで修正 ⚠ 実行エラー"))).toBe("🤖 AIで修正 ⚠ 実行エラー");
        expect(fix(garble("𠮷野家の注文"))).toBe("𠮷野家の注文");
    });
    it("全角記号・長音・通常の日本語を戻す", () => {
        const s = "ローディングを表示する。ＡＢＣ１２３ー〜「」\nlet a = 1;";
        expect(fix(garble(s))).toBe(s);
    });
    it("連続の途中が壊れていても、壊れていない部分は戻す", () => {
        // 「表示する」の先頭バイトだけ継続バイト(0x80)に置き換えて壊す
        const broken = garble("表示する").replace(/[\uFF80-\uFFFF]/, "\uFF80");
        const out = fix("A:" + broken + " 次の文を" + garble("確認"));
        expect(out.endsWith("確認")).toBe(true);
        expect(out).toContain("する");
    });
    it("化けていない日本語・ASCIIは変えない", () => {
        const s = "説明: 一覧を表示する\nlet a = 1;";
        expect(fix(s)).toBe(s);
    });
    it("半角カタカナだけの文字列は変えない", () => {
        expect(fix("ﾃﾛﾃｽﾄ ﾊﾟﾗﾒｰﾀ")).toBe("ﾃﾛﾃｽﾄ ﾊﾟﾗﾒｰﾀ");
    });
    it("UTF-8として戻せない連続はそのまま残す", () => {
        expect(fix("a￣b")).toBe("a￣b");
    });
    it("空文字・文字列以外でも例外にならない", () => {
        expect(fix("")).toBe("");
        expect(fix(undefined as any)).toBe(undefined as any);
    });
});

describe("markEditingWidget（ウィジェット一覧の、編集中の部品の印）", () => {
    let mark: (ctx: string, w: any, ev: string) => string;
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.defaultValueForType = () => "''";
        (0, eval)(readFileSync(join(import.meta.dir, "vja-ai-gen-core.js"), "utf-8"));
        mark = g.markEditingWidget;
    });
    const ctx = "  - grid (datagrid)\n  - grid2 (datagrid)\n  - btn (button)";
    it("編集中の部品の行だけに、イベント名つきの印を付ける", () => {
        expect(mark(ctx, { name: "grid", tag: "datagrid" }, "RowClick")).toBe("  - grid (datagrid) <- this YAML is for its RowClick event\n  - grid2 (datagrid)\n  - btn (button)");
    });
    it("ボタンと、部品が無いイベント（フォーム・アプリ）は変えない", () => {
        expect(mark(ctx, { name: "btn", tag: "button" }, "Click")).toBe(ctx);
        expect(mark(ctx, null, "Load")).toBe(ctx);
    });
});

describe("YAMLドラフトの取り違え（保存ダイアログ・CellChangeの例）", () => {
    let g: any;
    beforeAll(() => {
        g = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        for (const f of ["vja-mock-check.js", "vja-ai-gen-core.js"]) (0, eval)(readFileSync(join(import.meta.dir, f), "utf-8"));
    });
    it("保存ダイアログを別の手順に分けたYAMLだけを見つける", () => {
        const req = "表の内容を、保存ダイアログからa.jsonに保存したい";
        expect(g.isSaveDialogSplit(req, "actions:\n  - 「保存します」とダイアログを表示する\n  - a.json に保存する")).toBe(true);
        expect(g.isSaveDialogSplit(req, "actions:\n  - tbl の内容を、保存ダイアログから a.json に保存する")).toBe(false);
        expect(g.isSaveDialogSplit("保存して「保存しました」とダイアログを出したい", "actions:\n  - 保存する")).toBe(false);
    });
    it("CellChangeの依頼文の例の、列名と数値を置き換える", () => {
        const f = (t: string, ev = "CellChange") => g.generalizeCellChangeExample(ev, t, ["商品名", "単価", "数量"]);
        expect(f("変更した列と値を「単価を1,300に変更しました」のように出したい")).toBe("変更した列と値を「{変更された列の名前}を{変更後の値}に変更しました」のように出したい");
        expect(f("変わった列の名前を「商品名が変わりました」みたいに出したい")).toBe("変わった列の名前を「{変更された列の名前}が変わりました」みたいに出したい");
    });
    it("「列名: 値」の形も置き換える", () => {
        expect(g.generalizeCellChangeExample("CellChange", "「列名: 値」の形で表示したい", ["単価"])).toBe("「{変更された列の名前}: {変更後の値}」の形で表示したい");
    });
    it("特定の列の依頼、例でない「」、列名の無い例、CellChange以外は変えない", () => {
        const f = (t: string, ev = "CellChange") => g.generalizeCellChangeExample(ev, t, ["単価", "数量"]);
        for (const t of ["数量の列が変更された時だけ「数量が変わりました」と出したい", "変更された列の名前が「数量」なら合計を出したい", "変更された列の名前を「変更: 5」の形で出したい"]) expect(f(t)).toBe(t);
        expect(f("変更した列を「単価: 5」の形で出したい", "Click")).toBe("変更した列を「単価: 5」の形で出したい");
    });
});

describe("findDroppedInputs / findLeakedExampleTables（YAMLドラフトの抜けと写り込み）", () => {
    const w = [{ name: "edtName", tag: "inputtype" }, { name: "btn", tag: "button" }];
    const y = (s: string) => "説明: x\nアクション:\n  - " + s;
    const g: any = globalThis;
    it("依頼文の入力欄が、手順に出てこなければ返す", () => {
        expect(g.findDroppedInputs("商品テーブルから分類の入力欄と同じ分類の商品を取得して、印刷したい", y("印刷する"), w)).toEqual(["商品テーブルから分類の入力欄と同じ分類の商品を取得して"]);
        for (const s of ["edtName の値を取得する", "分類の入力値で絞り込む"]) expect(g.findDroppedInputs("名前の入力欄の値で検索したい", y(s), w)).toEqual([]);
        expect(g.findDroppedInputs("全件を印刷したい", y("印刷する"), w)).toEqual([]);
    });
    it("例文のordersは、実在しない時だけ返す", () => {
        expect(g.findLeakedExampleTables(y("orders テーブルの該当レコードを UPDATE する"), ["items"])).toEqual(["orders テーブル"]);
        expect(g.findLeakedExampleTables(y("orders テーブルを UPDATE する"), ["orders"])).toEqual([]);
        expect(g.findLeakedExampleTables(y("work_orders テーブルを UPDATE する"), ["work_orders"])).toEqual([]);
    });
});

describe("trimReportApiDoc（使う帳票に無い金額・税の例を除く）", () => {
    const doc = readFileSync(join(import.meta.dir, "prompts/vja-front-api-optional.report.eng.md"), "utf-8");
    const rep = (cols: string[], tax?: any) => [{ name: "r", pages: [{ tables: [{ name: "t", tax, columns: cols.map((key) => ({ key })) }] }] }];
    const g: any = globalThis;
    it("金額も税も無ければ両方、税だけ無ければ税だけ除く。ほかの説明は残す", () => {
        const none = g.trimReportApiDoc(doc, rep(["品名"]));
        expect(none).not.toContain("'amount'");
        expect(none).not.toContain("'tax'");
        for (const s of ["doc.cell('明細', i, '品名', x.name); });", "do NOT split rows into pages yourself.", "A wrong field, table or column name throws an error."]) expect(none).toContain(s);
        const amount = g.trimReportApiDoc(doc, rep(["品名", "amount"]));
        expect(amount).toContain("'amount', x.price");
        expect(amount).not.toContain("x.tax_class");
    });
    it("税の集計がある・使う帳票が決まっていない時は変えない", () => {
        expect(g.trimReportApiDoc(doc, rep(["品名", "amount"], { classes: [{ name: "a" }, { name: "b" }] }))).toBe(doc);
        // 税区分が1つの表は、税区分を渡すとエラーになるので、税の例だけ除く
        const one = g.trimReportApiDoc(doc, rep(["品名", "amount"], { classes: [{ name: "a" }] }));
        expect(one).not.toContain("x.tax_class");
        expect(one).toContain("'amount', x.price");
        expect(g.trimReportApiDoc(doc, [])).toBe(doc);
    });
    it("依頼の計算が数量×単価だけで、表にその列がある時は、例もその形にする", () => {
        const r = rep(["品名", "数量", "単価", "amount"]), before = g.trimReportApiDoc(doc, r);
        for (const t of ["請求書を作りたい。金額は数量×単価", "金額は単価かける数量", "金額は数量と単価の積", "金額には数量に単価を掛けた値を入れる"]) {
            const out = g.trimReportApiDoc(doc, r, t);
            expect(out).toContain("doc.cell('明細', i, '単価', x.price); doc.cell('明細', i, 'amount', x.qty * x.price);");
            expect(out).not.toContain("'amount', x.price");
        }
        for (const t of ["", "請求書を作りたい", "金額は単価", "金額は数量×単価×0.9", "金額は数量×単価から割引を引く", "金額が入った見積書"]) expect(g.trimReportApiDoc(doc, r, t)).toBe(before);
        const noPrice = rep(["品名", "数量", "amount"]);
        expect(g.trimReportApiDoc(doc, noPrice, "金額は数量×単価")).toBe(g.trimReportApiDoc(doc, noPrice));
    });
});

describe("fixNamedInputInYaml（依頼文と違う入力欄を使うYAMLを直す）", () => {
    const g: any = globalThis;
    const tables = [{ columns: [{ name: "customer", labelJa: "取引先" }, { name: "name", labelJa: "名前" }] }];
    const w = (...n: string[]) => n.map((name) => ({ name, tag: "inputtype" }));
    it("列の日本語名から部品を決めて直す", () => {
        expect(g.fixNamedInputInYaml("  - searchInput の値を取得する", "取引先の入力欄と同じ注文", tables, w("searchInput", "edtCustomer"))).toBe("  - edtCustomer の値を取得する");
    });
    it("正しい部品・候補が2つ・日本語名が無い・部品を2つ使う時は変えない", () => {
        const same = (y: string, t: string, ws: any[]) => expect(g.fixNamedInputInYaml(y, t, tables, ws)).toBe(y);
        same("edtCustomer の値", "取引先の入力欄と同じ注文", w("searchInput", "edtCustomer"));
        same("searchInput の値", "取引先の入力欄と同じ注文", w("searchInput", "edtCustomer", "customerCode"));
        same("searchInput の値", "検索の入力欄と同じ注文", w("searchInput", "edtCustomer"));
        same("searchInput と edtMemo の値", "取引先の入力欄と同じ注文", w("searchInput", "edtMemo", "edtCustomer"));
    });
});

describe("keepRequestInDescription / removeUnaskedReportSteps（帳票を使うイベントのYAML）", () => {
    const g: any = globalThis;
    it("説明を依頼文にする。帳票が無い・依頼文が空なら変えない", () => {
        expect(g.keepRequestInDescription("説明: 要約\nアクション:\n  - a", "Aだけを\n印刷: したい $&", ["r"])).toBe("説明: Aだけを 印刷：したい $&\nアクション:\n  - a");
        expect(g.keepRequestInDescription("説明: 要約", "依頼", [])).toBe("説明: 要約");
        expect(g.keepRequestInDescription("説明: 要約", "", ["r"])).toBe("説明: 要約");
    });
    const rm = (y: string, t: string, r = ["r"]) => g.removeUnaskedReportSteps(y, t, r);
    it("依頼文に並び順の言葉が無い時だけ、取得の手順の「〜の順に」を外す", () => {
        const y = "  - orders テーブルから、price が「150」以上のレコードを qty の順に取得する";
        expect(rm(y, "150円以上の注文を印刷したい")).toBe("  - orders テーブルから、price が「150」以上のレコードを取得する");
        for (const t of ["qtyの順に印刷したい", "単価の高い注文から印刷したい"]) expect(rm(y, t)).toBe(y);
        expect(rm(y, "印刷したい", [])).toBe(y);
    });
    it("「全件」だけの依頼に付いた条件を外す。条件のある依頼は変えない", () => {
        const y = "  - orders テーブルから、qty が「1」以上のレコードを取得する";
        expect(rm(y, "注文の全件を印刷したい")).toBe("  - orders テーブルの全件を取得する");
        for (const t of ["数量が1以上の注文を全件印刷したい", "Aの分類だけ全部印刷したい", "注文を印刷したい"]) expect(rm(y, t)).toBe(y);
    });
    it("依頼文に無い差し込みの手順を外す。頼まれたもの・日付・件数は残す", () => {
        const f = (n: string, v: string) => "  - 帳票「r」の差し込み「" + n + "」に " + v + " を入れる\n";
        expect(rm(f("作成者", "管理者") + f("件数", "(件数)") + f("発行日", "今日"), "印刷したい")).toBe(f("件数", "(件数)") + f("発行日", "今日"));
        expect(rm('  - "帳票「r」の差し込み「作成者」に \'ユーザー名\' を入れる"\n', "印刷したい")).toBe("");
        expect(rm(f("作成者", "管理者"), "作成者は管理者にして印刷したい")).toBe(f("作成者", "管理者"));
    });
    const defs = [{ name: "r", pages: [{ items: [{ type: "field", key: "請求先", desc: "取引先の名前" }, { type: "field", key: "発行日" }, { type: "text", text: "x" }] }] }];
    it("「全件」の依頼では、差し込みの値と個数を条件の言葉と数えない。値が依頼文の他の所にある条件は残す", () => {
        const y = (v: string) => "  - orders テーブルから、customer が「" + v + "」のレコードを取得する", all = "  - orders テーブルの全件を取得する";
        const f = (v: string, t: string) => g.removeUnaskedReportSteps(y(v), t, ["r"], defs);
        expect(f("御中", "注文を全部載せた請求書を1部だけ印刷したい。請求先は「御中」、金額は数量×単価")).toBe(all);
        expect(f("山田商店", "山田商店の注文を全部載せたい。請求先は「山田商店」")).toBe(y("山田商店"));
        expect(f("山田商店", "山田商店の注文をすべて印刷したい")).toBe(y("山田商店"));
        expect(f("御中", "注文を印刷したい。請求先は「御中」")).toBe(y("御中"));
    });
    it("値が空・仮の文字の条件を外す。並び順は残す。空の行を頼まれた時は変えない", () => {
        const y = (v: string, o = "") => "  - orders テーブルから、item_name が「" + v + "」のレコードを" + o + "取得する";
        expect(rm(y("", " item_name の順に "), "品名の順に印刷したい")).toBe("  - orders テーブルの全件を item_name の順に 取得する");
        expect(rm(y("（任意の値）"), "印刷したい")).toBe("  - orders テーブルの全件を取得する");
        expect(rm(y(""), "品名が空の注文を印刷したい")).toBe(y(""));
        expect(rm(y("<取引先の入力欄>"), "取引先の入力欄の注文を印刷したい")).toBe(y("<取引先の入力欄>"));
        expect(rm(y("（株）山田"), "（株）山田の注文を印刷したい")).toBe(y("（株）山田"));
        expect(rm(y("お茶"), "お茶の注文を印刷したい")).toBe(y("お茶"));
    });
    it("条件の列の取り違えを、差し込みが指す列へ直す。列を名指ししている・決められない時は変えない", () => {
        const tb = (label = "取引先") => [{ name: "orders", columns: [{ name: "customer", labelJa: label }, { name: "item_name", labelJa: "品名" }] }];
        const f = (y: string, t: string, d: any[] = defs, tables: any[] = tb()) => g.fixReportFilterColumn(y, t, d, tables);
        const req = "明細は佐藤工業の注文、請求先も佐藤工業にしてほしい", ja = "  - 注文の明細から、品名が「佐藤工業」のレコードを取得する", en = "  - orders テーブルから、item_name が「佐藤工業」のレコードを取得する";
        expect(f(ja, req)).toBe(ja.replace("品名", "取引先"));
        expect(f(en, req)).toBe(en.replace("item_name", "customer"));
        const noDesc = [{ name: "r", pages: [{ items: [{ type: "field", key: "請求先" }] }] }];
        expect(f(en, req, noDesc, tb("お客さま"))).toBe(en.replace("item_name", "customer"));
        expect(f(en, "品名が佐藤工業の注文。請求先は佐藤工業")).toBe(en);
        const sama = "  - orders テーブルから、customer が「山田商店様」のレコードを取得する\n  - 帳票「r」の差し込み「請求先」に「山田商店様」を入れる";
        expect(f(sama, "山田商店の注文。請求先は山田商店様")).toBe(sama.replace("様", ""));
        expect(f(sama, "山田商店様の注文。請求先は山田商店様")).toBe(sama);
        expect(f(en, "佐藤工業の注文。請求先は山田商店")).toBe(en);
        expect(f(en, req, [])).toBe(en);
        expect(f(en.replace("item_name", "customer"), req)).toBe(en.replace("item_name", "customer"));
    });
});

describe("fixTaxClassValue（税区分の条件の値を、帳票の税区分名にする）", () => {
    const g: any = globalThis;
    const defs = (...n: string[]) => [{ name: "r", pages: [{ tables: [{ name: "明細", tax: { classes: n.map((name) => ({ name, rate: 0 })) } }] }] }];
    const tb = [{ name: "orders", columns: [{ name: "item_name", labelJa: "品名" }, { name: "tax_class", labelJa: "税区分" }] }];
    const y = (c: string) => "  - orders テーブルから、" + c + "のレコードを取得する\n  - 正常終了";
    const f = (c: string, d = defs("標準10%", "軽減8%", "非課税")) => g.fixTaxClassValue(y(c), d, tb);
    it("名前の先頭か税率が合う税区分名へ直す", () => {
        expect(f("tax_class が「標準」以外")).toBe(y("tax_class が「標準10%」以外"));
        expect(f("税区分が「軽減税率」")).toBe(y("税区分が「軽減8%」"));
        expect(f("tax_class が「8%」")).toBe(y("tax_class が「軽減8%」"));
    });
    it("両方の税区分を除く手順は、依頼文が除く方だけにする", () => {
        const b = y("tax_class が「標準10%」または「軽減8%」でない"), h = (t: string, s = b) => g.fixTaxClassValue(s, defs("標準10%", "軽減8%"), tb, t);
        for (const t of ["軽減税率以外の注文を請求書にする", "軽減税率の注文を除いて印刷"]) expect(h(t)).toBe(y("tax_class が「軽減8%」以外"));
        expect(h("標準税率以外の注文", y("tax_class が「標準」と「軽減」以外"))).toBe(y("tax_class が「標準10%」以外"));
        for (const t of ["注文を請求書にする", "ペン以外の注文"]) expect(h(t)).toBe(b);
        const want = y("tax_class が「軽減8%」以外"), only = y("tax_class が「軽減8%」"), std = y("tax_class が「標準10%」");
        for (const t of ["軽減税率の注文を抜いた請求書", "軽減税率でない注文", "8%の税率以外の注文。請求先は「御中」ではなく「各位」", "請求書に軽減税率以外を載せる"]) { expect(h(t, only)).toBe(want); expect(h(t, y("tax_class が「標準10%」以外"))).toBe(want); expect(h(t, std)).toBe(std); expect(h(t, want)).toBe(want); }
        for (const t of ["軽減税率の注文だけ", "標準税率と軽減税率以外の注文", "ペンを除いた軽減税率の注文"]) expect(h(t, only)).toBe(only);
        expect(h("軽減税率以外の注文", y("tax_class が「標準10%」または「軽減8%」"))).toBe(want);
    });
    it("正しい名前・1つに決まらない・別の列・税区分の無い帳票は変えない", () => {
        for (const c of ["tax_class が「標準10%」", "tax_class が「課税」", "tax_class が「0%」", "item_name が「標準」"]) expect(f(c)).toBe(y(c));
        expect(f("tax_class が「標準」", defs("標準10%", "標準8%"))).toBe(y("tax_class が「標準」"));
        expect(f("tax_class が「標準」", [])).toBe(y("tax_class が「標準」"));
    });
});

describe("findReportCases（「〜が無ければ」「入力欄が空なら全件」の時だけ、手順の型を足す）", () => {
    beforeAll(async () => { g.REPORT_AI = { ...(g.REPORT_AI || {}), separateUnit: (await import("../shared/report-code-check")).separateUnit }; });
    it("PDFを分ける依頼は、行ごと・列の値ごとの型だけを足す", () => {
        const tb = [{ name: "orders", columns: [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }] }];
        expect(g.findReportCases("注文1件につき1枚ずつ、請求書のPDFを作りたい", tb, [])).toEqual([{ name: "eachrow", vars: {} }]);
        expect(g.findReportCases("取引先ごとに請求書のPDFを分けて作りたい", tb, [])).toEqual([{ name: "eachgroup", vars: { column: "customer" } }]);
        expect(g.findReportCases("取引先ごとに並べて請求書を印刷したい", tb, [])).toEqual([]);
    });
    const g: any = globalThis;
    const tb = [{ columns: [{ name: "customer", labelJa: "取引先" }, { name: "qty", labelJa: "数量" }, { name: "category", labelJa: "分類" }] }], ws = [{ name: "btnCustomer", tag: "button" }, { name: "edtCustomer", tag: "inputtype" }];
    const f = (t: string) => g.findReportCases(t, tb, ws), step = (t: string) => f(t).map((c: any) => c.name + ":" + c.vars.getStep);
    it("無い時の条件を、値・列の条件・全件に分けて型に入れる", () => {
        for (const t of ["ノートの注文がひとつも無い場合は終わる", "請求書を作る。もし「ノート」の注文がゼロ件なら中止"]) expect(step(t)).toEqual(["norows:(table) テーブルから、(column) が「ノート」のレコードを取得する"]);
        expect(step("分類がAの商品が無ければ終わる")).toEqual(["norows:(table) テーブルから、category が「A」のレコードを取得する"]);
        expect(step("数量が3以上の注文がなかったら終わる")).toEqual(["norows:(table) テーブルから、qty が 3以上のレコードを取得する"]);
        for (const c of ["ペンという名前", "対象", "佐藤工業のペン"]) expect(step(c + "の商品が無い時は終わる")).toEqual(["norows:(table) テーブルから、" + c + "のレコードを取得する"]);
        expect(step("注文が1件も無ければ終わる")).toEqual(["norows:(table) テーブルの全件を取得する"]);
    });
    it("空なら全件の依頼は、列と部品の名前を型に入れる。部品が無い時は足さない", () => {
        expect(f("取引先の入力欄が空なら全部の注文、入っていればその会社の注文")).toEqual([{ name: "emptyinput", vars: { widget: "edtCustomer", column: "customer", label: "取引先" } }]);
        expect(f("分類の入力欄が空なら全商品")).toEqual([]);
    });
    it("当てはまらない依頼では何も足さない", () => {
        for (const t of ["注文を全部請求書にする", "取引先の入力欄が空なら「入れてください」と出して終わる", "取引先の入力欄の会社の注文を印刷", "税区分が無い商品も載せる"]) expect(f(t)).toEqual([]);
    });
    it("手順に残った「取引先の入力欄」を部品名へ直す", () => {
        const c = f("取引先の入力欄が空なら全部の注文"), y = "  - 取引先の入力欄の値が空の場合:\n  - orders テーブルから、customer が 取引先の入力欄 の値と同じレコードを取得する";
        expect(g.fixEmptyInputName(y, c)).toBe(y.replace(/取引先の入力欄/g, "edtCustomer"));
        expect(g.fixEmptyInputName(y, [])).toBe(y);
    });
});

describe("movePdfOutOfLoop（繰り返しの中の「PDFを作成する」を、後へ出す）", () => {
    let move: (y: string, t: string) => string;
    beforeAll(async () => {
        const g: any = globalThis;
        g.window = g;
        g.REPORT_AI = { ...(g.REPORT_AI || {}), asksSeparatePdfs: (await import("../shared/report-code-check")).asksSeparatePdfs };
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        (0, eval)(readFileSync(join(import.meta.dir, "vja-ai-gen-core.js"), "utf-8"));
        move = g.movePdfOutOfLoop;
    });
    const Y = (after = "") => "アクション:\n  - 注文一覧の全行データを取得する\n  - 各行に対して以下を繰り返す:\n      - qty が 3 以上の場合:\n          - 取得した各行を、帳票「請求書」の表「明細」に1行ずつ入れる\n          - 帳票「請求書」の差し込み「発行日」に 今日 を入れる\n          - 帳票「請求書」のPDFを作成する\n" + after + "正常終了: なし";
    it("差し込みとPDFの作成を、繰り返しと同じ段へ出す", () => {
        const want = (after = "") => "アクション:\n  - 注文一覧の全行データを取得する\n  - 各行に対して以下を繰り返す:\n      - qty が 3 以上の場合:\n          - この行を、帳票「請求書」の表「明細」に1行入れる\n  - 帳票「請求書」の差し込み「発行日」に 今日 を入れる\n  - 帳票「請求書」のPDFを作成する\n" + after + "正常終了: なし";
        expect(move(Y(), "数量が3以上の注文を印刷")).toBe(want());
        expect(move(Y("          - 「できました」とダイアログを表示する\n"), "数量が3以上の注文を印刷")).toBe(want("  - 「できました」とダイアログを表示する\n"));
        expect(move(Y("      - それ以外の場合: 何もしない\n"), "数量が3以上の注文を印刷")).toContain("1行入れる\n      - それ以外の場合: 何もしない\n  - 帳票");
    });
    it("PDFを分ける依頼・PDFの後に削除が続く・繰り返しの外・明細に入れる手順が無い時は変えない", () => {
        expect(move(Y(), "注文ごとに請求書を作る")).toBe(Y());
        const del = Y("          - orders テーブルから該当レコードを DELETE する\n");
        expect(move(del, "数量が3以上の注文を印刷して削除")).toBe(del);
        for (const y of ["アクション:\n  - 各行に対して以下を繰り返す:\n      - 合計を足す\n  - 帳票「請求書」のPDFを作成する", "アクション:\n  - 各行に対して以下を繰り返す:\n      - 帳票「請求書」のPDFを作成する"]) expect(move(y, "注文を印刷")).toBe(y);
    });
});

describe("fixGatherOrder（「取引先ごとに並べて」の並び順を、取得の手順へ入れる）", () => {
    const g: any = globalThis;
    const tb = [{ name: "orders", columns: [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }] }];
    beforeAll(async () => { g.REPORT_AI = { ...(g.REPORT_AI || {}), gatherOrder: (await import("../shared/report-code-check")).gatherOrder }; });
    const f = (step: string, t = "注文を取引先ごとに並べて請求書にする") => g.fixGatherOrder("アクション:\n  - " + step + "\n  - 取得した各行を入れる", t, tb, [{ name: "lstOrders" }]).split("\n")[1].slice(4);
    it("違う列の順を直し、無ければ足す。条件は残す", () => {
        expect(f("orders テーブルの全件を qty の順に取得する")).toBe("orders テーブルの全件を customer の順に取得する");
        expect(f("orders テーブルの全件を取得する")).toBe("orders テーブルの全件を customer の順に取得する");
        expect(f("orders テーブルから、qty が「3」以上のレコードを id の降順に取得する")).toBe("orders テーブルから、qty が「3」以上のレコードを customer の順に取得する");
    });
    it("単位の言葉を値と取り違えた条件は取り除き、ほかの値の条件は残す", () => {
        expect(f("orders テーブルから、customer が「会社」のレコードを price の降順に取得する", "注文を会社別に並べて請求書にする")).toBe("orders テーブルの全件を customer の順に取得する");
        expect(f("orders テーブルから、customer が「山田商店」のレコードを取得する", "山田商店の注文を会社別に並べて請求書にする")).toBe("orders テーブルから、customer が「山田商店」のレコードを customer の順に取得する");
    });
    it("2つ目の並び順も入れる", () => {
        expect(f("orders テーブルの全件を item_name の順に取得する", "取引先ごとに並べて、その中は品名の順にして請求書にする")).toBe("orders テーブルの全件を customer の順、同じ customer の中では item_name の順に取得する");
    });
    it("画面に無い一覧の名前で取得する手順にも入れ、画面にある一覧の手順は変えない", () => {
        expect(f("注文一覧の全行データを取得する")).toBe("注文一覧の全行データを customer の順に取得する");
        expect(f("lstOrders の全行データを取得する")).toBe("lstOrders の全行データを取得する");
    });
    it("並べない依頼・ほかの並び順の依頼・取得が2つある手順は変えない", () => {
        const s = "orders テーブルの全件を qty の順に取得する";
        for (const t of ["注文を数量の順に並べて請求書にする", "取引先ごとに請求書を作る"]) expect(f(s, t)).toBe(s);
        const two = "  - " + s + "\n  - " + s;
        expect(g.fixGatherOrder(two, "取引先別に並べて請求書にする", tb)).toBe(two);
    });
    it("手順の型の仮の値「(値)」のままの条件は取り除く。意味のある「(選択行の id)」は残す", () => {
        const rm = (v: string) => g.removeUnaskedReportSteps(`  - orders テーブルから、customer が「${v}」のレコードを qty の順に取得する`, "注文を取引先ごとに並べて請求書にする", ["r"]);
        for (const v of ["(値)", "（値）", "(value)", "value"]) expect(rm(v)).toBe("  - orders テーブルの全件を qty の順に取得する");
        expect(rm("(選択行の id)")).toContain("(選択行の id)");
    });
});

describe("splitReportSteps（1枚にまとめる形の手順を、PDFを分ける形へ直す）", () => {
    const g: any = globalThis;
    const tb = [{ name: "orders", columns: [{ name: "customer", labelJa: "取引先" }, { name: "item_name", labelJa: "品名" }] }];
    const f = (y: string, t: string) => g.splitReportSteps(y, t, tb);
    beforeAll(async () => { g.REPORT_AI = { ...(g.REPORT_AI || {}), separateUnit: (await import("../shared/report-code-check")).separateUnit }; });
    const GET = "アクション:\n  - orders テーブルから、price が「200」以下のレコードを取得する\n";
    const Y = GET + "  - 取得した各行を、帳票「請求書」の表「明細」に1行ずつ入れる:\n      - 品名: item_name\n  - 帳票「請求書」の差し込み「発行日」に 現在日付 を入れる\n  - 帳票「請求書」のPDFを作成する\n  - PDFを開く\n正常終了: なし";
    it("列の値ごと・行ごとの繰り返しの中へ入れる", () => {
        const rest = "          - 品名: item_name\n      - 帳票「請求書」の差し込み「発行日」に 現在日付 を入れる\n      - 帳票「請求書」のPDFを作成する\n      - PDFを開く\n正常終了: なし";
        expect(f(Y, "得意先ごとに請求書を1枚ずつ作る")).toBe(GET + "  - 取得した行を customer の値ごとのグループに分け、グループごとに以下を繰り返す:\n      - 帳票「請求書」を新しく開始する\n      - グループの各行を、帳票「請求書」の表「明細」に1行ずつ入れる:\n" + rest);
        expect(f(Y, "注文1件につき1枚の請求書を作る")).toBe(GET + "  - 取得した各行に対して以下を繰り返す:\n      - 帳票「請求書」を新しく開始する\n      - この行を、帳票「請求書」の表「明細」の0行目に入れる:\n" + rest);
    });
    it("分けない依頼・もう分けてある手順・形が違う手順は変えない", () => {
        for (const t of ["注文を請求書にする", "取引先ごとに並べて請求書を作る"]) expect(f(Y, t)).toBe(Y);
        const done = f(Y, "取引先ごとに請求書を作る");
        expect(f(done, "取引先ごとに請求書を作る")).toBe(done);
        for (const y of [Y.replace("  - 帳票「請求書」のPDFを作成する\n", ""), Y + "\n  - 帳票「請求書」のPDFを作成する", Y.replace("  - 取得した各行を", "  - 帳票「請求書」の差し込み「請求先」に customer を入れる\n  - 取得した各行を")]) expect(f(y, "取引先ごとに請求書を作る")).toBe(y);
    });
});
