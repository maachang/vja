import { describe, expect, it, beforeAll } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

describe("findSqlTablesInCode（コード中のSQLのテーブル名）", () => {
    let names: (c: string) => string[];
    let find: (c: string) => { line: number; name: string }[];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
        find = g.findSqlTablesInCode;
        names = (c) => find(c).map((f) => f.name);
    });
    it("SELECT・INSERT・UPDATE・DELETE・JOINの表を、行番号つきで返す", () => {
        expect(find('var a = 1;\nawait vja.db.query("SELECT * FROM users u JOIN orders o ON u.id = o.uid");')).toEqual([{ line: 2, name: "users" }, { line: 2, name: "orders" }]);
        expect(names("vja.db.execute('INSERT INTO items(name) VALUES (?)'); vja.db.execute('INSERT OR REPLACE INTO logs (a) VALUES (1)');")).toEqual(["items", "logs"]);
        expect(names("vja.db.execute(`UPDATE items\n SET a = ?`); vja.db.execute('delete from old_items where id = ?');")).toEqual(["items", "old_items"]);
    });
    it("複数行のSQLは、名前のある行を返す", () => {
        expect(find("var s = `SELECT *\n  FROM users`;")).toEqual([{ line: 2, name: "users" }]);
    });
    it("引用符つきの名前・日本語の名前も返す", () => {
        expect(names("q('SELECT * FROM \"users\"'); q('SELECT * FROM [orders]'); q('SELECT * FROM 商品');")).toEqual(["users", "orders", "商品"]);
    });
    it("副問い合わせ・WITHの別名・作った表・テーブル関数・sqlite_の表は除く", () => {
        expect(names("q('WITH t AS (SELECT * FROM users), t2(a) AS (SELECT 1) SELECT * FROM t JOIN t2')")).toEqual(["users"]);
        expect(names("q('SELECT * FROM (SELECT id FROM users) x'); q('SELECT * FROM json_each(?)'); q('SELECT name FROM sqlite_master');")).toEqual(["users"]);
        expect(names("q('CREATE TEMP TABLE IF NOT EXISTS w (id)'); q('SELECT * FROM w');")).toEqual([]);
    });
    it("変数で組み立てた名前・文章・コメントは対象にしない", () => {
        expect(names("q(`SELECT * FROM ${t}`); toast('Select an item from list'); toast('update failed'); // SELECT * FROM memo")).toEqual([]);
    });
});

describe("findMissingKeyCheck（YAMLのキーの条件が、コードに無い）", () => {
    let find: (code: string, ev: string, yaml?: string) => { line: number; message: string }[];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
        find = g.findMissingKeyCheck;
    });
    const yaml = "説明: x\nアクション:\n  - Escape キーが押された場合:\n      - 画面を閉じる";
    it("キーを調べていないコードを指摘する", () => {
        const r = find("await vja.app.closeWindow();", "KeyDown", yaml);
        expect(r.length).toBe(1);
        expect(r[0].message).toContain("Escape");
        expect(find("await vja.app.closeWindow();", "KeyUp", "アクション:\n  - 「F5」キーが押された場合: 検索する").length).toBe(1);
    });
    it("キーを調べていれば指摘しない", () => {
        for (const c of ["if (vja.event.isEscape()) {}", "if (vja.event.getKey() === 'Escape') {}", "if (vja.event.getKeyCode() === 27) {}", "var ev = vja.event.get(); if (ev.key === 'Escape') {}"]) expect(find(c, "KeyDown", yaml)).toEqual([]);
    });
    it("キーの条件が手順に無い・キーを限らない・キー以外のイベント・YAMLなしは対象外", () => {
        expect(find("a();", "KeyDown", "説明: Escape キーが押された時の処理\nアクション:\n  - 文字数を表示する")).toEqual([]);
        expect(find("a();", "KeyDown", "アクション:\n  - 何かキーが押された場合: 文字数を表示する")).toEqual([]);
        expect(find("a();", "Click", yaml)).toEqual([]);
        expect(find("a();", "KeyDown", undefined)).toEqual([]);
    });
});

describe("findUnreadGrids（YAMLの「一覧の全行を取得」が、コードに無い）", () => {
    let find: (code: string, yaml: string | undefined, grids: string[], req?: string) => { line: number; message: string }[];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
        find = g.findUnreadGrids;
    });
    const yaml = "説明: x\nアクション:\n  - grid1 の全行データを取得する\n  - 各行に対して以下を繰り返す:\n      - 名前 を \"★\" + 名前 に UPDATE する";
    const sel = "var rows = await vja.db.query('SELECT * FROM t');";
    it("一覧を読まずにSELECTしているコードを指摘する（依頼文が空ならYAMLに従う）", () => {
        for (const req of ["一覧の各行について、名前に★を付けたい", "一覧に出ている行を全部更新したい", "grid1の行を更新したい", "", undefined]) expect(find(sel, yaml, ["grid1"], req).length).toBe(1);
        expect(find(sel, yaml, ["grid1"], "")[0].message).toContain("grid1");
    });
    it("帳票を作るコードでは「一覧の商品」も一覧の行とみなす。「注文の一覧」「商品一覧の」は除く", () => {
        const rep = sel + "\nconst doc = await vja.report.begin('R');";
        for (const req of ["一覧の商品を印刷したい", "終わったら閉じる。一覧にある商品を印刷"]) { expect(find(rep, yaml, ["grid1"], req).length).toBe(1); expect(find(sel, yaml, ["grid1"], req)).toEqual([]); }
        for (const req of ["注文の一覧を印刷したい", "商品一覧の印刷をしたい", "一覧の更新をしてから印刷"]) expect(find(rep, yaml, ["grid1"], req)).toEqual([]);
    });
    it("一覧を読んでいれば指摘しない", () => {
        for (const c of ["vja.widget.get('grid1')", 'vja.widget.getValue( "grid1" )']) expect(find(c, yaml, ["grid1"], "一覧の行")).toEqual([]);
    });
    it("依頼文が一覧の行の話でない・手順に無い・別の名前・YAMLなしは対象外", () => {
        for (const req of ["名前が一致する行の分類を更新したい", "テーブルを全件取得して、一覧に表示したい", "一覧の更新を実行したい"]) expect(find(sel, yaml, ["grid1"], req)).toEqual([]);
        expect(find(sel, "アクション:\n  - t テーブルの全行データを取得する", ["grid1"], "一覧の行")).toEqual([]);
        expect(find(sel, yaml, ["rid1", "grid"], "一覧の行")).toEqual([]);
        expect(find(sel, undefined, ["grid1"], "一覧の行")).toEqual([]);
    });
});

describe("findGridCodeIssues（表の部品を使うコードの誤り）", () => {
    let find: (code: string, ev: string, yaml: string | undefined, grids: string[], req: string | undefined, canSave: boolean) => { line: number; message: string }[];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
        find = g.findGridCodeIssues;
    });
    const cell = (code: string, req: string) => find(code, "CellChange", "", ["tbl"], req, true).length;
    const reqName = "表のセルが変更されたら、変更された列の名前と値を「数量: 5」の形で表示したい";
    it("列の名前を使わず、例の「数量」を固定の文字で書いたコードを指摘する", () => {
        expect(cell(`var ev = vja.event.get();\nvar column = ev.column;\nvja.widget.set("m", "数量: " + ev.value);`, reqName)).toBe(1);
        expect(cell(`var ev = vja.event.get();\nif (ev.column === "単価") { vja.widget.set("m", "単価を" + ev.value); }`, "変更した列と新しい値を表示したい")).toBe(1);
        expect(cell(`var ev = vja.event.get(); var r = vja.widget.get("tbl")[ev.row]; vja.widget.set("m", "数量: " + r[ev.column]);`, reqName)).toBe(1);
    });
    it("列の名前を表示していれば指摘しない（変数・分割代入・changes）", () => {
        for (const c of ['var ev = vja.event.get(); vja.widget.set("m", ev.column + ": " + ev.value);', 'var c = vja.event.get().column;\nvja.widget.set("m", `${c}: 1`);',
            'var { column, value } = vja.event.get(); vja.widget.set("m", `${column}: ${value}`);', 'vja.widget.set("m", vja.event.get().changes.map((x) => x.column).join());']) expect(cell(c, reqName)).toBe(0);
    });
    it("特定の列の時だけの依頼で、列を調べていないコードを指摘する。調べていれば指摘しない", () => {
        const req = "数量の列が変更された時だけ、「変わりました」と表示したい";
        expect(cell(`vja.widget.set("m", "変わりました");`, req)).toBe(1);
        expect(cell(`if (vja.event.get().column === "数量") vja.widget.set("m", "変わりました");`, req)).toBe(0);
    });
    it("列の話でない依頼、CellChange以外のイベントは対象外", () => {
        expect(cell(`vja.widget.set("m", vja.event.get().value);`, "セルが変更されたら、変更後の値を表示したい")).toBe(0);
        expect(find(`f();`, "Click", "", ["tbl"], reqName, true)).toEqual([]);
    });
    const save = (code: string, req = "表の内容をa.jsonに、保存ダイアログから保存したい", can = true) => find(code, "Click", "", ["tbl"], req, can).length;
    it("保存ダイアログからの保存で、vja.io.saveJson を使わない・別の保存もするコードを指摘する", () => {
        expect(save(`await vja.file.write("a.json", s);`)).toBe(1);
        expect(save(`await vja.file.write("a.json", s); await vja.io.saveJson(d, "a.json");`)).toBe(1);
        expect(save(`await vja.io.saveCsv(d, "a.csv");`)).toBe(1);
        expect(save(`await vja.io.saveJson(d, "a.json");`)).toBe(0);
    });
    it("保存先を聞くだけの別のダイアログも指摘する。確認の依頼・ほかの知らせは指摘しない", () => {
        expect(save(`var p = await vja.app.showPrompt("保存先を選択"); await vja.io.saveJson(d, "a.json");`)).toBe(1);
        expect(save(`if (await vja.app.showConfirm("保存しますか？")) await vja.io.saveJson(d, "a.json");`, "確認してから、保存ダイアログでa.jsonに保存したい")).toBe(0);
        expect(save(`if (await vja.io.saveJson(d, "a.json")) await vja.app.showDialog("保存しました");`)).toBe(0);
    });
    it("保存ダイアログの話でない依頼、保存の関数を使えないイベントは対象外", () => {
        expect(save(`await vja.file.write("a.json", s);`, "a.jsonに保存して、「保存しました」とダイアログを出したい")).toBe(0);
        expect(save(`await vja.file.write("a.json", s);`, undefined, false)).toBe(0);
    });
    it("saveJsonに、文字列にしたデータを渡すコードを指摘する", () => {
        const req = "JSONで保存したい";
        expect(save(`var t = JSON.stringify(d);\nawait vja.io.saveJson(t, "a.json");`, req)).toBe(1);
        expect(save(`await vja.io.saveJson(JSON.stringify(d), "a.json");`, req)).toBe(1);
        expect(save(`var t = JSON.stringify(d); await vja.io.saveJson(d, "a.json");`, req)).toBe(0);
    });
    it("表の値に、配列に無い関数を呼ぶコードを指摘する。配列の関数・別の変数は指摘しない", () => {
        const g = (code: string) => find(code, "Click", "", ["tbl"], "x", true).map((x) => x.line);
        expect(g(`var t = vja.widget.get("tbl");\nt.addRow({ a: 1 });`)).toEqual([2]);
        expect(g(`vja.widget.get('tbl').clear();`)).toEqual([1]);
        expect(g(`var t = vja.widget.get("tbl") || [];\nt.push({ a: 1 }); t.map((r) => r.a.trim()); x.t.addRow(); u.addRow();`)).toEqual([]);
    });
});

describe("findInventedGridColumns（一覧の行に無い列を読んでいる）", () => {
    let find: (code: string, known?: string) => string[];
    beforeAll(() => {
        const g: any = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
        find = (code, known = "") => g.findInventedGridColumns(code, [{ name: "tbl", columns: ["id", "名前"] }], known).map((f: any) => f.line + ":" + f.message.match(/行に (\S+) という/)[1]);
    });
    const G = 'var rows = vja.widget.get("tbl");\n';
    it("添字・for...of・forEach・代入した変数のどの読み方でも見つける", () => {
        expect(find(G + "for (var i = 0; i < rows.length; i++) {\n  var a = rows[i].id;\n  var c = rows[i].customer_id;\n}")).toEqual(["4:customer_id"]);
        expect(find(G + "for (var row of rows) {\n  f(row.id, row.customerId, row.customerId);\n}")).toEqual(["3:customerId"]);
        expect(find('for (const r of vja.widget.get("tbl")) {\n f(r.名前, r.得意先);\n}')).toEqual(["2:得意先"]);
        expect(find(G + "rows.forEach((r) => { f(r.cid); });")).toEqual(["2:cid"]);
        expect(find(G + "rows.filter(function (r) { return r.cid; });")).toEqual(["2:cid"]);
        expect(find(G + "var r = rows[0];\nf(r?.cid);")).toEqual(["3:cid"]);
    });
    it("ある列・根拠のある名前・コードで足した列・関数・別の値の同名の変数は指摘しない", () => {
        expect(find(G + "for (var r of rows) { f(r.id, r.名前, rows.length, r.名前.length, r.toString()); }")).toEqual([]);
        expect(find(G + "for (var r of rows) { f(r.memoId); }", "SELECT m.id AS memoId FROM memo m")).toEqual([]);
        expect(find(G + "for (var r of rows) { r.done = true; if (r.done) f(r); }")).toEqual([]);
        expect(find(G + 'var list = await vja.db.query("SELECT 1");\nfor (var r of list) { f(r.cnt); }\nfor (var r of rows) { f(r.id); }')).toEqual([]);
        expect(find(G + "var o = { cid: 1 };\nf(o.cid);")).toEqual([]);
    });
});

describe("findMissingDbWrites / findReportNavigations（手順の更新が無い・帳票を画面として開く）", () => {
    let g: any;
    beforeAll(() => {
        g = globalThis;
        g.window = g;
        const lenient = (): any => new Proxy(function () { }, { get: (_t, p) => (p === Symbol.toPrimitive ? () => "" : lenient()), apply: () => lenient(), set: () => true });
        g.document = lenient();
        g.escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        (0, eval)(readFileSync(join(import.meta.dir, "vja-mock-check.js"), "utf-8"));
    });
    const y = (step: string, head = "利用テーブル:\n  - t1\n") => head + "アクション:\n  - 一覧を読む\n  - " + step + "\n";
    it("YAMLにある更新・削除・登録が、コードに無ければ指摘する", () => {
        for (const v of ["UPDATE", "DELETE", "INSERT"]) expect(g.findMissingDbWrites('await vja.db.query("SELECT 1");', y("t1 テーブルの行を " + v + " する")).length).toBe(1);
    });
    it("別の書き方で行っている・利用テーブルが無い・クラウド・手順に無い時は指摘しない", () => {
        const ok = (code: string, yaml: string) => expect(g.findMissingDbWrites(code, yaml)).toEqual([]);
        ok('vja.db.execute("update t1 set a=1")', y("t1 テーブルの行を UPDATE する"));
        ok('vja.db.clearTable("t1")', y("t1 テーブルの行を DELETE する"));
        ok('vja.db.importCsv("t1", p)', y("t1 テーブルに INSERT する"));
        ok("f();", y("tbl テーブルに INSERT する", ""));
        ok("vja.aws.dynamodb.put();", y("t1 テーブルに INSERT する"));
        ok("f();", y("値を表示する"));
        ok("f();", "");
    });
    it("帳票の列の書き忘れと、金額の計算漏れを指摘する", () => {
        const reps = [{ name: "R", pages: [{ tables: [{ name: "明細", columns: [{ key: "単価", title: "単価" }, { key: "amount", title: "金額" }, { key: "備考", title: "備考" }] }] }] }], tb = [{ columns: [{ name: "price", labelJa: "単価" }] }];
        const f = (cells: string[][], req: string) => g.findMissingReportColumns('const d = await vja.report.begin("R");\n' + cells.map(([k, v]) => 'd.cell("明細", i, "' + k + '", ' + v + ");").join("\n"), reps, tb, req).map((x: any) => x.line);
        expect(f([["amount", "x.qty * x.price"]], "金額は数量×単価")).toEqual([2]);
        expect(f([["単価", "x.price"], ["amount", "x.price"]], "金額は数量×単価")).toEqual([3]);
        expect(f([["単価", "x.price"], ["amount", "x.qty * x.price"]], "金額は数量×単価")).toEqual([]);
        expect(f([["単価", "x.price"], ["amount", "x.amount"]], "金額は数量×単価")).toEqual([]);
        expect(f([["単価", "x.price"], ["amount", "x.total"]], "印刷したい")).toEqual([]);
        expect(f([], "印刷したい")).toEqual([]);
        // 金額を一度も書いていない（計算を頼まれた時だけ。「見積」の「積」は計算ではない）
        for (const t of ["金額は数量×単価", "金額は数量と単価の積", "単価に数量をかける"]) expect(f([["単価", "x.price"]], t)).toEqual([2]);
        expect(f([["単価", "x.price"]], "見積書を印刷したい")).toEqual([]);
    });
    it("依頼文にある差し込みの入れ忘れを指摘する。条件の言い方・頼まれていない差し込みは指摘しない", () => {
        const reps = [{ name: "R", pages: [{ items: [{ type: "field", key: "件数" }, { type: "field", key: "請求先" }, { type: "text", text: "x" }] }] }];
        const f = (body: string, req: string) => g.findMissingReportFields('f();\nconst d = await vja.report.begin("R");\n' + body, reps, req).map((x: any) => x.line);
        expect(f("", "請求先も山田商店にする")).toEqual([2]);
        expect(f("", "「件数」に行数を入れ、請求先の欄にはAを入れる")).toEqual([2, 2]);
        expect(f("d.field('請求先', a);", "請求先は山田商店")).toEqual([]);
        expect(f("", "件数が0なら終わる")).toEqual([]);
        expect(f("", "印刷したい")).toEqual([]);
        expect(g.findMissingReportFields("f();", reps, "請求先はA")).toEqual([]);
    });
    it("帳票の名前でnavigateしたら指摘する。画面の名前なら指摘しない", () => {
        expect(g.findReportNavigations('f();\nvja.form.navigate("商品一覧表");\nvja.form.navigate("Second");', ["商品一覧表"]).map((x: any) => x.line)).toEqual([2]);
    });
});
