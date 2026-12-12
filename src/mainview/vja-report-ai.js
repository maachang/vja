/* =========================================================
   vja-report-ai.js — 帳票のAI生成（依頼文 → 帳票YAMLドラフト）（2026-12-12）
   ---------------------------------------------------------
   コンセプト: フォームと同じ。AIで下書きを作り、最終的に人が整形する（完成度は追わない）。
   流れ: 依頼文 → 帳票YAMLドラフト（このファイル。AIは「何を載せるか」だけ出す）
        → 帳票定義ReportDef（配置はコードが決める。未実装）→ 帳票デザイナーへ適用（未実装）。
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

Object.assign(window, { convertReportEngKeysToJp, generateReportYaml });
