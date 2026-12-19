import { describe, expect, test } from "bun:test";
import { parseColumnDefs, formatCellValue } from "./datagrid-columns";

describe("parseColumnDefs", () => {
    test("古い定義（3項目まで）はそのまま読める", () => {
        expect(parseColumnDefs("ID:20\n名前:50:氏名\n値")).toEqual([
            { label: "ID", width: 20, displayName: "", align: "", format: "" },
            { label: "名前", width: 50, displayName: "氏名", align: "", format: "" },
            { label: "値", width: 20, displayName: "", align: "", format: "" },
        ]);
    });
    test("揃えと書式（表示名が空でも位置が保たれる）", () => {
        const c = parseColumnDefs("金額:20::右:#,##0;率:10:割合:中:0.0%");
        expect(c[0]).toEqual({ label: "金額", width: 20, displayName: "", align: "right", format: "#,##0" });
        expect(c[1]).toEqual({ label: "率", width: 10, displayName: "割合", align: "center", format: "0.0%" });
    });
    test("知らない揃えは既定（空）", () => { expect(parseColumnDefs("A:20::上")[0].align).toBe(""); });
});

describe("formatCellValue", () => {
    test("桁区切り", () => {
        expect(formatCellValue("1234567", "#,##0")).toBe("1,234,567");
        expect(formatCellValue("1234.5", "#,##0.00")).toBe("1,234.50");
        expect(formatCellValue(-1234.5, "#,##0")).toBe("-1,235");
    });
    test("桁区切りなし・小数", () => {
        expect(formatCellValue("1234.567", "0.00")).toBe("1234.57");
        expect(formatCellValue("1234", "0")).toBe("1234");
    });
    test("百分率は100倍して%", () => {
        expect(formatCellValue("0.256", "0%")).toBe("26%");
        expect(formatCellValue("0.256", "0.0%")).toBe("25.6%");
    });
    test("入力済みの桁区切りは読める", () => { expect(formatCellValue("1,234", "#,##0.0")).toBe("1,234.0"); });
    test("数でない値・空・知らない書式は、そのまま", () => {
        expect(formatCellValue("abc", "#,##0")).toBe("abc");
        expect(formatCellValue("", "#,##0")).toBe("");
        expect(formatCellValue(null, "0.00")).toBe("");
        expect(formatCellValue("1234", "yyyy-mm-dd")).toBe("1234");
        expect(formatCellValue("1234", "")).toBe("1234");
    });
    test("toString()で埋め込んでも動く（外部に依存しない）", () => {
        const f = new Function("return " + formatCellValue.toString())();
        expect(f("1234.5", "#,##0.00")).toBe("1,234.50");
        const p = new Function("return " + parseColumnDefs.toString())();
        expect(p("A:20::右:0.00")[0].align).toBe("right");
    });
});
