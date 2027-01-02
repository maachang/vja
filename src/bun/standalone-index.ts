// src/bun/standalone-index.ts
// vjaでコンパイルされたプロジェクトの実行エントリポイント。
// vjaデザイナー機能は含まない。起動時に project.vjaproj を読み込み直接実行する。

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { initLogger } from "./logger";
import { homedir } from "os";
import { adoptOldAppDb, appDataDir, pickStartForm } from "./bun-utils";
// 実際にインストール(ビルド)されているElectrobunのバージョンを取得する（ビルド時にバンドルされる）.
import electrobunPkg from "electrobun/package.json";
import {
    setProjectData, setFormHtmlPathResolver, getProjectFormPath,
    openProjectWindow, _VJA_PASSPHRASE, setVjaProject, _decrypt,
    _currentProjectForms
} from "./project-runner";

// 一旦コンソール出力.
process.stdout.write("### run standalone-index.ts [bun v" + Bun.version + ", electrobun v" + electrobunPkg.version + "]\n");
// プロジェクト実行セット.
setVjaProject(true);

// ── パス定義 ──────────────────────────────────────────
// 【AIメモ】データをアプリ本体のフォルダ（process.cwd()）の中に置かないこと。インストールし直すと、フォルダごと消える
const _projFile = join(import.meta.dir, "..", "project.vjaproj");
const _appName = ((): string => {
    try { return JSON.parse(readFileSync(_projFile, "utf-8")).projectInfo?.name || ""; }
    catch { return ""; } // 読めない時の報告は、ロガーの初期化後に loadProject が行う
})();
const _appDir = appDataDir(homedir(), _appName);
const _logDir = join(_appDir, "logs");
const _dbDir = join(_appDir, "db");

// ── ロガー初期化 ──────────────────────────────────────
initLogger({ dir: _logDir, level: "info" });

// ── 以前の置き場所（アプリ本体のフォルダの中）のデータの引き継ぎ ──
try {
    if (adoptOldAppDb(join(process.cwd(), "db"), _dbDir)) console.log(`[app] DBを引き継ぎました: ${_dbDir}`);
} catch (e: any) { console.error("[app] DBの引き継ぎに失敗しました:", e.message); }

// ── フォームパス解決 ──────────────────────────────────
// スタンドアロン版では views/mainview/{formTitle}.html を使う
setFormHtmlPathResolver((formTitle: string) =>
    join(import.meta.dir, "..", "views", "mainview", `${formTitle}.html`)
);

// ── .vjaproj の読み込み ───────────────────────────────
let _startFormId = ""; // 起動フォームのid（デザイナーの★）
const loadProject = async (): Promise<boolean> => {
    try {
        if (!existsSync(_projFile)) {
            console.error(`[app] project.vjaproj が見つかりません: ${_projFile}`);
            return false;
        }
        const proj = JSON.parse(readFileSync(_projFile, "utf-8"));

        let vjaPass = "";
        if (proj._vjaPass) {
            try { vjaPass = await _decrypt(proj._vjaPass, _VJA_PASSPHRASE); }
            catch (e) { console.debug("[vja] vjaPass decrypt failed:", e); }
        }

        _startFormId = proj.startFormId || "";
        // 互換: nameがなければtitleをnameとして補完
        const forms = (proj.forms || []).map((f: any) => ({
            ...f,
            cfg: { ...f.cfg, name: f.cfg.name || f.cfg.title },
        }));
        setProjectData({
            forms,
            tables: proj.tables || [],
            reports: Array.isArray(proj.reports) ? proj.reports : [],
            images: Array.isArray(proj.images) ? proj.images : [],
            name: proj.projectInfo?.name || "project",
            dbDir: _dbDir,
            extRuntime: proj.extRuntime?.js || "",
            cloudInfras: proj.cloudInfras || [],
            onStartCode: proj.projectInfo?.appEvents?.onStart || "",
            onExitCode: proj.projectInfo?.appEvents?.onExit || "",
            vjaPass,
        });
        return true;
    } catch (e: any) {
        console.error("[app] プロジェクト読み込み失敗:", e.message);
        return false;
    }
};

// ── エントリポイント ──────────────────────────────────
if (!await loadProject()) {
    console.error("[app] プロジェクトの読み込みに失敗しました。終了します。");
    process.exit(1);
}

const startForm = pickStartForm(_currentProjectForms, _startFormId);
const startFormTitle = startForm?.cfg?.name || startForm?.cfg?.title || "";
const startResult = getProjectFormPath(startFormTitle);

if (!startResult.ok || !startResult.path) {
    console.error("[app] 開始フォームが見つかりません。終了します。");
    process.exit(1);
}

if (!existsSync(startResult.path)) {
    console.error(`[app] 開始フォームのHTMLが見つかりません: ${startResult.path}`);
    process.exit(1);
}

await openProjectWindow(startResult.path, startResult.w!, startResult.h!);
