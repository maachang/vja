// src/bun/report-handlers.ts
// vja.report.pdf（帳票定義＋データ → PDF）のRPCハンドラ。デザイナー本体（index.ts）と実行中プロジェクト
// （project-runner.ts）で処理が変わらないため共通に置く（os-handlers.ts と同じ考え方）。
//
// 【AIメモ】
// - 帳票定義は、project-runnerが保持するプロジェクトデータ（reports）から名前で引く。取得関数を受け取る形にして、
//   project-runnerとの循環importを避ける。
// - デザイナーのプレビューは、編集中の定義そのもの(def)を渡して描く（reportsはBun側へ未反映のことがある）。
// - バイナリはRPCで運ばず、ファイルへ書いてパスだけを返す。保存先を省略すると一時ファイルへ書く。
//   開く・印刷はvja.os.open（既存）で人が行う。
import { tmpdir } from "os";
import { join, dirname } from "path";
import { mkdirSync, writeFileSync } from "fs";
import { renderReportPdf, type RenderOptions } from "./report-pdf";

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "report";

export const makeReportPdfHandler = (getReports: () => any[], opt: RenderOptions = {}) =>
    async ({ name, head, rows, savePath, def: givenDef }: { name: string; head?: Record<string, any>; rows?: Record<string, any>[]; savePath?: string; def?: any }) => {
        try {
            const reports = getReports() || [];
            // defが渡された時は、それを使う（デザイナーの「PDFを作って開く」。編集中の定義はBun側の
            // プロジェクトデータにまだ無いため）。vja.report.pdfの呼び出しはdefを渡さない（名前で引く）
            const def = givenDef ?? reports.find((r: any) => r?.name === name);
            if (!def) {
                const names = reports.map((r: any) => r?.name).filter(Boolean);
                return { ok: false, error: `帳票「${name}」が見つかりません（登録済み: ${names.join(", ") || "なし"}）` };
            }
            if (rows !== undefined && !Array.isArray(rows)) return { ok: false, error: "rowsは配列で指定してください" };
            const bytes = await renderReportPdf(def, head || {}, rows || [], opt);
            const path = savePath && typeof savePath === "string"
                ? savePath
                : join(tmpdir(), `vja-report-${safeName(name)}-${Date.now()}.pdf`);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, bytes);
            return { ok: true, path };
        } catch (e: any) {
            return { ok: false, error: e.message };
        }
    };
