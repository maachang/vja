import { describe, expect, test } from "bun:test";
import { resolveApiOptEnabled, setApiOptMode, splitApiOptState } from "./api-auto";

const when = { form: /遷移/i, session: /セッション/i, aws_s3: /S3/i, event: /キー/i };
const keys = ["form", "session", "aws_s3", "event"];
const r = (o: any) => [...resolveApiOptEnabled({ when, keys, hint: "", state: undefined, ...o })].sort();

describe("resolveApiOptEnabled", () => {
    test("自動: 語が当たったカテゴリだけON", () => {
        expect(r({ hint: "画面遷移してセッションを消す" })).toEqual(["form", "session"]);
        expect(r({ hint: "値を表示する" })).toEqual([]);
    });
    test("人のON/OFFは語より優先する", () => {
        expect(r({ state: ["session", "-form"], hint: "画面遷移する" })).toEqual(["session"]);
    });
    test("ロック対象は常にON（OFFを選んでいても）", () => {
        expect(r({ state: ["-event"], locked: (k: string) => k === "event" })).toEqual(["event"]);
    });
    test("使えないカテゴリは、自動ではONにならない（人がONにしたものは残る）", () => {
        const available = (k: string) => k !== "aws_s3";
        expect(r({ hint: "S3へ送る", available })).toEqual([]);
        expect(r({ hint: "", state: ["aws_s3"], available })).toEqual(["aws_s3"]);
    });
    test("hintが無い（undefined）時は、自動をONとして扱う。OFFだけ無効", () => {
        expect(r({ hint: undefined, state: ["-form"] })).toEqual(["aws_s3", "event", "session"]);
    });
    test("語の表に無いカテゴリは、自動ではONにならない", () => {
        expect(resolveApiOptEnabled({ when: {}, keys: ["x"], hint: "x", state: undefined }).size).toBe(0);
    });
});

describe("状態の配列", () => {
    test("setApiOptMode: 自動=どちらも消す、ON=キー、OFF=-キー", () => {
        expect(setApiOptMode(["form", "-session"], "form", "OFF")).toEqual(["-session", "-form"]);
        expect(setApiOptMode(["form", "-session"], "session", "自動")).toEqual(["form"]);
        expect(setApiOptMode(undefined, "form", "ON")).toEqual(["form"]);
    });
    test("splitApiOptState", () => {
        const s = splitApiOptState(["a", "-b"]);
        expect([...s.on]).toEqual(["a"]);
        expect([...s.off]).toEqual(["b"]);
    });
});
