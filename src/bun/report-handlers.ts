// src/bun/report-handlers.ts
// vja.report.pdf（帳票定義＋データ → PDF）のRPCハンドラ。デザイナー本体（index.ts）と実行中プロジェクト
// （project-runner.ts）で処理が変わらないため共通に置く（os-handlers.ts と同じ考え方）。
//
// 【AIメモ】
// - 帳票定義は、project-runnerが保持するプロジェクトデータ（reports）から名前で引く。取得関数を受け取る形にして、
//   project-runnerとの循環importを避ける。
// - 入力関数(vja.report.begin)は、makeReportSchemaHandlerの名前一覧で、入力の時点の誤りを検査する。
// - デザイナーのプレビューは、編集中の定義そのもの(def)を渡して描く（reportsはBun側へ未反映のことがある）。
// - バイナリはRPCで運ばず、ファイルへ書いてパスだけを返す。保存先を省略すると一時ファイルへ書く。
//   開く・印刷はvja.os.open（既存）で人が行う。
import { tmpdir } from "os";
import { join, dirname } from "path";
import { mkdirSync, writeFileSync } from "fs";
import { renderReportPdf, type RenderOptions } from "./report-pdf";
import { normalizeReportDef, buildReportSchema } from "../shared/report-model";

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "report";

// 一時ファイル名に付ける番号。時刻（ミリ秒）だけだと、同時に作ったPDFの名前が重なり、上書きされて消える（2027-01-01）
let tempSeq = 0;

type Reports = () => any[];
const findDef = (reports: any[], name: string): { def?: any; error?: string } => {
    const def = reports.find((r: any) => r?.name === name);
    if (def) return { def };
    const names = reports.map((r: any) => r?.name).filter(Boolean);
    return { error: `帳票「${name}」が見つかりません（登録済み: ${names.join(", ") || "なし"}）` };
};

// getImages: 画像管理の画像（画像部品が名前で引く）。imagesが渡された時（デザイナーのプレビュー。編集中の画像を使う）はそちらを使う
export const makeReportPdfHandler = (getReports: Reports, opt: RenderOptions = {}, getImages: () => any[] = () => []) =>
    async ({ name, head, tables, savePath, def: givenDef, images }: { name: string; head?: Record<string, any>; tables?: Record<string, any[]>; savePath?: string; def?: any; images?: any[] }) => {
        try {
            // defが渡された時は、それを使う（デザイナーの「PDFを作って開く」。編集中の定義はBun側の
            // プロジェクトデータにまだ無いため）。vja.report.pdfの呼び出しはdefを渡さない（名前で引く）
            let def = givenDef;
            if (!def) {
                const f = findDef(getReports() || [], name);
                if (f.error) return { ok: false, error: f.error };
                def = f.def;
            }
            if (tables !== undefined && (tables === null || typeof tables !== "object" || Array.isArray(tables))) {
                return { ok: false, error: "tablesは {表名: [行…]} のオブジェクトで指定してください" };
            }
            // 名前・行数の誤りは、renderReportPdfが描く前にまとめて検査してエラーにする
            const bytes = await renderReportPdf(def, head || {}, tables || {}, { ...opt, images: Array.isArray(images) ? images : getImages() });
            const path = savePath && typeof savePath === "string"
                ? savePath
                : join(tmpdir(), `vja-report-${safeName(name)}-${Date.now()}-${++tempSeq}.pdf`);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, bytes);
            return { ok: true, path };
        } catch (e: any) {
            return { ok: false, error: e.message };
        }
    };

// vja.report.begin が使う、帳票の名前一覧（差し込みの名称・表の名前・列名・行数。一覧ページの表は-1）
export const makeReportSchemaHandler = (getReports: Reports) =>
    async ({ name }: { name: string }) => {
        try {
            const f = findDef(getReports() || [], name);
            if (f.error) return { ok: false, error: f.error };
            return { ok: true, schema: buildReportSchema(normalizeReportDef(f.def)) };
        } catch (e: any) {
            return { ok: false, error: e.message };
        }
    };
