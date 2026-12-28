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
        expect(g.trimReportApiDoc(doc, rep(["品名", "amount"], { classes: [] }))).toBe(doc);
        expect(g.trimReportApiDoc(doc, [])).toBe(doc);
    });
});
