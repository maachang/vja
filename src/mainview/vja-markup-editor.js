/* ═══════════════════════════════════════════════════════════════
   vja-markup-editor.js — 記法（マークアップ）本文の編集ポップアップ（共通部品）
   ─────────────────────────────────────────────────────────────
   左=入力欄、右=仕上がりのプレビュー、上=装飾ボタン。ボタンは選んだ範囲に記法を挿入する（人は記法を覚えなくてよい）。
   使うところ: 帳票のテキスト部品（vja-report-canvas.js の rptEditText。記法=Markdown基本＋BBCode＋{{差し込み}}）、
              フォームのマークダウンウィジェット（このファイルの openWidgetMdEditor。記法=標準Markdown＋HTML）。
   【依存】vja-modal.js（showModal/mhdrHTML/mfootHTML/closeModal）, vja-table-validation.js（makePvSel）, vja-defs.js（showToast等）
   【提供するもの】openMarkupEditor / markupEditorOk / mkPick / openWidgetMdEditor

   【AIメモ】
   - 入力中は画面全体を作り直さない。OKで onOk を1回だけ呼ぶ（呼び出し側が反映・再描画する）。
   - ボタンは mousedown で動かし preventDefault する（入力欄の選択範囲を保つため）。
   - 選択欄はフォームと同じ makePvSel。ネイティブの<select>は白地に灰色文字になるため使わない（2026-12-06、ポップアップで実際に起きた）。
     選んだら記法を入れて、表示は見出し（「フォント」等）に戻す（pvSelPickが表示を選んだ値に変えた後にコールバックが呼ばれる）。
═══════════════════════════════════════════════════════════════ */

let _mkOpts = null;      // 開いているエディタの設定
let _mkPickFns = {};     // 選択欄の選択時の関数（エディタを開くたびに作り直す）
let _mkSelCnt = 0;

function mkPick(id, v) {
    const fn = _mkPickFns[id];
    if (fn) fn(v);
}

// 選択欄（makePvSel）。選ぶと fn(値) を呼び、表示は label に戻す
function _mkSelect(label, options, fn) {
    const id = "mksel_" + ++_mkSelCnt;
    const opts = [["", label], ...options].map(([v, t]) => ({ value: String(v), label: String(t) }));
    const holder = document.createElement("div");
    holder.innerHTML = makePvSel(id, opts, "", "mkPick('" + id + "',{value})");
    const el = holder.firstElementChild;
    _mkPickFns[id] = (v) => {
        if (v) fn(v);
        const sp = el.querySelector(".pv-sel-btn span:first-child");
        if (sp) sp.textContent = label;
    };
    el.title = label;
    return el;
}

// o: { title, text, help, render(previewEl, text), validate(text)=>string[], onOk(text), toolbar(tb) }
//   tb = { btn(label,title,fn,css), sel(label,[[値,表示]],fn), color(title,defaultColor,fn), input(placeholder)=>input要素,
//          wrap(open,close), insert(txt), linePrefix(prefix) }
function openMarkupEditor(o) {
    _mkOpts = o;
    _mkPickFns = {};
    showModal(mhdrHTML(o.title || "本文の編集") + '<div class="mbody" id="mk-body"></div>'
        + mfootHTML([{ label: "キャンセル", action: "closeModal()" }, { label: "OK", cls: "pri", action: "markupEditorOk()" }]), "mk-modal");
    const body = $("mk-body");
    const ta = document.createElement("textarea");
    ta.id = "mk-ta"; ta.className = "pv-input mk-ta"; ta.value = o.text || ""; ta.spellcheck = false;
    const prev = document.createElement("div");
    prev.className = "mk-prev";
    const errBox = document.createElement("div");
    errBox.className = "mk-err";
    const refresh = () => {
        o.render(prev, ta.value);
        errBox.textContent = (o.validate ? o.validate(ta.value) : []).join(" / ");
    };
    ta.addEventListener("input", refresh);

    const put = (v, selS, selE) => { ta.value = v; ta.focus(); ta.setSelectionRange(selS, selE); refresh(); };
    const wrap = (open, close) => {
        const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
        put(v.slice(0, s) + open + v.slice(s, e) + close + v.slice(e), s + open.length, e + open.length);
    };
    const insert = (txt) => {
        const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
        put(v.slice(0, s) + txt + v.slice(e), s + txt.length, s + txt.length);
    };
    // 選択した行(複数可)の行頭を、見出し/箇条書きの印に置き換える（同じ印がすでにあれば外す）
    const linePrefix = (prefix) => {
        const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
        const a = v.lastIndexOf("\n", s - 1) + 1;
        let b = v.indexOf("\n", e); if (b < 0) b = v.length;
        const lines = v.slice(a, b).split("\n");
        const allHave = lines.every((l) => l.startsWith(prefix));
        const out = lines.map((l) => { const bare = l.replace(/^(#{1,3}\s+|-\s+)/, ""); return allHave ? bare : prefix + bare; }).join("\n");
        put(v.slice(0, a) + out + v.slice(b), a, a + out.length);
    };
    const bar = document.createElement("div");
    bar.className = "mk-bar";
    const tb = {
        wrap, insert, linePrefix,
        btn: (label, title, fn, css) => {
            const b = document.createElement("button");
            b.className = "rpt-tg mk-btn"; b.textContent = label; b.title = title;
            if (css) b.style.cssText = css;
            b.addEventListener("mousedown", (ev) => { ev.preventDefault(); fn(); });
            bar.appendChild(b);
        },
        sel: (label, options, fn) => bar.appendChild(_mkSelect(label, options, fn)),
        color: (title, def, fn) => {
            const c = document.createElement("input");
            c.type = "color"; c.value = def; c.title = title; c.className = "mk-col";
            c.addEventListener("change", () => fn(c.value));
            bar.appendChild(c);
        },
        input: (placeholder) => {
            const i = document.createElement("input");
            i.type = "text"; i.className = "pv-input mk-new"; i.placeholder = placeholder;
            bar.appendChild(i);
            return i;
        },
    };
    if (o.toolbar) o.toolbar(tb);

    const split = document.createElement("div");
    split.className = "mk-split";
    split.appendChild(ta); split.appendChild(prev);
    body.appendChild(bar); body.appendChild(split); body.appendChild(errBox);
    if (o.help) { const h = document.createElement("div"); h.className = "rpt-note"; h.textContent = o.help; body.appendChild(h); }
    refresh(); ta.focus();
}

function markupEditorOk() {
    const o = _mkOpts, ta = $("mk-ta");
    if (!o || !ta) return;
    const errs = o.validate ? o.validate(ta.value) : [];
    if (errs.length) { showToast("記法に誤りがあります: " + errs[0], 5000); return; }
    const v = ta.value;
    _mkOpts = null;
    closeModal();
    o.onOk(v);
}

// フォームのマークダウンウィジェットの本文の編集。記法は標準Markdown（描画は marked）。
// 色・サイズ・フォント・下線は、Markdownの定番であるHTML（<span style>・<u>）で入れる（markedはHTMLをそのまま通す）
function openWidgetMdEditor(wid) {
    const w = getWidget(wid);
    if (!w) return;
    openMarkupEditor({
        title: "マークダウンの編集",
        text: w.props.text || "",
        help: "見出し: # 大 / ## 中 / ### 小　箇条書き: - 項目　**太字** *斜体* ~~取り消し線~~ [表示](URL)　色・サイズ・フォント・下線はボタンで入ります（HTMLの<span style>・<u>）。表やコードブロックも書けます。",
        render: (el, text) => {
            el.style.background = w.props.bg || "#ffffff";
            el.style.color = w.props.fg || "#000000";
            el.style.fontSize = (w.props.fontSize || 12) + "px";
            el.innerHTML = window.marked ? window.marked.parse(text || "") : esc(text || "");
        },
        onOk: (v) => {
            const cur = getWidget(wid);
            if (!cur) return;
            pushUndo();
            cur.props.text = v;
            renderWidget(cur, false);
            applyWPos($("w" + wid), cur);
            renderProps();
        },
        toolbar: (tb) => {
            tb.btn("H1", "見出し1", () => tb.linePrefix("# ")); tb.btn("H2", "見出し2", () => tb.linePrefix("## ")); tb.btn("H3", "見出し3", () => tb.linePrefix("### "));
            tb.btn("・", "箇条書き", () => tb.linePrefix("- "));
            tb.btn("B", "太字", () => tb.wrap("**", "**"), "font-weight:bold"); tb.btn("I", "斜体", () => tb.wrap("*", "*"), "font-style:italic");
            tb.btn("U", "下線", () => tb.wrap("<u>", "</u>"), "text-decoration:underline"); tb.btn("S", "取り消し線", () => tb.wrap("~~", "~~"), "text-decoration:line-through");
            tb.btn("🔗", "リンク（選んだ文字に付ける）", () => tb.wrap("[", "](https://)"));
            tb.sel("フォント", [["sans-serif", "ゴシック"], ["serif", "明朝"], ["monospace", "等幅"]], (v) => tb.wrap('<span style="font-family:' + v + '">', "</span>"));
            tb.sel("サイズ", [10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40].map((n) => [String(n), n + "px"]), (v) => tb.wrap('<span style="font-size:' + v + 'px">', "</span>"));
            tb.color("文字の色（選んだ範囲に付ける）", "#cc0000", (c) => tb.wrap('<span style="color:' + c + '">', "</span>"));
        },
    });
}

Object.assign(window, { openMarkupEditor, markupEditorOk, mkPick, openWidgetMdEditor });
