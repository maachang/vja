// src/bun/db-manager.test.ts
// backupProjectDb / restoreProjectDb のユニットテスト。
// 実際にSQLiteファイルを一時ディレクトリに作成して検証する。
import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Database } from "bun:sqlite";
import {
    initProjectDb, closeProjectDb, getProjectDb,
    backupProjectDb, restoreProjectDb, importCsvText, importJsonData,
} from "./db-manager";

let _dir: string;

beforeEach(() => {
    _dir = mkdtempSync(join(tmpdir(), "vja-db-manager-test-"));
});

afterEach(() => {
    closeProjectDb();
    rmSync(_dir, { recursive: true, force: true });
});

describe("backupProjectDb / restoreProjectDb", () => {
    test("バックアップ後にデータを変更しても、復元すればバックアップ時点の内容に戻る", async () => {
        await initProjectDb(_dir, [{
            name: "users",
            columns: [{ name: "id", type: "INTEGER", notNull: false, pk: true, index: false }],
        }]);
        const db1 = getProjectDb(_dir);
        db1.run("INSERT INTO users (id) VALUES (1)");

        const backupPath = join(_dir, "backup.db");
        backupProjectDb(_dir, backupPath);
        expect(existsSync(backupPath)).toBe(true);

        // バックアップ後にさらにデータを追加
        const db2 = getProjectDb(_dir);
        db2.run("INSERT INTO users (id) VALUES (2)");
        expect((getProjectDb(_dir).query("SELECT * FROM users").all() as any[]).length).toBe(2);

        restoreProjectDb(_dir, backupPath);

        const rows = getProjectDb(_dir).query("SELECT * FROM users ORDER BY id").all() as any[];
        expect(rows).toEqual([{ id: 1 }]);
    });

    test("backupProjectDb: DBが存在しない場合は例外を投げる", () => {
        expect(() => backupProjectDb(_dir, join(_dir, "backup.db"))).toThrow();
    });

    test("restoreProjectDb: 復元元ファイルが存在しない場合は例外を投げる", () => {
        expect(() => restoreProjectDb(_dir, join(_dir, "no-such-backup.db"))).toThrow();
    });

    test("restoreProjectDb: dbDirが存在しなくても復元先ディレクトリを作成する", async () => {
        // 別の場所でバックアップファイルを用意する
        const srcDir = mkdtempSync(join(tmpdir(), "vja-db-manager-src-"));
        const srcDb = new Database(join(srcDir, "src.db"));
        srcDb.run("CREATE TABLE t (id INTEGER)");
        srcDb.run("INSERT INTO t (id) VALUES (42)");
        srcDb.close();

        const newDir = join(_dir, "not-yet-created");
        restoreProjectDb(newDir, join(srcDir, "src.db"));

        expect(existsSync(join(newDir, "app.db"))).toBe(true);
        const rows = getProjectDb(newDir).query("SELECT * FROM t").all() as any[];
        expect(rows).toEqual([{ id: 42 }]);

        rmSync(srcDir, { recursive: true, force: true });
    });
});

describe("importCsvText / importJsonData", () => {
    const itemsTable = [{
        name: "items",
        columns: [
            { name: "id", type: "INTEGER", notNull: false, pk: true, index: false },
            { name: "name", type: "TEXT", notNull: false, pk: false, index: false },
        ],
    }];
    const rows = () => getProjectDb(_dir).query("SELECT id, name FROM items ORDER BY id").all() as any[];

    test("CSV: 1行目を列名として全件登録される（引用符・カンマ入りの値も扱える）", async () => {
        await initProjectDb(_dir, itemsTable);
        importCsvText(_dir, "items", 'id,name\n1,りんご\n2,"みかん,甘い"\n');
        expect(rows()).toEqual([{ id: 1, name: "りんご" }, { id: 2, name: "みかん,甘い" }]);
    });

    test("CSV: CRLFでも最終列に\\rが残らない", async () => {
        await initProjectDb(_dir, itemsTable);
        importCsvText(_dir, "items", "id,name\r\n1,りんご\r\n2,みかん\r\n");
        expect(rows()).toEqual([{ id: 1, name: "りんご" }, { id: 2, name: "みかん" }]);
    });

    test("CSV: ヘッダーのみ・空なら何も登録しない", async () => {
        await initProjectDb(_dir, itemsTable);
        importCsvText(_dir, "items", "id,name\n");
        importCsvText(_dir, "items", "");
        expect(rows()).toEqual([]);
    });

    test("JSON: オブジェクト配列が登録され、無いキーはNULLになる", async () => {
        await initProjectDb(_dir, itemsTable);
        importJsonData(_dir, "items", [{ id: 1, name: "りんご" }, { id: 2 }]);
        expect(rows()).toEqual([{ id: 1, name: "りんご" }, { id: 2, name: null }]);
    });

    test("JSON: 配列でない・空配列なら何も登録しない", async () => {
        await initProjectDb(_dir, itemsTable);
        importJsonData(_dir, "items", { id: 1 });
        importJsonData(_dir, "items", []);
        expect(rows()).toEqual([]);
    });

    test("途中で失敗したら全件がロールバックされる（主キー重複）", async () => {
        await initProjectDb(_dir, itemsTable);
        expect(() => importCsvText(_dir, "items", "id,name\n1,a\n1,b\n")).toThrow();
        expect(rows()).toEqual([]);
    });
});

describe("initProjectDb: テーブルの作り変え", () => {
    const col = (name: string, o: any = {}) => ({ name, type: "TEXT", notNull: false, pk: false, index: false, ...o });
    const id = col("id", { type: "INTEGER", pk: true });
    const t = (name: string, updatedAt: string, ...cols: any[]) => ({ name, updatedAt, columns: cols });
    const all = (sql: string) => getProjectDb(_dir).query(sql).all() as any[];
    // 会社名だけの取引先が2件（片方は会社名なし）入った状態を作る
    const old = async () => {
        await initProjectDb(_dir, [t("customers", "2027-01-01", id, col("company"))]);
        getProjectDb(_dir).run("INSERT INTO customers (id, company) VALUES (1, '青空商事'), (2, NULL)");
    };

    test("必須の列を足せない時、データは元のまま残り、後のテーブルは作られる", async () => {
        await old();
        const failures = await initProjectDb(_dir, [t("customers", "2027-01-02", id, col("name", { labelJa: "顧客名", notNull: true })), t("stocks", "2027-01-02", id, col("amount"))]);
        expect(failures).toEqual([{ table: "customers", reason: "必須の列「顧客名（name）」に、値の無いデータがあります。" }]);
        expect(all("SELECT * FROM customers ORDER BY id")).toEqual([{ id: 1, company: "青空商事" }, { id: 2, company: null }]);
        expect(all("SELECT * FROM stocks")).toEqual([]);
        expect(all("SELECT name FROM sqlite_master WHERE name LIKE '__vja_tmp%'")).toEqual([]);
    });
    test("失敗したテーブルは次の起動でもう一度試し、定義を直せば作り変えられる", async () => {
        await old();
        const ng = [t("customers", "2027-01-02", id, col("company"), col("rank", { notNull: true }))];
        expect(await initProjectDb(_dir, ng)).toHaveLength(1);
        expect(await initProjectDb(_dir, ng)).toHaveLength(1);
        expect(await initProjectDb(_dir, [t("customers", "2027-01-03", id, col("company"), col("rank", { notNull: true, useDefault: true, default: "B" }))])).toEqual([]);
        expect(all("SELECT * FROM customers ORDER BY id")).toEqual([{ id: 1, company: "青空商事", rank: "B" }, { id: 2, company: null, rank: "B" }]);
    });
    test("今ある列を必須にする時、デフォルト値があれば、値の無いデータだけを埋める", async () => {
        await old();
        expect((await initProjectDb(_dir, [t("customers", "2027-01-02", id, col("company", { notNull: true }))]))[0].reason).toContain("「company」");
        expect(await initProjectDb(_dir, [t("customers", "2027-01-03", id, col("company", { notNull: true, useDefault: true, default: "未設定" }))])).toEqual([]);
        expect(all("SELECT company FROM customers ORDER BY id").map((r) => r.company)).toEqual(["青空商事", "未設定"]);
    });
    test("主キーの値が重なる時の説明", async () => {
        await initProjectDb(_dir, [t("items", "2027-01-01", id, col("code"))]);
        getProjectDb(_dir).run("INSERT INTO items (id, code) VALUES (1, 'A'), (2, 'A')");
        const failures = await initProjectDb(_dir, [t("items", "2027-01-02", col("code", { pk: true }))]);
        expect(failures[0].reason).toBe("主キーの列「code」に、同じ値のデータが2件以上あります。");
        expect(all("SELECT * FROM items")).toHaveLength(2);
    });
    test("ふつうの作り変えは、失敗を返さずデータを引き継ぐ", async () => {
        await old();
        expect(await initProjectDb(_dir, [t("customers", "2027-01-02", id, col("company"), col("phone"))])).toEqual([]);
        expect(all("SELECT * FROM customers WHERE id = 1")).toEqual([{ id: 1, company: "青空商事", phone: null }]);
    });
});
