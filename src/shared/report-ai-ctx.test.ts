import { describe, expect, test } from "bun:test";
import { buildReportsCtxText } from "./report-ai-ctx";
import { checkReportDef } from "./report-model";
import type { ReportDef } from "./report-model";

const def = (): ReportDef => ({
    name: "請求書", description: "取引先ごとの月次請求書",
    pages: [{ kind: "list", items: [
        { type: "field", key: "客先", x: 0, y: 0, desc: "請求先の会社名" },
        { type: "field", key: "発行日", x: 0, y: 10 },
        { type: "field", key: "明細_sum_all", x: 0, y: 20 },
    ], tables: [{ name: "明細", x: 0, y: 30, headerH: 7, rowH: 7, rows: 10, desc: "請求の明細行",
        columns: [{ key: "品名", title: "品名", w: 40 }, { key: "amount", title: "金額", w: 30 }],
        tax: { classes: [{ name: "標準", rate: 10 }, { name: "軽減", rate: 8 }], mode: "exclusive", rounding: "floor" } }] }],
});

describe("buildReportsCtxText", () => {
    test("帳票名・説明・差し込み(説明つき/なし)・表・列を出す。自動計算の名前は差し込みから外して別に示す", () => {
        const t = buildReportsCtxText([def()]);
        expect(t).toContain("  請求書 // 取引先ごとの月次請求書:");
        // 見出しは「差し込み:」だけにしない（7Bが入れ子をドットのパスと読み、「差し込み.請求先」と書く。税区分つきの明細を入れる依頼で6/6。2026-12-15）
        expect(t).toContain("    差し込み項目の名前（そのまま使う。「差し込み.」「表.」などは付けない）:\n");
        expect(t).not.toContain("    差し込み:\n");
        expect(t).toContain("      - 客先 // 請求先の会社名");
        expect(t).toContain("      - 発行日\n");
        expect(t).not.toContain("      - 明細_sum_all");
        expect(t).toContain("    表 明細（行数の上限なし） // 請求の明細行:");
        expect(t).toContain("      - 品名\n");
        expect(t).toContain("      - amount（金額）（金額。整数の円。税抜）");
        expect(t).toContain("      - tax（税区分名: 標準, 軽減）");
        expect(t).toContain("自動計算される名前（渡さない）: 明細_sum_notax, 明細_sum_tax, 明細_sum_all");
    });
    test("税区分が1つの表は tax を出さない。税の集計が無い表は『自動計算』と書かない", () => {
        const a = def(); a.pages[0].tables![0].tax!.classes = [{ name: "標準", rate: 10 }];
        expect(buildReportsCtxText([a])).not.toContain("      - tax");
        const b = def(); delete b.pages[0].tables![0].tax;
        const t = buildReportsCtxText([b]);
        expect(t).not.toContain("自動計算");
        expect(t.endsWith("      - amount（金額）")).toBe(true);
    });
    test("書類ページの表は行数の上限を出す。0件は空文字", () => {
        const d = def(); d.pages[0].kind = "doc";
        expect(buildReportsCtxText([d])).toContain("表 明細（10行まで）");
        expect(buildReportsCtxText([])).toBe("");
    });
    test("手順を作る時は、表の列を箇条書きにせず1行に並べる", () => {
        const t = buildReportsCtxText([def()], true);
        expect(t).toMatch(/^    帳票の表「明細」に入れる列: .*, .*$/m);
        expect(t).not.toContain("行数の上限");
        expect(t).not.toMatch(/^      - amount/m);
        expect(t).toContain("    差し込み項目の名前（");
    });
    test("説明の型が不正なら定義の検査でエラー", () => {
        const d: any = def(); d.description = 1; d.pages[0].items[0].desc = 2; d.pages[0].tables[0].desc = 3;
        const e = checkReportDef(d).join("\n");
        expect(e).toContain("帳票の説明"); expect(e).toContain("説明(desc)");
        expect(checkReportDef(def())).toEqual([]);
    });
});
