// src/bun/fs-rpc-handlers.ts
// ファイル/ディレクトリ操作RPCハンドラの共通実装。
//
// 【重要】ここに置くのは「デザイナー実行中でもプロジェクト実行中でも
// 処理内容が変わらない、純粋な処理」だけに限定すること。dbQuery等、
// 呼び出し元のモード（デザイナー本体 or 実行中プロジェクト）によって
// 対象が変わる処理（例: どのSQLiteインスタンスを見るか）はここに含めない
// （含めると条件分岐が増えて可読性・安全性が下がるため、そちらは
// src/bun/index.ts と src/bun/project-runner.ts にあえて別々に実装している）。
//
// 【依存関係】
// - src/bun/index.ts（デザイナー本体のRPC）と
//   src/bun/project-runner.ts（プロジェクト実行時のRPC。デザイナーからの
//   実行時・コンパイル後のスタンドアロン実行の両方で使われる）の双方から
//   requestsハンドラとしてそのまま登録される。
// - このファイル自体もcopy-compile-assets.tsのCOPY_BUILD_FILESで
//   コンパイル済みプロジェクトにコピーされるため、追加・変更した場合は
//   COPY_BUILD_FILESへの追記漏れがないか確認すること。
import { existsSync, readdirSync, rmSync, copyFileSync, mkdirSync } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";

const execFileAsync = promisify(execFile);
const execCmd = async (cmd: string[]): Promise<string> => {
    try {
        const [bin, ...args] = cmd;
        const { stdout } = await execFileAsync(bin, args);
        return (stdout ?? "").trim();
    } catch (e) {
        console.debug("[vja] execCmd failed:", e);
        return "";
    }
};

// 保存先を選ぶダイアログ（OS別）。キャンセルは null
export const saveFileDialog = async (
    lastDir: string,
    defaultName: string,
    ext: string,
): Promise<string | null> => {
    const defaultPath = join(lastDir, defaultName);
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

// 汎用ファイル保存（vja.io.saveCsv / saveJson / saveText）。開始フォルダと保存後の記録は呼び出し元が持つ
export const makeSaveGenericFileHandler = (getDir: () => string, onSaved: (path: string) => void | Promise<void>) =>
    async ({ content, defaultName, ext }: { content: string; defaultName: string; ext?: string }) => {
        const fileExt = ext || (defaultName?.includes(".") ? defaultName.split(".").pop()! : "txt");
        const savePath = await saveFileDialog(getDir(), defaultName ?? ("file." + fileExt), fileExt);
        if (!savePath) {
            console.log("[saveGenericFile] cancelled");
            return { ok: false, path: null, cancelled: true };
        }
        try {
            await Bun.write(savePath, content);
            await onSaved(savePath);
            console.log("[saveGenericFile saved]", savePath);
            return { ok: true, path: savePath, cancelled: false };
        } catch (e: any) {
            console.error("[saveGenericFile error]", e.message);
            return { ok: false, path: null, cancelled: false, error: String(e.message || e) };
        }
    };

export const fileReadHandler = async ({ path }: { path: string }) => {
    try {
        const content = await Bun.file(path).text();
        return { ok: true, content };
    } catch (e: any) {
        return { ok: false, content: null, error: e.message };
    }
};

export const fileWriteHandler = async ({ path, content }: { path: string; content: string }) => {
    try {
        await Bun.write(path, content);
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const fileReadBytesHandler = async ({ path }: { path: string }) => {
    try {
        const buf = await Bun.file(path).arrayBuffer();
        const data = Array.from(new Uint8Array(buf));
        return { ok: true, data };
    } catch (e: any) {
        return { ok: false, data: null, error: e.message };
    }
};

export const fileWriteBytesHandler = async ({ path, data }: { path: string; data: number[] }) => {
    try {
        await Bun.write(path, new Uint8Array(data));
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const fileExistsHandler = async ({ path }: { path: string }) => {
    return { ok: true, value: existsSync(path) };
};

export const fileDeleteHandler = async ({ path }: { path: string }) => {
    try {
        rmSync(path);
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const fileCopyHandler = async ({ src, dest }: { src: string; dest: string }) => {
    try {
        copyFileSync(src, dest);
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const dirCreateHandler = async ({ path }: { path: string }) => {
    try {
        mkdirSync(path, { recursive: true });
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const dirDeleteHandler = async ({ path }: { path: string }) => {
    try {
        rmSync(path, { recursive: true, force: true });
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const dirListHandler = async ({ path }: { path: string }) => {
    try {
        const entries = readdirSync(path).map(String);
        return { ok: true, entries };
    } catch (e: any) {
        return { ok: false, entries: [], error: e.message };
    }
};

export const dirExistsHandler = async ({ path }: { path: string }) => {
    return { ok: true, value: existsSync(path) };
};
