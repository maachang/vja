// イベントJS生成（YAML→JS）の失敗パターン集計E2E（Claude専用）
//
// 【目的】業務寄りの依頼（DB検索/登録/更新/削除、入力チェック、複数ウィジェット連携、条件分岐、繰り返し、
//   確認ダイアログ、画面遷移）を実LLMでYAML→JS生成し、「どの種類の失敗がどれだけ出るか」を数える。
//   測るだけで、製品コードは変えない。改善（機械検証・後処理の追加）の優先順位を決める材料にする。
//   YAMLは固定（ドラフト生成の揺らぎを混ぜない）。判定は次の3段:
//     1) 生成成否(GENFAIL)  2) 本番の検証validateGeneratedJs（種別: syntax/unknownApi/forbidden/missingAwait/unknownWidget/eventType）
//     3) 記録型モックの実行エラー(mockError)と、依頼の意図（宛先・値・API）との一致(intent)
// 【使い方】
//   1. `bun run mcp`（VJA_TEST_MODE=1でvjaが起動し、4570でテストサーバーが立つ）
//   2. bun run mcp/js-gen-e2e.ts [--runs N] [--only <idの一部,...>] [--out <結果JSONのパス>] [--preset <共通AIプリセット名の一部>] [--from-text]
//      --from-text: YAML固定ではなく、日本語の依頼文(TEXTS)→YAMLドラフト生成→JS生成の全経路を通す（結果はtext-to-js-result.json。各結果にtext/draftYamlを残す）
//   接続先は mcp/fixtures/test-llm.local.json。結果は既定で.claudeWork/js-gen-result.json
// 【AIメモ】題材はprompt-integrity-test.vjaproj.jsonのテーブルtest_items(id,name,category)。ウィジェットはスクリプト内で組み立てる。
//   モックのdb.queryは固定のダミー値([{}])を返すため、DBの結果に依存する分岐の判定は「呼び出しの有無・SQLの形」に限る。
//   testApplyProjectDataはaiConfigも置き換えるので、適用の後にtestSetAiConfigを呼ぶ。起動中のvjaはprompts/*.mdを起動時のコピーで使う。
//   生成時の自動リトライを通った最終コードを検証するため、「検証NG」＝リトライしても直らなかったもの。
import { readFileSync, writeFileSync, existsSync, statSync } from "fs";
import { join } from "path";

const ROOT = join(import.meta.dir, "..");
const PORT = process.env.VJA_TEST_PORT || "4570";
const argv = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = argv.indexOf("--" + k); return i >= 0 ? argv[i + 1] : d; };
const RUNS = Math.max(1, parseInt(opt("runs", "5"), 10) || 5);
// 実験用: YAMLの既定の「エラー終了: ログにエラーを出力」の行を消して生成する（この行が生成の忠実さに影響するかの比較用）
const DROP_ERR_LINE = argv.includes("--drop-default-error-line");
const ONLY = opt("only", "").split(",").filter(Boolean);
// --from-text: YAMLを固定せず、TEXTS（人が書きそうな日本語の依頼文）から「YAMLドラフト生成→JS生成」を通して判定する
const FROM_TEXT = argv.includes("--from-text");
const OUT = opt("out", join(ROOT, FROM_TEXT ? ".claudeWork/text-to-js-result.json" : ".claudeWork/js-gen-result.json"));
// アプリのログ（`bun run mcp > <このファイル>`で起動した場合）から、生成時の自動リトライの有無・初回の検出内容を読む
const APPLOG = opt("applog", join(ROOT, ".claudeWork/mcp-run.log"));
const base = JSON.parse(readFileSync(join(ROOT, "mcp/fixtures/prompt-integrity-test.vjaproj.json"), "utf-8"));
const LLM = JSON.parse(readFileSync(join(ROOT, "mcp/fixtures/test-llm.local.json"), "utf-8"));
// --preset <共通AIプリセット名の一部>: アプリの共通プリセット(~/.vja-designer/ai-global-presets.json)で接続先を上書きする
// （APIキーありならOpenAI公式APIとして扱い、temperatureは送らない。キーは表示しない）
let API_KEY = "";
const PRESET = opt("preset", "");
if (PRESET) {
    const pf = join(process.env.HOME || "", ".vja-designer/ai-global-presets.json");
    const list: any[] = existsSync(pf) ? (JSON.parse(readFileSync(pf, "utf-8")).presets || []) : [];
    const hit = list.filter((p) => (p.name || "").includes(PRESET));
    if (hit.length !== 1) { console.error("共通プリセットが一意に決まらない: " + PRESET); process.exit(2); }
    const c = hit[0].config || {};
    if (c.apiKey) { API_KEY = c.apiKey; LLM.endpoint = "https://api.openai.com"; LLM.model = c.model || "gpt-4o-mini"; LLM.temperature = undefined; }
    else { LLM.endpoint = c.endpoint; LLM.model = c.model || ""; LLM.temperature = c.temperature; }
    console.log("接続: プリセット「" + hit[0].name + "」 model=" + LLM.model + (API_KEY ? " (APIキーあり)" : ""));
}
const call = async (m: string, p: any = {}) => {
    const r = await fetch("http://localhost:" + PORT + "/" + m, { method: "POST", body: JSON.stringify(p) });
    return await r.json() as any;
};

// widget-event-e2e.tsと同じ生成経路（エディタを開いてから本物のボタン操作フローで生成し、jsCodeを取り出す）
const generateViaEditor = async (wid: number, evName: string, marker: string) => {
    await call("testOpenYamlEditor", { wid, evName });
    const f = await call("testYamlAiGenerateFull", { wid, evName });
    if (!f.ok) return { ok: false, error: f.error };
    if (!(f.prompt?.userPrompt || "").includes(marker)) return { ok: false, error: "プロンプトにYAML本文が入っていない: " + marker };
    for (let i = 0; i < 40; i++) {
        const ws = (await call("testGetWidgets")).widgets || [];
        const code = ws.find((w: any) => w.id === wid)?.jsCode?.[evName];
        if (code) return { ok: true, code };
        await new Promise((r) => setTimeout(r, 250));
    }
    return { ok: false, error: "生成コードが保存されなかった（タイムアウト）" };
};

// アプリログのサイズ（この位置以降が、その生成で出た行）
const logSize = () => { try { return statSync(APPLOG).size; } catch { return -1; } };
// 位置fromより後の`[AI検証]`行から、リトライの有無・初回の検出内容・解消したかを読む（ログが読めなければnull）
const readRetryInfo = (from: number) => {
    if (from < 0) return null;
    try {
        const buf = readFileSync(APPLOG);
        const lines = buf.subarray(from).toString("utf-8").split("\n").filter((l) => l.includes("[AI検証]"));
        const start = lines.find((l) => l.includes("自動修正リトライを実行します"));
        if (!start) return { retried: false, firstIssues: "", resolved: null as boolean | null };
        const issues = start.split("検出内容: ")[1] || "";
        const resolved = lines.some((l) => l.includes("リトライで解消しました")) ? true : lines.some((l) => l.includes("未解消")) ? false : null;
        return { retried: true, firstIssues: issues, resolved };
    } catch { return null; }
};

// アプリイベント版の生成（エディタを開いてから本物のボタン操作フローで生成し、データモデルのJSを取り出す）
const generateAppEvent = async (evName: string, marker: string) => {
    const o = await call("testOpenAppEvents", { evName });
    if (!o.ok) return { ok: false, error: o.error };
    const f = await call("testYamlAiGenerateFull", { wid: "appev", evName });
    if (!f.ok) return { ok: false, error: f.error };
    if (!(f.prompt?.userPrompt || "").includes(marker)) return { ok: false, error: "プロンプトにYAML本文が入っていない: " + marker };
    for (let i = 0; i < 40; i++) {
        const r = await call("testGetAppEvent", { evName });
        if (r.js) return { ok: true, code: r.js };
        await new Promise((r2) => setTimeout(r2, 250));
    }
    return { ok: false, error: "生成コードが保存されなかった（タイムアウト）" };
};

// フォームイベント版の生成（エディタを開いてから本物のボタン操作フローで生成し、データモデルのJSを取り出す）
const generateFormEvent = async (evName: string, marker: string) => {
    const o = await call("testOpenFormYaml", { evName });
    if (!o.ok) return { ok: false, error: o.error };
    const f = await call("testYamlAiGenerateFull", { wid: "form", evName });
    if (!f.ok) return { ok: false, error: f.error };
    if (!(f.prompt?.userPrompt || "").includes(marker)) return { ok: false, error: "プロンプトにYAML本文が入っていない: " + marker };
    for (let i = 0; i < 40; i++) {
        const r = await call("testGetFormEvent", { evName });
        if (r.js) return { ok: true, code: r.js };
        await new Promise((r2) => setTimeout(r2, 250));
    }
    return { ok: false, error: "生成コードが保存されなかった（タイムアウト）" };
};

// ── 題材のウィジェット（名前→id、タグ） ──
const WIDGETS: [string, string][] = [
    ["testResultGrid", "datagrid"], ["testSearchButton", "button"], ["testSearchInput", "inputtype"], ["testSearchSelect", "selectBox"],
    ["edtName", "inputtype"], ["edtCategory", "inputtype"], ["chkAll", "checkbox"], ["msgLabel", "label"],
    ["btnSave", "button"], ["btnDelete", "button"], ["btnBack", "button"],
    ["sldQty", "slider"], ["dtpFrom", "datepicker"], ["pbDone", "progressbar"], ["lstItems", "listbox"],
];
const mkWidgets = () => WIDGETS.map(([name, tag], i) => ({
    id: i + 1, name, tag, x: 10, y: 10 + i * 28, w: 120, h: 24, z: i + 2, props: (tag === "datagrid" ? { columns: "id:10\nname:40\ncategory:40" } : {}) as any, events: {}, jsCode: {}, docCode: {},
}));

type Call = [string, ...any[]];
const flat = (x: any) => JSON.stringify(x);
const toW = (c: Call[], name: string, apis = ["widget.set", "widget.setValue", "widget.setItems", "widget.setTableData"]) =>
    c.filter((x) => apis.includes(x[0]) && x[1] === name);

const yamlOf = (desc: string, check: string, actions: string[], ok = "なし", ng = "ログにエラーを出力") =>
    `説明: ${desc}\n入力チェック: ${check}\nアクション:\n${actions.map((a) => "  - " + a).join("\n")}\n正常終了: ${ok}\nエラー終了: ${ng}`;

interface Scenario {
    id: string; widget: string; evName: string; yaml: string; marker: string;
    tables: boolean;                                   // 利用テーブル(test_items)を指定するか
    form?: boolean;                                    // フォームイベント(widget="form"。Load/KeyDown等)
    app?: boolean;                                     // アプリイベント(widget="appev"、Bun側で実行)
    apis?: string[];                                   // 有効にする任意APIカテゴリ（form/session/io/file等。既定は全て無効）
    mock?: Record<string, any>;                        // モックの上書き値（ウィジェット名→値。既定のモックは入力欄が空のため、値が入った状態を試す依頼で使う）
    intent: (code: string, calls: Call[]) => string;   // 空文字ならOK。NGなら理由
}
const S = (s: Scenario) => s;
const hasDb = (code: string, re: RegExp) => /vja\.db\.(query|execute)\s*\(/.test(code) && re.test(code);

const SCENARIOS: Scenario[] = [
    S({ id: "D1-全件検索", widget: "testSearchButton", evName: "Click", tables: true, marker: "全件",
        yaml: yamlOf("テーブルの全件を検索して一覧に表示する", "なし", ["test_itemsの全件を取得する", "取得結果をtestResultGridに表示する"]),
        intent: (code, c) => !hasDb(code, /SELECT[\s\S]*FROM\s+test_items/i) ? "SELECTが無い" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "D2-条件検索", widget: "testSearchButton", evName: "Click", tables: true, marker: "testSearchInput",
        yaml: yamlOf("入力した名前で検索する", "なし", ["testSearchInputの値を取得する", "test_itemsのnameが入力値を含むレコードを検索する", "検索結果をtestResultGridに表示する"]),
        intent: (code, c) => !hasDb(code, /LIKE/i) ? "LIKE検索が無い" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "D3-登録", widget: "btnSave", evName: "Click", tables: true, marker: "edtName",
        yaml: yamlOf("入力内容をテーブルへ登録する", "なし", ["edtNameとedtCategoryの値を取得する", "test_itemsへname,categoryを登録する", "「登録しました」とトースト表示する"]),
        intent: (code) => !hasDb(code, /INSERT\s+INTO\s+test_items/i) ? "INSERTが無い" : /登録しました/.test(code) ? "" : "トースト文言が無い" }),
    S({ id: "D4-更新", widget: "btnSave", evName: "Click", tables: true, marker: "edtCategory",
        yaml: yamlOf("名前が一致する行の分類を更新する", "なし", ["edtNameの値を取得する", "test_itemsのcategoryをedtCategoryの値に更新する(nameがedtNameの値と一致する行)", "更新後に「更新しました」とトースト表示する"]),
        intent: (code) => !hasDb(code, /UPDATE\s+test_items/i) ? "UPDATEが無い" : /WHERE/i.test(code) ? "" : "WHEREが無い" }),
    S({ id: "D5-削除確認", widget: "btnDelete", evName: "Click", tables: true, marker: "削除",
        yaml: yamlOf("確認してから名前が一致する行を削除する", "なし", ["「削除しますか?」と確認ダイアログを出す", "キャンセルなら何もしない", "OKならnameがedtNameの値と一致するレコードをtest_itemsから削除する"]),
        intent: (code) => !/vja\.app\.showConfirm/.test(code) ? "showConfirmが無い" : hasDb(code, /DELETE\s+FROM\s+test_items/i) ? "" : "DELETEが無い" }),
    S({ id: "D6-件数表示", widget: "testSearchButton", evName: "Click", tables: true, marker: "件数",
        yaml: yamlOf("テーブルの件数をラベルに表示する", "なし", ["test_itemsの件数を取得する", "msgLabelに「N件」の形式で表示する"]),
        intent: (code, c) => !hasDb(code, /COUNT/i) ? "COUNTが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ渡していない" }),
    S({ id: "C1-空入力チェック", widget: "btnSave", evName: "Click", tables: false, marker: "edtName",
        yaml: yamlOf("名前が空なら警告する", "edtNameが空でないこと", ["edtNameの値を取得する", "空の場合: 「名前を入力してください」とダイアログを表示して終了する", "それ以外の場合: msgLabelに「OK」と表示する"]),
        intent: (code, c) => !/名前を入力してください/.test(code) ? "警告文言が無い" : toW(c, "msgLabel").length || /msgLabel/.test(code) ? "" : "msgLabelが無い" }),
    S({ id: "C2-数値チェック", widget: "btnSave", evName: "Click", tables: false, marker: "数値",
        yaml: yamlOf("入力が数値か判定する", "なし", ["edtNameの値を取得する", "数値でない場合: msgLabelに「数値ではありません」と表示する", "それ以外の場合: msgLabelに「数値です」と表示する"]),
        intent: (code) => /数値ではありません/.test(code) && /数値です/.test(code) && /msgLabel/.test(code) ? "" : "分岐の文言またはmsgLabelが無い" }),
    S({ id: "W1-コピー", widget: "btnSave", evName: "Click", tables: false, marker: "edtCategory",
        yaml: yamlOf("名前の入力値を分類欄へコピーする", "なし", ["edtNameの値を取得する", "その値をedtCategoryに設定する"]),
        intent: (_c, c) => toW(c, "edtCategory").length ? "" : "edtCategoryへ設定していない" }),
    S({ id: "W2-連結", widget: "btnSave", evName: "Click", tables: false, marker: "連結",
        yaml: yamlOf("名前と分類を連結して表示する", "なし", ["edtNameとedtCategoryの値を取得する", "「名前(分類)」の形式で連結する", "msgLabelに表示する"]),
        intent: (_c, c) => toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "W3-表示切替", widget: "chkAll", evName: "CheckedChanged", tables: false, marker: "testResultGrid",
        yaml: yamlOf("チェックに応じて一覧の表示を切り替える", "なし", ["チェックされた場合: testResultGridを表示する", "それ以外の場合: testResultGridを非表示にする"]),
        intent: (code, c) => c.some((x) => /^widget\.(setVisible|show|hide)$/.test(x[0]) && x[1] === "testResultGrid") ? (/\bif\b|\?/.test(code) ? "" : "分岐が無い") : "表示切替を呼んでいない" }),
    S({ id: "W4-クリア", widget: "btnBack", evName: "Click", tables: false, marker: "クリア", mock: { edtName: "dummy", edtCategory: "dummy" },
        yaml: yamlOf("入力欄をクリアする", "なし", ["edtNameとedtCategoryを空にする", "msgLabelを空にする"]),
        intent: (_c, c) => ["edtName", "edtCategory", "msgLabel"].every((n) => toW(c, n).length) ? "" : "クリア対象の一部へ設定していない" }),
    S({ id: "W5-選択肢", widget: "testSearchButton", evName: "Click", tables: true, marker: "testSearchSelect",
        yaml: yamlOf("テーブルの分類の一覧を選択ボックスへ設定する", "なし", ["test_itemsのcategoryの重複を除いた一覧を取得する", "testSearchSelectの選択肢に設定する"]),
        intent: (code, c) => !hasDb(code, /DISTINCT|GROUP\s+BY/i) ? "重複除去が無い" : toW(c, "testSearchSelect").length ? "" : "testSearchSelectへ設定していない" }),
    S({ id: "L1-繰り返し集計", widget: "testSearchButton", evName: "Click", tables: false, marker: "繰り返し",
        yaml: yamlOf("一覧の行数を数えてラベルに表示する", "なし", ["testResultGridの全行を取得する", "全行に対して繰り返し: 行数をカウントする", "msgLabelに件数を表示する"]),
        intent: (code, c) => !/\b(for|forEach|while|\.length)\b/.test(code) ? "繰り返し/lengthが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ渡していない" }),
    S({ id: "L2-行ごと更新", widget: "btnSave", evName: "Click", tables: true, marker: "全行",
        yaml: yamlOf("一覧の全行の分類を「済」に更新する", "なし", ["testResultGridの全行を取得する", "全行に対して繰り返し: test_itemsのcategoryを「済」に更新する(idが一致する行)", "「完了」とトースト表示する"]),
        // 一覧の名前をDBの表と取り違える（SELECT … FROM testResultGrid）、依頼に無い条件（「未処理」の行だけ）を足す、の2つはUPDATEの有無だけでは見えない
        intent: (code) => !/\b(for|forEach)\b/.test(code) ? "繰り返しが無い" : !hasDb(code, /UPDATE\s+test_items/i) ? "UPDATEが無い"
            : /\bFROM\s+test_?result_?grid/i.test(code) ? "一覧の部品をDBの表として検索している" : !/widget\.get(?:Value)?\s*\(\s*["'`]testResultGrid/.test(code) ? "一覧の行を読んでいない" : /未処理/.test(code) ? "依頼に無い条件（未処理の行だけ）がある" : "" }),
    S({ id: "N1-画面遷移", apis: ["form"], widget: "btnBack", evName: "Click", tables: false, marker: "戻る",
        yaml: yamlOf("前の画面へ戻る", "なし", ["前の画面へ戻る"]),
        intent: (code) => /vja\.form\.back\s*\(/.test(code) ? "" : "form.backが無い" }),
    // 実ランタイムにグリッドの「選択行」を取るAPIは無く、行を特定できるのはRowClick中のvja.event.get()だけ。
    // ボタンのClickに置くと依頼が成立しないため、RowClickに置く（2026-10-27）
    S({ id: "N2-画面遷移パラメータ", apis: ["form"], widget: "testResultGrid", evName: "RowClick", tables: false, marker: "MenuForm",
        yaml: yamlOf("クリックされた行のidを渡して、MenuForm画面へ遷移する", "なし", ["クリックされた行のidを取得する", "idをパラメータ「itemId」として設定する", "MenuForm画面へ遷移する"]),
        intent: (code) => !/vja\.event\.get\s*\(/.test(code) ? "vja.event.getが無い" : !/\.row\b/.test(code) ? "行(.row)を特定していない" : /vja\.form\.setParam\s*\(/.test(code) && /vja\.form\.navigate\s*\(/.test(code) ? "" : "setParam/navigateのどちらかが無い" }),
    S({ id: "M1-確認ダイアログ", widget: "btnSave", evName: "Click", tables: false, marker: "確認",
        yaml: yamlOf("確認してからメッセージを表示する", "なし", ["「実行しますか?」と確認ダイアログを出す", "OKなら msgLabelに「実行しました」と表示する"]),
        intent: (code, c) => !/await\s+vja\.app\.showConfirm/.test(code) ? "awaitつきのshowConfirmが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "M2-セッション保存", apis: ["session"], widget: "testSearchButton", evName: "Click", tables: false, marker: "lastKeyword",
        yaml: yamlOf("検索語を覚えておく", "なし", ["testSearchInputの値を取得する", "セッションに「lastKeyword」として保存する"]),
        intent: (code) => /vja\.session\.set\s*\(\s*['"]lastKeyword['"]/.test(code) ? "" : "session.set('lastKeyword')が無い" }),
    S({ id: "M3-セッション読込", apis: ["session"], widget: "testSearchButton", evName: "Click", tables: false, marker: "lastKeyword",
        yaml: yamlOf("覚えておいた検索語を入力欄へ戻す", "なし", ["セッションから「lastKeyword」を取得する", "testSearchInputに設定する"]),
        intent: (code, c) => !/vja\.session\.get\s*\(\s*['"]lastKeyword['"]/.test(code) ? "session.get('lastKeyword')が無い" : toW(c, "testSearchInput").length ? "" : "testSearchInputへ設定していない" }),
    S({ id: "X1-CSV出力", apis: ["io","file"], widget: "btnSave", evName: "Click", tables: true, marker: "CSV",
        yaml: yamlOf("テーブルの内容をCSVで保存する", "なし", ["test_itemsの全件を取得する", "CSV形式に変換する", "ファイル保存ダイアログを出してCSVを保存する"]),
        intent: (code) => hasDb(code, /FROM\s+test_items/i) && /toCsv/.test(code) ? "" : "SELECTまたはtoCsvが無い" }),
    S({ id: "X2-日付", widget: "btnSave", evName: "Click", tables: false, marker: "今日",
        yaml: yamlOf("今日の日付をラベルに表示する", "なし", ["今日の日付を「yyyy-MM-dd」形式で取得する", "msgLabelに表示する"]),
        intent: (_c, c) => toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "X3-ローディング", widget: "testSearchButton", evName: "Click", tables: true, marker: "ローディング",
        yaml: yamlOf("ローディングを出しながら全件検索する", "なし", ["ローディング表示を開始する", "test_itemsの全件を取得してtestResultGridに表示する", "ローディング表示を終了する"]),
        intent: (code, c) => !/vja\.ui\.loading\s*\(\s*true/.test(code) || !/vja\.ui\.loading\s*\(\s*false/.test(code) ? "ui.loading(true/false)が揃っていない" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "X4-エラー処理", widget: "testSearchButton", evName: "Click", tables: true, marker: "失敗",
        yaml: yamlOf("検索に失敗したら通知する", "なし", ["test_itemsの全件を取得する", "testResultGridに表示する"], "なし", "「検索に失敗しました」とダイアログ表示する"),
        intent: (code) => /try\b/.test(code) && /catch/.test(code) && /検索に失敗しました/.test(code) ? "" : "try/catchまたは失敗文言が無い" }),

    // ── 種類・パターンを増やした依頼（2026-10-21）。イベント種別・ウィジェット種別・任意APIを広げる ──
    S({ id: "R1-行クリック", widget: "testResultGrid", evName: "RowClick", tables: false, marker: "クリックされた行",
        yaml: yamlOf("クリックした行の名前を入力欄へ入れる", "なし", ["クリックされた行の番号を取得する", "testResultGridの全行から、その行のnameを取り出してedtNameに設定する"]),
        intent: (code, c) => !/vja\.event\.get\s*\(/.test(code) ? "vja.event.getが無い" : /await\s+vja\.event\.get/.test(code) ? "event.getにawaitを付けている" : toW(c, "edtName").length ? "" : "edtNameへ設定していない" }),
    S({ id: "R2-行クリック分類", widget: "testResultGrid", evName: "RowClick", tables: false, marker: "分類",
        yaml: yamlOf("クリックした行の分類をラベルに表示する", "なし", ["クリックされた行の番号を取得する", "testResultGridの全行から、その行のcategoryを取り出す", "msgLabelに「分類: 〇〇」の形式で表示する"]),
        intent: (code, c) => !/vja\.event\.get\s*\(/.test(code) ? "vja.event.getが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "R3-ヘッダークリック", widget: "testResultGrid", evName: "HeaderClick", tables: false, marker: "列名",
        yaml: yamlOf("クリックした列名をラベルに表示する", "なし", ["クリックされた列名を取得する", "msgLabelに表示する"]),
        intent: (code, c) => !/vja\.event\.get\s*\(/.test(code) ? "vja.event.getが無い" : /\.column\b/.test(code) ? (toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない") : ".columnを使っていない" }),
    // ── 実プロジェクト(table-test)の言い回しに近い依頼（2026-10-24）。日本語の呼び名・「呼び出す」・「改行キー」。他モデルで意味が崩れた型 ──
    S({ id: "RP1-セル内容ダイアログ", widget: "testResultGrid", evName: "RowClick", tables: false, marker: "セル",
        yaml: yamlOf("クリックしたセル内容をダイアログに表示する", "なし", ["クリックされたセルの内容を取得する", "取得した内容をダイアログに表示する"]),
        intent: (code) => !/vja\.event\.get\s*\(/.test(code) ? "vja.event.getが無い" : !/\.row\b/.test(code) || !/\.column\b/.test(code) ? "セル(.row/.column)を特定していない" : /showConfirm/.test(code) ? "確認ダイアログにしている" : /await\s+vja\.app\.showDialog/.test(code) ? "" : "awaitつきshowDialogが無い" }),
    S({ id: "RP2-ヘッダ列名ダイアログ", widget: "testResultGrid", evName: "HeaderClick", tables: false, marker: "ヘッダ",
        yaml: yamlOf("クリックしたヘッダ列名をダイアログ表示する", "なし", ["クリックしたヘッダ列名を取得する", "ヘッダ列名をダイアログに表示する"]),
        intent: (code) => !/\.column\b/.test(code) ? ".columnを使っていない" : /await\s+vja\.app\.showDialog/.test(code) ? "" : "awaitつきshowDialogが無い" }),
    S({ id: "RP3-イベント呼び出し", widget: "testSearchSelect", evName: "SelectedIndexChanged", tables: false, marker: "呼び出す",
        yaml: yamlOf("testSearchButton のクリックイベントを呼び出す", "なし", ["testSearchButton のクリックを呼び出す"]),
        intent: (code) => /vja\.trigger\.click\s*\(/.test(code) && /['"]testSearchButton['"]/.test(code) ? "" : "trigger.click('testSearchButton')が無い（呼ばずに処理を書いている）" }),
    S({ id: "RP4-改行キーでクリック", widget: "testSearchInput", evName: "KeyUp", tables: false, marker: "改行キー",
        yaml: yamlOf("改行キーが押された場合のみ、testSearchButton をクリック処理を実施する", "なし", ["Enter キーが押された場合: testSearchButton のクリックを呼び出す", "それ以外の場合: 何もしない"]),
        intent: (code) => !/vja\.event\.(isEnter|getKey)\s*\(/.test(code) ? "isEnter/getKeyが無い" : !/vja\.trigger\.click\s*\(\s*['"]testSearchButton['"]/.test(code) ? "trigger.click('testSearchButton')が無い" : /showDialog|notify\.toast/.test(code) ? "「何も表示しない」のに表示している" : "" }),
    S({ id: "K1-Enterで検索", widget: "edtName", evName: "KeyDown", tables: false, marker: "Enter",
        yaml: yamlOf("Enterキーが押されたら検索ボタンをクリックする", "なし", ["Enterキーが押された場合: testSearchButtonをクリックする"]),
        intent: (code) => !/vja\.event\.(isEnter|getKey)\s*\(/.test(code) ? "isEnter/getKeyが無い" : /vja\.trigger\.click\s*\(\s*['"]testSearchButton['"]/.test(code) ? "" : "trigger.click('testSearchButton')が無い" }),
    S({ id: "K2-Escでクリア", widget: "edtName", evName: "KeyDown", tables: false, marker: "Escape",
        yaml: yamlOf("Escapeキーで入力欄を空にする", "なし", ["Escapeキーが押された場合: edtNameを空にする"]),
        intent: (code, c) => !/vja\.event\.(isEscape|getKey)\s*\(/.test(code) ? "isEscape/getKeyが無い" : toW(c, "edtName").length || /edtName/.test(code) ? "" : "edtNameを空にしていない" }),
    S({ id: "T1-文字数表示", widget: "edtName", evName: "TextChanged", tables: false, marker: "文字数",
        yaml: yamlOf("入力された文字数をラベルに表示する", "なし", ["edtNameの値を取得する", "文字数を数える", "msgLabelに「N文字」の形式で表示する"]),
        intent: (code, c) => !/\.length\b/.test(code) ? ".lengthが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "T2-有効無効", widget: "edtName", evName: "TextChanged", tables: false, marker: "btnSave",
        yaml: yamlOf("名前が入力されている時だけ保存ボタンを押せるようにする", "なし", ["edtNameの値を取得する", "空でない場合: btnSaveを有効にする", "それ以外の場合: btnSaveを無効にする"]),
        intent: (code, c) => c.some((x) => /^widget\.(enable|disable|set|setValue)$/.test(x[0]) && x[1] === "btnSave") ? (/\bif\b|\?/.test(code) ? "" : "分岐が無い") : "btnSaveの有効/無効を切り替えていない" }),
    S({ id: "S1-選択値コピー", widget: "testSearchSelect", evName: "SelectedIndexChanged", tables: false, marker: "選択",
        yaml: yamlOf("選択された値を検索入力欄へ入れる", "なし", ["testSearchSelectの選択値を取得する", "testSearchInputに設定する"]),
        intent: (_c, c) => toW(c, "testSearchInput").length ? "" : "testSearchInputへ設定していない" }),
    S({ id: "S2-分類で絞込", widget: "testSearchSelect", evName: "SelectedIndexChanged", tables: true, marker: "絞り込",
        yaml: yamlOf("選択された分類で一覧を絞り込む", "なし", ["testSearchSelectの選択値を取得する", "test_itemsのcategoryが選択値と一致するレコードを検索する", "検索結果をtestResultGridに表示する"]),
        intent: (code, c) => !hasDb(code, /WHERE[\s\S]*category/i) ? "category条件のSELECTが無い" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "V1-スライダ表示", widget: "sldQty", evName: "ValueChanged", tables: false, marker: "数量",
        yaml: yamlOf("スライダの値をラベルに表示する", "なし", ["sldQtyの値を取得する", "msgLabelに「数量: N」の形式で表示する"]),
        intent: (code, c) => /数量/.test(code) && toW(c, "msgLabel").length ? "" : "msgLabelへ「数量」付きで設定していない" }),
    S({ id: "V2-スライダ連動", widget: "sldQty", evName: "ValueChanged", tables: false, marker: "pbDone",
        yaml: yamlOf("スライダの値を進捗バーへ反映する", "なし", ["sldQtyの値を取得する", "pbDoneの値に設定する"]),
        intent: (_c, c) => toW(c, "pbDone").length ? "" : "pbDoneへ設定していない" }),
    S({ id: "P1-Load一覧", widget: "lstItems", evName: "Load", tables: true, marker: "lstItems",
        yaml: yamlOf("画面表示時に名前の一覧をリストボックスへ設定する", "なし", ["test_itemsのnameの一覧を取得する", "lstItemsの項目に設定する"]),
        intent: (code, c) => !hasDb(code, /SELECT[\s\S]*name/i) ? "name取得のSELECTが無い" : toW(c, "lstItems").length ? "" : "lstItemsへ設定していない" }),
    S({ id: "DT1-日付比較", widget: "dtpFrom", evName: "TextChanged", tables: false, marker: "過去",
        yaml: yamlOf("日付が過去かどうかを表示する", "なし", ["dtpFromの値を取得する", "今日の日付と比べる", "今日より前の場合: msgLabelに「過去の日付です」と表示する", "それ以外の場合: msgLabelに「OK」と表示する"]),
        apis: ["util"],
        intent: (code, c) => /過去の日付です/.test(code) && /OK/.test(code) && toW(c, "msgLabel").length ? "" : "分岐の文言またはmsgLabelが無い" }),
    S({ id: "Q1-トランザクション", widget: "btnSave", evName: "Click", tables: true, marker: "トランザクション",
        yaml: yamlOf("2件の登録を1つのトランザクションで行う", "なし", ["test_itemsへ、edtNameの値で1件、「(コピー)」を付けた名前で1件、合わせて2件を1つのトランザクションで登録する", "「登録しました」とトースト表示する"]),
        intent: (code) => /vja\.db\.transaction\s*\(/.test(code) && /INSERT/i.test(code) ? "" : "db.transactionまたはINSERTが無い" }),
    S({ id: "Q2-0件分岐", widget: "testSearchButton", evName: "Click", tables: true, marker: "データがありません",
        yaml: yamlOf("検索結果が0件ならメッセージを出す", "なし", ["test_itemsの全件を取得する", "0件の場合: 「データがありません」とダイアログを表示する", "それ以外の場合: testResultGridに表示する"]),
        intent: (code, c) => !/\.length\b/.test(code) ? ".lengthが無い" : /データがありません/.test(code) && /await\s+vja\.app\.showDialog/.test(code) && toW(c, "testResultGrid").length ? "" : "ダイアログ(await)または一覧設定が無い" }),
    S({ id: "Q3-集計", widget: "testSearchButton", evName: "Click", tables: true, marker: "分類ごと",
        yaml: yamlOf("分類ごとの件数を一覧に表示する", "なし", ["test_itemsを分類ごとに集計して件数を取得する", "結果をtestResultGridに表示する"]),
        intent: (code, c) => !hasDb(code, /GROUP\s+BY[\s\S]*category|category[\s\S]*GROUP\s+BY/i) ? "GROUP BY categoryが無い" : (toW(c, "testResultGrid").length || toW(c, "lstItems").length) ? "" : "testResultGridへ渡していない" }),
    S({ id: "Q4-重複チェック", widget: "btnSave", evName: "Click", tables: true, marker: "重複",
        yaml: yamlOf("同じ名前が既にあれば登録しない", "なし", ["test_itemsにedtNameの値と同じnameのレコードがあるか検索する", "ある場合: 「重複しています」とダイアログを表示して終了する", "ない場合: test_itemsへ登録する"]),
        intent: (code) => hasDb(code, /SELECT/i) && /INSERT\s+INTO\s+test_items/i.test(code) && /重複しています/.test(code) ? "" : "SELECT/INSERT/重複文言のいずれかが無い" }),
    S({ id: "H1-HTTP取得", widget: "testSearchButton", evName: "Click", tables: false, marker: "example.com",
        yaml: yamlOf("Web APIからデータを取得して一覧に表示する", "なし", ["https://example.com/api/items にGETリクエストを送る", "返ってきたJSONの配列をtestResultGridに表示する"]),
        apis: ["http"],
        intent: (code, c) => !/await\s+vja\.(http\.get|fetch)\s*\(/.test(code) ? "awaitつきのhttp.get/fetchが無い" : (toW(c, "testResultGrid").length || toW(c, "lstItems").length) ? "" : "testResultGridへ渡していない" }),
    S({ id: "F1-ファイル書込", widget: "btnSave", evName: "Click", tables: false, marker: "memo.txt",
        yaml: yamlOf("ラベルの内容をテキストファイルへ保存する", "なし", ["msgLabelの内容を取得する", "memo.txtへ書き込む", "「保存しました」とトースト表示する"]),
        apis: ["file"],
        intent: (code) => /await\s+vja\.file\.write\s*\(/.test(code) && /memo\.txt/.test(code) ? "" : "awaitつきのfile.write('memo.txt')が無い" }),
    S({ id: "F2-ファイル読込", widget: "btnSave", evName: "Click", tables: false, marker: "memo.txt",
        yaml: yamlOf("テキストファイルがあれば内容をラベルに表示する", "なし", ["memo.txtが存在するか確認する", "存在する場合: 内容を読み込んでmsgLabelに表示する", "存在しない場合: msgLabelに「ファイルがありません」と表示する"]),
        apis: ["file"],
        intent: (code, c) => /await\s+vja\.file\.exists\s*\(/.test(code) && /await\s+vja\.file\.read\s*\(/.test(code) && toW(c, "msgLabel").length ? "" : "exists/read(await)またはmsgLabel設定が無い" }),
    S({ id: "E1-ハッシュ", widget: "btnSave", evName: "Click", tables: false, marker: "SHA256",
        yaml: yamlOf("名前をSHA256でハッシュ化して表示する", "なし", ["edtNameの値を取得する", "SHA256でハッシュ化する", "msgLabelに表示する"]),
        intent: (code, c) => !/await\s+vja\.crypto\.sha256\s*\(/.test(code) ? "awaitつきのvja.crypto.sha256が無い（独自実装の可能性）" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "E2-他ボタン発火", widget: "testSearchButton", evName: "Click", tables: false, marker: "btnSave",
        yaml: yamlOf("検索ボタンを押したら保存ボタンのクリックも実行する", "なし", ["btnSaveをクリックする"]),
        intent: (code) => /vja\.trigger\.click\s*\(\s*['"]btnSave['"]/.test(code) ? "" : "trigger.click('btnSave')が無い" }),
    S({ id: "Z1-全入力JSON", widget: "btnSave", evName: "Click", tables: false, marker: "JSON",
        yaml: yamlOf("全ての入力値をまとめてJSON文字列にして表示する", "なし", ["画面の全入力値を取得する", "JSON文字列に変換する", "msgLabelに表示する"]),
        intent: (code, c) => !/vja\.widget\.getAllInputs\s*\(/.test(code) ? "getAllInputsが無い" : !/JSON\.stringify/.test(code) ? "JSON.stringifyが無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "Z3-ダイアログ後閉じる", widget: "btnBack", evName: "Click", tables: false, marker: "終了",
        yaml: yamlOf("メッセージを表示してからアプリを終了する", "なし", ["「終了します」とダイアログを表示する", "ダイアログが閉じられたらアプリの画面を閉じる"]),
        intent: (code) => { const i = code.search(/await\s+vja\.app\.showDialog/), j = code.search(/vja\.app\.closeWindow\s*\(/); return i < 0 ? "awaitつきshowDialogが無い" : j < 0 ? "closeWindowが無い" : i < j ? "" : "closeWindowがダイアログより前"; } }),
    S({ id: "Z4-登録クリア再検索", widget: "btnSave", evName: "Click", tables: true, marker: "再表示",
        yaml: yamlOf("登録したら入力欄を空にして一覧を再表示する", "なし", ["test_itemsへedtNameとedtCategoryの値を登録する", "edtNameとedtCategoryを空にする", "test_itemsの全件を取得してtestResultGridに表示する"]),
        intent: (code, c) => !/INSERT\s+INTO\s+test_items/i.test(code) ? "INSERTが無い" : !["edtName", "edtCategory"].every((n) => toW(c, n).length) ? "入力欄をクリアしていない" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "Z5-複数分岐", widget: "btnSave", evName: "Click", tables: false, marker: "ランク",
        yaml: yamlOf("分類の値によってランクを表示する", "なし", ["edtCategoryの値を取得する", "「A」の場合: msgLabelに「ランク1」と表示する", "「B」の場合: msgLabelに「ランク2」と表示する", "それ以外の場合: msgLabelに「ランク3」と表示する"]),
        intent: (code, c) => ["ランク1", "ランク2", "ランク3"].every((v) => code.includes(v)) && toW(c, "msgLabel").length ? "" : "3つの文言またはmsgLabel設定が無い" }),

    // ── アプリイベント（Bun側で実行。vja.db.query/execute/session.*/log.*は同期、importCsv/importJsonのみawait） ──
    S({ id: "A1-起動件数保存", app: true, widget: "appev", evName: "onStart", tables: true, marker: "itemCount",
        yaml: yamlOf("起動時にテーブルの件数をセッションへ保存する", "なし", ["test_itemsの件数を取得する", "セッションに「itemCount」として件数を保存する"]),
        intent: (code) => (!hasDb(code, /COUNT/i) ? "COUNTが無い" : /vja\.session\.set\s*\(\s*['"]itemCount['"]/.test(code) ? "" : "session.set('itemCount')が無い") }),
    S({ id: "A2-初期データ投入", app: true, widget: "appev", evName: "onStart", tables: true, marker: "初期データ",
        yaml: yamlOf("テーブルが空なら初期データを登録する", "なし", ["test_itemsの件数を取得する", "0件の場合: name「サンプル1」「サンプル2」「サンプル3」の3件を登録する"]),
        intent: (code) => (!hasDb(code, /COUNT/i) ? "COUNTが無い" : /INSERT\s+INTO\s+test_items/i.test(code) && /サンプル3/.test(code) ? "" : "INSERTまたはサンプル3が無い") }),
    S({ id: "A3-起動ログ", app: true, widget: "appev", evName: "onStart", tables: false, marker: "起動しました",
        yaml: yamlOf("起動したことをログに残す", "なし", ["「起動しました」を情報ログに出力する"]),
        intent: (code) => (/vja\.log\.info\s*\(/.test(code) && /起動しました/.test(code) ? "" : "log.info('起動しました')が無い") }),
    S({ id: "A4-セッション初期化", app: true, widget: "appev", evName: "onStart", tables: false, marker: "startedAt",
        yaml: yamlOf("前回のセッションを消して、起動時刻を保存する", "なし", ["セッションを全て消す", "セッションに「startedAt」として現在の日時（ISO形式の文字列）を保存する"]),
        intent: (code) => (!/vja\.session\.clear\s*\(/.test(code) ? "session.clearが無い" : /vja\.session\.set\s*\(\s*['"]startedAt['"]/.test(code) ? "" : "session.set('startedAt')が無い") }),
    S({ id: "A5-CSV取込", app: true, widget: "appev", evName: "onStart", tables: true, marker: "items.csv",
        yaml: yamlOf("起動時にCSVファイルをテーブルへ取り込む", "なし", ["/data/items.csvをtest_itemsへ取り込む"]),
        intent: (code) => /await\s+vja\.db\.importCsv\s*\(\s*['"]test_items['"]/.test(code) && /items\.csv/.test(code) ? "" : "awaitつきのdb.importCsv('test_items', …items.csv)が無い" }),
    S({ id: "A7-終了セッション", app: true, widget: "appev", evName: "onExit", tables: false, marker: "セッション",
        yaml: yamlOf("終了時にセッションを全て消す", "なし", ["セッションを全て消す"]),
        intent: (code) => (/vja\.session\.clear\s*\(/.test(code) ? "" : "session.clearが無い") }),
    S({ id: "A8-終了ログ件数", app: true, widget: "appev", evName: "onExit", tables: true, marker: "終了時",
        yaml: yamlOf("終了時の件数をログに残す", "なし", ["test_itemsの件数を取得する", "「終了時の件数: N」の形式で情報ログに出力する"]),
        intent: (code) => (!hasDb(code, /COUNT/i) ? "COUNTが無い" : /vja\.log\.info\s*\(/.test(code) && /終了時の件数/.test(code) ? "" : "log.info('終了時の件数')が無い") }),
    S({ id: "A9-空分類削除", app: true, widget: "appev", evName: "onExit", tables: true, marker: "分類が空",
        yaml: yamlOf("終了時に分類が空のレコードを削除する", "なし", ["test_itemsのうち、categoryが空（NULLまたは空文字）のレコードを削除する"]),
        intent: (code) => (hasDb(code, /DELETE\s+FROM\s+test_items[\s\S]*category/i) ? "" : "category条件のDELETEが無い") }),
    S({ id: "A10-起動時エラーログ", app: true, widget: "appev", evName: "onStart", tables: true, marker: "失敗",
        yaml: yamlOf("件数の取得に失敗したら警告ログを出す", "なし", ["test_itemsの件数を取得する", "取得できなかった場合: 「件数の取得に失敗しました」を警告ログに出力する"]),
        intent: (code) => (/vja\.log\.warn\s*\(/.test(code) && /件数の取得に失敗しました/.test(code) ? "" : "log.warn('件数の取得に失敗しました')が無い") }),

    // ── フォームイベント（Load/KeyDown/Click。widget="form"） ──
    S({ id: "FE1-表示時一覧", form: true, widget: "form", evName: "Load", tables: true, marker: "画面が表示",
        yaml: yamlOf("画面が表示された時に一覧を表示する", "なし", ["test_itemsの全件を取得する", "testResultGridに表示する"]),
        intent: (code, c) => !hasDb(code, /SELECT[\s\S]*FROM\s+test_items/i) ? "SELECTが無い" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "FE2-表示時日付", form: true, widget: "form", evName: "Load", tables: false, marker: "今日の日付",
        yaml: yamlOf("画面が表示された時に今日の日付をラベルに表示する", "なし", ["今日の日付を取得する", "msgLabelに表示する"]),
        apis: ["util"],
        intent: (_c, c) => toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "FE3-表示時復元", form: true, widget: "form", evName: "Load", tables: false, marker: "lastKeyword",
        yaml: yamlOf("画面が表示された時に、前回の検索語を入力欄へ戻す", "なし", ["セッションから「lastKeyword」を取得する", "あれば testSearchInputに設定する"]),
        apis: ["session"],
        intent: (code, c) => !/await\s+vja\.session\.get\s*\(\s*['"]lastKeyword['"]/.test(code) ? "awaitつきsession.get('lastKeyword')が無い" : /vja\.widget\.(set|setValue)\s*\(\s*['"]testSearchInput['"]/.test(code) ? "" : "testSearchInputへ設定するコードが無い（「あれば」の分岐内のため、モックの履歴ではなくコードで判定）" }),
    S({ id: "FE4-F5検索", form: true, widget: "form", evName: "KeyDown", tables: false, marker: "F5",
        yaml: yamlOf("F5キーで検索ボタンをクリックする", "なし", ["F5キーが押された場合: testSearchButtonをクリックする"]),
        intent: (code) => !/vja\.event\.getKey\s*\(/.test(code) ? "getKeyが無い" : !/['"]F5['"]/.test(code) ? "'F5'の判定が無い" : /vja\.trigger\.click\s*\(\s*['"]testSearchButton['"]/.test(code) ? "" : "trigger.click('testSearchButton')が無い" }),
    S({ id: "FE5-Esc閉じる", form: true, widget: "form", evName: "KeyDown", tables: false, marker: "Escape",
        yaml: yamlOf("Escapeキーでアプリを閉じる", "なし", ["Escapeキーが押された場合: アプリの画面を閉じる"]),
        intent: (code) => !/vja\.event\.(isEscape|getKey)\s*\(/.test(code) ? "isEscape/getKeyが無い" : /vja\.app\.closeWindow\s*\(/.test(code) ? "" : "closeWindowが無い" }),
    S({ id: "FE6-背景クリア", form: true, widget: "form", evName: "Click", tables: false, marker: "背景",
        yaml: yamlOf("画面の背景をクリックしたらメッセージ欄を空にする", "なし", ["msgLabelを空にする"]),
        intent: (code, c) => toW(c, "msgLabel").length ? "" : "msgLabelを空にしていない" }),

    // ── クラウド・通知（vja.aws.* / slack / chatwork / webhook）。モックでの生成検証のみ（実際のAWS等へは通信しない） ──
    S({ id: "CL1-S3保存", widget: "btnSave", evName: "Click", tables: false, marker: "my-bucket",
        yaml: yamlOf("ラベルの内容をS3へ保存する", "なし", ["msgLabelの内容を取得する", "S3のバケット「my-bucket」へ、キー「memo.txt」で保存する"]),
        apis: ["aws_s3"],
        intent: (code) => /await\s+vja\.aws\.s3\.put\s*\(\s*['"]my-bucket['"]\s*,\s*['"]memo\.txt['"]/.test(code) ? "" : "awaitつきaws.s3.put('my-bucket','memo.txt', …)が無い" }),
    S({ id: "CL2-S3取得", widget: "btnSave", evName: "Click", tables: false, marker: "ありません",
        yaml: yamlOf("S3のファイルがあれば内容を表示する", "なし", ["S3のバケット「my-bucket」から、キー「memo.txt」を取得する", "取得できなかった場合: msgLabelに「ありません」と表示する", "取得できた場合: msgLabelに内容を表示する"]),
        apis: ["aws_s3"],
        intent: (code, c) => !/await\s+vja\.aws\.s3\.get\s*\(/.test(code) ? "awaitつきaws.s3.getが無い" : /ありません/.test(code) && toW(c, "msgLabel").length ? "" : "「ありません」またはmsgLabel設定が無い" }),
    S({ id: "CL3-S3一覧", widget: "btnSave", evName: "Click", tables: false, marker: "logs/",
        yaml: yamlOf("S3のlogs/配下のファイル一覧を表示する", "なし", ["S3のバケット「my-bucket」の、接頭辞「logs/」のファイル一覧を取得する", "testResultGridに表示する"]),
        apis: ["aws_s3"],
        intent: (code, c) => !/await\s+vja\.aws\.s3\.list\s*\(/.test(code) ? "awaitつきaws.s3.listが無い" : !/logs\//.test(code) ? "logs/が無い" : toW(c, "testResultGrid").length ? "" : "testResultGridへ渡していない" }),
    S({ id: "CL4-S3削除確認", widget: "btnDelete", evName: "Click", tables: false, marker: "削除",
        yaml: yamlOf("確認してからS3のファイルを削除する", "なし", ["「削除しますか?」と確認ダイアログを出す", "OKならS3のバケット「my-bucket」から、キー「memo.txt」を削除する"]),
        apis: ["aws_s3"],
        intent: (code) => !/await\s+vja\.app\.showConfirm/.test(code) ? "awaitつきshowConfirmが無い" : /await\s+vja\.aws\.s3\.delete\s*\(/.test(code) ? "" : "awaitつきaws.s3.deleteが無い" }),
    S({ id: "CL5-DDB登録", widget: "btnSave", evName: "Click", tables: false, marker: "users",
        yaml: yamlOf("入力内容をDynamoDBへ登録する", "なし", ["edtNameとedtCategoryの値を取得する", "DynamoDBのテーブル「users」へ、id=edtNameの値、category=edtCategoryの値の1件を登録する"]),
        apis: ["aws_dynamodb"],
        intent: (code) => !/await\s+vja\.aws\.dynamodb\.put\s*\(\s*['"]users['"]\s*,/.test(code) ? "awaitつきaws.dynamodb.put('users', …)が無い" : !(/vja\.widget\.get\s*\(\s*['"]edtName['"]/.test(code) && /vja\.widget\.get\s*\(\s*['"]edtCategory['"]/.test(code)) ? "edtName/edtCategoryを取得していない" : "" }),
    S({ id: "CL6-DDB取得", widget: "btnSave", evName: "Click", tables: false, marker: "見つかりません",
        yaml: yamlOf("DynamoDBから1件取得して表示する", "なし", ["edtNameの値を取得する", "DynamoDBのテーブル「users」から、id=edtNameの値の1件を取得する", "見つからなかった場合: msgLabelに「見つかりません」と表示する", "見つかった場合: msgLabelにcategoryを表示する"]),
        apis: ["aws_dynamodb"],
        intent: (code, c) => !/await\s+vja\.aws\.dynamodb\.get\s*\(\s*['"]users['"]/.test(code) ? "awaitつきaws.dynamodb.get('users', …)が無い" : /見つかりません/.test(code) && toW(c, "msgLabel").length ? "" : "「見つかりません」またはmsgLabel設定が無い" }),
    S({ id: "CL7-DDBクエリ", widget: "btnSave", evName: "Click", tables: false, marker: "category",
        yaml: yamlOf("DynamoDBから分類で検索して一覧に表示する", "なし", ["edtCategoryの値を取得する", "DynamoDBのテーブル「items」から、パーティションキーcategoryがその値の項目を検索する", "検索結果をtestResultGridに表示する"]),
        apis: ["aws_dynamodb"],
        intent: (code, c) => !/await\s+vja\.aws\.dynamodb\.query\s*\(\s*['"]items['"]\s*,\s*['"]category['"]/.test(code) ? "awaitつきaws.dynamodb.query('items','category', …)が無い" : (toW(c, "testResultGrid").length || toW(c, "lstItems").length) ? "" : "testResultGridへ渡していない" }),
    S({ id: "CL8-SQS送信", widget: "btnSave", evName: "Click", tables: false, marker: "注文",
        yaml: yamlOf("入力内容を注文としてSQSへ送る", "なし", ["edtNameとedtCategoryの値を取得する", "name、categoryを持つ注文をJSON文字列にして、SQSのキュー（URL: https://sqs.ap-northeast-1.amazonaws.com/123456789012/orders）へ送る"]),
        apis: ["aws_sqs"],
        intent: (code) => !/await\s+vja\.aws\.sqs\.send\s*\(/.test(code) ? "awaitつきaws.sqs.sendが無い" : /JSON\.stringify/.test(code) ? "" : "bodyが文字列であること(JSON.stringify)が無い" }),
    S({ id: "CL9-SQS受信削除", widget: "btnSave", evName: "Click", tables: false, marker: "受信",
        yaml: yamlOf("SQSのメッセージを受信して、処理したら削除する", "なし", ["SQSのキュー（URL: https://sqs.ap-northeast-1.amazonaws.com/123456789012/orders）からメッセージを受信する", "受信したメッセージ全てに対して繰り返し: msgLabelに本文を表示し、そのメッセージをキューから削除する"]),
        apis: ["aws_sqs"],
        intent: (code) => !/await\s+vja\.aws\.sqs\.receive\s*\(/.test(code) ? "awaitつきaws.sqs.receiveが無い" : /await\s+vja\.aws\.sqs\.delete\s*\([^)]*receiptHandle/.test(code) ? "" : "receiptHandleでaws.sqs.deleteしていない" }),
    S({ id: "CL10-SNS通知", widget: "btnSave", evName: "Click", tables: false, marker: "件名",
        yaml: yamlOf("保存したことをSNSで通知する", "なし", ["SNSのトピック（ARN: arn:aws:sns:ap-northeast-1:123456789012:alerts）へ、件名「保存通知」、本文「保存しました」で通知する"]),
        apis: ["aws_sns"],
        intent: (code) => /await\s+vja\.aws\.sns\.publish\s*\(/.test(code) && /保存通知/.test(code) && /subject/.test(code) ? "" : "awaitつきaws.sns.publish(…subject:'保存通知')が無い" }),
    S({ id: "CL11-Lambda", widget: "btnSave", evName: "Click", tables: false, marker: "calcFunc",
        yaml: yamlOf("Lambda関数を呼び出して結果を表示する", "なし", ["edtNameの値を取得する", "Lambda関数「calcFunc」を、name=その値のデータで呼び出す", "返ってきた結果をmsgLabelに表示する"]),
        apis: ["aws_lambda"],
        intent: (code, c) => !/await\s+vja\.aws\.lambda\.invoke\s*\(\s*['"]calcFunc['"]/.test(code) ? "awaitつきaws.lambda.invoke('calcFunc', …)が無い" : toW(c, "msgLabel").length ? "" : "msgLabelへ設定していない" }),
    S({ id: "CL12-SESメール", widget: "btnSave", evName: "Click", tables: false, marker: "from",
        yaml: yamlOf("入力内容をメールで送る", "なし", ["edtNameの値を取得する", "SESで、送信元「noreply@example.com」、宛先「admin@example.com」、件名「お知らせ」、本文にその値を入れて送る"]),
        apis: ["aws_ses"],
        intent: (code) => !/await\s+vja\.aws\.ses\.sendEmail\s*\(/.test(code) ? "awaitつきaws.ses.sendEmailが無い" : !(/from\s*:/.test(code) && /to\s*:/.test(code) && /subject\s*:/.test(code) && /text\s*:|html\s*:/.test(code)) ? "from/to/subject/textのいずれかが無い" : /vja\.widget\.get\s*\(\s*['"]edtName['"]/.test(code) ? "" : "本文の元のedtNameを取得していない" }),
    S({ id: "CL13-シークレット", widget: "btnSave", evName: "Click", tables: false, marker: "db-password",
        yaml: yamlOf("Secrets Managerからシークレットを取得して表示する", "なし", ["Secrets Managerからシークレット「db-password」を取得する", "JSON形式なので解析し、passwordの項目をmsgLabelに表示する"]),
        apis: ["aws_secretsmanager"],
        intent: (code, c) => !/await\s+vja\.aws\.secretsmanager\.getSecret\s*\(\s*['"]db-password['"]/.test(code) ? "awaitつきaws.secretsmanager.getSecret('db-password')が無い" : /JSON\.parse/.test(code) ? "" : "JSON.parseが無い" }),
    S({ id: "CL14-STS確認", widget: "btnSave", evName: "Click", tables: false, marker: "アカウント",
        yaml: yamlOf("AWSの接続先アカウントを確認して表示する", "なし", ["現在のAWS認証情報のアカウントIDを取得する", "msgLabelに「アカウント: 〇〇」の形式で表示する"]),
        apis: ["aws_sts"],
        intent: (code, c) => !/await\s+vja\.aws\.sts\.getCallerIdentity\s*\(/.test(code) ? "awaitつきaws.sts.getCallerIdentityが無い" : /\.account\b/.test(code) && toW(c, "msgLabel").length ? "" : ".accountまたはmsgLabel設定が無い" }),
    S({ id: "CL15-CWログ", widget: "btnSave", evName: "Click", tables: false, marker: "app-logs",
        yaml: yamlOf("操作ログをCloudWatch Logsへ送る", "なし", ["CloudWatch Logsのロググループ「app-logs」、ログストリーム「save」へ、「保存しました」を書き込む"]),
        apis: ["aws_cloudwatch"],
        intent: (code) => /await\s+vja\.aws\.cloudwatch\.putLog\s*\(\s*['"]app-logs['"]\s*,\s*['"]save['"]/.test(code) ? "" : "awaitつきaws.cloudwatch.putLog('app-logs','save', …)が無い" }),
    S({ id: "CL16-Slack", widget: "btnSave", evName: "Click", tables: false, marker: "Slack",
        yaml: yamlOf("保存したことをSlackへ通知する", "なし", ["edtNameの値を取得する", "Slackへ「〇〇を保存しました」（〇〇はその値）と送る"]),
        apis: ["slack"],
        intent: (code) => /await\s+vja\.slack\.send\s*\(/.test(code) && /保存しました/.test(code) ? "" : "awaitつきslack.send(…保存しました)が無い" }),
    S({ id: "CL17-Chatwork", widget: "btnSave", evName: "Click", tables: false, marker: "12345",
        yaml: yamlOf("Chatworkのルーム12345へ通知する", "なし", ["Chatworkのルーム（ID: 12345）へ「処理が完了しました」と送る"]),
        apis: ["chatwork"],
        intent: (code) => /await\s+vja\.chatwork\.send\s*\(/.test(code) && /処理が完了しました/.test(code) && /roomId/.test(code) && /12345/.test(code) ? "" : "awaitつきchatwork.send(…{roomId:12345})が無い" }),
    S({ id: "CL18-Webhook", widget: "btnSave", evName: "Click", tables: false, marker: "Webhook",
        yaml: yamlOf("入力内容をWebhookへ送る", "なし", ["edtNameとedtCategoryの値を取得する", "name、categoryを持つデータを、Webhookへ送る"]),
        apis: ["webhook"],
        intent: (code) => !/await\s+vja\.webhook\.post\s*\(/.test(code) ? "awaitつきwebhook.postが無い" : /JSON\.stringify/.test(code) ? "payloadをJSON.stringifyしている（オブジェクトのまま渡せる）" : "" }),
];

// 検証結果から失敗種別へ（1つのコードが複数種別に当たることがあるので配列で返す）
const classify = (v: any): string[] => {
    if (!v) return ["validateError"];
    const k: string[] = [];
    if (v.syntaxError) k.push("syntax");
    for (const u of v.unknownApis || []) k.push("unknownApi" + (u.reason ? ":" + u.reason : ""));
    if ((v.forbiddenPatterns || []).length) k.push("forbidden");
    if ((v.missingAwaits || []).length) k.push("missingAwait");
    if ((v.unknownWidgets || []).length) k.push("unknownWidget");
    if ((v.eventTypeMismatches || []).length) k.push("eventType");
    return k;
};

// --from-text用の依頼文（シナリオidごと。判定のintentが見る文言・名前（メッセージ、キー名、バケット名等）は、人も依頼文に書く前提で含める）
const TEXTS: Record<string, string> = {
    "D2-条件検索": "検索入力欄に入力された名前で検索して、結果を一覧に表示したい",
    "D3-登録": "名前と分類の入力内容をテーブルに登録して、「登録しました」とトースト表示したい",
    "D5-削除確認": "削除ボタンを押したら「削除しますか?」と確認して、OKなら名前が一致する行を削除したい",
    "D6-件数表示": "テーブルの件数を数えて、「N件」の形でラベルに出したい",
    "C1-空入力チェック": "名前が空だったら「名前を入力してください」とダイアログで警告して終わりたい。入力されていれば、その名前をmsgLabelに表示したい",
    "W1-コピー": "名前の入力欄の値を、分類の入力欄にコピーしたい",
    "W3-表示切替": "チェックボックスがONなら一覧を表示、OFFなら隠したい",
    "W4-クリア": "名前と分類の入力欄とmsgLabelを空にしたい",
    "W5-選択肢": "テーブルの分類を重複なしで取り出して、選択ボックスの選択肢にしたい",
    "L1-繰り返し集計": "一覧の全行を数えて、件数をmsgLabelに出したい",
    "N2-画面遷移パラメータ": "一覧の行をクリックしたら、その行のidを「itemId」として渡して、MenuForm画面に移動したい",
    "M1-確認ダイアログ": "実行する前に「実行しますか?」と確認して、OKならmsgLabelに「実行しました」と出したい",
    "M2-セッション保存": "検索入力欄の値を、「lastKeyword」という名前でセッションに覚えておきたい",
    "X4-エラー処理": "テーブルの全件を一覧に表示したい。失敗したら「検索に失敗しました」とダイアログで知らせたい",
    "S2-分類で絞込": "選択ボックスで選んだ分類で、テーブルを絞り込んで一覧に表示したい",
    "Q2-0件分岐": "テーブルを全件取得して、0件なら「データがありません」とダイアログを出し、あれば一覧に表示したい",
    "Q4-重複チェック": "登録前に、同じ名前がすでにテーブルにあれば「重複しています」とダイアログを出して登録しない。なければテーブルに登録したい",
    "Z4-登録クリア再検索": "名前と分類をテーブルに登録して、入力欄を空にして、一覧を最新の全件に更新したい",
    "Z5-複数分岐": "分類が「A」ならランク1、「B」ならランク2、それ以外はランク3とmsgLabelに表示したい",
    "A1-起動件数保存": "起動時にテーブルの件数を数えて、「itemCount」という名前でセッションに保存したい",
    "A9-空分類削除": "終了時に、分類が空のレコードをテーブルから削除したい",
    "A3-起動ログ": "起動した時に「起動しました」とログに残したい",
    "A10-起動時エラーログ": "起動時にテーブルの件数を取得して、取得できなかったら「件数の取得に失敗しました」と警告ログに出したい",
    "FE1-表示時一覧": "画面が表示されたら、テーブルの全件を一覧に表示したい",
    "FE4-F5検索": "F5キーを押したら、検索ボタンをクリックしたことにしたい",
    "CL1-S3保存": "msgLabelの内容を、S3のバケット「my-bucket」にキー「memo.txt」で保存したい",
    "CL16-Slack": "名前の入力値を使って「〇〇を保存しました」とSlackに通知したい",
    "D1-全件検索": "テーブルの全件を検索して、一覧に表示したい",
    "D4-更新": "名前が一致する行の分類を、分類の入力欄の値に更新して、「更新しました」とトースト表示したい",
    "C2-数値チェック": "名前の入力欄の値が数値でなければ「数値ではありません」、数値なら「数値です」とmsgLabelに表示したい",
    "W2-連結": "名前と分類を「名前(分類)」の形でつなげて、msgLabelに表示したい",
    "L2-行ごと更新": "一覧の全行について、テーブルの分類を「済」に更新して、「完了」とトースト表示したい",
    "N1-画面遷移": "前の画面に戻りたい",
    "M3-セッション読込": "セッションに覚えている「lastKeyword」を、検索入力欄に戻したい",
    "X1-CSV出力": "テーブルの全件をCSVにして、ファイル保存ダイアログから保存したい",
    "X2-日付": "今日の日付をyyyy-MM-dd形式でmsgLabelに表示したい",
    "X3-ローディング": "全件検索を、ローディングを出しながら実行して、一覧に表示したい",
    "R1-行クリック": "一覧の行をクリックしたら、その行の名前を名前の入力欄に入れたい",
    "R2-行クリック分類": "一覧の行をクリックしたら、その行の分類を「分類: 〇〇」の形でmsgLabelに表示したい",
    "R3-ヘッダークリック": "一覧のヘッダーをクリックしたら、その列名をmsgLabelに表示したい",
    "RP1-セル内容ダイアログ": "クリックしたセル内容をダイアログに表示する。",
    "RP2-ヘッダ列名ダイアログ": "クリックしたヘッダ列名をダイアログ表示する",
    "RP3-イベント呼び出し": "testSearchButton のクリックイベントを呼び出す",
    "RP4-改行キーでクリック": "改行キーが押された場合のみ、testSearchButton をクリック処理を実施する。\nそれ以外の場合は、何も表示しなくて良い",
    "K1-Enterで検索": "名前入力欄でEnterキーが押されたら、検索ボタンをクリックしたことにしたい",
    "K2-Escでクリア": "名前入力欄でEscapeキーが押されたら、入力欄を空にしたい",
    "T1-文字数表示": "名前が入力されるたびに、文字数を「N文字」の形でmsgLabelに表示したい",
    "T2-有効無効": "名前が入力されている時だけ、保存ボタンを押せるようにしたい",
    "S1-選択値コピー": "選択ボックスで選んだ値を、検索入力欄に入れたい",
    "V1-スライダ表示": "スライダを動かしたら、値を「数量: N」の形でmsgLabelに表示したい",
    "V2-スライダ連動": "スライダの値を、進捗バーに反映したい",
    "P1-Load一覧": "画面を開いた時に、テーブルの名前の一覧をリストボックスに設定したい",
    "DT1-日付比較": "日付が変わったら、今日より前なら「過去の日付です」、そうでなければ「OK」とmsgLabelに表示したい",
    "Q1-トランザクション": "名前の入力値で1件、「(コピー)」を付けた名前で1件、合わせて2件を1つのトランザクションでテーブルに登録して、「登録しました」とトースト表示したい",
    "Q3-集計": "テーブルを分類ごとに集計して、件数を一覧に表示したい",
    "H1-HTTP取得": "https://example.com/api/items にGETして、返ってきたJSONの配列を一覧に表示したい",
    "F1-ファイル書込": "msgLabelの内容を、memo.txtに書き込んで、「保存しました」とトースト表示したい",
    "F2-ファイル読込": "memo.txtがあれば、その内容をmsgLabelに表示して、なければ「ファイルがありません」と表示したい",
    "E1-ハッシュ": "名前の入力値をSHA256でハッシュ化して、msgLabelに表示したい",
    "E2-他ボタン発火": "検索ボタンを押したら、保存ボタンもクリックしたことにしたい",
    "Z1-全入力JSON": "画面の全入力値をまとめてJSON文字列にして、msgLabelに表示したい",
    "Z3-ダイアログ後閉じる": "「終了します」とダイアログを出して、閉じられたらアプリの画面を閉じたい",
    "A2-初期データ投入": "起動時にテーブルが空なら、name「サンプル1」「サンプル2」「サンプル3」の3件を登録したい",
    "A4-セッション初期化": "起動時にセッションを全部消して、「startedAt」という名前で今の日時（ISO形式）を保存したい",
    "A5-CSV取込": "起動時に /data/items.csv をテーブルに取り込みたい",
    "A7-終了セッション": "終了時にセッションを全部消したい",
    "A8-終了ログ件数": "終了時にテーブルの件数を数えて、「終了時の件数: N」の形で情報ログに残したい",
    "FE2-表示時日付": "画面が表示された時に、今日の日付をmsgLabelに表示したい",
    "FE3-表示時復元": "画面が表示された時に、セッションの「lastKeyword」があれば検索入力欄に戻したい",
    "FE5-Esc閉じる": "Escapeキーを押したら、アプリの画面を閉じたい",
    "FE6-背景クリア": "画面の背景をクリックしたら、msgLabelを空にしたい",
    "CL2-S3取得": "S3のバケット「my-bucket」からキー「memo.txt」を取得して、あればmsgLabelに内容を、なければ「ありません」と表示したい",
    "CL3-S3一覧": "S3のバケット「my-bucket」の「logs/」配下のファイル一覧を、一覧に表示したい",
    "CL4-S3削除確認": "「削除しますか?」と確認して、OKならS3のバケット「my-bucket」からキー「memo.txt」を削除したい",
    "CL5-DDB登録": "名前と分類の入力内容を、DynamoDBのテーブル「users」に登録したい。idは名前の値、categoryは分類の値",
    "CL6-DDB取得": "名前の値をidとして、DynamoDBのテーブル「users」から1件取得して、見つからなければ「見つかりません」、あればcategoryをmsgLabelに表示したい",
    "CL7-DDBクエリ": "分類の入力値で、DynamoDBのテーブル「items」からパーティションキーcategoryが一致する項目を検索して、一覧に表示したい",
    "CL8-SQS送信": "名前と分類を持つ注文をJSON文字列にして、SQSのキュー（https://sqs.ap-northeast-1.amazonaws.com/123456789012/orders）に送りたい",
    "CL9-SQS受信削除": "SQSのキュー（https://sqs.ap-northeast-1.amazonaws.com/123456789012/orders）からメッセージを受信して、全てmsgLabelに本文を表示し、キューから削除したい",
    "CL10-SNS通知": "SNSのトピック（arn:aws:sns:ap-northeast-1:123456789012:alerts）に、件名「保存通知」、本文「保存しました」で通知したい",
    "CL11-Lambda": "名前の値をnameとして、Lambda関数「calcFunc」を呼び出して、返ってきた結果をmsgLabelに表示したい",
    "CL12-SESメール": "SESで、送信元「noreply@example.com」、宛先「admin@example.com」、件名「お知らせ」、本文に名前の値を入れてメールを送りたい",
    "CL13-シークレット": "Secrets Managerからシークレット「db-password」を取得して、JSON形式なので解析して、passwordの項目をmsgLabelに表示したい",
    "CL14-STS確認": "今のAWS認証情報のアカウントIDを取得して、「アカウント: 〇〇」の形でmsgLabelに表示したい",
    "CL15-CWログ": "CloudWatch Logsのロググループ「app-logs」、ログストリーム「save」に、「保存しました」を書き込みたい",
    "CL17-Chatwork": "Chatworkのルーム（ID: 12345）に「処理が完了しました」と送りたい",
    "CL18-Webhook": "名前と分類を持つデータを、Webhookに送りたい",
};
// 生成YAMLの「説明」行の先頭を、プロンプトにYAML本文が入っているかの目印にする（無ければ「アクション」）
const draftMarker = (y: string) => ((y.match(/^説明:\s*(.+)$/m) || [])[1] || "アクション").trim().slice(0, 15);

// 利用テーブルは本文が正なので、使う依頼では、どちらの方式でも本文の先頭に書く
const yamlText = (sc: Scenario) => (sc.tables ? "利用テーブル:\n  - test_items\n" : "") + (FROM_TEXT ? "" : DROP_ERR_LINE ? sc.yaml.replace("\nエラー終了: ログにエラーを出力", "") : sc.yaml);
const results: any[] = [];
const kindCount: Record<string, number> = {};
const perScn: Record<string, { ok: number; total: number }> = {};
const perScnRetry: Record<string, { retried: number; resolved: number }> = {};

await call("testSetAutoConfirm", { value: true });
for (const sc of SCENARIOS) {
    if (ONLY.length && !ONLY.some((o) => sc.id.includes(o))) continue;
    if (FROM_TEXT && !TEXTS[sc.id]) continue;
    perScn[sc.id] = { ok: 0, total: 0 };
    perScnRetry[sc.id] = { retried: 0, resolved: 0 };
    for (let i = 1; i <= RUNS; i++) {
        const data = JSON.parse(JSON.stringify(base));
        const ws = mkWidgets();
        const src = sc.app ? { id: "appev", tag: undefined as string | undefined } : sc.form ? { id: "form", tag: undefined as string | undefined } : ws.find((w) => w.name === sc.widget)!;
        if (sc.form) { data.forms[0].events = { ...(data.forms[0].events || {}), [sc.evName]: yamlText(sc) }; }
        if (sc.app) { data.projectInfo = { ...(data.projectInfo || {}), appEvents: { [sc.evName + "_yaml"]: yamlText(sc) } }; }
        else if (!sc.form) (src as any).events[sc.evName] = yamlText(sc);
        data.forms[0].widgets = ws;
        data.forms[0].idCnt = ws.length + 1;
        data.tableOptOverrides = { ...(data.tableOptOverrides || {}), [src.id + "_" + sc.evName]: sc.tables ? ["test_items"] : [] };
        data.apiOptOverrides = { ...(data.apiOptOverrides || {}), [src.id + "_" + sc.evName]: sc.apis || [] };
        if (sc.mock) data.mockOverrides = { ...(data.mockOverrides || {}), [src.id + "_" + sc.evName]: Object.entries(sc.mock).map(([target, v]) => ({ type: "widget", target, json: JSON.stringify(v) })) };
        await call("testApplyProjectData", { data });
        await call("testSetAiConfig", { endpoint: LLM.endpoint, model: LLM.model, apiKey: API_KEY || undefined, temperature: LLM.temperature ?? undefined });
        const logFrom = logSize();
        let marker = sc.marker, draftYaml = "", draftErr = "";
        if (FROM_TEXT) {
            // 画面と同じく、エディタを開いた状態で依頼文から生成する（利用テーブルは、開いている本文から読まれるため）
            if (sc.app) await call("testOpenAppEvents", { evName: sc.evName }); else if (sc.form) await call("testOpenFormYaml", { evName: sc.evName }); else await call("testOpenYamlEditor", { wid: src.id, evName: sc.evName });
            const t = await call("testTextToYamlGenerate", { wid: src.id, evName: sc.evName, inputText: TEXTS[sc.id] });
            if (t.ok) { draftYaml = t.yaml; marker = draftMarker(t.yaml); } else draftErr = t.error || "YAMLドラフト生成に失敗";
        }
        const g = draftErr ? { ok: false, error: "YAMLドラフト生成に失敗: " + draftErr, code: undefined as string | undefined }
            : sc.app ? await generateAppEvent(sc.evName, marker) : sc.form ? await generateFormEvent(sc.evName, marker) : await generateViaEditor(src.id as number, sc.evName, marker);
        await new Promise((r) => setTimeout(r, 500)); // ログの書き出し待ち
        let res: any = { id: sc.id, run: i, retry: readRetryInfo(logFrom) };
        if (FROM_TEXT) { res.text = TEXTS[sc.id]; res.draftYaml = draftYaml; }
        const kinds: string[] = [];
        if (!g.ok) { kinds.push("GENFAIL"); res.error = g.error; }
        else {
            res.code = g.code;
            const v = await call("testValidateJs", { code: g.code, evName: sc.evName, wtag: src.tag, wid: src.id, isAppEvent: !!sc.app });
            res.validation = v.result || null;
            kinds.push(...classify(v.ok ? v.result : null));
            const r = await call("testMockRunRecord", { code: g.code, evName: sc.evName, wtag: src.tag, wid: src.id, isAppEvent: !!sc.app });
            res.calls = r.calls || [];
            if (r.error) { kinds.push("mockError"); res.mockError = r.error; }
            const why = sc.intent(g.code, res.calls);
            if (why) { kinds.push("intent"); res.intent = why; }
        }
        res.kinds = kinds;
        res.status = kinds.length ? "NG" : "OK";
        if (res.retry?.retried) { perScnRetry[sc.id].retried++; if (res.retry.resolved) perScnRetry[sc.id].resolved++; }
        perScn[sc.id].total++;
        if (!kinds.length) perScn[sc.id].ok++;
        for (const k of kinds) kindCount[k] = (kindCount[k] || 0) + 1;
        console.log(`${res.status.padEnd(3)} ${sc.id}#${i}` + (kinds.length ? "  [" + kinds.join(",") + "] " + (res.intent || res.mockError || res.error || "") : ""));
        results.push(res);
    }
}
await call("testSetAutoConfirm", { value: null });

const tot = results.length, okN = results.filter((r) => r.status === "OK").length;
console.log(`\n=== 合計 ${okN}/${tot} OK ===`);
console.log("--- 依頼別 ---");
for (const [id, v] of Object.entries(perScn)) console.log(`${id.padEnd(22)} ${v.ok}/${v.total}`);
const withLog = results.filter((r) => r.retry);
if (withLog.length) {
    const retried = withLog.filter((r) => r.retry.retried).length;
    const firstOk = results.filter((r) => r.retry && !r.retry.retried && r.status === "OK").length;
    console.log(`--- リトライ（ログから。ログ有り ${withLog.length}/${tot}回） ---`);
    console.log(`初回で検証OK（リトライ無し）かつ最終OK: ${firstOk}/${withLog.length}  /  リトライした: ${retried}/${withLog.length}（うち解消 ${withLog.filter((r) => r.retry.retried && r.retry.resolved).length}）`);
    for (const [id, v] of Object.entries(perScnRetry)) if (v.retried) console.log(`  ${id.padEnd(22)} リトライ ${v.retried}/${perScn[id].total}（解消 ${v.resolved}）`);
    const byIssue: Record<string, number> = {};
    for (const r of withLog) if (r.retry.retried) { const k = r.retry.firstIssues.replace(/[0-9]+行目/g, "N行目").slice(0, 60); byIssue[k] = (byIssue[k] || 0) + 1; }
    console.log("  初回の検出内容:");
    for (const [k, n] of Object.entries(byIssue).sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(3)}  ${k}`);
}
console.log("--- 失敗種別（件数。1件が複数種別に当たることがある） ---");
for (const [k, n] of Object.entries(kindCount).sort((a, b) => b[1] - a[1])) console.log(`${k.padEnd(28)} ${n}`);
writeFileSync(OUT, JSON.stringify({ model: LLM.model, runs: RUNS, summary: { ok: okN, total: tot, perScn, kindCount, perScnRetry }, results }, null, 2));
console.log("結果: " + OUT);
process.exit(0);
