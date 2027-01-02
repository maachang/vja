// src/bun/project-runner.ts
// プロジェクト実行ウィンドウの共通処理
// index.ts（デザイナー）と standalone-index.ts（スタンドアロン）の両方で使用する

import { BrowserWindow, BrowserView, Utils } from "electrobun/bun";
import { existsSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { homedir } from "os";
import { writeLog } from "./logger";
import { decompressGzip, parseCsvLine, execFetch } from "./bun-utils";
import { type TableInitFailure, initProjectDb, clearProjectDb, getProjectDb, closeProjectDb, backupProjectDb, restoreProjectDb, importCsvText, importJsonData } from "./db-manager";
import type { VjaRPCType, TableDef } from "../shared/types";
import {
    fileReadHandler, fileWriteHandler, fileReadBytesHandler, fileWriteBytesHandler,
    fileExistsHandler, fileDeleteHandler, fileCopyHandler,
    dirCreateHandler, dirDeleteHandler, dirListHandler, dirExistsHandler,
    makeSaveGenericFileHandler,
} from "./fs-rpc-handlers";
import { osOpenHandler, osRunHandler } from "./os-handlers";
import { makeReportPdfHandler, makeReportSchemaHandler } from "./report-handlers";
import { buildRuntimeErrorReport } from "./runtime-error-snippet";

// 実行フォームのHTML内に自前描画しているカスタムタイトルバーの高さ(px)。
// index.ts の buildFormHtml() 内 #vja-custom-titlebar の height:28px と必ず一致させること。
// BrowserWindowのframe.width/heightにはこの分を上乗せしないと、
// OSに関係なく#vja-form（cfg.w/h）がタイトルバー分だけ欠けて表示される。
const CUSTOM_TITLEBAR_HEIGHT = 28;

// 実行中アプリの保存ダイアログの開始フォルダ（起動中だけ覚える。ファイルには残さない）
let _saveDir = homedir();

// ── 暗号化基盤 ────────────────────────────────────────
export const _VJA_PASSPHRASE = "vja-form-designer-2024-xK9mPqR7nL2wT5vY";

export const _deriveKey = async (passphrase: string): Promise<CryptoKey> => {
    const keyMaterial = await crypto.subtle.importKey(
        "raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: new TextEncoder().encode("vja-salt-2024"), iterations: 100000, hash: "SHA-256" },
        keyMaterial, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
};

export const _decrypt = async (b64: string, passphrase: string): Promise<string> => {
    const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const iv = buf.slice(0, 12);
    const cipher = buf.slice(12);
    const key = await _deriveKey(passphrase);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    return new TextDecoder().decode(plainBuf);
};

export const decryptCredential = async (b64: string): Promise<string> => {
    if (!_vjaPass) return "";
    try { return await _decrypt(b64, _vjaPass); }
    catch (e) { console.debug("[vja] decryptCredential failed:", e); return ""; }
};

// ── プロジェクトデータ ────────────────────────────────
export let _currentProjectForms: any[] = [];
export let _currentProjectTables: TableDef[] = [];
export let _currentProjectReports: any[] = [];
export let _currentProjectImageList: any[] = []; // 画像管理の画像。帳票の画像部品がPDF生成で使う
export let _currentProjectName: string = "";
export let _currentProjectDbDir: string = "";
export let _currentProjectExtRuntime: string = "";
export let _cloudInfras: any[] = [];
export let _onStartCode: string = "";
export let _onExitCode: string = "";
export let _vjaPass: string = "";
export let _vjaProject: boolean = false;

export const setProjectData = (data: {
    forms: any[];
    tables: TableDef[];
    reports?: any[];
    images?: any[];
    name: string;
    dbDir: string;
    extRuntime: string;
    cloudInfras: any[];
    onStartCode: string;
    onExitCode: string;
    vjaPass: string;
}): void => {
    _currentProjectForms = data.forms;
    _currentProjectTables = data.tables;
    _currentProjectReports = Array.isArray(data.reports) ? data.reports : [];
    _currentProjectImageList = Array.isArray(data.images) ? data.images : [];
    _currentProjectName = data.name;
    _currentProjectDbDir = data.dbDir;
    _currentProjectExtRuntime = data.extRuntime;
    _cloudInfras = data.cloudInfras;
    _onStartCode = data.onStartCode;
    _onExitCode = data.onExitCode;
    _vjaPass = data.vjaPass;
};

// index.ts側で合言葉(_vjaPass)を生成・読み込みした時に、復号に使うこちら側へも反映する
export const setVjaPass = (pass: string): void => {
    _vjaPass = pass;
};

export const setCloudInfras = (infras: any[]): void => {
    _cloudInfras = infras;
};

// ── セッション管理 ────────────────────────────────────
export const _session = new Map<string, string>();

// ── プロジェクトウィンドウ ────────────────────────────
export let _projectWindow: BrowserWindow | null = null;
let _projectRPC: ReturnType<typeof BrowserView.defineRPC> | null = null;
let _fetchAbortMap = new Map<string, AbortController>();

// ── フォームパス取得（外部から設定可能） ──────────────
// デザイナー版・スタンドアロン版でパスが異なるため、外部から設定する
let _getFormHtmlPath: (formTitle: string) => string = (title) => title;

export const setFormHtmlPathResolver = (fn: (formTitle: string) => string): void => {
    _getFormHtmlPath = fn;
};

export const getProjectFormPath = (formName: string): {
    ok: boolean; path?: string; w?: number; h?: number; error?: string;
} => {
    const form = _currentProjectForms.find((f: any) => (f.cfg.name || f.cfg.title) === formName);
    if (!form) return { ok: false, error: `フォーム "${formName}" が見つかりません` };
    return { ok: true, path: _getFormHtmlPath(form.cfg.name || form.cfg.title), w: form.cfg.w, h: form.cfg.h };
};

// ── AppEvents ─────────────────────────────────────────
const _dbQuery = (sql: string, params?: any[]): any[] => {
    try { return getProjectDb(_currentProjectDbDir).query(sql).all(...(params || [])) as any[]; }
    catch (e) { console.debug("[vja] _dbQuery failed:", e); return []; }
};
const _dbExecute = (sql: string, params?: any[]): any => {
    try { return getProjectDb(_currentProjectDbDir).run(sql, ...(params || [])); }
    catch (e: any) { console.error("[db] execute failed:", e.message); return null; }
};

// 複数のSQLを1つのトランザクションで実行する。1つでも失敗したら、全て取り消して例外を投げる
// 【AIメモ】ここで_dbExecuteを使わないこと。例外を止めてnullを返すため、失敗に気づかず途中までの変更が確定する
export const runDbTransaction = (statements: { sql: string; params?: any[] }[]): void => {
    const db = getProjectDb(_currentProjectDbDir);
    try {
        db.transaction(() => {
            for (const { sql, params } of statements) db.run(sql, ...(params || []));
        })();
    } catch (e: any) {
        console.error("[db] transaction failed:", e.message);
        throw e;
    }
};

// 実行時エラーをデザイナーへ報告するコールバック（openProjectWindowで設定。OnExitはウィンドウが閉じた後に動くため、設定は保持する）
let _onRuntimeError: ((report: Record<string, any>) => void) | undefined;

const _runAppEventCode = async (name: string, code: string): Promise<void> => {
    try {
        const vja = {
            session: {
                get: (key: string) => _session.get(key) ?? null,
                set: (key: string, val: string) => { _session.set(key, val); },
                delete: (key: string) => { _session.delete(key); },
                // 内部キー（"__"始まり。__onStart_done__等）は残す。消すとrunOnStartの二重実行防止が外れるため
                clear: () => { for (const k of [..._session.keys()]) if (!k.startsWith("__")) _session.delete(k); },
            },
            db: {
                query: (sql: string, params?: any[]) => _dbQuery(sql, params),
                execute: (sql: string, params?: any[]) => _dbExecute(sql, params),
                clearTable: (tableName: string) => _dbExecute(`DELETE FROM ${tableName}`),
                // 失敗時は例外（プロンプトの仕様どおり。実行エラーとしてデザイナーへ報告される）
                importCsv: async (tableName: string, filePath: string) => importCsvText(_currentProjectDbDir, tableName, await Bun.file(filePath).text()),
                importJson: async (tableName: string, filePath: string) => importJsonData(_currentProjectDbDir, tableName, await Bun.file(filePath).json()),
            },
            log: {
                info: (msg: string) => console.info("[app]", msg),
                warn: (msg: string) => console.warn("[app]", msg),
                error: (msg: string) => console.error("[app]", msg),
            },
        };
        // AsyncFunctionで生成する（通常のFunctionだと、AI生成コードのawaitが構文エラーになるため）。
        // バック側のvja.*は同期関数だが、awaitを付けても無害なのでAIがawaitを付けても動く。
        const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
        const fn = new AsyncFunction("vja", `"use strict";\n${code}`);
        await fn(vja);
        console.log(`[app] ${name} 実行完了`);
    } catch (e: any) {
        console.error(`[app] ${name} 実行エラー:`, e.message);
        // デザイナーの「実行エラー」一覧へ報告する（widgetName="appev"がアプリイベントの印。実行ウィンドウ側のイベントと同じ報告形式）。
        // 先頭に`"use strict";\n`を足しているため行補正は3（runtime-error-snippet.tsのAIメモ参照）
        try { _onRuntimeError?.(buildRuntimeErrorReport({ widgetName: "appev", eventName: name, e, kind: "thrown", code, lineOffset: 3 })); }
        catch (e2: any) { console.error("[app] 実行時エラーの報告に失敗:", e2.message); }
    }
};

// テーブルの作成・更新と、マスターCSVの取り込み
// 【AIメモ】フォームのLoadがDBを使うため、必ずウィンドウを開く前に終わらせる（以前はrunOnStartの中にあり、
// 初回起動ではLoadが先に動いて「unable to open database file」になっていた）
// 戻り値: 新しい定義に作り変えられなかったテーブル
export const prepareProjectDb = async (): Promise<TableInitFailure[]> => {
    let failures: TableInitFailure[] = [];
    // テーブル定義があればDB初期化
    if (_currentProjectDbDir && _currentProjectTables.length > 0) {
        if (!existsSync(_currentProjectDbDir)) mkdirSync(_currentProjectDbDir, { recursive: true });
        try { failures = await initProjectDb(_currentProjectDbDir, _currentProjectTables); }
        catch (e: any) { console.error("[db] DB初期化エラー:", e.message); }
    }

    // マスターCSVのINSERT処理（テーブルが0件の場合のみ）
    for (const tbl of _currentProjectTables) {
        const csv = (tbl as any).masterCsv;
        if (!csv?.data) continue;
        try {
            const db = getProjectDb(_currentProjectDbDir);
            const countRow = db.query(`SELECT COUNT(*) as cnt FROM ${tbl.name}`).get() as any;
            if (countRow?.cnt !== 0) continue;
            const text = await decompressGzip(csv.data);
            const lines = text.split(/\r?\n/).filter((l: string) => l.trim());
            if (lines.length < 2) continue;
            const headers = parseCsvLine(lines[0]);
            const tblCols = tbl.columns.map((c: any) => c.name);
            const validHeaders = headers.filter((h: string) => tblCols.includes(h));
            if (validHeaders.length === 0) continue;
            const colIndices = validHeaders.map((h: string) => headers.indexOf(h));
            const stmt = db.prepare(
                `INSERT INTO ${tbl.name} (${validHeaders.join(",")}) VALUES (${validHeaders.map(() => "?").join(",")})`
            );
            const tx = db.transaction(() => {
                for (let i = 1; i < lines.length; i++) {
                    const vals = parseCsvLine(lines[i]);
                    if (vals.length === 0) continue;
                    const row = colIndices.map((idx: number) => vals[idx] ?? null);
                    stmt.run(...row);
                }
            });
            tx();
            console.log(`[db] マスターCSVインポート完了: ${tbl.name} (${lines.length - 1} 行)`);
        } catch (e: any) {
            console.error(`[db] マスターCSVインポートエラー (${tbl.name}):`, e.message);
        }
    }
    return failures;
};

// 作り変えられなかったテーブルを、利用者に知らせる（デザイナーからの実行・コンパイル後のアプリの両方）
const _showDbFailures = (failures: TableInitFailure[]): void => {
    if (failures.length === 0) return;
    Promise.resolve(Utils.showMessageBox({
        type: "warning", title: _currentProjectName || "vja",
        message: "データベースのテーブルを、新しい定義に作り変えられませんでした。",
        detail: failures.map(f => `【${f.table}】${f.reason}`).join("\n") +
            "\n\n入っているデータは変わっていません。このテーブルを使う画面は、正しく動かないことがあります。" +
            "\nテーブル編集でその列の「DEFAULT」を設定するか、「NOT NULL」を外すと、作り変えられます。",
        buttons: ["OK"],
    })).catch((e: any) => console.error("[db] テーブルの作り変えの失敗を表示できませんでした:", e.message));
};

export const runOnStart = async (): Promise<void> => {
    if (_session.get("__onStart_done__")) return;
    _session.set("__onStart_done__", "1");

    const code = _onStartCode.trim();
    if (code) await _runAppEventCode("onStart", code);
};

export const runOnExit = async (): Promise<void> => {
    const code = _onExitCode.trim();
    if (!code) return;
    await _runAppEventCode("onExit", code);
};

// vjaプロジェクト実行設定.
export const setVjaProject = (mode: true): void => {
    _vjaProject = mode;
}

// vjaプロジェクト実行モード取得.
export const getVjaProject = (): boolean => _vjaProject;

// ── URL読み込み ───────────────────────────────────────
export const _loadProjectURL = async (htmlPath: string): Promise<void> => {
    if (!_projectWindow) throw new Error("プロジェクトウィンドウが開いていません");
    const projDir = dirname(htmlPath);
    _projectWindow.webview.setNavigationRules([`file://${projDir}/*`]);
    await _projectWindow.webview.loadURL(`file://${htmlPath}`);
    // ロック解除はpageLoadedRequest（DOMContentLoaded通知）で行う
};

export const navigateProjectWindow = async (htmlPath: string, w: number, h: number): Promise<void> => {
    if (!_projectWindow) return;
    _projectWindow.setSize(w, h + CUSTOM_TITLEBAR_HEIGHT);
    await _loadProjectURL(htmlPath);
};

// ── プロジェクトウィンドウを閉じる ────────────────────
export const closeProjectWindow = (): void => {
    if (!_projectWindow) return;
    const win = _projectWindow;
    _projectWindow = null;
    _projectRPC = null;
    try { win.close(); console.log("[project] closed"); }
    catch (e) { console.error("[project] closeProjectWindow エラー:", e); }
};

// 終了処理（OnExitと後始末）の完了。次の実行は、これを待ってから始める
// 【AIメモ】待たないと、OnExitに時間のかかるアプリをすぐ再実行した時、前回の後始末（_session.clear()等）が
// 新しい実行のOnStartの値を消す
let _closing: Promise<void> = Promise.resolve();

const _onProjectWindowClosed = (): void => {
    _closing = (async () => {
        try { await runOnExit(); }
        catch (err: any) { console.error("[close] 終了トリガーエラー:", err); }
        finally {
            try { closeProjectDb(); } catch (e: any) { console.debug("[close] closeProjectDb failed:", e.message); }
            _session.clear();
            _projectWindow = null;
            _projectRPC = null;
        }
    })();
};

// ── プロジェクトウィンドウを開く ──────────────────────
export const openProjectWindow = async (htmlPath: string, w: number, h: number, onStop?: () => void,
    // 実行ウィンドウから報告された実行時エラーを、デザイナーへ中継するコールバック
    onRuntimeError?: (report: Record<string, any>) => void): Promise<void> => {
    await _closing;
    _session.clear();
    _onRuntimeError = onRuntimeError;

    const dbFailures = await prepareProjectDb();
    // 【AIメモ】OnStartは、必ずウィンドウを開く前に終わらせる。以前は開いた300ミリ秒後にタイマーで動かしており、
    // OnStartに時間がかかると最初のフォームのLoadが先に動いて、OnStartで用意した値や行が無い状態になっていた
    await runOnStart();

    _projectRPC = BrowserView.defineRPC<VjaRPCType>({
        // タイムアウト無し（Infinity）。理由はsrc/bun/index.tsの同項目コメント参照。
        maxRequestTime: Infinity,
        handlers: {
            // 【重要】requests/messagesの使い分けの方針はsrc/shared/types.tsの
            // コメントを参照。以前は全RPCをmessages（一方向・相関ID無し）で
            // 自前実装しており、同種のRPCを連続で呼ぶと先の呼び出しのPromiseが
            // 後発呼び出しに上書きされ永久にハングするバグがあった。
            requests: {
                navigateFormRequest: async ({ formName }) => {
                    try {
                        const result = getProjectFormPath(formName);
                        if (!result.ok || !result.path) {
                            return { ok: false, error: result.error };
                        }
                        await navigateProjectWindow(result.path, result.w!, result.h!);
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },

                sessionGetRequest: ({ key }) => {
                    return { ok: true, value: _session.get(key) ?? null };
                },
                sessionSetRequest: ({ key, value }) => {
                    if (key === "__clear_all__" && value === "__clear__") {
                        _session.clear();
                    } else if (value === null) {
                        _session.delete(key);
                    } else {
                        _session.set(key, value);
                    }
                    return { ok: true };
                },

                dbQueryRequest: async ({ sql, params }) => {
                    try {
                        const rows = _dbQuery(sql, params);
                        return { ok: true, rows };
                    } catch (e: any) {
                        return { ok: false, rows: [], error: e.message };
                    }
                },
                dbExecuteRequest: async ({ sql, params }) => {
                    try {
                        const r = _dbExecute(sql, params);
                        return {
                            ok: true, result: { changes: r?.changes ?? 0, lastInsertRowid: Number(r?.lastInsertRowid ?? 0) },
                        };
                    } catch (e: any) {
                        return {
                            ok: false, result: { changes: 0, lastInsertRowid: 0 }, error: e.message,
                        };
                    }
                },
                dbTransactionRequest: async ({ statements }) => {
                    try {
                        runDbTransaction(statements);
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },
                dbInitRequest: async ({ ddlStatements }) => {
                    try {
                        runDbTransaction(ddlStatements.map((sql: string) => ({ sql })));
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },

                saveGenericFileRequest: makeSaveGenericFileHandler(
                    () => _saveDir,
                    (savePath) => { _saveDir = dirname(savePath); },
                ),

                openFileRequest: async ({ filter, lastPath }) => {
                    try {
                        const ext = filter === "vjaproj" ? "vjaproj" : filter;
                        const startingFolder = lastPath ? dirname(lastPath) : import.meta.dir;
                        const paths = await Utils.openFileDialog({
                            allowedFileTypes: process.platform === "win32" || process.platform === "darwin" ? ext : `*.${ext}`,
                            startingFolder,
                        });
                        const path = paths?.[0] ?? null;
                        if (path) {
                            const content = await Bun.file(path).text();
                            return { content, path };
                        }
                        return { content: null, path: null };
                    } catch (e: any) {
                        console.error("[project] openFileRequest failed:", e.message);
                        return { content: null, path: null };
                    }
                },

                clearProjectDbRequest: async () => {
                    try {
                        closeProjectDb();
                        clearProjectDb(_currentProjectDbDir);
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },

                backupDbRequest: async ({ destPath }: { destPath: string }) => {
                    try {
                        backupProjectDb(_currentProjectDbDir, destPath);
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },

                restoreDbRequest: async ({ srcPath }: { srcPath: string }) => {
                    try {
                        restoreProjectDb(_currentProjectDbDir, srcPath);
                        return { ok: true };
                    } catch (e: any) {
                        return { ok: false, error: e.message };
                    }
                },

                // src/bun/index.tsと処理内容が変わらない純粋な処理のため、
                // fs-rpc-handlers.tsに共通化している
                fileReadRequest: fileReadHandler,
                fileWriteRequest: fileWriteHandler,
                fileReadBytesRequest: fileReadBytesHandler,
                fileWriteBytesRequest: fileWriteBytesHandler,
                fileExistsRequest: fileExistsHandler,
                fileDeleteRequest: fileDeleteHandler,
                fileCopyRequest: fileCopyHandler,
                dirCreateRequest: dirCreateHandler,
                dirDeleteRequest: dirDeleteHandler,
                dirListRequest: dirListHandler,
                dirExistsRequest: dirExistsHandler,
                osOpenRequest: osOpenHandler,
                osRunRequest: osRunHandler,
                reportPdfRequest: makeReportPdfHandler(() => _currentProjectReports, {}, () => _currentProjectImageList),
                reportSchemaRequest: makeReportSchemaHandler(() => _currentProjectReports),

                getCloudInfrasRequest: async () => {
                    // クレデンシャルは getDecryptedCredentialRequest で個別取得するため、ここでは復号しない
                    return { infras: _cloudInfras };
                },
                getDecryptedCredentialRequest: async ({ infraId, key }) => {
                    try {
                        const inf = _cloudInfras.find((c: any) => c.id === infraId);
                        if (!inf) return { ok: false, value: "" };
                        const raw = inf.credentials?.[key] || "";
                        const value = raw ? await decryptCredential(raw) : "";
                        return { ok: true, value };
                    } catch (e: any) {
                        return { ok: false, value: "" };
                    }
                },
            },
            messages: {
                logRequest: ({ level, message }) => {
                    writeLog(level, `[proj] ${message}`);
                },
                // 実行ウィンドウからの実行時エラー報告 → デザイナーへ中継する
                reportRuntimeErrorRequest: ({ report }) => {
                    try { onRuntimeError?.(report); }
                    catch (e: any) { console.error("[project] 実行時エラーの中継に失敗:", e.message); }
                },
                pageLoadedRequest: () => {
                    // ページ読み込み完了 → 遷移をロック
                    _projectWindow?.webview.setNavigationRules(["^*"]);
                },

                // 明示的な呼び出しの応答と、予期せず閉じられた場合の通知を
                // 兼ねるためmessagesのまま（詳細はsrc/shared/types.tsのコメント参照）。
                stopProjectRequest: async () => { closeProjectWindow(); onStop?.(); },

                loadScriptRequest: async ({ url }) => {
                    _projectWindow?.webview.rpc.send.loadScriptResult({ url });
                },

                // ── 汎用fetch（WebKitタイムアウト回避） ──────────
                fetchRequest: async ({ fetchId, url, method, headers, body, bodyBase64, responseType }) => {
                    const ctrl = new AbortController();
                    _fetchAbortMap.set(fetchId, ctrl);
                    try {
                        const r = await execFetch({ url, method, headers, body, bodyBase64, responseType }, ctrl.signal);
                        _projectWindow?.webview.rpc.send.fetchResult({ fetchId, ...r });
                    } catch (e: any) {
                        if (e.name === "AbortError") {
                            _projectWindow?.webview.rpc.send.fetchResult({ fetchId, ok: false, status: 0, headers: {}, body: "", error: "AbortError" });
                        } else {
                            _projectWindow?.webview.rpc.send.fetchResult({ fetchId, ok: false, status: 0, headers: {}, body: "", error: e.message });
                        }
                    } finally {
                        _fetchAbortMap.delete(fetchId);
                    }
                },

                fetchAbortRequest: async ({ fetchId }) => {
                    const ctrl = _fetchAbortMap.get(fetchId);
                    if (ctrl) {
                        ctrl.abort();
                        _fetchAbortMap.delete(fetchId);
                    }
                    _projectWindow?.webview.rpc.send.fetchAbortResult({ fetchId });
                },
            },
        },
    });

    _projectWindow = new BrowserWindow({
        title: _currentProjectName || "VJA Project",
        frame: { x: 100, y: 100, width: w, height: h + CUSTOM_TITLEBAR_HEIGHT },
        titleBarStyle: "hidden",
        rpc: _projectRPC,
    });

    await _loadProjectURL(htmlPath);

    _projectWindow.on("close", () => { _onProjectWindowClosed(); });

    console.log(`[project] opened: ${htmlPath} (${w}x${h})`);
    _showDbFailures(dbFailures); // OKを押すまでBun側の処理が止まるため、ウィンドウを開いた後に出す
};
