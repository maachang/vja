import { describe, expect, test } from "bun:test";
import { buildOpenCommand, osRunHandler, osOpenHandler } from "./os-handlers";

describe("buildOpenCommand", () => {
    test("OSごとのコマンド。対象は1つの引数として渡す（シェル連結しない）", () => {
        expect(buildOpenCommand("linux", "a b.pdf")).toEqual(["xdg-open", "a b.pdf"]);
        expect(buildOpenCommand("darwin", "https://x?a=1&b=2")).toEqual(["open", "https://x?a=1&b=2"]);
        expect(buildOpenCommand("win32", "C:\\a b\\c.txt")).toEqual(["cmd", "/c", "start", "", "C:\\a b\\c.txt"]);
    });
});

describe("osRunHandler", () => {
    test("引数は配列のまま渡る（空白・シェル記号を含んでも1つの引数）", async () => {
        const r = await osRunHandler({ command: process.execPath, args: ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "a b", "$(x);y"] });
        expect(r.ok).toBe(true);
        expect(r.exitCode).toBe(0);
        expect(JSON.parse(r.stdout.trim())).toEqual(["a b", "$(x);y"]);
    });
    test("終了コードと標準エラーを返す", async () => {
        const r = await osRunHandler({ command: process.execPath, args: ["-e", "console.error('bad'); process.exit(3)"] });
        expect(r.ok).toBe(true);
        expect(r.exitCode).toBe(3);
        expect(r.stderr.trim()).toBe("bad");
    });
    test("起動できない（コマンドが無い）→ ok=false", async () => {
        const r = await osRunHandler({ command: "vja-no-such-command-xyz", args: [] });
        expect(r.ok).toBe(false);
        expect(r.exitCode).toBe(-1);
        expect(r.error).toBeTruthy();
    });
    test("空のコマンドはok=false", async () => {
        expect((await osRunHandler({ command: "" })).ok).toBe(false);
        expect((await osOpenHandler({ target: "" })).ok).toBe(false);
    });
});
