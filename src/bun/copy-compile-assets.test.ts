// COPY_BUILD_FILESの整合性テスト。
// 【AIメモ】一覧のファイルが相対importする先が一覧に無いと、コンパイル後のアプリが
// 「Could not resolve」でビルドできない（os-handlers/runtime-error-snippetの欠落事故）。
import { test, expect } from "bun:test";
import { readFileSync, existsSync } from "fs";
import { join, dirname, normalize } from "path";
import { COPY_BUILD_FILES } from "./copy-compile-assets";

test("一覧のファイルが相対importするTSは、すべて一覧に入っている", () => {
    const srcRoot = join(import.meta.dir, "..");
    const listed = new Set(COPY_BUILD_FILES.map(([s]) => normalize(s)));
    const missing: string[] = [];
    for (const rel of listed) {
        // mainview側も見る（コンパイル後のアプリは一覧のproject-bridge.tsを再バンドルするため、
        // そのimport先が一覧に無いとビルドが失敗する。2026-12-11、aws/slack/chatwork/webhook-runtimeの漏れで判明）
        if (!rel.endsWith(".ts")) continue;
        const text = readFileSync(join(srcRoot, rel), "utf8");
        for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
            let t = normalize(join(dirname(rel), m[1]));
            if (!/\.\w+$/.test(t)) t += ".ts";
            if (!existsSync(join(srcRoot, t))) continue;
            if (!listed.has(t)) missing.push(`${rel} -> ${t}`);
        }
    }
    expect(missing).toEqual([]);
});
