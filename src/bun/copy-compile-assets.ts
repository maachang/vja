// src/bun/copy-compile-assets.ts
// vja コンパイル機能で必要なソースファイルを
// ~/.vja-apps/VJAFormDesigner/compile-assets/ にコピーする。
// index.ts の起動時に呼び出すことで最新状態を維持する。

import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { homedir } from "os";

const DEST = join(homedir(), ".vja-apps", "VJAFormDesigner", "compile-assets", "src");

// src/mainview/ 直下にあり、生成したアプリHTMLから <script src="./xxx.js"> で
// 直接読み込む「実行時ライブラリ」の一覧（TSやバンドル対象のブリッジ層とは別。
// バンドルされずファイルそのものとして各出力先へ存在する必要がある）。
// 新規ウィジェットが外部ライブラリを必要とする場合はここに1つ追記するだけでよい。
// 利用箇所: compileProject()のcopyEntries初期化、buildProjectFiles()のコピー処理（共にindex.ts）。
export const WEBVIEW_RUNTIME_LIBS: string[] = [
    "vja-runtime.js",
    "marked.umd.js",
];

// Electrobunのバージョン固定・同梱bunのバージョン・bun 1.4系対応パッチの定義.
// vja本体(electrobun.config.ts)と、vjaで作ったプロジェクトのコンパイル(index.tsのcompileProject)の
// 両方で使う。Electrobunを上げる時は、ここと patches/ 配下のパッチファイル名・package.jsonの
// patchedDependenciesをあわせて更新すること(パッチ内容: bun 1.4系のJSCallback cstring引数対応)。
export const ELECTROBUN_PIN_VERSION = "1.18.1";
export const ELECTROBUN_BUN_VERSION = "1.4.5";
export const ELECTROBUN_PATCH_FILE = `electrobun@${ELECTROBUN_PIN_VERSION}.patch`;

// 帳票のPDF生成（src/bun/report-pdf.ts）が使う依存。vjaで作ったプロジェクトのコンパイル時、生成するpackage.jsonへ
// 足す（project-runner.tsがreport-handlers.ts経由で読み込むため、帳票を使わないプロジェクトにも必要）。
// vja本体のpackage.jsonと同じバージョンに固定する。上げる時は両方をあわせること。
export const REPORT_PDF_DEPENDENCIES: Record<string, string> = {
    "pdf-lib": "1.17.1",
    "@pdf-lib/fontkit": "1.1.1",
};

// コピー対象ファイル定義
// [vjaRoot/src/ からの相対パス, compile-assets/src/ からの相対パス]
// compileProject() でも同じリストを使って一元管理する
export const COPY_BUILD_FILES: [string, string][] = [
    ["bun/logger.ts", "bun/logger.ts"],
    ["bun/db-manager.ts", "bun/db-manager.ts"],
    ["bun/bun-utils.ts", "bun/bun-utils.ts"],
    ["bun/standalone-index.ts", "bun/standalone-index.ts"],
    ["bun/project-runner.ts", "bun/project-runner.ts"],
    ["bun/fs-rpc-handlers.ts", "bun/fs-rpc-handlers.ts"],
    // project-runner.tsが読み込む（ここに無いとコンパイル後のアプリがビルドできない）
    ["bun/os-handlers.ts", "bun/os-handlers.ts"],
    ["bun/runtime-error-snippet.ts", "bun/runtime-error-snippet.ts"],
    // 帳票のPDF生成（project-runner.tsが読み込む。ここに無いとコンパイル後のアプリがビルドできない）
    ["bun/report-handlers.ts", "bun/report-handlers.ts"],
    ["bun/report-pdf.ts", "bun/report-pdf.ts"],
    ["shared/report-model.ts", "shared/report-model.ts"],
    ["shared/report-markup.ts", "shared/report-markup.ts"],
    ["shared/report-tax.ts", "shared/report-tax.ts"],
    ["shared/qr-matrix.ts", "shared/qr-matrix.ts"],
    ["shared/types.ts", "shared/types.ts"],
    ["shared/csv-utils.ts", "shared/csv-utils.ts"],
    ["mainview/project-bridge.ts", "mainview/project-bridge.ts"],
    ["mainview/bridge-common.ts", "mainview/bridge-common.ts"],
    // project-bridge.tsが読み込む（ここに無いと、コンパイル後のアプリのビルドが「Could not resolve」で失敗する）
    ["mainview/aws-runtime.ts", "mainview/aws-runtime.ts"],
    ["mainview/slack-runtime.ts", "mainview/slack-runtime.ts"],
    ["mainview/chatwork-runtime.ts", "mainview/chatwork-runtime.ts"],
    ["mainview/webhook-runtime.ts", "mainview/webhook-runtime.ts"],
    ["mainview/form-design-templates.js", "mainview/form-design-templates.js"],
    // 実行時ライブラリのうちvja-runtime.jsだけは、ここ（src/mainview/）に置く。qrcode.js等は下のresolveWebviewLibPathで別扱い
    ["mainview/vja-runtime.js", "mainview/vja-runtime.js"],
];

// 実行時ライブラリ（WEBVIEW_RUNTIME_LIBS）の実体の場所を返す。
// ビルド後は electrobun.config.ts が views/mainview/ へ置く（同じコピー元を src/mainview/ にも
// 登録すると上書きされて消えるため、COPY_BUILD_FILESには含めない）。ソースから直接実行する
// 場合は src/mainview/ にある。どちらにも無ければ null。
export const resolveWebviewLibPath = (root: string, libName: string): string | null => {
    for (const rel of [join("views", "mainview", libName), join("src", "mainview", libName)]) {
        const p = join(root, rel);
        if (existsSync(p)) return p;
    }
    return null;
};

// COPY_BUILD_FILESとは別に、バンドルされない実行時ライブラリ（vja-runtime.jsはproject-bridge.jsに
// バンドル済みのため除く）を探して返す。[ファイル名, 実体パス]
export const listWebviewLibFiles = (root: string): [string, string][] => {
    const out: [string, string][] = [];
    for (const libName of WEBVIEW_RUNTIME_LIBS) {
        if (libName === "vja-runtime.js") continue;
        const p = resolveWebviewLibPath(root, libName);
        if (p) out.push([libName, p]);
        else console.warn(`[vja] 実行用ライブラリが見つかりません: ${libName}（${root}）`);
    }
    return out;
};

// build後のsrcパスを取得.
export const BUILD_VJA_SRC_PATH = join(process.cwd(), "..", "Resources/app");

// vjaRoot: vjaプロジェクトルート（省略時は process.cwd() を使用）
export const copyCompileAssets = (vjaRoot?: string): void => {
    // 指定引数をを整理.
    let root = vjaRoot || process.cwd() || "";
    if (existsSync(BUILD_VJA_SRC_PATH)) {
        // build後とみなして root にコンパイル済みでのパスをセット.
        root = BUILD_VJA_SRC_PATH;
    }
    if (!root) {
        console.warn("[copy-compile-assets] vjaプロジェクトルートが取得できません");
        return;
    }
    console.debug("`## [copy-compile-assets] start: " + root);
    let copied = 0;
    for (const [srcRel, dstRel] of COPY_BUILD_FILES) {
        const src = join(root, "src", srcRel);
        const dst = join(DEST, dstRel);
        if (!existsSync(src)) {
            //console.debug(`[copy-compile-assets] スキップ（ソースなし）: ${srcRel}`);
            continue;
        }
        //} else {
        //    console.debug(`[copy-compile-assets] NOスキップ: ${srcRel}`);
        //}
        const dstDir = dirname(dst);
        if (!existsSync(dstDir)) mkdirSync(dstDir, { recursive: true });
        copyFileSync(src, dst);
        copied++;
    }
    if (copied > 0) {
        console.log(`[copy-compile-assets] ${copied} ファイルをコピーしました → ${DEST}`);
    }
    // 実行時ライブラリ（qrcode.js/marked.umd.js等）
    for (const [libName, src] of listWebviewLibFiles(root)) {
        const dst = join(DEST, "mainview", libName);
        const dstDir = dirname(dst);
        if (!existsSync(dstDir)) mkdirSync(dstDir, { recursive: true });
        copyFileSync(src, dst);
        copied++;
    }
    console.debug("`## [copy-compile-assets] end");
};

// 実行モジュールのバージョンを返却します.
export const getVersion = (): any => {
    // カレントパス.
    const current = process.cwd();
    // モジュール名の名前とバージョンを取得.
    let json = null;
    let runMode = "unknwon"; // 実行モード不明.
    // ビルド後なら、version.jsonを読み込む.
    try {
        json = JSON.parse(
            readFileSync(
                join(current, "..", "Resources", "version.json"), "UTF-8"));
        runMode = "build"; // コンパイル済み実行.
    } catch (e) {
        json = null;
    }
    if (json == null) {
        // ビルド前ならpackage.jsonを読み込む.
        try {
            json = JSON.parse(
                readFileSync(
                    join(current, "package.json"), "UTF-8"));
            runMode = "dev"; // コンパイル済み実行.
        } catch (e) {
            json = {
                name: "unknown",
                version: "unknown"
            }
        }
    }
    return {
        name: json.name,
        version: json.version,
        runMode: runMode
    }
}
