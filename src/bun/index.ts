// src/bun/index.ts
// VJA Form Designer - Electrobun メインプロセス

import { BrowserWindow, BrowserView, Utils, Screen, ApplicationMenu } from "electrobun/bun";
import { homedir } from "os";
import { execFile } from "child_process";
import { promisify } from "util";
import { dirname, join } from "path";
import {
    existsSync,
    readFileSync,
    readdirSync,
    mkdirSync,
    rmSync,
    copyFileSync,
    cpSync,
} from "fs";
import { Database } from "bun:sqlite";
import * as prettier from "prettier";
import { type VjaRPCType, type DbRow, type DbResult } from "../shared/types";
import { initLogger, writeLog } from "./logger";
import { HOTKEY_PREFIX, HOTKEY_EVENT_JS, hotkeyOfEventName } from "../shared/hotkey";
// 実際にインストール(ビルド)されているElectrobunのバージョンを取得する（ビルド時にバンドルされる）.
import electrobunPkg from "electrobun/package.json";
import { copyCompileAssets, getVersion, resolveWebviewLibPath, listWebviewLibFiles, COPY_BUILD_FILES, BUILD_VJA_SRC_PATH, WEBVIEW_RUNTIME_LIBS, ELECTROBUN_PIN_VERSION, ELECTROBUN_BUN_VERSION, ELECTROBUN_PATCH_FILE } from "./copy-compile-assets";
import { clearProjectDb, closeProjectDb } from "./db-manager";
import { execFetch, buildConstInitScript, buildImageInitScript, resolvePictureSrc, pickStartForm, encryptAiKeys, decryptAiKeys, stripAiKeys, stripCloudCredentials, omitAppInputCredentials } from "./bun-utils";
import { RUNTIME_ERROR_SNIPPET } from "./runtime-error-snippet";
import {
    fileReadHandler, fileWriteHandler, fileReadBytesHandler, fileWriteBytesHandler,
    fileExistsHandler, fileDeleteHandler, fileCopyHandler,
    dirCreateHandler, dirDeleteHandler, dirListHandler, dirExistsHandler,
} from "./fs-rpc-handlers";
import {
    _VJA_PASSPHRASE, _decrypt, _deriveKey, decryptCredential,
    setProjectData, setFormHtmlPathResolver, setCloudInfras, setVjaPass,
    openProjectWindow, closeProjectWindow, navigateProjectWindow, getProjectFormPath,
    _currentProjectForms, _currentProjectName,
    _cloudInfras, _session, _projectWindow,
} from "./project-runner";

// vja の名前とバージョンを取得.
const _VJA_VERION = getVersion();

// jsonからタイトルとバージョンを取得.
const _TITLE = _VJA_VERION.name;
const _VERSION = _VJA_VERION.version;
const _VJA_RUN_MODE = _VJA_VERION.runMode;

// 一旦コンソール出力.
process.stdout.write("### run index.ts: " + _TITLE + "(" + _VERSION + "): " + _VJA_RUN_MODE
    + " [bun v" + Bun.version + ", electrobun v" + electrobunPkg.version + "]\n");

// ウィザードが参照する「システムモデル定義」(src/wizard-system-models/)の実体パスを解決する。
// compileProject()/buildProjectFiles()内のvjaRoot解決と同じ考え方
// （dev実行時はprocess.cwd()、パッケージ実行時はBUILD_VJA_SRC_PATH配下）。
const _wizardSystemModelsDir = (): string => {
    let root = process.cwd() || "";
    if (existsSync(BUILD_VJA_SRC_PATH)) root = BUILD_VJA_SRC_PATH;
    return join(root, "src", "wizard-system-models");
};

// 非同ファイル実行用.
const execFileAsync = promisify(execFile);

// ── コマンド実行ヘルパー ──────────────────────────────
const execCmd = async (cmd: string[]): Promise<string> => {
    try {
        const [bin, ...args] = cmd;
        const { stdout } = await execFileAsync(bin, args);
        return (stdout ?? "").trim();
    } catch (e) {
        console.debug("[vja] loadLastDir failed:", e);
        return "";
    }
};

// ── アプリデータディレクトリ ──────────────────────────
const _appName = "VJAFormDesigner";
const _dataDir = join(homedir(), ".vja-apps", _appName);
const _dbPath = join(_dataDir, "app.db");
const _logDir = join(process.cwd(), "logs");

// ── ロガー初期化（console上書き・ファイル出力開始） ──
initLogger({ dir: _logDir, level: "info" });

// ── コンパイルアセットを最新化 ──────────────────────
copyCompileAssets();


// ── 前回フォルダ永続化 ────────────────────────────────
const _configDir = join(homedir(), ".vja-designer");
const _lastDirFile = join(_configDir, "last-dir.txt");

// ── 暗号化基盤（index.ts固有: 暗号化のみ。復号・パスフレーズはproject-runner.tsから使用） ──
let _vjaPass: string = "";

const _encrypt = async (plain: string, passphrase: string): Promise<string> => {
    const key = await _deriveKey(passphrase);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = new TextEncoder();
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plain));
    const combined = new Uint8Array(12 + cipherBuf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuf), 12);
    return Buffer.from(combined).toString("base64");
};

const _generateVjaPass = (): string => {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";
    const arr = crypto.getRandomValues(new Uint8Array(32));
    return Array.from(arr).map(b => chars[b % chars.length]).join("");
};

// プロジェクトJSONからvjaPassを取得（なければ生成）
const _loadVjaPass = async (proj: any): Promise<string> => {
    if (proj._vjaPass) {
        try {
            return await _decrypt(proj._vjaPass, _VJA_PASSPHRASE);
        } catch (e) { console.debug("[vja] decrypt failed, generating new pass:", e); }
    }
    return _generateVjaPass();
};

// vjaPassをプロジェクトJSONに埋め込む（保存前に呼ぶ）
const _injectVjaPass = async (jsonStr: string): Promise<string> => {
    const proj = JSON.parse(jsonStr);
    if (!_vjaPass) { _vjaPass = _generateVjaPass(); setVjaPass(_vjaPass); }
    proj._vjaPass = await _encrypt(_vjaPass, _VJA_PASSPHRASE);
    return JSON.stringify(proj);
};

// クレデンシャルの暗号化
const encryptCredential = async (plain: string): Promise<string> => {
    if (!_vjaPass) { _vjaPass = _generateVjaPass(); setVjaPass(_vjaPass); }
    return _encrypt(plain, _vjaPass);
};

// 現在のプロジェクト拡張ランタイム
let _currentProjectExtRuntime: string = "";
// 現在のプロジェクトの全体（グローバル）定数。フォームの定数は各フォームのデータ(form.constants)にある
let _currentProjectConstants: any[] = [];
// 現在のプロジェクトの画像管理（{name, data}）。imageウィジェットの表示とvja.image.getに使う
let _currentProjectImages: any[] = [];
// 起動フォームのid（デザイナーの★）。実行・コンパイル時に先頭ではなくこのフォームを起動する
let _currentProjectStartFormId: string = "";
let _devToolsOpen: boolean = false;
let _fetchAbortMap = new Map<string, AbortController>();

const loadLastDir = (): string => {
    try {
        if (existsSync(_lastDirFile)) {
            const saved = readFileSync(_lastDirFile, "utf-8").trim();
            if (saved && existsSync(saved)) return saved;
        }
    } catch (e) { console.debug("[vja] loadLastDir failed:", e); }
    return homedir();
};
const saveLastDir = async (filePath: string): Promise<void> => {
    try {
        const dir = dirname(filePath);
        if (!existsSync(_configDir)) mkdirSync(_configDir, { recursive: true });
        await Bun.write(_lastDirFile, dir);
    } catch (e) { console.debug("[vja] saveLastDir failed:", e); }
};
let _lastDir: string = loadLastDir();

// ── SQLite DB インスタンス（アプリ用） ────────────────
let _db: Database | null = null;

const getDb = (): Database => {
    if (!_db) {
        if (!existsSync(_dataDir)) mkdirSync(_dataDir, { recursive: true });
        _db = new Database(_dbPath);
        _db.run("PRAGMA journal_mode = WAL");
        _db.run("PRAGMA foreign_keys = ON");
    }
    return _db;
};

// ── ログ出力 ──────────────────────────────────────────
// ── 保存ダイアログ ────────────────────────────────────
const saveFileDialog = async (
    defaultName: string,
    ext: string,
): Promise<string | null> => {
    const defaultPath = join(_lastDir, defaultName);
    if (process.platform === "darwin") {
        const script = `POSIX path of (choose file name default name "${defaultName}" with prompt "保存先を選択" default location (path to home folder))`;
        const out = await execCmd(["osascript", "-e", script]);
        if (!out) return null;
        const p = out.trim();
        return p && !p.endsWith("." + ext) ? p + "." + ext : p || null;
    } else if (process.platform === "linux") {
        const hasZenity = (await execCmd(["which", "zenity"])).length > 0;
        const hasKdialog = !hasZenity && (await execCmd(["which", "kdialog"])).length > 0;
        if (hasZenity) {
            const out = await execCmd([
                "zenity", "--file-selection", "--save", "--confirm-overwrite",
                `--filename=${defaultPath}`, "--title=保存先を選択", `--file-filter=*.${ext}`,
            ]);
            return out ? (out.endsWith("." + ext) ? out : out + "." + ext) : null;
        } else if (hasKdialog) {
            const out = await execCmd(["kdialog", "--getsavefilename", defaultPath, `*.${ext}`]);
            return out ? (out.endsWith("." + ext) ? out : out + "." + ext) : null;
        }
        return null;
    } else if (process.platform === "win32") {
        const ps = `Add-Type -AssemblyName System.Windows.Forms\n$d = New-Object System.Windows.Forms.SaveFileDialog\n$d.Filter = "${ext} files (*.${ext})|*.${ext}"\n$d.FileName = "${defaultPath}"\n$d.Title = "保存先を選択"\nif($d.ShowDialog() -eq 'OK'){ $d.FileName }`;
        return (await execCmd(["powershell", "-Command", ps])) || null;
    }
    return null;
};

// ── RPC 定義 ──────────────────────────────────────────
// 【重要】requests/messagesの使い分けの方針はsrc/shared/types.tsの
// コメントを参照。requestsは戻り値をreturnするだけでよく、electrobun側が
// 呼び出し元との対応付け・タイムアウトを自動的に行う
// （browserWindow.webview.rpc.send.xxxResult(...)を手動で呼ぶ必要がない）。
const vjaRPC = BrowserView.defineRPC<VjaRPCType>({
    // タイムアウト無し（Infinity）。openFileRequest等ユーザー操作待ちの
    // requestと、dbQuery等の高速なrequestが同一RPCインスタンス上に混在し、
    // electrobunの仕様上maxRequestTimeはインスタンス単位でしか設定できない
    // ため、片方に合わせて短くすると他方が誤タイムアウトする。単一pending
    // スロットの上書きバグ自体は呼び出しごとのID対応付け（requests化）で
    // 解消済みのため、タイムアウトは無しにしている。
    maxRequestTime: Infinity,
    handlers: {
        requests: {
            // ── クラウドインフラ設定 ──────────────────────

            getCloudInfrasRequest: async ({ infras }: { infras?: any[] } = {}) => {
                // 復号済みクレデンシャルを含むインフラ一覧を返す
                // infrasが渡された場合は画面側が持つ値(保存ファイルと同じ暗号化済み)を復号する
                try {
                    const decrypted = await Promise.all((infras ?? _cloudInfras).map(async (inf: any) => {
                        const creds: Record<string, string> = {};
                        // 「アプリ側入力」ONの項目は、残っている値も保存しない（各PCのcredential.jsonから読むため）
                        for (const [k, v] of Object.entries(omitAppInputCredentials(inf.credentials, inf.appInput))) {
                            creds[k] = v ? await decryptCredential(v as string) : "";
                        }
                        return { ...inf, credentials: creds };
                    }));
                    return { infras: decrypted };
                } catch (e: any) {
                    return { infras: [] };
                }
            },

            getDecryptedCredentialRequest: async ({ infraId, key }: { infraId: string; key: string }) => {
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

            saveCloudInfrasRequest: async ({ infras }: { infras: any[] }) => {
                try {
                    const merged = await Promise.all(infras.map(async (inf) => {
                        const existing = _cloudInfras.find((c: any) => c.id === inf.id);
                        const encCreds: Record<string, string> = {};
                        for (const [k, v] of Object.entries(inf.credentials || {})) {
                            if (v === "****" && existing?.credentials?.[k]) {
                                encCreds[k] = existing.credentials[k];
                            } else if (typeof v === "string" && v !== "****") {
                                encCreds[k] = await encryptCredential(v);
                            }
                        }
                        // credentialsJson（カスタム用の平文JSONコピー）は保存しない（画面表示時にcredentialsから作り直される）
                        const { credentialsJson: _plainJson, ...rest } = inf;
                        return { ...rest, credentials: encCreds };
                    }));
                    setCloudInfras(merged);
                    // 暗号化済みの一覧を返す（画面側はこれを保持し、保存ファイルにも暗号化済みの値が書かれる）
                    return { ok: true, infras: merged };
                } catch (e: any) {
                    return { ok: false, error: e.message };
                }
            },

            openFileRequest: async ({ filter, lastPath }) => {
                const ext = filter === "html" ? "html" : "vjaproj";
                const startingFolder = lastPath ? dirname(lastPath) : _lastDir;
                console.log("[open] startingFolder:", startingFolder, "ext:", ext);
                const paths = await Utils.openFileDialog({
                    startingFolder,
                    allowedFileTypes: process.platform === "win32" || process.platform === "darwin" ? ext : `*.${ext}`,
                    canChooseFiles: true,
                    canChooseDirectory: false,
                    allowsMultipleSelection: false,
                });
                const path = paths?.length ? paths[0] : null;
                if (!path) return { content: null, path: null };
                try {
                    const content = await Bun.file(path).text();
                    _lastDir = dirname(path);
                    await saveLastDir(path);
                    console.log("[open]", path);
                    await _updateProjectData(content, path);
                    // AIのAPIキーは暗号化されて保存されているので、画面へ渡す前に平文へ戻す
                    // （_updateProjectDataで合言葉が確定した後に行う）
                    let contentForView = content;
                    try {
                        const proj = JSON.parse(content);
                        await decryptAiKeys(proj, decryptCredential);
                        contentForView = JSON.stringify(proj);
                    } catch (e) { console.debug("[vja] decryptAiKeys skipped:", e); }
                    return { content: contentForView, path };
                } catch (e: any) {
                    console.error("[open error]", e.message);
                    return { content: null, path: null };
                }
            },

            saveFileRequest: async ({ content, defaultName, lastPath }) => {
                let savePath = lastPath ?? null;
                if (!savePath) {
                    savePath = await saveFileDialog(defaultName ?? "project.vjaproj", "vjaproj");
                }
                if (!savePath) {
                    console.log("[save] cancelled");
                    return { ok: false, path: null, cancelled: true };
                }
                try {
                    let contentWithPass = await _injectVjaPass(content);
                    // AIのAPIキーは暗号化して保存する（画面のメモリ上は平文のまま）
                    const projToSave = JSON.parse(contentWithPass);
                    await encryptAiKeys(projToSave, encryptCredential);
                    contentWithPass = JSON.stringify(projToSave);
                    await Bun.write(savePath, contentWithPass);
                    _lastDir = dirname(savePath);
                    await saveLastDir(savePath);
                    console.log("[saved]", savePath);
                    await _updateProjectData(contentWithPass, savePath);
                    return { ok: true, path: savePath, cancelled: false };
                } catch (e: any) {
                    console.error("[save error]", e.message);
                    return { ok: false, path: null, cancelled: false };
                }
            },

            // 汎用ファイル保存（マスターCSVダウンロード等、プロジェクト保存以外の任意ファイル書き出し用）
            saveGenericFileRequest: async ({ content, defaultName, ext }) => {
                const fileExt = ext || (defaultName?.includes(".") ? defaultName.split(".").pop() : "txt");
                const savePath = await saveFileDialog(defaultName ?? ("file." + fileExt), fileExt);
                if (!savePath) {
                    console.log("[saveGenericFile] cancelled");
                    return { ok: false, path: null, cancelled: true };
                }
                try {
                    await Bun.write(savePath, content);
                    _lastDir = dirname(savePath);
                    await saveLastDir(savePath);
                    console.log("[saveGenericFile saved]", savePath);
                    return { ok: true, path: savePath, cancelled: false };
                } catch (e: any) {
                    console.error("[saveGenericFile error]", e.message);
                    return { ok: false, path: null, cancelled: false };
                }
            },

            // ══ DB: SELECT ════════════════════════════

            dbQueryRequest: async ({ sql, params }) => {
                try {
                    const db = getDb();
                    const stmt = db.prepare(sql);
                    const rows = (params ? stmt.all(...params) : stmt.all()) as DbRow[];
                    return { ok: true, rows };
                } catch (e: any) {
                    writeLog("error", `dbQuery: ${e.message} | sql: ${sql}`);
                    return { ok: false, rows: [], error: e.message };
                }
            },

            // ══ DB: INSERT/UPDATE/DELETE ══════════════

            dbExecuteRequest: async ({ sql, params }) => {
                try {
                    const db = getDb();
                    const stmt = db.prepare(sql);
                    const res = params ? stmt.run(...params) : stmt.run();
                    const result: DbResult = {
                        changes: res.changes,
                        lastInsertRowid: Number(res.lastInsertRowid),
                    };
                    return { ok: true, result };
                } catch (e: any) {
                    writeLog("error", `dbExecute: ${e.message} | sql: ${sql}`);
                    return {
                        ok: false,
                        result: { changes: 0, lastInsertRowid: 0 },
                        error: e.message,
                    };
                }
            },

            // ══ DB: トランザクション ══════════════════

            dbTransactionRequest: async ({ statements }) => {
                try {
                    const db = getDb();
                    const tx = db.transaction(() => {
                        for (const s of statements) {
                            const stmt = db.prepare(s.sql);
                            s.params ? stmt.run(...s.params) : stmt.run();
                        }
                    });
                    tx();
                    return { ok: true };
                } catch (e: any) {
                    writeLog("error", `dbTransaction: ${e.message}`);
                    return { ok: false, error: e.message };
                }
            },

            // ══ DB: 初期化 ════════════════════════════

            dbInitRequest: async ({ ddlStatements }) => {
                try {
                    const db = getDb();
                    const tx = db.transaction(() => {
                        for (const ddl of ddlStatements) db.run(ddl);
                    });
                    tx();
                    return { ok: true };
                } catch (e: any) {
                    writeLog("error", `dbInit: ${e.message}`);
                    return { ok: false, error: e.message };
                }
            },

            // ══ ファイル操作 ══════════════════════════
            // （src/bun/index.tsとsrc/bun/project-runner.tsの両方で処理内容が
            // 変わらない純粋な処理のため、fs-rpc-handlers.tsに共通化している）

            fileReadRequest: fileReadHandler,
            fileWriteRequest: fileWriteHandler,
            fileReadBytesRequest: fileReadBytesHandler,
            fileWriteBytesRequest: fileWriteBytesHandler,
            fileExistsRequest: fileExistsHandler,
            fileDeleteRequest: fileDeleteHandler,
            fileCopyRequest: fileCopyHandler,

            // ══ ディレクトリ操作 ══════════════════════

            dirCreateRequest: dirCreateHandler,
            dirDeleteRequest: dirDeleteHandler,
            dirListRequest: dirListHandler,
            dirExistsRequest: dirExistsHandler,

            // ══ アプリ情報 ════════════════════════════

            appInfoRequest: () => {
                return {
                    ok: true,
                    info: {
                        dataDir: _dataDir,
                        dbPath: _dbPath,
                        appName: _appName,
                        version: _VERSION,
                    },
                };
            },

            // ── VJA本体（ディスプレイ作業領域）サイズ取得 ──────
            getDisplayWorkAreaRequest: () => {
                return { width: _displayWorkArea.width, height: _displayWorkArea.height };
            },

            // ── JS整形（Prettier） ──────────────────────────
            // AI生成コード（1行べた書き・インデント不揃い等）をPrettierで整形する。
            // 構文エラー等でPrettierが失敗した場合は整形前のコードをそのまま返す
            // （呼び出し元の検証フローを止めないため）。
            formatJsRequest: async ({ code, indentSize }) => {
                try {
                    const formatted = await prettier.format(code, {
                        parser: "babel",
                        tabWidth: indentSize || 4,
                    });
                    return { ok: true, code: formatted };
                } catch (e: any) {
                    return { ok: false, code, error: e.message };
                }
            },

            // ── ウィザード: システムモデル定義一覧取得（要約） ──
            // src/wizard-system-models/ 配下の *.summary.md をID(ファイル名)昇順で返す。
            // ID一覧を別途管理せずディレクトリを都度走査するため、ペア(<id>.md/<id>.summary.md)
            // を追加・削除するだけで反映される（CLAUDE.md方針参照）。
            wizardSystemModelSummariesRequest: async () => {
                try {
                    const dir = _wizardSystemModelsDir();
                    const suffix = ".summary.md";
                    const ids = readdirSync(dir)
                        .filter((f) => f.endsWith(suffix))
                        .map((f) => f.slice(0, -suffix.length))
                        .sort();
                    const items = ids.map((id) => ({
                        id,
                        summary: readFileSync(join(dir, id + suffix), "utf-8"),
                    }));
                    return { ok: true, items };
                } catch (e: any) {
                    return { ok: false, items: [], error: e.message };
                }
            },

            // ── ウィザード: システムモデル定義（詳細）取得 ──
            wizardSystemModelDetailRequest: async ({ id }) => {
                try {
                    const dir = _wizardSystemModelsDir();
                    const detail = readFileSync(join(dir, id + ".md"), "utf-8");
                    return { ok: true, detail };
                } catch (e: any) {
                    return { ok: false, detail: null, error: e.message };
                }
            },

            // ══ プロジェクト実行 ══════════════════════

            runProjectRequest: async ({ projectData }) => {
                try {
                    if (_projectWindow) {
                        await Utils.showMessageBox({
                            type: "info", title: _TITLE,
                            message: "プロジェクトは既に実行中です。",
                            buttons: ["OK"],
                        });
                        return { ok: false, error: "already running" };
                    }
                    // フロントから受け取った最新データを使用
                    if (!await _updateProjectData(projectData, undefined, true)) {
                        return { ok: false, error: "プロジェクトデータの解析に失敗しました" };
                    }
                    const result = await buildProjectFiles();
                    if (!result.ok) {
                        return { ok: false, error: result.error };
                    }
                    await openProjectWindow(result.startFormPath!, result.startFormW!, result.startFormH!, () => {
                        browserWindow.webview.rpc.send.stopProjectResult({ ok: true });
                    }, (report) => {
                        browserWindow.webview.rpc.send.runtimeErrorReported({ report });
                    });
                    return { ok: true };
                } catch (e: any) {
                    return { ok: false, error: e.message };
                }
            },

            // ── バージョン情報取得 ────────────────────────
            getVersionRequest: () => {
                return {
                    version: _VERSION,
                    runMode: _VJA_RUN_MODE,
                    // 実行中のbun(同梱bun)のバージョンと、実際にインストールされているElectrobunのバージョン.
                    bunVersion: Bun.version,
                    electrobunVersion: electrobunPkg.version,
                };
            },

            // ── UI設定読み込み ───────────────────────────
            loadUiConfigRequest: () => {
                try {
                    const configPath = join(_configDir, "ui-config.json");
                    if (existsSync(configPath)) {
                        const cfg = JSON.parse(readFileSync(configPath, "utf-8"));
                        return {
                            uiFontSize:       cfg.uiFontSize       || 13,
                            uiFontFamily:     cfg.uiFontFamily     || "",
                            editorFontSize:   cfg.editorFontSize   || 16,
                            editorFontFamily: cfg.editorFontFamily || "'Courier New', Courier, monospace",
                            leftPanelW:       cfg.leftPanelW       || 110,
                            rightPanelW:      cfg.rightPanelW      || 420,
                            formPanelH:       cfg.formPanelH       || 240,
                        };
                    }
                } catch (e) { console.error("[vja] loadUiConfig failed:", e); }
                return {
                    uiFontSize: 13, uiFontFamily: "",
                    editorFontSize: 16, editorFontFamily: "'Courier New', Courier, monospace",
                    leftPanelW: 110, rightPanelW: 420, formPanelH: 240,
                };
            },

            // ── AI接続設定「プロジェクト共通」プリセット読み込み ──
            loadAiGlobalPresetsRequest: async () => {
                try {
                    const configPath = join(_configDir, "ai-global-presets.json");
                    if (existsSync(configPath)) {
                        const cfg = JSON.parse(readFileSync(configPath, "utf-8"));
                        const wrap = { aiPresets: Array.isArray(cfg.presets) ? cfg.presets : [] };
                        // プロジェクトに属さないファイルなので、固定パスフレーズで復号する
                        await decryptAiKeys(wrap, (b64) => _decrypt(b64, _VJA_PASSPHRASE));
                        return { presets: wrap.aiPresets };
                    }
                } catch (e) { console.error("[vja] loadAiGlobalPresets failed:", e); }
                return { presets: [] };
            },

            // ══ コンパイル ════════════════════════════════

            compileProjectRequest: async () => {
                try {
                    return await compileProject();
                } catch (e: any) {
                    return { ok: false, error: e.message };
                }
            },

            // ══ DBデータクリア ════════════════════════════

            clearProjectDbRequest: async () => {
                try {
                    if (!_currentProjectDbDir) {
                        return { ok: false, error: "プロジェクトが読み込まれていません" };
                    }
                    closeProjectDb();
                    clearProjectDb(_currentProjectDbDir);
                    return { ok: true };
                } catch (e: any) {
                    return { ok: false, error: e.message };
                }
            },

            navigateFormRequest: async ({ formName }) => {
                try {
                    const result = getProjectFormPath(formName);
                    if (!result.ok) {
                        return { ok: false, error: result.error };
                    }
                    await navigateProjectWindow(result.path!, result.w!, result.h!);
                    return { ok: true };
                } catch (e: any) {
                    return { ok: false, error: e.message };
                }
            },

            // ══ セッション管理 ════════════════════════

            sessionGetRequest: ({ key }) => {
                return { ok: true, value: _session.get(key) ?? null };
            },

            sessionSetRequest: ({ key, value }) => {
                if (value === null) {
                    _session.delete(key);
                } else {
                    _session.set(key, value);
                }
                return { ok: true };
            },
        },
        messages: {
            // ══ プロジェクトファイル操作 ══════════════

            // ── DevTools 開閉 ─────────────────────────
            toggleDevToolsRequest: async () => {
                if (_devToolsOpen) {
                    browserWindow.webview.closeDevTools();
                    _devToolsOpen = false;
                } else {
                    browserWindow.webview.openDevTools();
                    _devToolsOpen = true;
                }
            },

            // ── プロジェクト停止（デザイナーウィンドウから） ──
            // 明示的な呼び出しの応答と、プロジェクトウィンドウが予期せず
            // 閉じられた場合の通知を兼ねるためmessagesのまま
            // （詳細はsrc/shared/types.tsのコメント参照）。
            stopProjectRequest: async () => {
                closeProjectWindow();
                browserWindow.webview.rpc.send.stopProjectResult({ ok: true });
            },

            loadScriptRequest: async ({ url }: { url: string }) => {
                browserWindow.webview.rpc.send.loadScriptResult({ url });
            },

            closeAppRequest: () => {
                console.log("[close]");
                browserWindow.close();
            },

            // ══ 汎用fetch（WebKitタイムアウト回避） ══════════════════════════

            fetchRequest: async ({ fetchId, url, method, headers, body, bodyBase64, responseType }: { fetchId: string; url: string; method?: string; headers?: Record<string, string>; body?: string; bodyBase64?: string; responseType?: "text" | "binary" }) => {
                const ctrl = new AbortController();
                _fetchAbortMap.set(fetchId, ctrl);
                try {
                    const r = await execFetch({ url, method, headers, body, bodyBase64, responseType }, ctrl.signal);
                    browserWindow.webview.rpc.send.fetchResult({ fetchId, ...r });
                } catch (e: any) {
                    if (e.name === "AbortError") {
                        browserWindow.webview.rpc.send.fetchResult({ fetchId, ok: false, status: 0, headers: {}, body: "", error: "AbortError" });
                    } else {
                        browserWindow.webview.rpc.send.fetchResult({ fetchId, ok: false, status: 0, headers: {}, body: "", error: e.message });
                    }
                } finally {
                    _fetchAbortMap.delete(fetchId);
                }
            },

            fetchAbortRequest: async ({ fetchId }: { fetchId: string }) => {
                const ctrl = _fetchAbortMap.get(fetchId);
                if (ctrl) {
                    ctrl.abort();
                    _fetchAbortMap.delete(fetchId);
                }
                browserWindow.webview.rpc.send.fetchAbortResult({ fetchId });
            },

            // ══ ログ ══════════════════════════════════

            logRequest: async ({ level, message }) => {
                writeLog(level, message);
            },

            // ══ フォルダを開く ════════════════════════════

            openFolderRequest: ({ path }) => {
                Utils.showItemInFolder(path);
            },

            // ── UI設定保存 ───────────────────────────────
            saveUiConfigRequest: async ({ uiFontSize, uiFontFamily, editorFontSize, editorFontFamily, leftPanelW, rightPanelW, formPanelH }) => {
                try {
                    const configPath = join(_configDir, "ui-config.json");
                    if (!existsSync(_configDir)) mkdirSync(_configDir, { recursive: true });
                    await Bun.write(configPath, JSON.stringify({ uiFontSize, uiFontFamily, editorFontSize, editorFontFamily, leftPanelW, rightPanelW, formPanelH }, null, 2));
                } catch (e) { console.error("[vja] saveUiConfig failed:", e); }
            },

            // ── AI接続設定「プロジェクト共通」プリセット保存 ──
            saveAiGlobalPresetsRequest: async ({ presets }) => {
                try {
                    const configPath = join(_configDir, "ai-global-presets.json");
                    if (!existsSync(_configDir)) mkdirSync(_configDir, { recursive: true });
                    // 呼び出し元の配列は変えないよう複製してから、APIキーを暗号化して保存する
                    const wrap = { aiPresets: JSON.parse(JSON.stringify(presets || [])) };
                    await encryptAiKeys(wrap, (plain) => _encrypt(plain, _VJA_PASSPHRASE));
                    await Bun.write(configPath, JSON.stringify({ presets: wrap.aiPresets }, null, 2));
                } catch (e) { console.error("[vja] saveAiGlobalPresets failed:", e); }
            },
        },
    },
});

// ── プロジェクト実行管理 ──────────────────────────────

// プロジェクトの作業ディレクトリ
const _projectWorkDir = join(_dataDir, "projectWork");

// フォームパス解決をproject-runner.tsに登録（デザイナー版: _projectWorkDir配下のHTMLを使用）
setFormHtmlPathResolver((formTitle: string) =>
    join(_projectWorkDir, _currentProjectName || "project", `${formTitle}.html`)
);

// 現在のプロジェクトのDB管理ディレクトリ（index.ts固有）
let _currentProjectDbDir = "";
let _currentProjectVersion: string = "1.0.0";
let _currentProjectFilePath: string = "";

// プロジェクトデータをメモリに反映する共通関数
// keepPass: true の場合は、データ内の合言葉を読み直さず、現在の合言葉を使い続ける（実行時用。
// 実行用データには合言葉が含まれず、読み直すと新しい合言葉が作られて復号できなくなるため）
const _updateProjectData = async (jsonStr: string, filePath?: string, keepPass: boolean = false): Promise<boolean> => {
    try {
        const proj = JSON.parse(jsonStr);
        const name = proj.projectInfo?.name || "";
        _currentProjectVersion = proj.projectInfo?.version || "1.0.0";
        if (filePath) _currentProjectFilePath = filePath;
        _currentProjectDbDir = join(_projectWorkDir, name, "db");
        _currentProjectExtRuntime = proj.extRuntime?.js || "";
        _currentProjectConstants = Array.isArray(proj.constants) ? proj.constants : [];
        _currentProjectImages = Array.isArray(proj.images) ? proj.images : [];
        _currentProjectStartFormId = proj.startFormId || "";
        // vjaPass を読み込む（setProjectDataに渡す前に確定させる）
        if (!keepPass) {
            _vjaPass = await _loadVjaPass(proj);
            setVjaPass(_vjaPass);
        }
        // project-runner.ts の setProjectData でプロジェクト共通データを設定
        // 互換: nameがなければtitleをnameとして補完
        const forms = (proj.forms || []).map((f: any) => ({
            ...f,
            cfg: { ...f.cfg, name: f.cfg.name || f.cfg.title },
        }));
        setProjectData({
            forms,
            tables: proj.tables || [],
            name,
            dbDir: _currentProjectDbDir,
            extRuntime: proj.extRuntime?.js || "",
            cloudInfras: proj.cloudInfras || [],
            onStartCode: proj.projectInfo?.appEvents?.onStart || "",
            onExitCode: proj.projectInfo?.appEvents?.onExit || "",
            vjaPass: _vjaPass,
        });
        return true;
    } catch (e) {
        console.error("[vja] _updateProjectData failed:", e);
        return false;
    }
};

// プロジェクトのフォームHTMLを生成して出力先に書き出す
const buildProjectFiles = async (): Promise<{
    ok: boolean; error?: string;
    startFormPath?: string; startFormW?: number; startFormH?: number;
}> => {
    try {
        // vjaデザイナーのwebviewからプロジェクトデータをRPCで受け取っているが
        // ここでは既にloadProjectDataで読み込まれた_currentProjectFormsを使う
        if (_currentProjectForms.length === 0) {
            return { ok: false, error: "プロジェクトが読み込まれていません" };
        }
        const projName = _currentProjectName || "project";
        const outDir = join(_projectWorkDir, projName);
        if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

        // project-bridge.js は electrobun.config.ts の projectview エントリでビルド済み
        const bridgeJsSrc = join(import.meta.dir, "..", "views", "projectview", "project-bridge.js");
        if (existsSync(bridgeJsSrc)) {
            copyFileSync(bridgeJsSrc, join(outDir, "project-bridge.js"));
        }

        // WEBVIEW_RUNTIME_LIBS（qrcode.js/marked.umd.js等、<script src>で直接読み込む
        // 実行時ライブラリ）を実行用出力先へコピーする。project-bridge.jsとは違いバンドル
        // されずファイルそのものとして必要。vja-runtime.jsはproject-bridge.js側にバンドル
        // 済みのためここでは不要だが、リスト共通化のためまとめて対象にしてスキップする。
        // import.meta.dir（実行中index.jsの場所）配下にはsrc/mainviewの生ファイルが無いため、
        // compileProject()と同じ「vjaRoot（process.cwd()、ビルド後はBUILD_VJA_SRC_PATH）/src/mainview」
        // から解決する。
        let vjaRootForLibs = process.cwd() || "";
        if (existsSync(BUILD_VJA_SRC_PATH)) vjaRootForLibs = BUILD_VJA_SRC_PATH;
        for (const libName of WEBVIEW_RUNTIME_LIBS) {
            if (libName === "vja-runtime.js") continue; // project-bridge.jsにバンドル済み
            const libSrc = resolveWebviewLibPath(vjaRootForLibs, libName);
            if (libSrc) {
                copyFileSync(libSrc, join(outDir, libName));
            } else {
                console.warn(`[vja] 実行用ライブラリコピー失敗（見つかりません）: ${libName}（${vjaRootForLibs}）`);
            }
        }

        // 各フォームのHTMLを生成
        const extRuntimeJs = (_currentProjectExtRuntime || "").trim();
        for (const form of _currentProjectForms) {
            const html = buildFormHtml(form, _currentProjectForms, extRuntimeJs, _currentProjectConstants, _currentProjectImages);
            const fileName = (form.cfg.name || form.cfg.title) + ".html";
            await Bun.write(join(outDir, fileName), html);
        }

        const startForm = pickStartForm(_currentProjectForms, _currentProjectStartFormId)!;
        const startFileName = (startForm.cfg.name || startForm.cfg.title) + ".html";
        return {
            ok: true,
            startFormPath: join(outDir, startFileName),
            startFormW: startForm.cfg.w,
            startFormH: startForm.cfg.h,
        };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

// ── プロジェクトコンパイル ────────────────────────────
// コンパイル出力先: ~/.vja-apps/VJAFormDesigner/dist/{project名}/
const _distDir = join(_dataDir, "dist");

const compileProject = async (): Promise<{ ok: boolean; error?: string; distPath?: string }> => {
    try {
        if (_currentProjectForms.length === 0) {
            return { ok: false, error: "プロジェクトが読み込まれていません" };
        }
        // プロジェクト名が未設定の場合はコンパイル不可
        if (!_currentProjectName) {
            return { ok: false, error: "プロジェクト名が設定されていません。\nプロジェクト情報からプロジェクト名を設定してください。" };
        }
        const projName = _currentProjectName;
        const projVersion = _currentProjectVersion || "1.0.0";
        const projId = projName.toLowerCase().replace(/[^a-z0-9]/g, "-");
        const distPath = join(_distDir, projName);

        // ── ディレクトリ構成を作成（既存の場合はクリア） ──
        if (existsSync(distPath)) rmSync(distPath, { recursive: true, force: true });
        const srcBunDir = join(distPath, "src", "bun");
        const srcSharedDir = join(distPath, "src", "shared");
        const srcMainviewDir = join(distPath, "src", "mainview");
        for (const d of [srcBunDir, srcSharedDir, srcMainviewDir]) {
            mkdirSync(d, { recursive: true });
        }

        // ── 既存ファイルをコピー ───────────────────────
        // vjaプロジェクトルートは process.cwd()（bun run dev 実行時のカレントディレクトリ）から取得
        let vjaRoot = process.cwd() || "";
        if (existsSync(BUILD_VJA_SRC_PATH)) {
            // build後とみなして root にコンパイル済みでのパスをセット.
            vjaRoot = BUILD_VJA_SRC_PATH;
        }
        console.info("# compile src vjaRoot: " + vjaRoot);
        if (!vjaRoot) throw new Error("プロジェクトルートが取得できません");

        // COPY_BUILD_FILES リストを使って一元管理（copy-compile-assets.tsと共通）
        const destDirMap: Record<string, string> = {
            "bun": srcBunDir,
            "shared": srcSharedDir,
            "mainview": srcMainviewDir,
        };
        for (const [srcRel, _] of COPY_BUILD_FILES) {
            const topDir = srcRel.split("/")[0];
            const destDir = destDirMap[topDir];
            if (!destDir) continue;
            const fileName = srcRel.split("/").slice(1).join("/");
            copyFileSync(join(vjaRoot, "src", srcRel), join(destDir, fileName));
        }

        // 実行時ライブラリ（qrcode.js/marked.umd.js等）。COPY_BUILD_FILESとは場所の解決が別
        for (const [libName, src] of listWebviewLibFiles(vjaRoot)) {
            copyFileSync(src, join(srcMainviewDir, libName));
        }

        // ── project-bridge.js（ビルド済み）をコピー ──
        const bridgeJsSrc = join(import.meta.dir, "..", "views", "projectview", "project-bridge.js");
        if (existsSync(bridgeJsSrc)) {
            copyFileSync(bridgeJsSrc, join(srcMainviewDir, "project-bridge.js"));
        }

        // ── スタンドアロン版 index.ts をコピー ────────
        copyFileSync(join(vjaRoot, "src", "bun", "standalone-index.ts"), join(srcBunDir, "index.ts"));

        // ── アプリアイコンをコピー ──────────────────
        // NOTE: WindowsでElectrobun本体側のバグ（rcedit解決失敗）によりアイコン埋め込みが
        // 機能しないため、一旦コメントアウトして無効化している。
        // 詳細は .claude/notes/known-constraints.md を参照。Electrobun側修正後に復活させること。
        // const iconOutDir = join(distPath, "icon");
        // mkdirSync(iconOutDir, { recursive: true });
        // copyFileSync(join(vjaRoot, "icon", "vja.ico"), join(iconOutDir, "vja.ico"));
        // copyFileSync(join(vjaRoot, "icon", "vja.png"), join(iconOutDir, "vja.png"));
        // cpSync(join(vjaRoot, "icon", "icon.iconset"), join(iconOutDir, "icon.iconset"), { recursive: true });

        // ── フォームHTMLを生成 ────────────────────────
        const extRuntimeJs = (_currentProjectExtRuntime || "").trim();
        const copyEntries: Record<string, string> = {
            "src/project.vjaproj": "project.vjaproj",
        };
        // WEBVIEW_RUNTIME_LIBS（vja-runtime.js/qrcode.js/marked.umd.js等）を一括登録
        for (const libName of WEBVIEW_RUNTIME_LIBS) {
            copyEntries[`src/mainview/${libName}`] = `views/mainview/${libName}`;
        }
        for (const form of _currentProjectForms) {
            const htmlFileName = `${form.cfg.name || form.cfg.title}.html`;
            const html = buildFormHtml(form, _currentProjectForms, extRuntimeJs, _currentProjectConstants, _currentProjectImages);
            await Bun.write(join(srcMainviewDir, htmlFileName), html);
            copyEntries[`src/mainview/${htmlFileName}`] = `views/mainview/${htmlFileName}`;
        }

        // ── .vjaproj を出力先にコピー ─────────────────
        if (_currentProjectFilePath && existsSync(_currentProjectFilePath)) {
            // src/ 直下にコピー → electrobun.config.ts の copy で Resources/app/ に配置される
            // プロジェクト情報の「コンパイル時にAIのAPIキーを含めない」（未設定はON）の場合は、
            // 配布アプリへコピーする側だけ、次の設定に従って秘密情報を除く（元のプロジェクトファイルは変えない）。
            //  - AIのAPIキー: 未設定はON（含めない）
            //  - クラウドの認証情報: 未設定はOFF（含める）。ONなら全項目を「アプリ側入力」にして値を消す
            const destProj = join(distPath, "src", "project.vjaproj");
            // 除去に失敗した場合に、秘密情報が残ったままコピーされないよう、例外はそのまま上へ伝える
            const projForDist = JSON.parse(readFileSync(_currentProjectFilePath, "utf-8"));
            const clearAi = projForDist.projectInfo?.clearAiKeyOnCompile !== false;
            const clearCloud = projForDist.projectInfo?.clearCloudCredOnCompile === true;
            if (clearAi || clearCloud) {
                if (clearAi) stripAiKeys(projForDist);
                if (clearCloud) stripCloudCredentials(projForDist);
                await Bun.write(destProj, JSON.stringify(projForDist));
            } else {
                copyFileSync(_currentProjectFilePath, destProj);
            }
        }

        // ── package.json を生成 ───────────────────────
        const packageJson = JSON.stringify({
            name: projName,
            version: projVersion,
            scripts: { dev: "electrobun dev", build: "electrobun build --env=stable" },
            // vja本体と同じElectrobunに固定し、bun 1.4系対応パッチを適用する（latestだと未検証版が入るため）。
            dependencies: { electrobun: ELECTROBUN_PIN_VERSION },
            patchedDependencies: {
                [`electrobun@${ELECTROBUN_PIN_VERSION}`]: `patches/${ELECTROBUN_PATCH_FILE}`,
            },
        }, null, 2);
        // Windows向けビルドでのアイコン埋め込みフック(postBuild)とアイコンを配置する.
        mkdirSync(join(distPath, "scripts"), { recursive: true });
        copyFileSync(join(vjaRoot, "scripts", "win-embed-icon.ts"), join(distPath, "scripts", "win-embed-icon.ts"));
        mkdirSync(join(distPath, "icon"), { recursive: true });
        copyFileSync(join(vjaRoot, "icon", "vja.ico"), join(distPath, "icon", "vja.ico"));
        // Mac向けアイコン(.iconset。生成するelectrobun.config.tsのmac.iconsが参照する).
        cpSync(join(vjaRoot, "icon", "icon.iconset"), join(distPath, "icon", "icon.iconset"), { recursive: true });
        mkdirSync(join(distPath, "patches"), { recursive: true });
        copyFileSync(join(vjaRoot, "patches", ELECTROBUN_PATCH_FILE), join(distPath, "patches", ELECTROBUN_PATCH_FILE));
        await Bun.write(join(distPath, "package.json"), packageJson);

        // ── electrobun.config.ts を生成 ──────────────
        const copyEntriesStr = JSON.stringify(copyEntries, null, 8)
            .split("\n").map((l, i) => i === 0 ? l : "        " + l).join("\n");
        const configTs = `// electrobun.config.ts
import type { ElectrobunConfig } from "electrobun";

export default {
    app: {
        name: ${JSON.stringify(projName)},
        identifier: ${JSON.stringify("com.vja." + projId)},
        version: ${JSON.stringify(projVersion)},
    },
    build: {
        bunVersion: ${JSON.stringify(ELECTROBUN_BUN_VERSION)},
        bun: {
            entrypoint: "src/bun/index.ts",
        },
        views: {
            mainview: {
                entrypoint: "src/mainview/project-bridge.ts",
            },
        },
        // アイコン設定.
        // Mac: Electrobun本体が.iconsetを.icnsへ変換して埋め込む（macOS上のビルド時のみ。iconutil使用）.
        // NOTE: WindowsでElectrobun本体側のバグ（rcedit解決失敗）によりアイコン埋め込みが
        // 機能しないため、win/linuxはコメントアウトして無効化している（Windowsはpostビルドフック
        // scripts/win-embed-icon.tsで回避済み）。
        // 詳細は .claude/notes/known-constraints.md を参照。Electrobun側修正後に復活させること。
        mac: {
            icons: "icon/icon.iconset",
        },
        // win: {
        //     icon: "icon/vja.ico",
        // },
        // linux: {
        //     icon: "icon/vja.png",
        // },
        copy: ${copyEntriesStr},
    },
    // Windows向けビルドでlauncher.exe/bun.exeへアイコンを埋め込むフック（Windows以外では何もしない）.
    scripts: {
        postBuild: "scripts/win-embed-icon.ts",
    },
} satisfies ElectrobunConfig;
`;
        await Bun.write(join(distPath, "electrobun.config.ts"), configTs);

        console.log(`[compile] ファイル生成完了: ${distPath}`);
        console.log(`[compile] 対象: electrobun v${ELECTROBUN_PIN_VERSION} / 同梱bun v${ELECTROBUN_BUN_VERSION} (実行中のvjaのbun v${Bun.version})`);

        // ── bun install ───────────────────────────────
        console.log(`[compile] bun install 実行中...`);
        const installProc = Bun.spawn(["bun", "install"], {
            cwd: distPath,
            stdout: "pipe",
            stderr: "pipe",
        });
        await installProc.exited;
        if (installProc.exitCode !== 0) {
            const errText = await new Response(installProc.stderr).text();
            return { ok: false, error: `bun install 失敗: ${errText}` };
        }

        // ── electrobun build --env=stable ────────────
        console.log(`[compile] electrobun build --env=stable 実行中...`);
        const buildProc = Bun.spawn(["bun", "x", "electrobun", "build", "--env=stable"], {
            cwd: distPath,
            stdout: "pipe",
            stderr: "pipe",
        });
        await buildProc.exited;
        if (buildProc.exitCode !== 0) {
            const errText = await new Response(buildProc.stderr).text();
            return { ok: false, error: `electrobun build 失敗: ${errText}` };
        }

        const artifactsPath = join(distPath, "artifacts");
        console.log(`[compile] ビルド完了: ${artifactsPath}`);
        return { ok: true, distPath: artifactsPath };
    } catch (e: any) {
        console.error("[compile] エラー:", e.message);
        return { ok: false, error: e.message };
    }
};

// フォームのHTMLを生成
const buildFormHtml = (form: any, allForms: any[], extRuntimeJs: string = "", globalConsts: any[] = [], images: any[] = []): string => {
    const cfg = form.cfg;
    const widgets = form.widgets || [];
    const events = form.events || {};

    // ウィジェットHTML生成
    const widgetsHtml = widgets.map((w: any) => buildWidgetHtml(w, images)).join("\n");

    // イベントJS生成
    const eventsJs = buildEventsJs(form, allForms);

    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<title>${esc2(cfg.title)}</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: "Yu Gothic UI", "Meiryo UI", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
#vja-custom-titlebar { display:flex; align-items:center; justify-content:space-between; height:28px; padding:0 10px; background:#2a2a3e; user-select:none; }
#vja-titlebar-title { font-size:12px; color:#aaa; }
#vja-titlebar-close { -webkit-app-region:no-drag; background:none; border:none; color:#aaa; font-size:13px; cursor:pointer; padding:2px 8px; border-radius:4px; }
#vja-titlebar-close:hover { background:#ff4444; color:#fff; }
body { overflow: hidden; background: ${esc2(cfg.bg || "#ececec")}; }
#vja-form {
    position: relative;
    width: ${cfg.w}px;
    height: ${cfg.h}px;
    background: ${esc2(cfg.bg || "#ececec")};
    overflow: hidden;
}
/* ── z-index レイヤー管理 ── */
#dialog-root {
    position: fixed;
    z-index: 8000; display: none;
    align-items: center; justify-content: center;
    background: #00000088;
}
#dialog-root.show { display: flex; }
#dialog-root .box {
    background: #2a2a3e; border: 1px solid #444466;
    border-radius: 10px; padding: 28px 32px 20px;
    min-width: 300px; max-width: 480px; max-height: 70vh;
    display: flex; flex-direction: column;
    align-items: center; gap: 12px;
    box-shadow: 0 8px 32px #0006;
}
#dialog-root .box .icon { font-size: 32px; line-height: 1; }
#dialog-root .box p { margin: 0; color: #e0e0f0; font-size: 14px; text-align: center; white-space: pre-wrap; word-break: break-word; overflow-y: auto; max-height: 50vh; }
#dialog-root .box .btns { display: flex; gap: 10px; margin-top: 4px; }
#dialog-root .box .btns button {
    padding: 6px 20px; border-radius: 5px;
    border: 1px solid #444466; background: #3a3a5a;
    color: #e0e0f0; cursor: pointer; font-size: 13px;
}
#dialog-root .box .btns button:hover { background: #4a4a6a; }
#dialog-root .box .btns .btn-ok { background: #5577ff; color: #fff; border-color: #5577ff; }
#dialog-root .box .btns .btn-ok:hover { opacity: 0.85; }
#dialog-root .box input {
    width: 100%; box-sizing: border-box;
    background: #3a3a5a; border: 1px solid #444466;
    border-radius: 4px; color: #e0e0f0;
    padding: 6px 10px; font-size: 13px; outline: none;
}
#dialog-root .box input:focus { border-color: #5577ff; }
#toast-root {
    position: fixed; bottom: 36px; left: 50%;
    transform: translateX(-50%);
    z-index: 9000; pointer-events: none;
    display: flex; flex-direction: column;
    align-items: center; gap: 6px;
}
#toast-root .toast-msg {
    background: #2d2d45; border: 1px solid #5577ff;
    border-radius: 4px; color: #e0e0f0;
    font-size: 12px; padding: 6px 16px;
    opacity: 0; transition: opacity .2s;
}
#toast-root .toast-msg.show { opacity: 1; }
</style>
</head>
<body>
<div id="vja-custom-titlebar" class="electrobun-webkit-app-region-drag">
  <span id="vja-titlebar-title">${cfg.title || _currentProjectName || "Project"}</span>
  <button id="vja-titlebar-close" class="electrobun-webkit-app-region-no-drag" onclick="window._vjaClose()" title="閉じる">✕</button>
</div>
<div id="vja-form">
${widgetsHtml}
</div>
<!-- vja dialog/toast roots -->
<div id="dialog-root"></div>
<div id="toast-root"></div>
<script>window._INIT_PARAMS = window._INIT_PARAMS || {}; window._INIT_PARAMS.PROJECT_NAME = ${JSON.stringify(_currentProjectName || "")};</script>
<script src="./qrcode.js"></script>
<script src="./marked.umd.js"></script>
<script src="./project-bridge.js"></script>
<script>${buildConstInitScript(globalConsts, form.constants)}</script>
<script>${buildImageInitScript(images)}</script>
${extRuntimeJs ? `<script>\n${extRuntimeJs}\n</script>` : ""}
<script>
${eventsJs}
</script>
</body>
</html>`;
};

// HTML エスケープ（サーバ側用）
const esc2 = (s: any): string =>
    String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

// ウィジェット1つのHTMLを生成
const buildWidgetHtml = (w: any, images: any[] = []): string => {
    const p = w.props;
    const vis = p.visible === false ? "visibility:hidden;" : "";
    const base = `position:absolute;left:${w.x}px;top:${w.y}px;width:${w.w}px;height:${w.h}px;box-sizing:border-box;${vis}`;
    const font = `font-size:${p.fontSize || 12}px;font-family:${p.fontFamily || ""};font-weight:${p.fontBold ? "bold" : "normal"}`;
    const border = `border:${(p.borderSize || 0)}px solid ${p.borderColor || "#cccccc"}`;
    const id = `id="${w.name}" data-vja-name="${w.name}"`;
    switch (w.tag) {
        case "button":
            return `<button ${id} style="${base}background:${p.bg};color:${p.fg};${font};${border};border-radius:${p.borderRadius || 2}px;cursor:pointer">${esc2(p.text)}</button>`;
        case "label":
            return `<label ${id} style="${base}background:${p.bg};color:${p.fg};${font};text-align:${p.align || "left"};display:flex;align-items:center">${esc2(p.text)}</label>`;

        case "inputtype": {
            const itype = p.inputType || "text";
            const maxl = p.maxLength ? ` maxlength="${p.maxLength}"` : "";
            const req = p.required ? " required" : "";
            const ro = p.readonly ? " readonly" : "";
            const dis = p.disabled ? " disabled" : "";
            const sugMax = p.suggestMaxCount || 3;
            const input = `<input type="${itype}" ${id} value="${esc2(p.text)}" placeholder="${esc2(p.placeholder || "")}"${maxl}${req}${ro}${dis} data-suggest-max="${sugMax}" style="${base}background:${p.bg};color:${p.fg};${font};${border};padding:0 4px">`;
            if (!p.suggestEnabled) return input;
            // サジェスト候補ドロップダウン: 入力欄の直下に絶対配置する専用コンテナ。
            // 中身の描画・開閉・選択操作は vja-runtime.js の vja.widget.setSuggestions() が担う。
            const suggestBox = `<div id="${w.name}__suggestList" data-vja-suggest-for="${w.name}" style="position:absolute;left:${w.x}px;top:${w.y + w.h}px;width:${w.w}px;max-height:160px;overflow-y:auto;background:#fff;border:1px solid #999;box-shadow:0 2px 8px rgba(0,0,0,.25);z-index:6000;display:none;box-sizing:border-box;${font}"></div>`;
            return input + suggestBox;
        }
        case "checkbox":
            return `<label ${id} style="${base}display:flex;align-items:center;gap:4px;color:${p.fg};${font};cursor:pointer"><input type="checkbox" ${p.checked ? "checked" : ""}>${esc2(p.text)}</label>`;
        case "radio":
            return `<label ${id} style="${base}display:flex;align-items:center;gap:4px;color:${p.fg};${font};cursor:pointer"><input type="radio" name="${esc2(p.group || "g")}" ${p.checked ? "checked" : ""}>${esc2(p.text)}</label>`;
        case "listbox":
            return `<select ${id} multiple style="${base}background:${p.bg};color:${p.fg};${font};${border}">${(p.items || "").split("\n").map((s: string) => { const idx = s.indexOf("="); const label = idx > 0 ? s.slice(0, idx).trim() : s.trim(); const val = idx > 0 ? s.slice(idx + 1).trim() : s.trim(); return `<option value="${esc2(val)}">${esc2(label)}</option>`; }).join("")}</select>`;
        case "selectBox":
            return `<select ${id} style="${base}background:${p.bg};color:${p.fg};${font};${border}">${(p.items || "").split("\n").map((s: string) => { const idx = s.indexOf("="); const label = idx > 0 ? s.slice(0, idx).trim() : s.trim(); const val = idx > 0 ? s.slice(idx + 1).trim() : s.trim(); return `<option value="${esc2(val)}">${esc2(label)}</option>`; }).join("")}</select>`;
        case "groupbox":
            return `<fieldset ${id} style="${base}background:${p.bg};color:${p.fg};${font};${border}"><legend>${esc2(p.text)}</legend></fieldset>`;
        case "picture":
            return `<div ${id} data-vja-type="picture" style="${base}background:${p.bg};${border};display:flex;align-items:center;justify-content:center">${resolvePictureSrc(p.src, images) ? `<img src="${esc2(resolvePictureSrc(p.src, images))}" style="max-width:100%;max-height:100%;object-fit:${p.objectFit || "contain"}">` : ""}</div>`;
        case "qrcode":
            // QRCode.js はコンテナへ直接DOMを書き込む方式のため、初期HTMLはプレースホルダーのみ返し、
            // 実際の描画はDOMContentLoaded後のinit処理（window._vjaRenderQr）で行う。
            return `<div ${id} data-qr-text="${esc2(p.text || "")}" style="${base}background:${p.bg || "#ffffff"};display:flex;align-items:center;justify-content:center"></div>`;
        case "markdown":
            // marked.parse()はブラウザ側でロード済みのmarked.umd.jsを使うため、初期HTMLは
            // プレースホルダーのみ返し、実際のレンダリングはDOMContentLoaded後のinit処理
            // （window._vjaRenderMd）で行う。
            return `<div ${id} data-md-text="${esc2(p.text || "")}" style="${base}background:${p.bg || "#ffffff"};color:${p.fg || "#000000"};${font};${border};overflow:auto;padding:4px;box-sizing:border-box"></div>`;
        case "datepicker": {
            const _itype = p.inputType || "date";
            return `<input type="${_itype}" ${id} value="${esc2(p.value || "")}" ${p.min ? `min="${esc2(p.min)}"` : ""} ${p.max ? `max="${esc2(p.max)}"` : ""} ${p.disabled ? "disabled" : ""} ${p.readonly ? "readonly" : ""} style="${base}background:${p.bg};color:${p.fg};${font};${border};padding:0 4px">`;
        }
        case "textarea":
            return `<textarea ${id} ${p.disabled ? "disabled" : ""} ${p.readonly ? "readonly" : ""} placeholder="${(p.placeholder || "").replace(/"/g, "&quot;")}" style="${base}background:${p.bg || "#fff"};color:${p.fg || "#000"};font-size:${p.fontSize || 12}px;font-family:${p.fontFamily || ""};font-weight:${p.fontBold ? "bold" : "normal"};border:${(p.borderSize || 1) + "px solid " + (p.borderColor || "#cccccc")};resize:none;padding:4px;box-sizing:border-box">${(p.text || "").replace(/</g, "&lt;")}</textarea>`;
        case "progressbar": {
            const pbval = Math.min(100, Math.max(0, ((p.value || 0) - (p.min || 0)) / ((p.max || 100) - (p.min || 0)) * 100));
            return `<div ${id} data-min="${p.min || 0}" data-max="${p.max || 100}" data-val="${p.value || 0}" style="${base}background:${p.bg || "#e0e0e0"};border:${(p.borderSize || 1) + "px solid " + (p.borderColor || "#cccccc")};border-radius:3px;overflow:hidden"><div style="width:${pbval}%;height:100%;background:${p.fg || "#5b7bfa"};transition:width 0.2s;border-radius:3px"></div></div>`;
        }
        case "slider":
            return `<input type="range" ${id} min="${p.min || 0}" max="${p.max || 100}" value="${p.value || 0}" step="${p.step || 1}" ${p.disabled ? "disabled" : ""} style="${base}accent-color:#5b7bfa">`;
        case "hscroll": {
            const hmin = p.min || 0, hmax = p.max || 100, hval = p.value || 0, hstep = p.step || 1;
            const hbg = p.bg || "#ddd";
            return `<div ${id} data-min="${hmin}" data-max="${hmax}" data-val="${hval}" data-step="${hstep}"
                style="${base}background:${hbg};border:1px solid #999;border-radius:2px;display:flex;align-items:center;justify-content:space-between;padding:0 2px;box-sizing:border-box;user-select:none"
                onclick="(function(el){
                    const min=+el.dataset.min,max=+el.dataset.max,step=+el.dataset.step;
                    const rect=el.getBoundingClientRect(),btnW=14;
                    const x=event.clientX-rect.left;
                    let val=+el.dataset.val;
                    if(x<btnW){val=Math.max(min,val-step);}
                    else if(x>rect.width-btnW){val=Math.min(max,val+step);}
                    else{val=Math.round(min+(max-min)*((x-btnW)/(rect.width-btnW*2))/step)*step;}
                    el.dataset.val=val;
                    el.querySelector('.hs-thumb').style.left=((val-min)/(max-min)*100)+'%';
                    el.dispatchEvent(new CustomEvent('scroll',{detail:{value:val},bubbles:true}));
                })(this)">
                <span style="font-size:9px;flex-shrink:0">◀</span>
                <div style="flex:1;height:6px;background:#bbb;margin:0 3px;border-radius:3px;position:relative">
                    <div class="hs-thumb" style="position:absolute;top:50%;transform:translate(-50%,-50%);width:12px;height:12px;background:#666;border-radius:50%;left:${Math.round((hval - hmin) / (hmax - hmin) * 100)}%"></div>
                </div>
                <span style="font-size:9px;flex-shrink:0">▶</span>
            </div>`;
        }
        case "vscroll": {
            const vmin = p.min || 0, vmax = p.max || 100, vval = p.value || 0, vstep = p.step || 1;
            const vbg = p.bg || "#ddd";
            return `<div ${id} data-min="${vmin}" data-max="${vmax}" data-val="${vval}" data-step="${vstep}"
                style="${base}background:${vbg};border:1px solid #999;border-radius:2px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:2px 0;box-sizing:border-box;user-select:none"
                onclick="(function(el){
                    const min=+el.dataset.min,max=+el.dataset.max,step=+el.dataset.step;
                    const rect=el.getBoundingClientRect(),btnH=14;
                    const y=event.clientY-rect.top;
                    let val=+el.dataset.val;
                    if(y<btnH){val=Math.max(min,val-step);}
                    else if(y>rect.height-btnH){val=Math.min(max,val+step);}
                    else{val=Math.round(min+(max-min)*((y-btnH)/(rect.height-btnH*2))/step)*step;}
                    el.dataset.val=val;
                    el.querySelector('.vs-thumb').style.top=((val-min)/(max-min)*100)+'%';
                    el.dispatchEvent(new CustomEvent('scroll',{detail:{value:val},bubbles:true}));
                })(this)">
                <span style="font-size:9px;flex-shrink:0">▲</span>
                <div style="width:6px;flex:1;background:#bbb;margin:3px 0;border-radius:3px;position:relative">
                    <div class="vs-thumb" style="position:absolute;left:50%;transform:translate(-50%,-50%);width:12px;height:12px;background:#666;border-radius:50%;top:${Math.round((vval - vmin) / (vmax - vmin) * 100)}%"></div>
                </div>
                <span style="font-size:9px;flex-shrink:0">▼</span>
            </div>`;
        }
        case "datagrid": {
            const bc = p.borderColor || "#cccccc";
            const fs = p.fontSize || 12;
            return `<div ${id} style="${base}overflow:auto;border:1px solid ${bc};box-sizing:border-box;font-size:${fs}px;font-family:${p.fontFamily || ""};font-weight:${p.fontBold ? "bold" : "normal"}" data-columns="${esc2(p.columns || "ID:20\n名前:50\n値:30")}" data-row-bg="${p.rowBg || "#ffffff"}" data-row-alt-bg="${p.rowAltBg || "#f5f5f5"}" data-row-fg="${p.rowFg || "#000000"}" data-border-color="${bc}" data-max-rows="${p.maxRows || 0}" data-header-bg="${p.headerBg || "#4a4a6a"}" data-header-fg="${p.headerFg || "#ffffff"}" data-font-family="${esc2(p.fontFamily || "")}" data-font-bold="${p.fontBold ? "bold" : "normal"}"><table style="width:100%;border-collapse:collapse;table-layout:fixed"><thead></thead><tbody></tbody></table></div>`;
        }
        default:
            return `<div ${id} style="${base}"></div>`;
    }
};

// ウィジェットのイベントJSを生成
const buildEventsJs = (form: any, allForms: any[]): string => {
    const lines: string[] = ["// ── ウィジェットイベント ──"];
    // タイトルバーのクローズボタン用: vja.app.closeWindow のラッパー
    lines.push('window._vjaClose = function() { window.vja?.app?.closeWindow?.(); };');
    // 実行時エラー報告（デザイナーの実行エラー一覧向け）。フォーム名と報告用関数を埋め込む
    lines.push('window._vjaFormName = ' + JSON.stringify(form.cfg.name || form.cfg.title || "") + ';');
    lines.push(RUNTIME_ERROR_SNIPPET);

    // ── バリデーション定義を静的埋め込み ──────────────────────────
    // フォームに定義されたバリデーションルールをJSに静的に埋め込む。
    // 実行時にAIが生成するのではなく、VJA側で自動的に挿入する。
    // 公開API: vja.validate.run('定義名') → _vjaRunValidation('定義名') を内部で呼び出す。
    // 呼び出し: vja.validate.run('定義名') → true=合格 / false=エラー
    const validations = Array.isArray(form.validations) ? form.validations : [];
    lines.push(`window._vjaValidations = ${JSON.stringify(validations)};`);
    lines.push('window._vjaRunValidation = function(name) {');
    lines.push('  const def = (window._vjaValidations || []).find(function(v) { return v.name === name; });');
    lines.push('  if (!def || !def.rules || !def.rules.length) return true;');
    lines.push('  return window.vja?.validate?.runRules?.(def.rules, def.toastDuration) ?? true;');
    lines.push('};');

    // ── _vjaB64: イベントコードをBase64で定義（デコードはしない） ──
    lines.push('const _vjaB64 = {};');
    // ── _vjaCache: 初回呼び出し時のみAsyncFunction化してキャッシュ ──
    lines.push('const _vjaCache = {};');
    // ── _vjaRunningKeys: 実行中の widgetName_eventName を保持（自己再発火＝無限ループの検知用） ──
    lines.push('const _vjaRunningKeys = {};');
    // ── _vjaRun: 共通実行関数（遅延初期化・キャッシュ・ログ・エラー補足） ──
    lines.push('const _vjaRun = async function(widgetName, eventName, event, eventData) {');
    lines.push('  const key = widgetName + "_" + eventName;');
    lines.push('  if (!_vjaB64[key]) return; // イベント未定義の場合はスキップ');
    lines.push('  const label = "[" + widgetName + "." + eventName + "]";');
    lines.push('  window._vjaLastError = null;');
    lines.push('  window._vjaCurrentEvent = event || null; // vja.event.*で参照するイベントオブジェクト');
    lines.push('  // vja.event.get()で参照するイベントデータ。');
    lines.push('  // eventDataが明示的に渡された場合はそれを使う（RowClick/HeaderClick等）。');
    lines.push('  // 渡されない場合は、{type: イベント名の先頭を小文字にしたもの} を自動生成する');
    lines.push('  // （例: KeyDown -> {type:"keyDown"}, TextChanged -> {type:"textChanged"}）。');
    lines.push('  // これによりvja.event.get()は全イベントで必ずオブジェクトを返し、nullにはならない。');
    lines.push('  window._vjaCurrentEventData = eventData !== undefined');
    lines.push('    ? eventData');
    lines.push('    : { type: eventName.charAt(0).toLowerCase() + eventName.slice(1) };');
    // 実行時エラー報告用に、実行するコード本文を先にデコードしておく（catch内でも参照するため）
    lines.push('  const decoded = decodeURIComponent(escape(atob(_vjaB64[key])));');
    lines.push('  try {');
    lines.push('    if (_vjaRunningKeys[key]) {');
    lines.push('      throw new Error("無限ループの可能性を検知したため処理を中断しました。" + label + " の実行中に、同じウィジェット・同じイベントが vja.trigger 等によって再度呼び出されました。イベントJS内の自己再発火（例: 自分自身と同じウィジェット名・同じイベントに対する vja.trigger 呼び出し）を見直してください。");');
    lines.push('    }');
    lines.push('    _vjaRunningKeys[key] = true;');
    lines.push('    if (!_vjaCache[key]) {');
    lines.push('      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;');
    lines.push('      const code = decoded;');
    lines.push('      _vjaCache[key] = new AsyncFunction("vja", "event", code + "\\n//# sourceURL=vja://" + key);');
    lines.push('    }');

    lines.push('    await _vjaCache[key](window.vja, event || null);');
    lines.push('    // 正常終了時: 握りつぶされたエラーがあればdebugで詳細出力');
    lines.push('    if (window._vjaLastError) {');
    lines.push('      window.vja?.log?.debug?.(_vjaErrDetail(label, key, window._vjaLastError));');
    lines.push('      window.vja?.log?.warn?.(label + " 実行失敗（エラーあり）");');
    lines.push('      window.vja?.app?.reportRuntimeError?.(_vjaBuildErrReport(widgetName, eventName, window._vjaLastError, "swallowed", decoded));');
    lines.push('    } else {');
    lines.push('');
    lines.push('    }');
    lines.push('  } catch(e) {');
    lines.push('    const msg = e?.message || String(e);');
    lines.push('    window.vja?.log?.error?.(label + " 実行エラー: " + msg);');
    lines.push('    // エラー終了時: スローエラーを優先してdebugで詳細出力');
    lines.push('    window.vja?.log?.debug?.(_vjaErrDetail(label, key, e));');
    lines.push('    window.vja?.app?.reportRuntimeError?.(_vjaBuildErrReport(widgetName, eventName, e, "thrown", decoded));');
    lines.push('    await window.vja?.app?.showDialog?.("イベントエラー:\\n" + msg)?.catch(() => {});');
    lines.push('  } finally {');
    lines.push('    delete _vjaRunningKeys[key];');
    lines.push('  }');
    lines.push('};');
    lines.push('// エラー詳細のdebug出力を生成する共通関数');
    lines.push('function _vjaErrDetail(label, key, e) {');
    lines.push('  try {');
    lines.push('    var decoded = decodeURIComponent(escape(atob(_vjaB64[key])));');
    lines.push('    var codeLines = decoded.split("\\n");');
    lines.push('    var errLine = (e && e.line) ? e.line - 2 : null; // AsyncFunctionが先頭に2行追加するためオフセット補正');
    lines.push('    var errCol = (e && e.column) ? e.column : null;');
    lines.push('    var start = errLine ? Math.max(0, errLine - 3) : 0;');
    lines.push('    var end = errLine ? Math.min(codeLines.length - 1, errLine + 1) : codeLines.length - 1;');
    lines.push('    var excerpt = codeLines.slice(start, end + 1).map(function(l, i) {');
    lines.push('      var lineNo = start + i + 1;');
    lines.push('      var marker = lineNo === errLine ? " >" : "  ";');
    lines.push('      return marker + " " + String(lineNo).padStart(3) + ": " + l;');
    lines.push('    }).join("\\n");');
    lines.push('    var location = errLine ? " (" + errLine + "行目" + (errCol ? " " + errCol + "列" : "") + ")" : "";');
    lines.push('    return label + " エラー詳細: " + (e && e.name ? e.name : "") + ": " + (e && e.message ? e.message : String(e)) + location + "\\n" + excerpt;');
    lines.push('  } catch(_) { return label + " エラー詳細取得失敗"; }');
    lines.push('}');

    lines.push("document.addEventListener('DOMContentLoaded', function() {");
    // datagrid共通HTML生成関数を定義（初期表示・setData共通）
    const hasDatagrid = (form.widgets || []).some((w: any) => w.tag === "datagrid");
    if (hasDatagrid) {
        lines.push(`  // ── datagrid 設計仕様 ──────────────────────────────────`);
        lines.push(`  // 1. ヘッダー・データは常に colDefs の定義順で生成する`);
        lines.push(`  // 2. カラム名が no/No/NO の場合：`);
        lines.push(`  //    DBに同名キーがあればその値、なければ行番号（i+1）を表示`);
        lines.push(`  // 3. カラム名がそれ以外の場合：`);
        lines.push(`  //    row[カラム名]（大文字小文字を区別しない）で値を取得`);
        lines.push(`  // 4. colDefs に No がない場合：No列は表示しない`);
        lines.push(`  // 5. 表示名が設定されている場合はヘッダーに表示名を使用、`);
        lines.push(`  //    省略時はカラム名を使用`);
        lines.push(`  // ────────────────────────────────────────────────────────`);
        lines.push(`  window._buildDatagridHtml = function(el, rows, options) {`);
        lines.push(`    options = options || {};`);
        lines.push(`    const colDefs = (el.dataset.columns || "").split(/[\\n;]/).filter(function(s) { return s.trim(); }).map(function(c) {`);
        lines.push(`      const parts = c.trim().split(":");`);
        lines.push(`      return { label: parts[0] || "", width: parseInt(parts[1]) || 20, displayName: parts[2] || "" };`);
        lines.push(`    });`);
        lines.push(`    const bc = el.dataset.borderColor || "#cccccc";`);
        lines.push(`    const hbg = el.dataset.headerBg || "#4a4a6a";`);
        lines.push(`    const hfg = el.dataset.headerFg || "#ffffff";`);
        lines.push(`    const rowBg = el.dataset.rowBg || "#ffffff";`);
        lines.push(`    const rowAltBg = el.dataset.rowAltBg || "#f5f5f5";`);
        lines.push(`    const rowFg = el.dataset.rowFg || "#000000";`);
        lines.push(`    const maxRows = el.dataset.maxRows ? parseInt(el.dataset.maxRows) : 0;`);
        lines.push(`    const displayRows = maxRows > 0 ? (rows || []).slice(0, maxRows) : (rows || []);`);
        lines.push(`    // セットしたデータを保持（vja.widget.get()で取得可能にする）`);
        lines.push(`    window._vjaDatagridStore = window._vjaDatagridStore || {};`);
        lines.push(`    window._vjaDatagridStore[el.id] = rows || [];`);
        lines.push(`    const fontFamily = el.dataset.fontFamily || "";`);
        lines.push(`    const fontWeight = el.dataset.fontBold || "normal";`);
        lines.push(`    const fontStyle = (fontFamily ? "font-family:" + fontFamily + ";" : "") + "font-weight:" + fontWeight + ";";`);
        lines.push(`    const thStyle = "padding:3px 6px;border:1px solid " + bc + ";text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" + fontStyle;`);
        lines.push(`    const tdStyle = "padding:2px 6px;border:1px solid " + bc + ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" + fontStyle;`);
        lines.push(`    // ── ヘッダー生成（colDefsの定義順） ──`);
        lines.push(`    const thead = el.querySelector("thead");`);
        lines.push(`    if (thead) {`);
        lines.push(`      const headerRow = document.createElement("tr");`);
        lines.push(`      headerRow.style.cssText = "background:" + hbg + ";color:" + hfg + ";position:sticky;top:0;z-index:1";`);
        lines.push(`      colDefs.forEach(function(cd) {`);
        lines.push(`        const th = document.createElement("th");`);
        lines.push(`        th.style.cssText = thStyle + ";width:" + cd.width + "%";`);
        lines.push(`        th.textContent = cd.displayName || cd.label;`);
        lines.push(`        th.style.cursor = "pointer";`);
        lines.push(`        (function(colName) {`);
        lines.push(`          th.addEventListener("click", function(e) {`);
        lines.push(`            e.stopPropagation();`);
        lines.push(`            const _hcEventData = { type: "headerClick", column: colName };`);
        lines.push(`            _vjaRun(el.id, "HeaderClick", e, _hcEventData);`);
        lines.push(`            _vjaRun(el.id, "Click", e, _hcEventData);`);
        lines.push(`          });`);
        lines.push(`        })(cd.label);`);
        lines.push(`        headerRow.appendChild(th);`);
        lines.push(`      });`);
        lines.push(`      thead.innerHTML = "";`);
        lines.push(`      thead.appendChild(headerRow);`);
        lines.push(`    }`);
        lines.push(`    // ── ボディ生成（colDefsの定義順） ──`);
        lines.push(`    const tbody = el.querySelector("tbody");`);
        lines.push(`    if (tbody) {`);
        lines.push(`      tbody.innerHTML = "";`);
        lines.push(`      displayRows.forEach(function(row, i) {`);
        lines.push(`        const tr = document.createElement("tr");`);
        lines.push(`        tr.style.background = i % 2 === 0 ? rowBg : rowAltBg;`);
        lines.push(`        tr.style.color = rowFg;`);
        lines.push(`        tr.style.cursor = "pointer";`);
        lines.push(`        (function(rowIdx) {`);
        lines.push(`          tr.addEventListener("click", function(e) {`);
        lines.push(`            e.stopPropagation();`);
        lines.push(`            const td = e.target.closest("td");`);
        lines.push(`            const colIdx = td ? Array.from(td.parentNode.children).indexOf(td) : 0;`);
        lines.push(`            const _rcEventData = { type: "rowClick", row: rowIdx, column: colDefs[colIdx] ? colDefs[colIdx].label : colIdx };`);
        lines.push(`            _vjaRun(el.id, "RowClick", e, _rcEventData);`);
        lines.push(`            _vjaRun(el.id, "Click", e, _rcEventData);`);
        lines.push(`          });`);
        lines.push(`        })(i);`);
        lines.push(`        colDefs.forEach(function(cd) {`);
        lines.push(`          const td = document.createElement("td");`);
        lines.push(`          td.style.cssText = tdStyle;`);
        lines.push(`          if (cd.label.toLowerCase() === "no") {`);
        lines.push(`            // No列: DBに同名キーがあればその値、なければ自動採番（options.startNoで開始値指定可）`);
        lines.push(`            const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === "no"; });`);
        lines.push(`            const startNo = (options.startNo != null ? parseInt(options.startNo) : 1);`);
        lines.push(`            td.textContent = dbKey != null ? String(row[dbKey]) : String(startNo + i);`);
        lines.push(`          } else {`);
        lines.push(`            // 通常列: 大文字小文字を区別しないでキー検索`);
        lines.push(`            const dbKey = Object.keys(row).find(function(k) { return k.toLowerCase() === cd.label.toLowerCase(); });`);
        lines.push(`            const val = dbKey != null ? row[dbKey] : "";`);
        lines.push(`            td.textContent = val == null ? "" : String(val);`);
        lines.push(`          }`);
        lines.push(`          tr.appendChild(td);`);
        lines.push(`        });`);
        lines.push(`        tbody.appendChild(tr);`);
        lines.push(`      });`);
        lines.push(`    }`);
        lines.push(`  };`);
        // 各datagridの初期表示とsetData登録
        for (const w of (form.widgets || [])) {
            if (w.tag !== "datagrid") continue;
            lines.push(`  // ${w.name} 初期表示`);
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._buildDatagridHtml(el, []);`);
            lines.push(`  })();`);
            lines.push(`  // ${w.name}.setData`);
            lines.push(`  window[${JSON.stringify(w.name + "_setData")}] = function(rows, options) {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._buildDatagridHtml(el, rows, options);`);
            lines.push(`  };`);
        }
    }
    // qrcode/markdown: 描画関数を定義し、対象ウィジェットへ初回描画を行う
    // （setValue()からも同じ関数を呼び再描画するため、vja-runtime.jsから参照できる
    //   window._vjaRenderQr/window._vjaRenderMd としてグローバルに公開する）。
    const hasQrcode = (form.widgets || []).some((w: any) => w.tag === "qrcode");
    if (hasQrcode) {
        lines.push(`  window._vjaRenderQr = function(el) {`);
        lines.push(`    el.innerHTML = "";`);
        lines.push(`    const text = el.dataset.qrText || "";`);
        lines.push(`    if (text && window.QRCode) {`);
        lines.push(`      new QRCode(el, { text: text, width: Math.max(1, el.clientWidth || 120), height: Math.max(1, el.clientHeight || 120), colorDark: "#000000", colorLight: el.style.background || "#ffffff", correctLevel: QRCode.CorrectLevel.L });`);
        lines.push(`    }`);
        lines.push(`  };`);
        for (const w of (form.widgets || [])) {
            if (w.tag !== "qrcode") continue;
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._vjaRenderQr(el);`);
            lines.push(`  })();`);
        }
    }
    const hasMarkdown = (form.widgets || []).some((w: any) => w.tag === "markdown");
    if (hasMarkdown) {
        lines.push(`  window._vjaRenderMd = function(el) {`);
        lines.push(`    const text = el.dataset.mdText || "";`);
        lines.push(`    el.innerHTML = window.marked ? window.marked.parse(text) : text;`);
        lines.push(`  };`);
        for (const w of (form.widgets || [])) {
            if (w.tag !== "markdown") continue;
            lines.push(`  (function() {`);
            lines.push(`    const el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (el) window._vjaRenderMd(el);`);
            lines.push(`  })();`);
        }
    }
    for (const w of (form.widgets || [])) {
        const evs = w.events || {};
        const jsCode = w.jsCode || {};
        for (const [evName, yaml] of Object.entries(evs)) {
            if (evName.startsWith("_js_")) continue;
            const js = (jsCode[evName] || "").trim();
            if (!js) continue;
            const b64 = Buffer.from(js, "utf-8").toString("base64");
            const key = `${w.name}_${evName}`;
            lines.push(`  // ${w.name}.${evName}`);
            lines.push(`  (function() {`);
            lines.push(`    var el = document.getElementById(${JSON.stringify(w.name)});`);
            lines.push(`    if (!el) return;`);
            lines.push(`    _vjaB64[${JSON.stringify(key)}] = ${JSON.stringify(b64)};`);
            if (evName === "Load") {
                // ウィジェット単位のLoadは、この処理自体が既にDOMContentLoaded後に
                // 実行されるため、addEventListenerではなくその場で直接実行する
                // （フォームのLoadと同じ扱い。ウィジェットループはフォームイベント
                // ループより先に生成されるため、フォームのLoadより必ず先に実行される）。
                lines.push(`    _vjaRun(${JSON.stringify(w.name)}, ${JSON.stringify(evName)}, null);`);
            } else if (w.tag === "datagrid" && (evName === "RowClick" || evName === "HeaderClick")) {
                // datagridのRowClick/HeaderClickは、行/見出しのクリック処理（_buildDatagridHtml）が
                // row/columnを付けて直接_vjaRunを呼ぶ。DOMのclickとしても登録すると、行・見出し以外
                // （0件時の空白など）のクリックがイベントデータ無しで届き、ev.column等がundefinedになる
            } else {
                const domEv = evNameToDom(evName);
                lines.push(`    el.addEventListener(${JSON.stringify(domEv)}, function(event) { _vjaRun(${JSON.stringify(w.name)}, ${JSON.stringify(evName)}, event); });`);
            }
            lines.push(`  })();`);
        }
    }
    // フォームイベント
    const formEvs = form.events || {};
    let hasHotkeyHelper = false;
    for (const evName of Object.keys(formEvs)) {
        if (evName.startsWith("_js_")) continue;
        const js = ((formEvs as Record<string, string>)["_js_" + evName] || "").trim();
        if (!js) continue;
        // ホットキー（"HotKey:Ctrl+S"）: キーの照合は実行側で行う（AIにキー判定を書かせない）。
        // 一致したらブラウザ標準の動作（Ctrl+Sの保存・F5の再読み込み等）を止め、フォームイベントとして実行する。
        const hotkey = hotkeyOfEventName(evName);
        if (hotkey) {
            if (!hasHotkeyHelper) {
                hasHotkeyHelper = true;
                lines.push(`  ${HOTKEY_EVENT_JS.replace(/\n/g, "\n  ")}`);
                lines.push(`  var _vjaIsMac = /Mac/i.test(navigator.platform || "");`);
            }
            const b64Hk = Buffer.from(js, "utf-8").toString("base64");
            const keyHk = `form_${evName}`;
            lines.push(`  // form.${evName}`);
            lines.push(`  _vjaB64[${JSON.stringify(keyHk)}] = ${JSON.stringify(b64Hk)};`);
            lines.push(`  document.addEventListener("keydown", function(event) { if (event.repeat) return; if (_vjaEvToHotkey(event, _vjaIsMac) !== ${JSON.stringify(hotkey)}) return; event.preventDefault(); _vjaRun("form", ${JSON.stringify(evName)}, event, { type: "hotKey", hotkey: ${JSON.stringify(hotkey)} }); });`);
            continue;
        }
        // 書式が不正なホットキー名（手で書き換えた等）は、通常のイベント登録に落とさず無視する
        if (evName.startsWith(HOTKEY_PREFIX)) continue;
        const domEv = evNameToDom(evName);
        if (!domEv) continue;
        const b64Form = Buffer.from(js, "utf-8").toString("base64");
        const keyForm = `form_${evName}`;
        lines.push(`  // form.${evName}`);
        lines.push(`  _vjaB64[${JSON.stringify(keyForm)}] = ${JSON.stringify(b64Form)};`);
        if (evName === "Load") {
            // この処理自体が既にDOMContentLoaded後に実行されるため、
            // ここで改めてDOMContentLoadedを購読しても二度と発火しない。
            // そのためLoadだけはリスナー登録ではなくその場で直接実行する。
            lines.push(`  _vjaRun("form", ${JSON.stringify(evName)}, null);`);
        } else {
            lines.push(`  document.addEventListener(${JSON.stringify(domEv)}, function(event) { _vjaRun("form", ${JSON.stringify(evName)}, event); });`);
        }
    }
    lines.push("});");
    return lines.join("\n");
};

// イベント名 → DOM イベント名
const evNameToDom = (evName: string): string => {
    const map: Record<string, string> = {
        Click: "click", MouseDown: "mousedown", MouseUp: "mouseup",
        MouseEnter: "mouseenter", MouseLeave: "mouseleave",
        TextChanged: "input", Suggest: "input", KeyDown: "keydown", KeyUp: "keyup",
        GotFocus: "focus", LostFocus: "blur",
        CheckedChanged: "change",
        SelectedIndexChanged: "change", DropDown: "focus",
        Scroll: "scroll", ValueChanged: "change",
        RowClick: "click", HeaderClick: "click",
        NodeClick: "tvclick", NodeExpand: "tvexpand", NodeCollapse: "tvcollapse",
        Load: "DOMContentLoaded", Resize: "resize",
        Closing: "beforeunload",
    };
    return map[evName] || evName.toLowerCase();
};

// ── macOS向け Editメニュー設定（Cmd+C/V を有効化）────────
if (process.platform === "darwin") {
    ApplicationMenu.setApplicationMenu([
        {
            submenu: [{ label: "Quit", role: "quit" }],
        },
        {
            label: "Edit",
            submenu: [
                { role: "undo" },
                { role: "redo" },
                { type: "separator" },
                { role: "cut" },
                { role: "copy" },
                { role: "paste" },
                { role: "selectAll" },
            ],
        },
    ]);
}

// ── BrowserWindow 生成 ────────────────────────────────
const isWin = process.platform === "win32";
let initW = 1280, initH = 800;
// ディスプレイの有効領域（タスクバーを除いたサイズ）を取得。
// Windowsの擬似フルスクリーン初期化に使うほか、ウィザードの
// 画面サイズ（大中小）選択の基準値としてもmainviewへRPC経由で渡す。
let _displayWorkArea = { width: 1280, height: 800 };
try {
    const primaryDisplay = Screen.getPrimaryDisplay();
    _displayWorkArea = { width: primaryDisplay.workArea.width, height: primaryDisplay.workArea.height };
} catch (e) { console.debug("[vja] screen size detection failed:", e); }
if (isWin) {
    // ─────────────────────────────────────────────────────
    // Windows フルスクリーン問題
    // 一旦タイトルバーは自前で描画対応
    // これにより、ディスプレイの有効領域を元にwindowを作成
    // して、browserWindow.maximize()を呼ばない事で、擬似的な
    // フルスクリーンが実現できるようになる.
    // ─────────────────────────────────────────────────────
    initW = _displayWorkArea.width;
    initH = _displayWorkArea.height;
}

const browserWindow = new BrowserWindow({
    title: _TITLE,
    url: "views://mainview/index.html",
    frame: { x: 0, y: 0, width: initW, height: initH },
    titleBarStyle: "hidden",
    rpc: vjaRPC,
});

// windows以外はフルスクリーン.
if (!isWin) {
    browserWindow.maximize();
}

// ── テスト自動化用HTTPサーバー ────────────────────────
// VJA_TEST_MODE=1 の時のみ起動する。MCPサーバー（mcp/vja-mcp-server.ts）が
// これを叩き、browserWindow.webview.rpc.request.testXxx(...)経由で
// デザイナーwebview側のテスト用ハンドラ（src/mainview/bridge.ts）を呼び出す。
// 通常起動時（VJA_TEST_MODE未設定）はサーバー自体が起動しないため無害。
if (process.env.VJA_TEST_MODE === "1") {
    const testMethods = [
        "testAddWidget", "testDeleteWidget", "testGetWidgets",
        "testSelectWidget", "testSwitchTab", "testGetWidgetHtml", "testGetPropsHtml", "testRenderCloudModal", "testOpenModal",
        "testFormatJs",
        "testOpenYamlEditor", "testOpenAppEvents", "testGetAppEvent", "testOpenFormYaml", "testGetFormEvent", "testOpenTableEdit", "testOpenValidationEdit",
        "testSaveYaml", "testDeleteYaml", "testGetOverrides",
        "testGetValidations", "testSaveValidation", "testDeleteValidation",
        "testGetTables", "testSaveTable", "testDeleteTable", "testGenerateDdl",
        "testApplyProjectData", "testSetAiMockQueue", "testSetAiConfig", "testWizardDecomposeForms", "testWizardGenerateFormYaml", "testWizardGenerateFormLayout",
        "testTblAiGenerateSchema", "testValidAiGenerateRules", "testExtRtGenDoc", "testTextToYamlGenerate", "testJsToYamlGenerateFull", "testExplainFull", "testManualRetryAiFix", "testFormDesignTextToYamlGenerate", "testYamlAiGenerate", "testMockRunRecord", "testValidateJs", "testSetAutoConfirm", "testGetLastPrompt", "testYamlAiGenerateFull", "testVerifyPromptIntegrity", "testFormDesignAiGenerate", "testReportRuntimeError", "testGetRuntimeErrors",
    ] as const;
    const testPort = Number(process.env.VJA_TEST_PORT || "4570");
    Bun.serve({
        port: testPort,
        fetch: async (req) => {
            const url = new URL(req.url);
            const method = url.pathname.replace(/^\//, "");
            if (!(testMethods as readonly string[]).includes(method)) {
                return new Response(JSON.stringify({ ok: false, error: `未知のテストメソッド: ${method}` }), { status: 404 });
            }
            try {
                const params = req.method === "POST" ? await req.json() : {};
                const result = await (browserWindow.webview.rpc.request as any)[method](params);
                return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
            } catch (e: any) {
                return new Response(JSON.stringify({ ok: false, error: e.message }), { status: 500 });
            }
        },
    });
    console.log(`[vja-test] テスト用HTTPサーバー起動: http://localhost:${testPort}`);
}
