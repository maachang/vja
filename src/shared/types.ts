// src/shared/types.ts
// Bun ↔ Webview 間の RPC 型定義

import type { RPCSchema } from "electrobun/bun";

// ── DB 関連型 ────────────────────────────────────────
export type DbRow = Record<string, string | number | boolean | null>;
export type DbResult = { changes: number; lastInsertRowid: number };

// ── テーブル定義型 ────────────────────────────────────
// vja-table-validation.js のテーブル編集UI・DB初期化(dbInit)で使うテーブル定義。
export type TableColumnDef = {
    name: string;
    type: string;
    notNull: boolean;
    pk: boolean;
    index: boolean;
    useDefault: boolean;
    default: string;
    managed?: boolean; // true=管理系、false/未設定=表示系（DDLには影響しない）
};
export type TableDef = {
    name: string;
    description?: string;
    columns: TableColumnDef[];
};

// ── ファイル関連型 ────────────────────────────────────
export type FileReadResult = {
    ok: boolean;
    content: string | null;
    error?: string;
};
export type FileWriteResult = { ok: boolean; error?: string };
export type DirListResult = { ok: boolean; entries: string[]; error?: string };
export type BoolResult = { ok: boolean; value: boolean; error?: string };

// ── ウィザード: システムモデル定義（src/wizard-system-models/）関連型 ──
export type WizardSystemModelSummaryItem = { id: string; summary: string };
export type WizardSystemModelSummariesResult = {
    ok: boolean;
    items: WizardSystemModelSummaryItem[];
    error?: string;
};
export type WizardSystemModelDetailResult = { ok: boolean; detail: string | null; error?: string };

// ── アプリ関連型 ──────────────────────────────────────
export type AppInfo = {
    dataDir: string;
    dbPath: string;
    appName: string;
    version: string;
};

// ── RPC 型定義 ────────────────────────────────────────
// 【重要】1回のリクエストに対して1回の応答が返る種類のRPCは、すべて
// `requests`（electrobun組み込みのrequest/response機構）で定義する。
// `requests`は呼び出しごとに自動でIDを採番し、応答を個別に対応付け、
// maxRequestTime（BrowserView.defineRPC側で指定）でタイムアウムする。
// 以前は全RPCを`messages`（一方向・相関ID無し）で自前実装しており、
// 同種のRPCを連続で呼ぶと先の呼び出しのPromiseが後発呼び出しに上書きされ
// 永久にハングするバグがあった（`pending`が種別ごとに1スロットしか
// 持てない構造だったため）。`requests`に統一することでこの問題自体が
// 構造的に発生しなくなる。
//
// `messages`に残すのは、以下のような「1回の呼び出しに対し1回の応答が
// 返る」という関係が成り立たないもの、または応答を必要としない一方向の
// 通知のみ：
// - stopProjectRequest/stopProjectResult: 明示的な停止呼び出しの応答と、
//   プロジェクトウィンドウが×ボタン等で予期せず閉じられた際の非同期通知
//   （呼び出し無しで発生しうる）の両方を兼ねるため、request/responseの
//   1:1関係にならない。
// - fetchRequest/fetchResult, fetchAbortRequest/fetchAbortResult:
//   既にfetchIdベースの相関の仕組み（bridge-common.ts）で複数同時呼び出し
//   に対応済みのため、変更不要。
// - closeAppRequest/toggleDevToolsRequest/openFolderRequest/
//   saveUiConfigRequest/logRequest/pageLoadedRequest/appDialogRequest/
//   loadScriptRequest/reportRuntimeErrorRequest/runtimeErrorReported: 応答を必要としない一方向の通知。
//   （reportRuntimeErrorRequest = 実行ウィンドウ→Bun、runtimeErrorReported = Bun→デザイナー。実行時エラーの報告）
export type VjaRPCType = {
    // ════════════════════════════════════════════════
    // Bun 側で実行される関数
    // ════════════════════════════════════════════════
    bun: RPCSchema<{
        requests: {
            // ── プロジェクトファイル操作 ──────────────────
            openFileRequest: {
                params: { filter: string; lastPath: string | null };
                response: { content: string | null; path: string | null };
            };
            saveFileRequest: {
                params: { content: string; defaultName: string; lastPath: string | null };
                response: { ok: boolean; path: string | null; cancelled: boolean };
            };
            // 汎用ファイル保存（マスターCSVダウンロード等）
            saveGenericFileRequest: {
                params: { content: string; defaultName: string; ext?: string };
                response: { ok: boolean; path: string | null; cancelled: boolean; error?: string };
            };

            // ── DB: SELECT ───────────────────────────────
            dbQueryRequest: {
                params: { sql: string; params?: (string | number | boolean | null)[] };
                response: { ok: boolean; rows: DbRow[]; error?: string };
            };

            // ── DB: INSERT / UPDATE / DELETE ─────────────
            dbExecuteRequest: {
                params: { sql: string; params?: (string | number | boolean | null)[] };
                response: { ok: boolean; result: DbResult; error?: string };
            };

            // ── DB: トランザクション ──────────────────────
            // statements を順番に execute する
            dbTransactionRequest: {
                params: {
                    statements: {
                        sql: string;
                        params?: (string | number | boolean | null)[];
                    }[];
                };
                response: { ok: boolean; error?: string };
            };

            // ── DB: 初期化（テーブル作成） ────────────────
            dbInitRequest: {
                params: { ddlStatements: string[] }; // CREATE TABLE IF NOT EXISTS ...
                response: { ok: boolean; error?: string };
            };

            // ── ファイル: テキスト読み込み ─────────────────
            fileReadRequest: { params: { path: string }; response: FileReadResult };

            // ── ファイル: テキスト書き込み ─────────────────
            fileWriteRequest: { params: { path: string; content: string }; response: FileWriteResult };

            // ── ファイル: バイナリ読み込み ─────────────────
            fileReadBytesRequest: {
                params: { path: string };
                response: { ok: boolean; data: number[] | null; error?: string };
            };

            // ── ファイル: バイナリ書き込み ─────────────────
            fileWriteBytesRequest: {
                params: { path: string; data: number[] }; // Uint8Array → number[]
                response: FileWriteResult;
            };

            // ── ファイル: 存在確認 ────────────────────────
            fileExistsRequest: { params: { path: string }; response: BoolResult };

            // ── ファイル: 削除 ────────────────────────────
            fileDeleteRequest: { params: { path: string }; response: FileWriteResult };

            // ── ファイル: コピー ──────────────────────────
            fileCopyRequest: { params: { src: string; dest: string }; response: FileWriteResult };

            // ── ディレクトリ: 作成 ────────────────────────
            dirCreateRequest: { params: { path: string }; response: FileWriteResult };

            // ── ディレクトリ: 削除 ────────────────────────
            dirDeleteRequest: { params: { path: string }; response: FileWriteResult };

            // ── ディレクトリ: 一覧 ────────────────────────
            dirListRequest: { params: { path: string }; response: DirListResult };

            // ── ディレクトリ: 存在確認 ────────────────────
            dirExistsRequest: { params: { path: string }; response: BoolResult };

            // ── 外部プログラム: 関連付けで開く / 起動して結果を得る ──
            osOpenRequest: { params: { target: string }; response: { ok: boolean; error?: string } };
            osRunRequest: {
                params: { command: string; args?: string[] };
                response: { ok: boolean; exitCode: number; stdout: string; stderr: string; error?: string };
            };

            // ── 帳票: 定義＋データからPDFを作る（ファイルへ書いてパスを返す） ──
            reportPdfRequest: {
                params: { name: string; head?: Record<string, any>; tables?: Record<string, any[]>; savePath?: string; def?: any };
                response: { ok: boolean; path?: string; error?: string };
            };
            // ── 帳票: 名前一覧（差し込みの名称・表の名前・列名・行数。一覧ページの表は-1）。vja.report.beginが使う ──
            reportSchemaRequest: {
                params: { name: string };
                response: { ok: boolean; schema?: { fields: string[]; tables: { name: string; columns: string[]; limit: number; kind: string }[] }; error?: string };
            };

            // ── アプリ情報取得 ────────────────────────────
            appInfoRequest: { params: { _?: never }; response: { ok: boolean; info: AppInfo } };

            // ── VJA本体（ディスプレイ作業領域）サイズ取得 ──────
            // ウィザードの画面サイズ（大中小）選択で基準値として使う
            getDisplayWorkAreaRequest: { params: { _?: never }; response: { width: number; height: number } };

            // ── JS整形（Prettier） ──────────────────────────
            // AI生成コード（1行べた書き・インデント不揃い等）を整形する。
            // indentSizeは省略時4（プロンプト側の「インデント4スペース」指定に合わせる）
            formatJsRequest: {
                params: { code: string; indentSize?: number };
                response: { ok: boolean; code: string; error?: string };
            };

            // ── ウィザード: システムモデル定義一覧取得（要約） ──
            // src/wizard-system-models/ 配下の *.summary.md をID(ファイル名)昇順で列挙する
            wizardSystemModelSummariesRequest: {
                params: { _?: never };
                response: WizardSystemModelSummariesResult;
            };

            // ── ウィザード: システムモデル定義（詳細）取得 ──
            // 選択されたIDに対応する <id>.md の内容を返す
            wizardSystemModelDetailRequest: {
                params: { id: string };
                response: WizardSystemModelDetailResult;
            };

            // ── プロジェクト実行 ──────────────────────────
            runProjectRequest: { params: { projectData: string }; response: { ok: boolean; error?: string } };

            // ── DBデータクリア ────────────────────────────
            clearProjectDbRequest: { params: { name?: string }; response: { ok: boolean; error?: string } };

            // ── DBバックアップ/リストア ────────────────────
            backupDbRequest: { params: { destPath: string }; response: { ok: boolean; error?: string } };
            restoreDbRequest: { params: { srcPath: string }; response: { ok: boolean; error?: string } };

            // ── フォーム切り替え（プロジェクト実行中） ────
            navigateFormRequest: { params: { formName: string }; response: { ok: boolean; error?: string } };

            // ── クラウドインフラ設定 ──────────────────────
            getCloudInfrasRequest: { params: { _?: never; infras?: any[] }; response: { infras: any[] } };
            saveCloudInfrasRequest: { params: { infras: any[] }; response: { ok: boolean; infras?: any[]; error?: string } };
            getDecryptedCredentialRequest: {
                params: { infraId: string; key: string };
                response: { ok: boolean; value: string };
            };

            // ── セッション取得 ────────────────────────────
            sessionGetRequest: { params: { key: string }; response: { ok: boolean; value: string | null } };

            // ── セッション設定 ────────────────────────────
            sessionSetRequest: { params: { key: string; value: string | null }; response: { ok: boolean } };

            // ── プロジェクトコンパイル ────────────────────
            compileProjectRequest: {
                params: { _?: never };
                response: { ok: boolean; error?: string; distPath?: string };
            };

            // ── バージョン情報取得 ────────────────────────
            getVersionRequest: { params: { _?: never }; response: { version: string; runMode: string; bunVersion: string; electrobunVersion: string } };

            // ── UI設定読み込み ────────────────────────────
            loadUiConfigRequest: {
                params: { _?: never };
                response: {
                    uiFontSize: number; uiFontFamily: string;
                    editorFontSize: number; editorFontFamily: string;
                    leftPanelW: number; rightPanelW: number;
                    formPanelH: number; // 画面一覧パネルの高さ
                };
            };

            // ── AI接続設定「プロジェクト共通」プリセット読み込み ──
            loadAiGlobalPresetsRequest: {
                params: { _?: never };
                response: { presets: Array<{ id: string; name: string; config: Record<string, any> }> };
            };
        };
        messages: {
            closeAppRequest: { _?: never };

            // ── プロジェクト停止（デザイナーウィンドウから） ──
            // 明示的な呼び出しの応答と、プロジェクトウィンドウが予期せず
            // 閉じられた場合の非同期通知を兼ねるため、request/responseの
            // 1:1関係にならず、messagesのままとしている（詳細は上部コメント）。
            stopProjectRequest: { _?: never };

            pageLoadedRequest: { _?: never };

            // ── DevTools ─────────────────────────────────
            toggleDevToolsRequest: { _?: never };

            // ── ログ ──────────────────────────────────────
            logRequest: {
                level: "info" | "warn" | "error" | "debug" | "trace" | "log";
                message: string;
            };

            // ── 実行時エラーの報告（実行ウィンドウ→Bun。Bunがデザイナーへ中継する） ──
            // report の中身は src/mainview/bridge-common.ts の RuntimeErrorReport
            reportRuntimeErrorRequest: { report: Record<string, any> };

            // ── ダイアログ ────────────────────────────────
            appDialogRequest: {
                type: "alert" | "confirm";
                message: string;
            };

            loadScriptRequest: { url: string };

            // ── フォルダを開く ────────────────────────────
            openFolderRequest: { path: string };

            // ── UI設定保存 ───────────────────────────────
            saveUiConfigRequest: { uiFontSize: number; uiFontFamily: string; editorFontSize: number; editorFontFamily: string; leftPanelW: number; rightPanelW: number; formPanelH: number };

            // ── AI接続設定「プロジェクト共通」プリセット保存 ──
            saveAiGlobalPresetsRequest: { presets: Array<{ id: string; name: string; config: Record<string, any> }> };

            // ── 汎用fetch（fetchIdで独自に相関管理済み） ──
            // body: テキスト本文 / bodyBase64: バイナリ本文（base64。指定時はbodyより優先）
            // responseType: "binary"でレスポンス本文をbodyBase64で返す（省略時"text"）
            fetchRequest: { fetchId: string; url: string; method?: string; headers?: Record<string, string>; body?: string; bodyBase64?: string; responseType?: "text" | "binary" };
            fetchAbortRequest: { fetchId: string };
        };
    }>;

    // ════════════════════════════════════════════════
    // Webview 側で実行される関数（Bun からのコールバック）
    // ════════════════════════════════════════════════
    webview: RPCSchema<{
        // 【テスト自動化専用】src/mainview/bridge.ts側では常時ハンドラを登録するが、
        // 呼び出し経路（src/bun/index.tsのテスト用HTTPサーバー）はVJA_TEST_MODE=1の
        // 時のみ起動するため、実質的にテストモード時以外は呼び出されない。
        // MCPサーバー（mcp/vja-mcp-server.ts）がこのHTTPサーバー経由で叩く。
        requests: {
            // ── 画面関連 ──────────────────────────────────
            testAddWidget: {
                params: { tag: string; x: number; y: number; w: number; h: number };
                response: { ok: boolean; id?: number; error?: string };
            };
            testDeleteWidget: {
                params: { id: number };
                response: { ok: boolean; error?: string };
            };
            testGetWidgets: {
                params: { _?: never };
                response: { ok: boolean; widgets: any[]; error?: string };
            };

            // ── YAML関連 ──────────────────────────────────
            testSaveYaml: {
                params: { wid: number; evName: string; yaml: string };
                response: { ok: boolean; error?: string };
            };
            testDeleteYaml: {
                params: { wid: number; evName: string };
                response: { ok: boolean; error?: string };
            };
            testGetOverrides: {
                params: { wid: number; evName: string };
                response: { ok: boolean; overrides?: Record<string, any>; error?: string };
            };

            // ── Validate関連 ──────────────────────────────
            testGetValidations: {
                params: { _?: never };
                response: { ok: boolean; validations?: any[]; error?: string };
            };
            testSaveValidation: {
                params: {
                    idx: number; // -1で新規追加
                    name: string;
                    description?: string;
                    toastDuration?: number;
                    rules?: any[];
                };
                response: { ok: boolean; idx?: number; error?: string };
            };
            testDeleteValidation: {
                params: { idx: number };
                response: { ok: boolean; error?: string };
            };
            testGetTables: {
                params: { _?: never };
                response: { ok: boolean; tables?: any[]; error?: string };
            };
            testSaveTable: {
                params: {
                    idx: number; // -1で新規追加
                    name: string;
                    description?: string;
                    columns: TableColumnDef[];
                };
                response: { ok: boolean; idx?: number; error?: string };
            };
            testDeleteTable: {
                params: { idx: number };
                response: { ok: boolean; error?: string };
            };
            testGenerateDdl: {
                params: {
                    name: string;
                    description?: string;
                    columns: TableColumnDef[];
                };
                response: { ok: boolean; ddl?: string; error?: string };
            };

            // ── ウィザードAI呼び出し関連（AI応答をモック化してテストする） ──
            testSetAiMockQueue: {
                params: { responses: string[] };
                response: { ok: boolean; error?: string };
            };
            testWizardDecomposeForms: {
                params: { appOverview: string; tables?: any[]; systemModelHint?: string | null };
                response: { ok: boolean; formPlan?: any[]; error?: string };
            };
            testWizardGenerateFormYaml: {
                params: { docDraft: string };
                response: { ok: boolean; yaml?: string; layoutPatternId?: string; error?: string };
            };
            testWizardGenerateFormLayout: {
                params: { yamlText: string; layoutPatternId?: string };
                response: { ok: boolean; widgets?: any[]; error?: string };
            };
            testTblAiGenerateSchema: {
                params: { tableName?: string; description?: string; requestText: string };
                response: { ok: boolean; columns?: TableColumnDef[]; error?: string };
            };
            testValidAiGenerateRules: {
                params: { name?: string; description?: string; requestText: string; widgetNames?: string[] };
                response: { ok: boolean; rules?: any[]; error?: string };
            };
        };
        messages: {
            // ── プロジェクト停止結果（詳細はbun.messagesのコメント参照） ──
            stopProjectResult: { ok: boolean };

            // ── 実行時エラーの通知（Bun→デザイナー。実行ウィンドウの報告を中継したもの） ──
            runtimeErrorReported: { report: Record<string, any> };

            // ── ログ結果 ──────────────────────────────────
            logResult: { ok: boolean };

            // ── ダイアログ結果 ────────────────────────────
            appDialogResult: { ok: boolean; confirmed?: boolean };

            loadScriptResult: { url: string };

            // ── 汎用fetch結果 ─────────────────────────────
            fetchResult: { fetchId: string; ok: boolean; status: number; headers: Record<string, string>; body: string; bodyBase64?: string; error?: string };
            fetchAbortResult: { fetchId: string };
        };
    }>;
};
