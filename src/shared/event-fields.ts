// src/shared/event-fields.ts
// イベント1件が持つ値（YAML・JS・依頼文・解説・解説のハッシュ）の、保存キーの形の共通処理。
// 保存キーの形が、ウィジェット / フォーム / アプリイベントで違うため、その違いはここだけに閉じ込める。
// デザイナー（webview。window.vjaEventFields）と、コンパイル/実行（events-js.ts）で同じ表を使う。
//
// 【AIメモ】
// - 値の読み書き・削除は、必ずこのファイルの関数（デザイナー側は vja-editor-utils.js の getEventField/setEventField/
//   deleteEventFields）を通すこと。各所に `"_js_" + evName` のようなキー組み立てを書かない
//   （付随値を足した時に、削除や列挙で漏れる不具合の元になる。2026-12-04、フォームイベントの削除が `_doc_` 等を消し忘れていた）。
// - 種別を増やす時は EVENT_FIELD_KEYS へ1行足す（削除・列挙の除外は自動で追従する）。
// - 保存キーの形（既存のプロジェクトデータの形）は変えないこと:
//     ウィジェット: w.events[ev] / w.jsCode[ev] / w.docCode[ev] / w.explainCode[ev] / w.explainHash[ev]
//     フォーム    : f.events[ev] / f.events["_js_"+ev] / ["_doc_"+ev] / ["_explain_"+ev] / ["_explainhash_"+ev]
//     アプリ      : appEvents[ev+"_yaml"] / appEvents[ev] / [ev+"_doc"] / [ev+"_explain"] / [ev+"_explainhash"]
// - フォームのevents（f.events）は、イベント名（YAML）と付随キー（_js_等）が同じ連想配列に入る。
//   列挙する側は isFormFieldKey(キー) で付随キーを除外すること。

export type EventFieldKind = "yaml" | "js" | "doc" | "explain" | "explainHash";

// 保存先の持ち主。widget=ウィジェットオブジェクト、form=フォームオブジェクト、app=projectInfo.appEvents
export type EventOwner =
    | { type: "widget"; widget: any }
    | { type: "form"; form: any }
    | { type: "app"; appEvents: any };

// widget: ウィジェット上のフィールド名 / form: f.events のキー接頭辞 / app: appEvents のキー接尾辞
const EVENT_FIELD_KEYS: Record<EventFieldKind, { widget: string; form: string; app: string }> = {
    yaml: { widget: "events", form: "", app: "_yaml" },
    js: { widget: "jsCode", form: "_js_", app: "" },
    doc: { widget: "docCode", form: "_doc_", app: "_doc" },
    explain: { widget: "explainCode", form: "_explain_", app: "_explain" },
    explainHash: { widget: "explainHash", form: "_explainhash_", app: "_explainhash" },
};

const ALL_KINDS = Object.keys(EVENT_FIELD_KEYS) as EventFieldKind[];

// 読む。無ければ空文字
export const getEventField = (owner: EventOwner, evName: string, kind: EventFieldKind): string => {
    const k = EVENT_FIELD_KEYS[kind];
    if (owner.type === "widget") return owner.widget?.[k.widget]?.[evName] || "";
    if (owner.type === "form") return owner.form?.events?.[k.form + evName] || "";
    return owner.appEvents?.[evName + k.app] || "";
};

// 書く。入れ物（w.jsCode / f.events / appEvents）が無ければ作る
export const setEventField = (owner: EventOwner, evName: string, kind: EventFieldKind, text: string): void => {
    const k = EVENT_FIELD_KEYS[kind];
    if (owner.type === "widget") {
        if (!owner.widget[k.widget]) owner.widget[k.widget] = {};
        owner.widget[k.widget][evName] = text;
    } else if (owner.type === "form") {
        if (!owner.form.events) owner.form.events = {};
        owner.form.events[k.form + evName] = text;
    } else {
        owner.appEvents[evName + k.app] = text;
    }
};

// イベント1件の値をすべて消す（YAML・JS・依頼文・解説・ハッシュ）
export const deleteEventFields = (owner: EventOwner, evName: string): void => {
    for (const kind of ALL_KINDS) {
        const k = EVENT_FIELD_KEYS[kind];
        if (owner.type === "widget") { if (owner.widget[k.widget]) delete owner.widget[k.widget][evName]; }
        else if (owner.type === "form") { if (owner.form.events) delete owner.form.events[k.form + evName]; }
        else delete owner.appEvents[evName + k.app];
    }
};

// フォームの events のキーが、イベント名ではなく付随値（_js_等）のキーか。
// （yaml は接頭辞なしでイベント名そのものなので対象外）
export const isFormFieldKey = (key: string): boolean =>
    ALL_KINDS.some((kind) => EVENT_FIELD_KEYS[kind].form !== "" && key.startsWith(EVENT_FIELD_KEYS[kind].form));

// アプリイベント（appEvents）のイベント名を列挙する。appEvents はイベント名（JS）と付随キー（_yaml等の接尾辞付き）が
// 同じ連想配列に入るため、付随キーを除く（接尾辞なしのJS本体のキー = イベント名）。
export const appEventNames = (appEvents: any): string[] => {
    const suffixes = ALL_KINDS.map((kind) => EVENT_FIELD_KEYS[kind].app).filter((x) => x !== "");
    return Object.keys(appEvents || {}).filter((key) => !suffixes.some((sfx) => key.endsWith(sfx)));
};
