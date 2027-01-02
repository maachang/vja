// ═══════════════════════════════════════════
// FORM LAYOUT FIX
// AIが出力した画面レイアウトJSON（x/y/w/h）の機械的な座標補正
// ─────────────────────────────────────────────
// 【役割】
// AIはウィジェット座標を自力で計算して出力するが、ボタンの右端計算ミスや
// ウィジェット同士の重なりが起きやすく、プロンプト文言の強化だけでは再発する。
// そのため applyAiFormDesign() の直前にこの関数を通し、コード側で確定的に是正する。
// （_fixArithmeticInFormDesignJson と同じ「コード側の機械的安全網」方針）
//
// 【AIメモ】
// - DOMには一切触れない純粋関数（bun testでevalして検証できる）。
// - x/y/w/hが数値でない要素は触らない（applyAiFormDesign側の既存フォールバックに任せる）。
// - 入力を破壊しない（要素は浅いコピーを返す）。
// - ensureAiFormButtonsは、YAMLのアクション項目に対応するボタンが無い時だけ補う（arrangeAiFormItemsの前に呼ぶ）。
// - 補正は「ボタンの右端整列」→「ラベル+入力のペア垂直中央揃え」→「重なり解消（下方向のみ）」の順。
// - はみ出し補正は applyAiFormDesign 側に既にあるためここでは行わない。
// ═══════════════════════════════════════════
(function () {
    const BTN_GAP = 10;        // ボタン間隔
    const RIGHT_MARGIN = 20;   // フォーム右端の余白
    const LEFT_MARGIN = 20;    // フォーム左端の余白（ボタン整列時の下限）
    const SAME_ROW_DY = 8;     // 「同じ行」とみなすyの差
    const PAIR_TAGS = ["inputtype", "selectBox", "listbox", "checkbox", "radio", "textarea"];

    function _hasRect(it) {
        return it && [it.x, it.y, it.w, it.h].every((v) => typeof v === "number" && Number.isFinite(v));
    }

    // 同じ行にあるボタンが2個以上ある場合だけ、右端から詰め直す
    function _alignButtons(list, formW) {
        const btns = list.filter((it) => it.tag === "button" && _hasRect(it)).sort((a, b) => a.y - b.y);
        const used = new Set();
        btns.forEach((b0) => {
            if (used.has(b0)) return;
            const group = btns.filter((b) => !used.has(b) && Math.abs(b.y - b0.y) <= SAME_ROW_DY);
            group.forEach((b) => used.add(b));
            if (group.length < 2) return;
            group.sort((a, b) => a.x - b.x);
            const n = group.length;
            const avail = formW - LEFT_MARGIN - RIGHT_MARGIN - BTN_GAP * (n - 1);
            const sumW = group.reduce((s, b) => s + b.w, 0);
            if (sumW > avail) {
                // 幅を均等に縮める（左端が余白を割らないように）
                const w = Math.max(20, Math.floor(avail / n));
                group.forEach((b) => { b.w = w; });
            }
            let right = formW - RIGHT_MARGIN;
            for (let i = n - 1; i >= 0; i--) {
                group[i].x = right - group[i].w;
                right = group[i].x - BTN_GAP;
            }
        });
    }

    // 「ラベルの直後に出力された入力系」をペアとして返す（index の組）
    function _findPairs(list) {
        const pairs = [];
        for (let i = 0; i + 1 < list.length; i++) {
            const lbl = list[i], inp = list[i + 1];
            if (lbl.tag !== "label" || !PAIR_TAGS.includes(inp.tag)) continue;
            if (!_hasRect(lbl) || !_hasRect(inp)) continue;
            if (Math.abs(inp.y - lbl.y) > lbl.h + SAME_ROW_DY) continue; // 離れすぎは別物
            pairs.push([i, i + 1]);
            i++;
        }
        return pairs;
    }

    function _unitRect(members) {
        const x1 = Math.min(...members.map((m) => m.x));
        const y1 = Math.min(...members.map((m) => m.y));
        const x2 = Math.max(...members.map((m) => m.x + m.w));
        const y2 = Math.max(...members.map((m) => m.y + m.h));
        return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    function _intersects(a, b) {
        return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    }

    // AI出力のウィジェット配列の座標を機械的に是正して返す
    function arrangeAiFormItems(items, formW, formH) {
        if (!Array.isArray(items)) return items;
        const list = items.map((it) => (it && typeof it === "object" ? { ...it } : it));

        _alignButtons(list, formW);

        // ラベル+入力のペア: 同じ行なら、ラベルを入力の垂直中央へ揃える
        const pairs = _findPairs(list);
        pairs.forEach(([li, ii]) => {
            const lbl = list[li], inp = list[ii];
            if (Math.abs(inp.y - lbl.y) <= SAME_ROW_DY) {
                lbl.y = inp.y + Math.floor((inp.h - lbl.h) / 2);
            }
        });

        // 重なり解消の単位（ペアは1単位として動かす）
        const inPair = new Set();
        const units = [];
        pairs.forEach(([li, ii]) => { inPair.add(li); inPair.add(ii); });
        list.forEach((it, idx) => {
            if (!_hasRect(it)) return;
            if (inPair.has(idx)) {
                const p = pairs.find((pp) => pp[0] === idx);
                if (p) units.push({ members: [list[p[0]], list[p[1]]], fixed: false });
                return;
            }
            units.push({ members: [it], fixed: it.tag === "datagrid" });
        });

        // datagridは動かさず障害物として先に確定し、他は出力順に重ならない位置へ下げる
        const placed = [];
        units.filter((u) => u.fixed).forEach((u) => placed.push(_unitRect(u.members)));
        units.filter((u) => !u.fixed).forEach((u) => {
            const origin = u.members.map((m) => m.y);
            let guard = 0;
            for (;;) {
                const r = _unitRect(u.members);
                const hit = placed.find((p) => _intersects(r, p));
                if (!hit || guard++ > 200) break;
                const dy = hit.y + hit.h - r.y;
                u.members.forEach((m) => { m.y += dy; });
            }
            const after = _unitRect(u.members);
            if (after.y + after.h > formH) {
                // 下げるとフォームから出る場合は何もしない（縮めない）
                u.members.forEach((m, i) => { m.y = origin[i]; });
            }
            placed.push(_unitRect(u.members));
        });

        return list;
    }

    // ---- アクション項目のボタン補完 ----
    // AI(レイアウト生成)が、YAMLのアクション項目に書かれたボタンを出力しないことがあるため、
    // 無いものだけをコードで補う（原因: ボタン領域の無いレイアウトパターンの選択・LLMの出力落ち）。
    const ADD_BTN_W = 85;
    const ADD_BTN_H = 28;
    const ADD_BTN_BOTTOM_MARGIN = 14;
    // 日本語アクション名 → ウィジェット名の英語部分（上から順に最初に一致したもの）
    const ACTION_NAME_MAP = [
        [/検索|絞り込|フィルタ/, "Search"],
        [/新規|追加/, "Add"],
        [/編集|修正/, "Edit"],
        [/メニュー/, "Menu"],
        [/登録|保存|確定|更新/, "Save"],
        [/戻る/, "Back"],
        [/削除/, "Delete"],
        [/閉じる/, "Close"],
        [/キャンセル/, "Cancel"],
        [/クリア|リセット/, "Clear"],
    ];

    function _actionNamesOf(yamlText) {
        const m = String(yamlText || "").match(/アクション項目:[ \t]*\n((?:[ \t]+-.*(?:\n|$))*)/);
        if (!m) return [];
        return m[1].split("\n").filter((l) => /^\s+-/.test(l))
            .map((l) => l.replace(/^\s+-\s*/, "").replace(/:.*$/, "").replace(/ボタン$/, "").trim())
            .filter((a) => a);
    }

    // YAMLのアクション項目に対応するbuttonが無ければ補う。座標は
    // 既存ボタンがあればその行の左隣（後段の右端整列が詰め直す）、無ければ最下部ウィジェットの下。
    function ensureAiFormButtons(items, yamlText, formW, formH) {
        if (!Array.isArray(items)) return items;
        const list = items.slice();
        const actions = _actionNamesOf(yamlText);
        const names = new Set(list.map((it) => it && it.name));
        const uniqueName = (base) => {
            let cand = base, i = 1;
            while (names.has(cand)) cand = base + (++i);
            names.add(cand);
            return cand;
        };
        let seq = 0;
        actions.forEach((act) => {
            const btns = list.filter((it) => it && it.tag === "button");
            const has = btns.some((b) => {
                const t = String(b.text || "").replace(/ボタン$/, "").trim();
                return t && (t.includes(act) || act.includes(t));
            });
            if (has) return;
            const hit = ACTION_NAME_MAP.find(([re]) => re.test(act));
            const name = uniqueName("btn" + (hit ? hit[1] : "Action" + (++seq)));
            const rects = list.filter(_hasRect);
            const rowBtns = btns.filter(_hasRect);
            let x, y;
            if (rowBtns.length > 0) {
                const left = rowBtns.reduce((a, b) => (b.x < a.x ? b : a));
                y = left.y;
                x = Math.max(LEFT_MARGIN, left.x - BTN_GAP - ADD_BTN_W);
            } else {
                const bottom = rects.reduce((mx, it) => Math.max(mx, it.y + it.h), 0);
                y = bottom + BTN_GAP + ADD_BTN_H <= formH ? bottom + BTN_GAP : formH - ADD_BTN_H - ADD_BTN_BOTTOM_MARGIN;
                x = formW - RIGHT_MARGIN - ADD_BTN_W;
            }
            list.push({ tag: "button", name, text: act, x, y, w: ADD_BTN_W, h: ADD_BTN_H });
        });
        return list;
    }

    // ---- 一覧画面の配置（ウィザード専用） ----
    // 一覧画面は、業務アプリで定番の「上=検索、中=表（幅いっぱい）、下=ボタン（右端にメニューへ）」に、コードで並べる（2027-01-03）。
    // AIに任せると、「左:入力/右:表示」の配置で検索欄が表に数px重なり、重なりの解消で表の下へ落ちていた（右端276・表の左端272）。
    // 表が1つの時だけ並べる。それ以外は null（呼び出し側は、AIの座標を補正する従来の処理を使う）。
    // 一覧画面で、画面の定義（YAML）に無い入力欄・見出し・ボタンを取り除く（2027-01-03）。
    // AIは配置の段階で、全カラムの入力欄や「追加」ボタン等を勝手に足すことがある。
    function keepListItemsInYaml(items, yamlText) {
        if (!Array.isArray(items)) return items;
        const sec = String(yamlText || "").match(/入力項目:[ \t]*\n((?:[ \t]+-.*(?:\n|$))*)/);
        const fields = (sec ? sec[1].split("\n") : []).map((l) => l.match(/^\s+-\s*(.+?)\s*(?::\s*(.*))?$/)).filter(Boolean).map((m) => ({ name: m[1], grid: /datagrid/i.test(m[2] || "") }));
        const conds = fields.filter((f) => !f.grid).map((f) => f.name), actions = _actionNamesOf(yamlText), used = new Set();
        const list = items.filter((it) => it && typeof it === "object"), norm = (t) => String(t || "").replace(/[\s:：*＊]/g, "");
        const match = (t, n) => norm(t) !== "" && (norm(t).includes(norm(n)) || norm(n).includes(norm(t)));
        const keep = new Set(), pairs = [];
        list.forEach((it, i) => {
            if (it.tag === "button") {
                const act = actions.find((a) => !used.has(a) && match(it.text, a));
                if (act) { used.add(act); keep.add(it); }
            } else if (it.tag === "label") {
                const next = list[i + 1];
                if (next && PAIR_TAGS.includes(next.tag)) pairs.push([it, next]);
                else if (fields.some((f) => norm(f.name) === norm(it.text))) keep.add(it);
            } else if (it.tag === "datagrid") keep.add(it);
        });
        if (conds.length === 0) return list.filter((it) => keep.has(it));
        // 見出しが定義の項目名と合う組を残す。見出しの無い入力欄は、定義の項目数に足りない分だけ残す
        const ok = pairs.filter(([l]) => conds.some((n) => match(l.text, n)));
        ok.forEach((p) => p.forEach((it) => keep.add(it)));
        const paired = new Set(pairs.flat()), rest = list.filter((it) => !keep.has(it) && !paired.has(it) && it.tag !== "label" && it.tag !== "button");
        rest.slice(0, Math.max(0, conds.length - ok.length)).forEach((it) => keep.add(it));
        // 言い換えた見出し（定義は「キーワード」、配置は「検索語」等）しか無い時は、項目数の分だけ前から残す
        if (ok.length === 0 && rest.length === 0) pairs.slice(0, conds.length).forEach((p) => p.forEach((it) => keep.add(it)));
        return list.filter((it) => keep.has(it));
    }

    // 一覧画面の表の列名が、テーブルに無い名前（在庫数: stockQty）の時、表示名が同じ列の名前（amount）に直す（2027-01-03）。
    // 列名が違うと、データを読み込んでも表に出ない。表示名が「ID」「在庫ID」（テーブルの説明＋ID）の列は主キーとみなす。1つに決まらない列は変えない
    function fixListColumns(items, table) {
        if (!Array.isArray(items) || !table || !Array.isArray(table.columns)) return items;
        const real = new Set(table.columns.map((c) => c.name)), pk = table.columns.filter((c) => c.pk);
        return items.map((it) => {
            if (!it || it.tag !== "datagrid" || !Array.isArray(it.columns)) return it;
            const used = new Set(it.columns.map((c) => c && c.name).filter((n) => real.has(n)));
            return { ...it, columns: it.columns.map((c) => {
                if (!c || !c.name || real.has(c.name)) return c;
                const shown = String(c.displayName || "").trim();
                let hit = shown ? table.columns.filter((t) => t.labelJa === shown) : [];
                if (hit.length === 0 && pk.length === 1 && ["ID", (table.description || "") + "ID"].includes(shown.toUpperCase())) hit = pk;
                if (hit.length !== 1 || used.has(hit[0].name)) return c;
                used.add(hit[0].name);
                return { ...c, name: hit[0].name };
            }) };
        });
    }

    const LIST_M = 16, LIST_ROW_H = 28, LIST_GAP = 8;
    function arrangeListForm(items, formW, formH) {
        if (!Array.isArray(items) || items.filter((it) => it && it.tag === "datagrid").length !== 1) return null;
        const list = items.filter((it) => it && typeof it === "object").map((it) => ({ ...it }));
        const grid = list.find((it) => it.tag === "datagrid"), inner = formW - LIST_M * 2;
        const num = (v, def) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : def);
        const textW = (t) => [...String(t || "")].reduce((w, c) => w + (c.charCodeAt(0) < 256 ? 7 : 13), 0);
        const buttons = list.filter((it) => it.tag === "button");
        buttons.forEach((b) => { b.w = Math.max(84, Math.ceil((textW(b.text) + 24) / 4) * 4); b.h = LIST_ROW_H; });
        const kind = (b) => (/検索|絞り込|フィルタ|クリア|リセット/.test(b.text || "") ? "top" : (/メニュー|戻る|閉じる|終了/.test(b.text || "") ? "right" : "left"));

        // 上段: 「ラベル+入力」を1組として左から並べ、入りきらなければ次の段へ。検索ボタンは最後の組の右
        const units = [], used = new Set([grid, ...buttons]);
        list.forEach((it, i) => {
            if (used.has(it)) return;
            const next = list[i + 1], pair = it.tag === "label" && next && PAIR_TAGS.includes(next.tag) && !used.has(next) ? next : null;
            used.add(it);
            if (pair) used.add(pair);
            const members = pair ? [it, pair] : [it];
            members.forEach((m) => {
                const tall = ["textarea", "listbox", "qrcode", "markdown"].includes(m.tag);
                m.w = m.tag === "label" || m.tag === "checkbox" || m.tag === "radio" ? textW(m.text) + (m.tag === "label" ? 8 : 28) : Math.min(num(m.w, 160), 160);
                m.h = m.tag === "label" ? 24 : (tall ? num(m.h, 60) : LIST_ROW_H);
            });
            units.push(members);
        });
        buttons.filter((b) => kind(b) === "top").forEach((b) => units.push([b]));
        let x = LIST_M, y = LIST_M, rowH = 0;
        units.forEach((u) => {
            const w = u.reduce((a, m) => a + m.w, 0) + LIST_GAP * (u.length - 1);
            if (x > LIST_M && x + w > formW - LIST_M) { x = LIST_M; y += rowH + LIST_GAP; rowH = 0; }
            const h = Math.max(LIST_ROW_H, ...u.map((m) => m.h));
            u.forEach((m) => { m.x = x; m.y = y + (m.tag === "label" ? 2 : 0); x += m.w + LIST_GAP; });
            x += LIST_GAP;
            rowH = Math.max(rowH, h);
        });
        const top = units.length > 0 ? y + rowH + LIST_GAP : LIST_M;

        // 下段: 新規登録・編集・削除・そのほかを左から、メニューへ（戻る・閉じる）を右端から
        const order = (b) => { const i = [/新規|追加|登録/, /編集|修正|変更/, /削除/].findIndex((re) => re.test(b.text || "")); return i < 0 ? 9 : i; };
        const left = buttons.filter((b) => kind(b) === "left").sort((a, b) => order(a) - order(b)), right = buttons.filter((b) => kind(b) === "right");
        const foot = [...left, ...right];
        const sum = foot.reduce((a, b) => a + b.w + LIST_GAP, -LIST_GAP);
        if (sum > inner) foot.forEach((b) => { b.w = Math.floor((inner - LIST_GAP * (foot.length - 1)) / foot.length / 4) * 4; });
        const fy = formH - LIST_M - LIST_ROW_H;
        x = LIST_M;
        left.forEach((b) => { b.x = x; b.y = fy; x += b.w + LIST_GAP; });
        x = formW - LIST_M;
        right.reverse().forEach((b) => { x -= b.w; b.x = x; b.y = fy; x -= LIST_GAP; });

        Object.assign(grid, { x: LIST_M, y: top, w: inner, h: Math.max(LIST_ROW_H * 2, (foot.length > 0 ? fy - 12 : formH - LIST_M) - top) });
        return list;
    }

    // グローバル展開
    Object.assign(window, {
        arrangeAiFormItems,
        ensureAiFormButtons,
        arrangeListForm,
        keepListItemsInYaml,
        fixListColumns,
    });
})();
