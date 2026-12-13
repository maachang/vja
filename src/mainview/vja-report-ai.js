/* =========================================================
   vja-report-ai.js — 帳票のAI生成（依頼文 → 帳票YAMLドラフト）（2026-12-12）
   ---------------------------------------------------------
   コンセプト: フォームと同じ。AIで下書きを作り、最終的に人が整形する（完成度は追わない）。
   流れ: 依頼文 → 帳票YAMLドラフト（このファイル。AIは「何を載せるか」だけ出す）
        → 帳票定義ReportDef（配置はコードが決める。src/shared/report-ai-layout.ts）→ 帳票デザイナーへ新規追加（reportAddFromDef）。
        入口は帳票タブの「✨」ボタン（reportAiNew。2段のダイアログ）。
   設計: .claudeWork/report-ai-design.md（確定後は .claude/notes/report.md）
   【AIメモ】
   - AIの出力キーは英語にして、表示用に日本語へ変換する（日本語キーだと一部のローカルLLM＋llama-serverで
     パースエラーになった教訓。convertFormDesignEngKeysToJpと同じ方式）。
   - 帳票名は依頼文から写すため、7Bは造語に書き換えることがある（2026-12-11の測定。report.md）。人が直す前提。
   ========================================================= */

// 英語キー → 日本語キー。"name"は帳票名（行頭）と表の名前（字下げ）で別に変換する
const _REPORT_EN_TO_JP_KEYS = [
    ["description", "説明"],
    ["paper", "用紙"],
    ["header_fields", "ヘッダ項目"],
    ["footer_fields", "フッタ項目"],
    ["table", "表"],
    ["columns", "列"],
    ["tax", "税"],
    ["note", "文章"],
];

function convertReportEngKeysToJp(yamlText) {
    let result = yamlText;
    _REPORT_EN_TO_JP_KEYS.forEach(([en, jp]) => {
        result = result.replace(new RegExp("^([ \\t]*(?:- )?)" + en + "[ \\t]*:", "gm"), "$1" + jp + ":");
    });
    result = result.replace(/^name[ \t]*:/gm, "帳票名:");
    result = result.replace(/^([ \t]+)name[ \t]*:/gm, "$1名前:");
    // 税の値だけ日本語へ（yes/no）
    result = result.replace(/^([ \t]*税:[ \t]*)yes\b/gm, "$1あり").replace(/^([ \t]*税:[ \t]*)no\b/gm, "$1なし");
    return result;
}

// 帳票YAMLドラフトを生成する（DOM非依存。自動テスト用のtestReportYamlGenerateも使う）。
// 戻り値: { yaml（日本語キー）, raw（AIの出力そのまま。英語キー）}（失敗時はnull）
async function generateReportYaml(inputText) {
    const sysPrompt = _PROMPT_DEF.REPORT_TEXT_TO_YAML_SYS_PROMPT();
    const userPrompt = _PROMPT_DEF.REPORT_TEXT_TO_YAML_USER_PROMPT(inputText);
    let result = null;
    await runAiGenerate({
        systemPrompt: sysPrompt,
        userPrompt: userPrompt,
        loadingMsg: "帳票YAMLドラフト作成中…",
        onSuccess: async (cleanYaml) => {
            const raw = cleanYaml.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
            result = { yaml: convertReportEngKeysToJp(raw), raw };
        },
        onCancel: async () => { },
        onError: async () => { },
    });
    return result;
}

// ── 「AIで帳票を作成」ダイアログ（2段: ①依頼文 → ②下書きの確認・帳票名の入力 → 作成）──
// 帳票名は英数字等に限られ（vja.report.pdf(名前)で呼ぶ）、AIの日本語の帳票名はそのまま使えない。連番も目的を表さないので、
// 初期値は定番の帳票だけ（suggestReportName）にして、人が入力する。新規のみ（既存の帳票への上書きはしない）。
let _raiReq = ""; // ①で入力した依頼文（生成に失敗した時や「戻る」で、書き直さずに済むよう保持する）

async function reportAiNew() {
    commitCurrentInput();
    if (!(await ensureAiEnabled(reportAiNew))) return; // 無効ならAI設定を重ねて開く（反映後にここへ戻る）
    _raiOpenReq();
}

function _raiOpenReq() {
    showModal(
        mhdrHTML("✨ AIで帳票を作成") +
        render("rai-tpl-req", { req: _raiReq }) +
        mfootHTML([
            { label: "下書きを作る", cls: "pri", action: "reportAiGenerate()" },
            { label: "キャンセル", action: "closeModal()" },
        ])
    );
    setTimeout(() => $("rai-req")?.focus(), 0);
}

async function reportAiGenerate() {
    const el = $("rai-req");
    const req = (el?.value || "").trim();
    if (!req) { showToast("作りたい帳票の内容を入力してください"); el?.focus(); return; }
    _raiReq = req;
    const r = await generateReportYaml(req);
    if (!r) { _raiOpenReq(); return; } // 失敗・キャンセル（トーストはrunAiGenerateが出す）。依頼文を残して戻る
    _raiOpenEdit(r.yaml);
}

function _raiOpenEdit(yaml) {
    const draft = window.REPORT_DRAFT.parseReportDraft(yaml);
    showModal(
        mhdrHTML("✨ AIで帳票を作成（下書きの確認）") +
        render("rai-tpl-edit", { name: window.REPORT_DRAFT.suggestReportName(draft.name), aiName: draft.name || "（なし）", yaml }) +
        mfootHTML([
            { label: "作成", cls: "pri", action: "reportAiApply()" },
            { label: "戻る", action: "reportAiBack()" },
            { label: "キャンセル", action: "closeModal()" },
        ])
    );
    setTimeout(() => $("rai-name")?.focus(), 0);
}

// 下書きの確認から依頼文へ戻る（_始まりの関数はonmousedownから呼べないため、公開用に包む）
function reportAiBack() { _raiOpenReq(); }

function reportAiApply() {
    const name = ($("rai-name")?.value || "").trim();
    const err = reportNameError(name);
    if (err) { showToast(err, 5000); return; }
    const draft = window.REPORT_DRAFT.parseReportDraft($("rai-yaml")?.value || "");
    if (!draft.header.length && !draft.footer.length && !draft.table && !draft.note) {
        showToast("載せる項目がありません。下書きを確認してください", 5000);
        return;
    }
    const def = window.REPORT_DRAFT.layoutReportDraft(draft, name);
    closeModal();
    reportAddFromDef(def);
    showToast("✨ 帳票「" + name + "」を作成しました（配置は目安です。必要に応じて整えてください）", 6000);
}

Object.assign(window, { convertReportEngKeysToJp, generateReportYaml, reportAiNew, reportAiGenerate, reportAiBack, reportAiApply });
