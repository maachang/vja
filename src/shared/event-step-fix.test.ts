// event-step-fix.ts（画面の基本の処理の直し）のテスト。例は、小さな業務アプリを通しで作った時に7Bが実際に書いた手順・コード
import { describe, expect, test } from "bun:test";
import { addMissingReturn, addSaveColumns, findAutoIdInput, fixAwaitIndex, fixEmptyKeyInsert, fixLabelAsInput, fixLabelAsInputInCode, fixReceivedId, fixReturnStep, fixRowIndexAsId, fixRowIndexAsParam, fixUnknownForm, labelPairs, passedKeys } from "./event-step-fix";

const row = (i: number, n: string, text: string) => [{ name: "lbl" + n, tag: "label", x: 16, y: 26 + i * 70, w: 92, h: 24, text }, { name: "txt" + n, tag: "inputtype", x: 192, y: 24 + i * 70, w: 500, h: 28 }];
const W = [...row(0, "CustomerId", "取引先ID"), ...row(1, "CompanyName", "会社名"), ...row(2, "PhoneNumber", "電話番号"), { name: "btnBack", tag: "button", x: 600, y: 500, w: 80, h: 28, text: "戻る" }, { name: "msgLabel", tag: "label", x: 16, y: 560, w: 90, h: 24, text: "" }];
const T = [{ name: "customers", columns: [{ name: "id", labelJa: "ID", type: "INTEGER", pk: true }, { name: "company_name", labelJa: "会社名", type: "TEXT" }, { name: "phone_number", labelJa: "電話番号", type: "TEXT" }] }];
const F = [{ name: "MenuForm", title: "メニュー" }, { name: "CustomersListForm", title: "取引先一覧" }, { name: "CustomersForm", title: "取引先登録" }];

describe("見出しのラベル→入力欄", () => {
    test("名前が同じ組と、同じ行のすぐ右の入力欄を組にする。表示用のラベルは組にしない", () => {
        expect(Object.fromEntries(labelPairs(W))).toEqual({ lblCustomerId: "txtCustomerId", lblCompanyName: "txtCompanyName", lblPhoneNumber: "txtPhoneNumber" });
        expect(labelPairs([{ name: "label1", tag: "label", x: 0, y: 0, w: 50, h: 24, text: "氏名" }, { name: "input7", tag: "inputtype", x: 60, y: 0, w: 90, h: 28 }]).get("label1")).toBe("input7");
    });
    test("手順とコードのラベルを入力欄に直す", () => {
        expect(fixLabelAsInput("  - lblCompanyName のテキストを取得する", "会社名で探す", W)).toBe("  - txtCompanyName の値を取得する");
        expect(fixLabelAsInputInCode('vja.widget.get("lblCompanyName")', "会社名で探す", "", W)).toBe('vja.widget.get("txtCompanyName")');
    });
    test("依頼や手順がラベルを指している時と、表示用のラベルは変えない", () => {
        expect(fixLabelAsInput("  - lblCompanyName のテキストを変える", "会社名の見出しを赤くする", W)).toContain("lblCompanyName");
        expect(fixLabelAsInputInCode('vja.widget.set("lblCompanyName", "x")', "", "  - lblCompanyName に x を表示する", W)).toContain("lblCompanyName");
        expect(fixLabelAsInput("  - msgLabel に表示する", "結果を出す", W)).toContain("msgLabel");
    });
});

describe("「〜画面に戻る」", () => {
    const go = "  - 取引先一覧画面（CustomersListForm）を開く";
    test("画面を閉じる・戻るボタンのクリックを、その画面を開く手順に直す", () => {
        expect(fixReturnStep("  - 画面を閉じる", "取引先一覧画面に戻る", F, "CustomersForm", W)).toBe(go);
        expect(fixReturnStep("  - btnBack のクリックを呼び出す", "登録して取引先一覧へ戻る", F, "CustomersForm", W)).toBe(go);
    });
    test("戻り先が無い・閉じると頼まれた時は変えない", () => {
        for (const r of ["終わったら閉じる", "アプリを終了する", "前の画面に戻る", "保存後、取引先一覧に戻る。取り消しなら画面を閉じる"]) expect(fixReturnStep("  - 画面を閉じる", r, F, "CustomersForm", W)).toBe("  - 画面を閉じる");
    });
    test("「一覧」と「取引先一覧」がある時は、長い名前の方に戻る", () => {
        expect(fixReturnStep("  - 画面を閉じる", "取引先一覧に戻る", [...F, { name: "ListForm", title: "一覧" }], "CustomersForm", W)).toBe(go);
    });
});

describe("保存する列を書き足す", () => {
    const list = "（company_name は txtCompanyName の値、phone_number は txtPhoneNumber の値）";
    test("INSERT・UPDATE", () => {
        expect(addSaveColumns("  - 取引先IDが空なら customers テーブルに INSERT する", "登録する", T, W)).toBe("  - 取引先IDが空なら customers テーブルに INSERT する" + list);
        expect(addSaveColumns("  - customers テーブルの該当レコードを UPDATE する", "登録する", T, W)).toBe("  - customers テーブルの id が txtCustomerId の値のレコードを UPDATE する" + list);
    });
    test("列を決めた依頼・入力欄と関係のない登録は変えない", () => {
        const y = "  - customers テーブルに INSERT する";
        for (const r of ["会社名だけ登録する", "電話番号を更新する", "一覧の全行を登録する", "CSVを取り込む"]) expect(addSaveColumns(y, r, T, W)).toBe(y);
        expect(addSaveColumns("  - 各行に対して以下を繰り返す:\n      " + y.trim(), "登録する", T, W)).not.toContain("txtCompanyName");
        expect(addSaveColumns("  - /data/a.csv を customers テーブルに INSERT する", "登録する", T, W)).not.toContain("txtCompanyName");
    });
});

describe("渡されたIDを受け取って表示する", () => {
    test("受け取り方・向き・抜けた欄・読み込む手順を直す", () => {
        const y = "アクション:\n  - 取引先のIDを受け取る\n  - IDがあれば以下の処理を行う:\n      - txtCompanyName の値を company_name に設定する";
        expect(fixReceivedId(y, "取引先のIDを受け取っていたら、内容を表示する", T, W, [])).toBe("アクション:\n  - 前の画面から渡されたパラメータ「customerId」を受け取る\n  - IDがあれば以下の処理を行う:\n      - customers テーブルから id がパラメータ「customerId」の値のレコードを1件取得する\n      - txtCompanyName に company_name の値を設定する\n      - txtCustomerId に id の値を設定する\n      - txtPhoneNumber に phone_number の値を設定する");
    });
    test("IDの欄を読んでいる条件も、受け取った値にし、IDの欄の表示も足す", () => {
        const out = fixReceivedId("  - txtCustomerId の値を取得する\n  - txtCustomerId の値が空の場合: 何もしない\n  - customers テーブルから ID が txtCustomerId の値と一致するレコードを取得する\n  - 取得したレコードの company_name を txtCompanyName に表示する", "渡された取引先IDの取引先を表示する", T, W, ["cid"]);
        expect(out).toContain("  - パラメータ「cid」の値が空の場合: 何もしない");
        expect(out).toContain("ID が パラメータ「cid」の値と一致する");
        expect(out).toContain("  - txtCustomerId に id の値を設定する");
    });
    test("受け取る依頼でなければ変えない", () => {
        const y = "  - txtCustomerId の値を取得する\n  - txtCompanyName に表示する";
        expect(fixReceivedId(y, "取引先IDで検索して表示する", T, W, [])).toBe(y);
    });
    test("前の画面が渡している名前を拾う", () => {
        expect(passedKeys(['vja.form.setParam("cid", 1); vja.form.navigate("CustomersForm");', 'vja.form.setParam("x", 1); vja.form.navigate("MenuForm");'], "CustomersForm")).toEqual(["cid"]);
    });
});

describe("選んだ行の番号をIDに使う誤り", () => {
    const get = 'vja.widget.get("tbl")', sel = 'var ids = vja.widget.getSelectedIndex("tbl");\n';
    test("IN (?) に配列", () => {
        expect(fixRowIndexAsId(sel + 'var sql = "DELETE FROM customers WHERE id IN (?)";\nawait vja.db.execute(sql, [ids]);', T)).toBe(sel + 'var sql = `DELETE FROM customers WHERE id IN (${ids.map(() => "?").join(", ")})`;\nawait vja.db.execute(sql, ids.map((i) => ' + get + "[i].id));");
    });
    test("先頭の1件・繰り返し", () => {
        const q = (p: string) => `await vja.db.execute("DELETE FROM customers WHERE id = ?", [${p}]);`;
        expect(fixRowIndexAsId(sel + q("ids[0]"), T)).toBe(sel + q(get + "[ids[0]].id"));
        expect(fixRowIndexAsId(sel + "for (var i = 0; i < ids.length; i++) " + q("ids[i]"), T)).toContain(q(get + "[ids[i]].id"));
        expect(fixRowIndexAsId(sel + "for (const n of ids) " + q("n"), T)).toContain(q(get + "[n].id"));
    });
    test("行のIDを使う正しいコードは変えない", () => {
        const c = sel + "var id = " + get + '[ids[0]].id;\nawait vja.db.execute("DELETE FROM customers WHERE id = ?", [id]);';
        expect(fixRowIndexAsId(c, T)).toBe(c);
    });
});

describe("そのほかのJSの直し", () => {
    const y = "  - 会社名が空の場合: 「会社名を入力してください」とダイアログを表示して処理を終了する", warn = 'await vja.app.showDialog("会社名を入力してください");';
    test("注意を出した後に続きがあれば return を足す", () => {
        expect(addMissingReturn(`if (!a) {\n    ${warn}\n} else {\n    b();\n}\nvja.form.navigate("X");`, y)).toBe(`if (!a) {\n    ${warn}\n    return;\n} else {\n    b();\n}\nvja.form.navigate("X");`);
    });
    test("続きが無い・return がある・手順に終了と無い時は変えない", () => {
        for (const c of [`if (!a) {\n    ${warn}\n} else {\n    b();\n}`, `if (!a) {\n    ${warn}\n    return;\n}\nb();`]) expect(addMissingReturn(c, y)).toBe(c);
        const c = `if (!a) {\n    ${warn}\n}\nb();`;
        expect(addMissingReturn(c, "  - 「会社名を入力してください」とダイアログを表示する")).toBe(c);
    });
    test("await の結果の1件目", () => {
        expect(fixAwaitIndex('var r = await vja.db.query("SELECT (1)", [f(a)])[0].x;')).toBe('var r = (await vja.db.query("SELECT (1)", [f(a)]))[0].x;');
        for (const c of ['var r = await vja.db.query("a");', 'var r = (await vja.db.query("a"))[0];']) expect(fixAwaitIndex(c)).toBe(c);
    });
    test("自動で付く番号の列へ、空欄の値を入れない", () => {
        const c = (p: string) => `await vja.db.execute("INSERT INTO customers (id, company_name) VALUES (?, ?)", [${p}]);`;
        expect(fixEmptyKeyInsert(c("cid, name"), T)).toBe(c("cid || null, name"));
        expect(fixEmptyKeyInsert(c('vja.widget.get("txtCustomerId"), name'), T)).toBe(c('vja.widget.get("txtCustomerId") || null, name'));
        expect(fixEmptyKeyInsert(c("cid || null, name"), T)).toBe(c("cid || null, name"));
        expect(fixEmptyKeyInsert(c("cid, name"), [{ ...T[0], columns: [{ name: "id", type: "TEXT", pk: true }] }])).toBe(c("cid, name"));
    });
});

describe("自動で番号が付くIDの欄（findAutoIdInput）", () => {
    const pk = (labelJa: string, type = "INTEGER") => ({ name: "orders", columns: [{ name: "id", labelJa, type, pk: true }, { name: "customer_id", labelJa: "取引先ID", type: "INTEGER" }, { name: "item", labelJa: "品名", type: "TEXT" }] });
    test("主キーの欄だけを選び、ほかの表のIDの欄は選ばない", () => {
        expect(findAutoIdInput([...row(0, "OrderId", "注文ID"), ...row(1, "CustomerId", "取引先ID"), ...row(2, "Item", "品名")], pk("注文ID"))).toBe("txtOrderId");
        expect(findAutoIdInput([...row(1, "CustomerId", "取引先ID"), ...row(2, "Item", "品名")], pk("注文ID"))).toBe("");
    });
    test("列に日本語名が無い時も、他の表のID（商品ID）を主キーの欄と取り違えない", () => {
        const t = { name: "stocks", description: "在庫", columns: [{ name: "id", type: "INTEGER", pk: true }, { name: "product_id", type: "INTEGER" }] };
        expect(findAutoIdInput([...row(0, "ProductId", "商品ID")], t)).toBe("");
        expect(findAutoIdInput([...row(0, "Id", "ID"), ...row(1, "ProductId", "商品ID")], t)).toBe("txtId");
        expect(findAutoIdInput([...row(0, "StockId", "在庫ID"), ...row(1, "ProductId", "商品ID")], t)).toBe("txtStockId");
    });
    test("「社員番号」のように自分で決める番号と、文字の主キーは選ばない", () => {
        expect(findAutoIdInput([...row(0, "Id", "社員番号"), ...row(2, "Item", "氏名")], pk("社員番号"))).toBe("");
        expect(findAutoIdInput([...row(0, "Id", "商品ID"), ...row(2, "Item", "品名")], pk("商品ID", "TEXT"))).toBe("");
    });
});

describe("選んだ行の番号を、次の画面へ渡すコード（fixRowIndexAsParam）", () => {
    const sel = 'var ids = vja.widget.getSelectedIndex("tblCustomers");\n', y = "  - tblCustomers の選択行の id を取得する\n  - 取引先登録画面を開き、その id をパラメータとして渡す", value = 'vja.widget.get("tblCustomers")[ids[0]].id';
    const fix = (c: string, yaml = y, ask = "取引先のIDを渡して開く") => fixRowIndexAsParam(c, yaml, ask, T);
    test("そのまま渡す・別の変数に入れてから渡す・[0]を先に取る", () => {
        expect(fix(sel + 'vja.form.setParam("customerId", ids[0]);')).toBe(sel + `vja.form.setParam("customerId", ${value});`);
        expect(fix(sel + 'var customerId = ids[0];\nvja.form.setParam("customerId", customerId);')).toBe(sel + `var customerId = ${value};\nvja.form.setParam("customerId", customerId);`);
        expect(fix('var i = vja.widget.getSelectedIndex("tblCustomers")[0];\nvja.form.setParam("customerId", i);')).toContain('setParam("customerId", vja.widget.get("tblCustomers")[i].id)');
    });
    test("正しいコード、番号としても使う変数、列が決まらない手順、番号を渡す依頼は変えない", () => {
        const ok = sel + `var customerId = ${value};\nvja.form.setParam("customerId", customerId);`, both = sel + 'var i = ids[0];\nvar row = vja.widget.get("tblCustomers")[i];\nvar name = vja.widget.get("tblCustomers")[i].company_name;\nvja.form.setParam("rowNo", i);', raw = sel + 'vja.form.setParam("row", ids[0]);';
        expect(fix(ok)).toBe(ok);
        expect(fix(both)).toBe(both);
        expect(fix(raw, "  - tblCustomers の選択行を取得する")).toBe(raw);
        expect(fix(raw, y + "\n  - 選択行の company_name を取得する")).toBe(raw);
        expect(fix(raw, y, "選んだ行の番号を渡す")).toBe(raw);
    });
});

describe("実在しない画面名（fixUnknownForm）", () => {
    const go = (n: string) => `vja.form.setParam("id", 1);\nawait vja.form.navigate("${n}");`;
    test("依頼文にタイトルがある画面の名前に直す", () => {
        expect(fixUnknownForm(go("CustomerRegisterForm"), "顧客を選んで、取引先登録画面へ移動する", F)).toBe(go("CustomersForm"));
        expect(fixUnknownForm(go("X"), "取引先登録画面を開く", [...F, { name: "TopForm", title: "取引先" }])).toBe(go("CustomersForm"));
    });
    test("実在する画面、タイトルが無い・2つある・同じタイトルの画面が2つある時は変えない", () => {
        expect(fixUnknownForm(go("MenuForm"), "取引先登録画面を開く", F)).toBe(go("MenuForm"));
        for (const t of ["次の画面を開く", "消した後はメニューを更新する", "得意先取引先登録画面を開く", "取引先一覧画面から取引先登録画面を開く"]) expect(fixUnknownForm(go("X"), t, F)).toBe(go("X"));
        expect(fixUnknownForm(go("X"), "在庫管理画面を開く", [{ name: "A", title: "在庫管理" }, { name: "B", title: "在庫管理" }])).toBe(go("X"));
    });
});
