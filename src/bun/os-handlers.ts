// src/bun/os-handlers.ts
// vja.os.*（外部プログラムの起動）のRPCハンドラ。fs-rpc-handlers.ts と同様、
// デザイナー本体（index.ts）と実行中プロジェクト（project-runner.ts）で処理が変わらないため共通に置く。
//
// 【AIメモ】
// - run はシェルを経由しない（コマンドと引数配列をそのまま渡す）。コマンド文字列の連結によるインジェクションを避けるため。
// - 制限（許可コマンドの一覧等）は設けていない。ローカルアプリで fileDeleteRequest 等も無制限なのと同じ扱い（2026-12-05、ユーザー承認）。
// - open は起動したら待たずに戻る（開いたアプリの終了は待たない）。run は終了まで待ち、exitCode/stdout/stderr を返す。
import { spawn } from "bun";

// OSごとの「関連付けで開く」コマンド。target は引数として渡す（シェル文字列に連結しない）
export const buildOpenCommand = (platform: string, target: string): string[] => {
    if (platform === "darwin") return ["open", target];
    // start の第1引数はウィンドウタイトル（空文字）。無いと引用符付きの対象がタイトル扱いになる
    if (platform === "win32") return ["cmd", "/c", "start", "", target];
    return ["xdg-open", target];
};

export const osOpenHandler = async ({ target }: { target: string }) => {
    try {
        if (!target || typeof target !== "string") return { ok: false, error: "対象が空です" };
        const p = spawn(buildOpenCommand(process.platform, target), { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
        p.unref();
        return { ok: true };
    } catch (e: any) {
        return { ok: false, error: e.message };
    }
};

export const osRunHandler = async ({ command, args }: { command: string; args?: string[] }) => {
    try {
        if (!command || typeof command !== "string") return { ok: false, exitCode: -1, stdout: "", stderr: "", error: "コマンドが空です" };
        const argv = [command, ...(Array.isArray(args) ? args.map(String) : [])];
        const p = spawn(argv, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
        const [stdout, stderr, exitCode] = await Promise.all([
            new Response(p.stdout).text(),
            new Response(p.stderr).text(),
            p.exited,
        ]);
        return { ok: true, exitCode, stdout, stderr };
    } catch (e: any) {
        // 起動できなかった（コマンドが無い等）
        return { ok: false, exitCode: -1, stdout: "", stderr: "", error: e.message };
    }
};
