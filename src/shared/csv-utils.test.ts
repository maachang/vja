import { describe, expect, test } from "bun:test";
import { parseTsv } from "./csv-utils";

describe("parseTsv", () => {
    test("Excelの単純なコピー（末尾改行あり）", () => {
        expect(parseTsv("ID\t名前\n1\tA\n2\tB\n")).toEqual([["ID", "名前"], ["1", "A"], ["2", "B"]]);
    });
    test("CRLFと空セル", () => {
        expect(parseTsv("a\t\tc\r\n1\t2\t3")).toEqual([["a", "", "c"], ["1", "2", "3"]]);
    });
    test("引用符つきセル（セル内の改行・タブ・二重引用符）", () => {
        expect(parseTsv('"a\nb"\t"x\ty"\t"he said ""hi"""\n1\t2\t3'))
            .toEqual([["a\nb", "x\ty", 'he said "hi"'], ["1", "2", "3"]]);
    });
    test("セル途中の\"はそのまま", () => {
        expect(parseTsv('5"\tb')).toEqual([['5"', "b"]]);
    });
    test("空文字は0行", () => {
        expect(parseTsv("")).toEqual([]);
    });
});
