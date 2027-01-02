// src/bun/db-manager.ts
// VJA プロジェクト用 SQLite DB管理ライブラリ
//
// 使い方:
//   import { initProjectDb, clearProjectDb } from "./db-manager";
//   await initProjectDb(dbDir, tables);

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, copyFileSync, rmSync } from "fs";
import { join } from "path";
import { parseCsvLine } from "../shared/csv-utils";

// ── 型定義 ────────────────────────────────────────────
export interface TableColumn {
    name: string;
    labelJa?: string; // カラム名（英語）に併記する日本語名。表示用のみでDDLには影響しない
    type: string;
    notNull: boolean;
    pk: boolean;
    index: boolean;
    useDefault?: boolean;
    default?: string;
    managed?: boolean; // true=管理系（作成日時・更新日時・削除フラグ等）、false/未設定=表示系。DDLには影響しない
}

export interface TableDef {
    name: string;
    columns: TableColumn[];
    updatedAt?: string; // ISO文字列 テーブルの最終更新時刻
}

// 新しい定義に作り変えられなかったテーブル（データは元のまま）。reason は利用者に見せる説明
export interface TableInitFailure {
    table: string;
    reason: string;
}

// schema.json の型
type SchemaRecord = Record<string, string>; // tableName → updatedAt

// ── DB インスタンスキャッシュ ─────────────────────────
let _db: Database | null = null;
let _dbPath = "";

const getDb = (dbPath: string): Database => {
    if (_db && _dbPath === dbPath) return _db;
    _db = new Database(dbPath);
    _db.run("PRAGMA journal_mode = WAL");
    _db.run("PRAGMA foreign_keys = ON");
    _dbPath = dbPath;
    return _db;
};

// ── DBクローズ ────────────────────────────────────────
export const closeProjectDb = (): void => {
    if (_db) {
        try { _db.close(); } catch (e: any) { console.debug("[db] close failed:", e.message); }
        _db = null;
        _dbPath = "";
    }
};

// ── メイン: DB初期化・マイグレーション ───────────────
// dbDir: プロジェクトの db/ ディレクトリパス
// tables: vjaのテーブル定義配列
// 戻り値: 作り変えられなかったテーブル。1つ失敗しても、残りのテーブルは続ける
// 【AIメモ】以前は失敗した所で例外を投げて止まり、それより後のテーブルが作られなかった（画面では「一覧が空」にしか見えない）
export const initProjectDb = async (dbDir: string, tables: TableDef[]): Promise<TableInitFailure[]> => {
    const failures: TableInitFailure[] = [];
    if (!existsSync(dbDir)) mkdirSync(dbDir, { recursive: true });

    const dbPath     = join(dbDir, "app.db");
    const schemaPath = join(dbDir, "schema.json");

    // schema.json を読み込む（なければ空）
    let schema: SchemaRecord = {};
    if (existsSync(schemaPath)) {
        try { schema = JSON.parse(await Bun.file(schemaPath).text()); } catch (e: any) { console.debug("[db] schema.json parse failed:", e.message); }
    }

    for (const tbl of tables) {
        if (!tbl.name?.trim() || !tbl.columns?.length) continue;

        const tblUpdatedAt = tbl.updatedAt || "";
        const schemaUpdatedAt = schema[tbl.name] || "";

        // スキーマが変わっていない場合はスキップ
        if (tblUpdatedAt && schemaUpdatedAt && tblUpdatedAt <= schemaUpdatedAt) {
            // テーブルが存在しない場合のみ作成
            const db = getDb(dbPath);
            const exists = db.query(
                `SELECT name FROM sqlite_master WHERE type='table' AND name=?`
            ).get(tbl.name);
            if (!exists) {
                _createTable(db, tbl);
                schema[tbl.name] = tblUpdatedAt || new Date().toISOString();
            }
            continue;
        }

        // スキーマが新しい → マイグレーション
        try { await _migrateTable(dbPath, dbDir, tbl); }
        catch (e: any) {
            // schema.json は更新しない（次の起動で、もう一度作り変える）
            failures.push({ table: tbl.name, reason: _migrateFailureReason(tbl, String(e?.message || e)) });
            continue;
        }
        schema[tbl.name] = tblUpdatedAt || new Date().toISOString();
    }

    // schema.json を更新
    await Bun.write(schemaPath, JSON.stringify(schema, null, 2));
    console.log(`[db] 初期化完了: ${dbPath}`);
    return failures;
};

// SQLiteのエラー文を、利用者に見せる説明にする
const _migrateFailureReason = (tbl: TableDef, message: string): string => {
    const m = message.match(/(NOT NULL|UNIQUE) constraint failed: (.+)$/);
    if (!m) return message;
    const cols = m[2].split(",").map(s => s.trim().split(".").pop() || "")
        .map(n => { const ja = tbl.columns.find(c => c.name === n)?.labelJa; return ja ? `${ja}（${n}）` : n; }).join("、");
    return m[1] === "NOT NULL" ? `必須の列「${cols}」に、値の無いデータがあります。` : `主キーの列「${cols}」に、同じ値のデータが2件以上あります。`;
};

// ── テーブル作成 ──────────────────────────────────────
const _createTable = (db: Database, tbl: TableDef): void => {
    const ddl = _generateDDL(tbl);
    db.run(ddl);
    console.log(`[db] テーブル作成: ${tbl.name}`);
};

// ── マイグレーション ──────────────────────────────────
const _migrateTable = async (dbPath: string, dbDir: string, tbl: TableDef): Promise<void> => {
    const bakPath = join(dbDir, `app.db.${Date.now()}.bak`);

    // バックアップ作成（DBが存在する場合のみ）
    if (existsSync(dbPath)) {
        closeProjectDb(); // 一旦クローズ
        copyFileSync(dbPath, bakPath);
        console.log(`[db] バックアップ作成: ${bakPath}`);
    }

    try {
        const db = getDb(dbPath);
        const exists = db.query(
            `SELECT name FROM sqlite_master WHERE type='table' AND name=?`
        ).get(tbl.name);

        if (!exists) {
            // テーブルが存在しない → 新規作成
            _createTable(db, tbl);
        } else {
            // テーブルが存在する → マイグレーション
            await _alterTable(db, tbl);
        }

        // 成功時：バックアップを削除
        if (existsSync(bakPath)) {
            rmSync(bakPath);
            console.log(`[db] バックアップ削除: ${bakPath}`);
        }
    } catch (e: any) {
        console.error(`[db] マイグレーション失敗 (${tbl.name}):`, e.message);
        // 失敗時：DBを閉じてバックアップで復元
        closeProjectDb();
        if (existsSync(bakPath)) {
            try {
                copyFileSync(bakPath, dbPath);
                rmSync(bakPath);
                console.log(`[db] バックアップから復元: ${dbPath}`);
            } catch (re: any) {
                console.error(`[db] 復元失敗:`, re.message);
            }
        }
        throw e;
    }
};

// ── テーブル変更（共通カラムのみコピー） ─────────────
const _alterTable = async (db: Database, tbl: TableDef): Promise<void> => {
    const tmpName = `__vja_tmp_${tbl.name}_${Date.now()}`;

    // 1. 新スキーマで一時テーブルを作成
    const newDDL = _generateDDL(tbl, tmpName);
    db.run(newDDL);

    // 2. 既存テーブルのカラム一覧を取得
    const existingCols = (db.query(`PRAGMA table_info(${tbl.name})`).all() as any[])
        .map(r => r.name as string);

    // 3. 新テーブルのカラム一覧
    const newCols = tbl.columns.filter(c => c.name.trim()).map(c => c.name);

    // 4. 共通カラムのみ INSERT
    const commonCols = newCols.filter(c => existingCols.includes(c));
    if (commonCols.length > 0) {
        const colList = commonCols.join(", ");
        // 必須でデフォルト値のある列は、値の無いデータをデフォルト値で埋める（新しく増えた列は、列を指定しないのでDEFAULTが入る）
        const srcList = commonCols.map(n => {
            const c = tbl.columns.find(x => x.name === n)!;
            return c.notNull && !c.pk && c.useDefault ? `COALESCE(${n}, ${_defaultLiteral(c)})` : n;
        }).join(", ");
        db.run(`INSERT INTO ${tmpName} (${colList}) SELECT ${srcList} FROM ${tbl.name}`);
    }

    // 5. 旧テーブルを DROP → 一時テーブルをリネーム
    db.run(`DROP TABLE ${tbl.name}`);
    db.run(`ALTER TABLE ${tmpName} RENAME TO ${tbl.name}`);

    // 6. インデックス再作成
    const idxCols = tbl.columns.filter(c => c.index && !c.pk);
    for (const c of idxCols) {
        db.run(`CREATE INDEX IF NOT EXISTS idx_${tbl.name}_${c.name} ON ${tbl.name} (${c.name})`);
    }

    console.log(`[db] マイグレーション完了: ${tbl.name} (共通カラム: ${commonCols.join(", ") || "なし"})`);
};

// ── DDL生成 ──────────────────────────────────────────
// 型別デフォルト値
const _defaultValueForType = (type: string): string => {
    switch ((type || "TEXT").toUpperCase()) {
        case "INTEGER": return "0";
        case "REAL":    return "0.0";
        case "NUMERIC": return "0";
        case "BLOB":    return "''";
        default:        return "''";
    }
};

// TEXT/BLOB型のDEFAULT値を、DDLに出力できるSQLリテラルへ変換する。
// vja-table-validation.jsのsqlLiteralForDefault()と同じ規則（webview側とbun側で
// モジュール共有できないため同一ロジックを重複実装している）。
// - "NULL"（大小文字問わず）→ クォート無しのNULL
// - 既にシングルクォートで囲まれている値 → そのまま使用
// - それ以外の生テキスト → 内部のシングルクォートを''にエスケープした上でクォートを付与
//   （ユーザーがテーブル編集モーダルでクォートを手入力する必要を無くすための対応）
const _sqlLiteralForDefault = (value: string): string => {
    const v = (value || "").trim();
    if (v.toUpperCase() === "NULL") return "NULL";
    if (v.charAt(0) === "'" && v.charAt(v.length - 1) === "'" && v.length >= 2) return v;
    return "'" + v.replace(/'/g, "''") + "'";
};

// 列のデフォルト値のSQLリテラル
const _defaultLiteral = (c: TableColumn): string => {
    const raw = (c.default !== undefined && c.default !== "") ? c.default : _defaultValueForType(c.type);
    const t = (c.type || "TEXT").toUpperCase();
    return (t === "TEXT" || t === "BLOB") ? _sqlLiteralForDefault(raw) : raw;
};

const _generateDDL = (tbl: TableDef, overrideName?: string): string => {
    const name = overrideName || tbl.name;
    const cols = tbl.columns.filter(c => c.name.trim());
    const pkCols = cols.filter(c => c.pk);

    const colDefs = cols.map(c => {
        let def = `  ${c.name} ${c.type}`;
        if (c.pk && pkCols.length === 1) def += " PRIMARY KEY";
        if (c.notNull && !c.pk)          def += " NOT NULL";
        if (c.useDefault) def += ` DEFAULT ${_defaultLiteral(c)}`;
        return def;
    });

    if (pkCols.length > 1) {
        colDefs.push(`  PRIMARY KEY (${pkCols.map(c => c.name).join(", ")})`);
    }

    return `CREATE TABLE IF NOT EXISTS ${name} (\n${colDefs.join(",\n")}\n)`;
};

// ── DBクリア（app.db 削除） ───────────────────────────
export const clearProjectDb = (dbDir: string): void => {
    closeProjectDb();
    const dbPath     = join(dbDir, "app.db");
    const schemaPath = join(dbDir, "schema.json");
    try {
        if (existsSync(dbPath))     rmSync(dbPath);
        if (existsSync(schemaPath)) rmSync(schemaPath);
        console.log(`[db] DBクリア完了: ${dbDir}`);
    } catch (e: any) {
        console.error(`[db] DBクリア失敗:`, e.message);
        throw e;
    }
};

// ── プロジェクト用DB取得（外部から使用） ─────────────
export const getProjectDb = (dbDir: string): Database => {
    const dbPath = join(dbDir, "app.db");
    return getDb(dbPath);
};

// ── DBバックアップ（destPathへコピー） ───────────────
// WALモード（getDb内でPRAGMA journal_mode = WALを設定済み）のため、
// コピー前にwal_checkpoint(TRUNCATE)でWAL内容をapp.db本体へ統合してから
// 単一ファイルとしてコピーする（-wal/-shmサイドカーファイルを個別に
// 扱う必要をなくすため）。
export const backupProjectDb = (dbDir: string, destPath: string): void => {
    const dbPath = join(dbDir, "app.db");
    if (!existsSync(dbPath)) throw new Error("バックアップ対象のDBが存在しません");
    const db = getDb(dbPath);
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    closeProjectDb();
    copyFileSync(dbPath, destPath);
    console.log(`[db] バックアップ作成: ${destPath}`);
};

// ── DBリストア（srcPathから復元） ────────────────────
// 現在のDB接続を閉じてから、srcPathの内容でapp.dbを上書きする。
// 以降のgetProjectDb()呼び出しで新しい内容のDBが開き直される。
export const restoreProjectDb = (dbDir: string, srcPath: string): void => {
    if (!existsSync(srcPath)) throw new Error("復元元のファイルが存在しません");
    closeProjectDb();
    if (!existsSync(dbDir)) mkdirSync(dbDir, { recursive: true });
    const dbPath = join(dbDir, "app.db");
    copyFileSync(srcPath, dbPath);
    console.log(`[db] バックアップから復元: ${dbPath}`);
};

// ── CSV/JSONの一括取り込み（アプリイベントのvja.db.importCsv/importJson用） ─────
// 以前はindex.tsにあったが、project runnerへの統合（524451b）で失われていたものを復活した。
// 1行目（JSONは先頭要素のキー）を列名としてテーブルへ登録する。全件を1トランザクションで登録する。
// 列名・テーブル名はそのままSQLへ連結する（ローカルアプリのため。CLAUDE.md「あえてやってないこと」）。
const _importRows = (dbDir: string, tableName: string, headers: string[], rows: any[][]): void => {
    const db = getProjectDb(dbDir);
    const sql = "INSERT INTO " + tableName + " (" + headers.join(",") + ") VALUES (" + headers.map(() => "?").join(",") + ")";
    const stmt = db.prepare(sql);
    db.transaction((rs: any[][]) => { for (const r of rs) stmt.run(...r); })(rows);
};

// CSV（1行目=列名）。改行はCRLF/LFの両方に対応する（以前はLFのみで、CRLFだと最終列に\rが残っていた）
export const importCsvText = (dbDir: string, tableName: string, text: string): void => {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return;
    const headers = parseCsvLine(lines[0]);
    _importRows(dbDir, tableName, headers, lines.slice(1).map((l) => parseCsvLine(l)));
};

// JSON（オブジェクトの配列。先頭要素のキーを列名とし、無いキーはNULL）
export const importJsonData = (dbDir: string, tableName: string, data: any): void => {
    if (!Array.isArray(data) || data.length === 0) return;
    const headers = Object.keys(data[0]);
    _importRows(dbDir, tableName, headers, data.map((row: any) => headers.map((h) => row[h] ?? null)));
};
