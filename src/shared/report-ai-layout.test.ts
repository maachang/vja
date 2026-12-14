import { describe, expect, test } from "bun:test";
import { parseReportDraft, layoutReportDraft, suggestReportName } from "./report-ai-layout";
import { checkReportDef, pageDimsMm, type ReportDef } from "./report-model";

// 7Bの実出力（測定の記録より）
const Q5 = `description: 請求書を作成します。
name: 請求書
paper: A4 landscape
header_fields:
  - 請求先: 
  - 請求日: 
  - 請求番号: 
table:
  name: 明細
  columns: [品名, 数量, 単価, 金額]
  tax: no
footer_fields:
  - 備考欄: お支払い期限は月末です`;
const Q7 = `description: 発注書を作成します。
name: 発注書
paper: A4 portrait
header_fields:
  - 発注先: 発注先企業名
  - 発注日: 発注日
  - 納期: 納期
table:
  name: 明細
  columns: [品名, 数量]
  tax: no
footer_fields: []
note: ""`;
const Q1 = `description: 請求書
name: 請求書
paper: A4 portrait
header_fields:
  - 客先: 請求先の会社名
  - 発行日
table:
  name: 明細
  columns: [品名, 数量, 単価]
  tax: yes
footer_fields:
  - 備考: 振込先など
note: お支払いは月末までにお願いします`;
const Q4 = `description: 領収書
name: 領収書
paper: A5 portrait
header_fields:
  - 宛名: 宛名
  - 金額: 金額
note: ご入金ありがとうございました`;

// 全部品が用紙内に収まる
const inside = (def: ReportDef) => {
    const { w, h } = pageDimsMm(def, def.pages[0]);
    for (const p of def.pages) {
        const boxes = [...(p.items || []).map((i) => [i.x, i.y, i.w || 0, i.h || 0]),
            ...(p.tables || []).map((t) => [t.x, t.y, t.columns.reduce((a, c) => a + c.w, 0), t.headerH + t.rowH * t.rows])];
        for (const [x, y, bw, bh] of boxes) {
            expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
            expect(x + bw).toBeLessThanOrEqual(w + 0.001); expect(y + bh).toBeLessThanOrEqual(h + 0.001);
        }
    }
};

describe("parseReportDraft", () => {
    test("空値・[]・\"\"を許容する", () => {
        const d5 = parseReportDraft(Q5);
        expect(d5.header.map((f) => f.name)).toEqual(["請求先", "請求日", "請求番号"]);
        expect(d5.header[0].desc).toBe("");
        expect(d5.orient).toBe("landscape");
        expect(d5.footer).toEqual([{ name: "備考欄", desc: "お支払い期限は月末です" }]);
        const d7 = parseReportDraft(Q7);
        expect(d7.footer).toEqual([]);
        expect(d7.note).toBe("");
        expect(d7.table?.columns).toEqual(["品名", "数量"]);
    });
    test("説明なしの項目（- 発行日）・税yes・表なし", () => {
        const d = parseReportDraft(Q1);
        expect(d.header.map((f) => f.name)).toEqual(["客先", "発行日"]);
        expect(d.table?.tax).toBe(true);
        expect(parseReportDraft(Q4).table).toBeNull();
        expect(parseReportDraft(Q4).size).toBe("A5");
    });
    test("columnsのブロック形式", () => {
        const d = parseReportDraft("name: x\ntable:\n  name: 明細\n  columns:\n    - 品名\n    - 数量\n");
        expect(d.table?.columns).toEqual(["品名", "数量"]);
    });
});

describe("layoutReportDraft", () => {
    for (const [id, src] of [["Q1", Q1], ["Q4", Q4], ["Q5", Q5], ["Q7", Q7]] as const) {
        test(id + ": 検査を通り、全部品が用紙内に収まる", () => {
            const def = layoutReportDraft(parseReportDraft(src), "rep1");
            expect(checkReportDef(def)).toEqual([]);
            inside(def);
        });
    }
    test("表あり=一覧ページ、表なし=書類ページ", () => {
        expect(layoutReportDraft(parseReportDraft(Q7), "a").pages[0].kind).toBe("list");
        expect(layoutReportDraft(parseReportDraft(Q4), "a").pages[0].kind).toBe("doc");
    });
    test("税あり: 「金額」列はキーだけamountにして見出しは「金額」のまま。税なしは変えない", () => {
        const mk = (tax: boolean) => layoutReportDraft({
            description: "x", name: "x", size: "A4", orient: "portrait", header: [], footer: [], note: "",
            table: { name: "明細", columns: ["品名", "数量", "単価", "金額"], tax },
        }, "x").pages[0].tables![0].columns;
        expect(mk(true).map((c) => c.key)).toEqual(["品名", "数量", "単価", "amount"]);
        expect(mk(true).map((c) => c.title)).toEqual(["品名", "数量", "単価", "金額"]);
        expect(mk(true)[3].format).toBe("comma");
        expect(mk(false).map((c) => c.key)).toEqual(["品名", "数量", "単価", "金額"]);
    });
    test("税あり: tax設定・amount列・小計/消費税/合計の差し込み", () => {
        const def = layoutReportDraft(parseReportDraft(Q1), "invoice");
        const t = def.pages[0].tables![0];
        expect(t.tax).toEqual({ classes: [{ name: "標準", rate: 10 }], mode: "exclusive", rounding: "floor" });
        expect(t.columns.map((c) => c.key)).toEqual(["品名", "数量", "単価", "amount"]);
        const keys = def.pages[0].items!.filter((i) => i.type === "field").map((i) => i.key);
        expect(keys).toContain("明細_sum_all");
        expect(keys).toContain("備考");
        const fmt = (k: string) => def.pages[0].items!.find((i) => i.type === "field" && i.key === k)!.format;
        expect(fmt("明細_sum_notax")).toBe("comma");
        expect(fmt("明細_sum_all")).toBe("comma");
        expect(fmt("備考")).toBeUndefined();
    });
    test("数量・金額系の列は右寄せ＋桁区切り", () => {
        const t = layoutReportDraft(parseReportDraft(Q5), "a").pages[0].tables![0];
        expect(t.columns.find((c) => c.key === "品名")!.align).toBeUndefined();
        expect(t.columns.find((c) => c.key === "金額")).toMatchObject({ align: "right", format: "comma" });
    });
    test("横向きは用紙の幅が広がり、行数が減る", () => {
        const land = layoutReportDraft(parseReportDraft(Q5), "a").pages[0].tables![0].rows;
        const port = layoutReportDraft(parseReportDraft(Q5.replace("landscape", "portrait")), "a").pages[0].tables![0].rows;
        expect(land).toBeLessThan(port);
    });
    test("一覧ページのフッタ・文章は最後のページだけ", () => {
        const items = layoutReportDraft(parseReportDraft(Q1), "a").pages[0].items!;
        expect(items.filter((i) => i.showOn === "last").length).toBeGreaterThan(0);
        expect(items.find((i) => i.type === "label" && i.text === "請求書")!.showOn).toBeUndefined();
    });
    test("名前の重複・空・{ }を除く。帳票名は引数、説明に日本語名", () => {
        const d = parseReportDraft("description: 説明\nname: 請求書\nheader_fields:\n  - 客先\n  - 客先\n  - {x}\n");
        const def = layoutReportDraft(d, "invoice");
        expect(def.name).toBe("invoice");
        expect(def.description).toBe("請求書。説明");
        expect(def.pages[0].items!.filter((i) => i.type === "field").map((i) => i.key)).toEqual(["客先", "x"]);
        expect(checkReportDef(def)).toEqual([]);
    });
});

describe("suggestReportName", () => {
    test("定番だけ初期値、他は空", () => {
        expect(suggestReportName("請求書")).toBe("invoice");
        expect(suggestReportName("売上報告書")).toBe("");
        // 依頼文の文面から探す（AIが「注文書」を「発注書」に書き換えても、依頼文に注文書とあれば order）。複数あれば最初に出てくる名前
        expect(suggestReportName("注文書を作りたい。発注先と納期を載せる")).toBe("order");
        expect(suggestReportName("納品書を作る。請求書とは別にする")).toBe("delivery_note");
        expect(suggestReportName("品名と数量の明細だけの書類")).toBe("");
    });
});

describe("parseReportDraft（日本語キー）", () => {
    test("画面に出す日本語キーのYAMLも同じ下書きになる", () => {
        const jp = `説明: 請求書
帳票名: 請求書
用紙: A4 landscape
ヘッダ項目:
  - 客先: 請求先の会社名
  - 発行日
表:
  名前: 明細
  列: [品名, 数量, 単価]
  税: あり
フッタ項目:
  - 備考: 振込先
文章: 月末までにお願いします`;
        const d = parseReportDraft(jp);
        expect(d).toEqual({
            description: "請求書", name: "請求書", size: "A4", orient: "landscape",
            header: [{ name: "客先", desc: "請求先の会社名" }, { name: "発行日", desc: "" }],
            table: { name: "明細", columns: ["品名", "数量", "単価"], tax: true },
            footer: [{ name: "備考", desc: "振込先" }], note: "月末までにお願いします",
        });
    });
    test("項目名が「表」「説明」でも、キーと取り違えない", () => {
        const d = parseReportDraft("帳票名: x\nヘッダ項目:\n  - 説明: メモ\n  - 表: 一覧\n");
        expect(d.header.map((f) => f.name)).toEqual(["説明", "表"]);
        expect(d.table).toBeNull();
    });
});
