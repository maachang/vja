// src/mainview/bridge-common.ts
// bridge.ts / project-bridge.ts 共通ユーティリティ

// ── Pending 型 ───────────────────────────────────────
type Resolver<T> = (v: T) => void;
type Rejecter = (e: Error) => void;
export interface Pending<T> { resolve: Resolver<T>; reject: Rejecter; }

// ── fetch Map 生成ヘルパー ────────────────────────────
export type FetchResult = { ok: boolean; status: number; headers: Record<string, string>; body: string; bodyBase64?: string; error?: string };

export const makeFetchMaps = () => ({
    fetchPendingMap:      new Map<string, Pending<FetchResult>>(),
    fetchAbortPendingMap: new Map<string, Pending<{}>>(),
});

// ── base64 ⇔ バイト列（vja.fetchのバイナリ送受信用） ──
// 大きなバイト列でString.fromCharCode.applyの引数上限に当たらないよう分割して変換する
export const bytesToBase64 = (bytes: Uint8Array): string => {
    let s = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
    }
    return btoa(s);
};
export const base64ToBytes = (b64: string): Uint8Array => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
};

// vja.fetchのoptions.body: テキスト、またはバイナリ（Uint8Array/ArrayBuffer）
export type VjaFetchBody = string | Uint8Array | ArrayBuffer;
export type VjaFetchOptions = {
    method?: string;
    headers?: Record<string, string>;
    body?: VjaFetchBody;
    // "binary"でレスポンス本文をバイナリのまま受け取る（省略時"text"）
    responseType?: "text" | "binary";
};

// ── vja.fetch / vja.fetchAbort 生成ヘルパー ──────────
export const makeVjaFetch = (
    fetchPendingMap: Map<string, Pending<FetchResult>>,
    fetchAbortPendingMap: Map<string, Pending<{}>>,
    sendFetchRequest: (args: { fetchId: string; url: string; method?: string; headers?: Record<string, string>; body?: string; bodyBase64?: string; responseType?: "text" | "binary" }) => void,
    sendFetchAbortRequest: (args: { fetchId: string }) => void,
) => ({
    fetch: (url: string, options: VjaFetchOptions = {}) => {
        const fetchId = crypto.randomUUID();
        const { body, ...rest } = options;
        // バイナリ本文はbase64でBunへ渡す（テキストはこれまでどおりbodyで渡す）
        const bodyArgs: { body?: string; bodyBase64?: string } = {};
        if (typeof body === "string") bodyArgs.body = body;
        else if (body instanceof Uint8Array) bodyArgs.bodyBase64 = bytesToBase64(body);
        else if (body instanceof ArrayBuffer) bodyArgs.bodyBase64 = bytesToBase64(new Uint8Array(body));
        const promise = new Promise<any>((res, rej) => {
            fetchPendingMap.set(fetchId, { resolve: res, reject: rej });
            sendFetchRequest({ fetchId, url, ...rest, ...bodyArgs });
        }).then((r: any) => {
            if (r.error === "AbortError") throw Object.assign(new Error("AbortError"), { name: "AbortError" });
            if (r.error) throw new Error(r.error);
            if (r.bodyBase64 !== undefined) {
                // バイナリ応答: bytes()/arrayBuffer()/blob()で取得。text()/json()はUTF-8として解釈する
                const bytes = base64ToBytes(r.bodyBase64);
                const text = () => new TextDecoder().decode(bytes);
                return {
                    ok: r.ok,
                    status: r.status,
                    headers: r.headers,
                    bytes: () => Promise.resolve(bytes),
                    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
                    blob: () => Promise.resolve(new Blob([bytes])),
                    text: () => Promise.resolve(text()),
                    json: () => Promise.resolve(JSON.parse(text())),
                };
            }
            return {
                ok: r.ok,
                status: r.status,
                headers: r.headers,
                text: () => Promise.resolve(r.body),
                json: () => Promise.resolve(JSON.parse(r.body)),
            };
        });
        (promise as any).fetchId = fetchId;
        return promise;
    },
    fetchAbort: (fetchId: string) => new Promise<any>((res, rej) => {
        fetchAbortPendingMap.set(fetchId, { resolve: res, reject: rej });
        sendFetchAbortRequest({ fetchId });
    }),
});

// ── AWS宛てのwindow.fetchだけをvja.fetch(Bun経由)に差し替える（CORS回避） ──
// webview内のCDN版 AWS SDK は window.fetch で通信するため、バケット側にCORS設定が無いと
// ブラウザに遮断される。送り先がAWSの場合だけ vja.fetch に渡すことで、CORS設定を不要にする。
// AWS以外への通信は元のfetchをそのまま呼ぶ（アプリの他の通信には影響しない）。
// 対象: *.amazonaws.com / *.amazonaws.com.cn / *.api.aws（IPv6対応=デュアルスタック指定時の宛先）。
// 先頭から完全一致のため evilamazonaws.com / amazonaws.com.evil.com は対象外。
export const AWS_HOST_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:amazonaws\.com(?:\.cn)?|api\.aws)$/;

export const makeFetchProxy = (
    origFetch: (input: any, init?: any) => Promise<any>,
    vjaFetch: (url: string, options?: VjaFetchOptions) => Promise<any>,
    hostRegex: RegExp,
    vjaFetchAbort?: (fetchId: string) => Promise<any>,
) => async (input: any, init: any = {}): Promise<any> => {
    // SDK(FetchHttpHandler)は fetch(new Request(url, 設定)) の形で呼ぶため、
    // メソッド/ヘッダー/本文は init ではなく Request オブジェクトからも取り出す
    const isReq = typeof input === "object" && input !== null && typeof input.arrayBuffer === "function";
    const url = typeof input === "string" ? input : (isReq ? input.url : String(input));
    let hostname = "";
    try { hostname = new URL(url).hostname; } catch { return origFetch(input, init); }
    if (!hostRegex.test(hostname)) return origFetch(input, init);

    const method: string = init.method || (isReq ? input.method : "GET");
    const headers: Record<string, string> = {};
    const h = init.headers || (isReq ? input.headers : undefined) || {};
    if (typeof h.forEach === "function") h.forEach((v: string, k: string) => { headers[k] = v; });
    else if (Array.isArray(h)) h.forEach(([k, v]: [string, string]) => { headers[k] = v; });
    else Object.assign(headers, h);

    // 本文: 文字列/バイナリ/Blob/ストリームをvja.fetchが受け取れる形(文字列またはバイト列)へ
    let body: any = init.body;
    if (body === undefined && isReq && method !== "GET" && method !== "HEAD") {
        const ab = await input.clone().arrayBuffer();
        body = ab.byteLength ? new Uint8Array(ab) : undefined;
    } else if (body !== undefined && body !== null && typeof body !== "string"
        && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer)) {
        if (typeof body.getReader === "function") body = new Uint8Array(await new Response(body).arrayBuffer());
        else if (typeof Blob !== "undefined" && body instanceof Blob) body = new Uint8Array(await body.arrayBuffer());
        else if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) body = body.toString();
        else return origFetch(input, init); // FormData等は変換できないため差し替えない
    }
    if (body === null) body = undefined;

    const signal = init.signal || (isReq ? input.signal : undefined);
    if (signal?.aborted) throw Object.assign(new Error("AbortError"), { name: "AbortError" });

    const p: any = vjaFetch(url, { method, headers, body, responseType: "binary" });
    if (signal && vjaFetchAbort && p.fetchId) {
        signal.addEventListener("abort", () => { vjaFetchAbort(p.fetchId); }, { once: true });
    }
    let res: any;
    try {
        res = await p;
    } catch (e: any) {
        if (e?.name === "AbortError") throw e;
        // ブラウザのfetchはネットワーク失敗をTypeErrorで返す
        throw new TypeError(e?.message || "Failed to fetch");
    }
    const bytes = await res.bytes();
    const noBody = [101, 204, 205, 304].includes(res.status) || method === "HEAD";
    return new Response(noBody ? null : bytes, { status: res.status, headers: res.headers });
};

// ── fetchResult / fetchAbortResult ハンドラ生成ヘルパー ──
export const makeFetchResultHandlers = (
    fetchPendingMap: Map<string, Pending<FetchResult>>,
    fetchAbortPendingMap: Map<string, Pending<{}>>,
) => ({
    fetchResult: (v: any) => {
        const p = fetchPendingMap.get(v.fetchId);
        if (p) { fetchPendingMap.delete(v.fetchId); p.resolve(v); }
    },
    fetchAbortResult: (v: any) => {
        const p = fetchAbortPendingMap.get(v.fetchId);
        if (p) { fetchAbortPendingMap.delete(v.fetchId); p.resolve(v); }
    },
});

// ── db/file/dir RPCラッパー生成ヘルパー ──────────────
// bridge.ts（デザイナー本体）/ project-bridge.ts（プロジェクト実行）の両方で、
// requestsプロキシ(r = _ev.rpc.request)への薄いラッパーの中身まで完全に
// 重複していたため、ここに共通化する。
// 【注意】dbはquery/execute/transactionの3つのみ共通化している。initや、
// project-bridge.ts固有のclearTable/tables/exportCsv等の派生ヘルパーは
// dbの土台が違う（プロジェクト実行専用のテーブル操作）ため、
// 呼び出し元でそれぞれ個別に組み立てる。
export const makeDbWrappers = (r: any) => ({
    query: (sql: string, params?: any[]) =>
        r.dbQueryRequest({ sql, params }).then((res: any) => res.rows),
    execute: (sql: string, params?: any[]) =>
        r.dbExecuteRequest({ sql, params }).then((res: any) => res.ok ? res.result : null),
    transaction: (statements: { sql: string; params?: any[] }[]) =>
        r.dbTransactionRequest({ statements }).then((res: any) => res.ok),
});

export const makeFileWrappers = (r: any) => ({
    read: (path: string) =>
        r.fileReadRequest({ path }).then((res: any) => res.ok ? res.content : null),
    write: (path: string, content: string) =>
        r.fileWriteRequest({ path, content }).then((res: any) => res.ok),
    readBytes: (path: string) =>
        r.fileReadBytesRequest({ path }).then((res: any) => res.data ? new Uint8Array(res.data) : null),
    // Uint8Array/number[]のどちらで渡されても送信できるようArray.fromで正規化する
    writeBytes: (path: string, data: Uint8Array | number[]) =>
        r.fileWriteBytesRequest({ path, data: Array.from(data) }).then((res: any) => res.ok),
    exists: (path: string) =>
        r.fileExistsRequest({ path }).then((res: any) => res.value),
    delete: (path: string) =>
        r.fileDeleteRequest({ path }).then((res: any) => res.ok),
    copy: (src: string, dest: string) =>
        r.fileCopyRequest({ src, dest }).then((res: any) => res.ok),
});

export const makeDirWrappers = (r: any) => ({
    create: (path: string) =>
        r.dirCreateRequest({ path }).then((res: any) => res.ok),
    delete: (path: string) =>
        r.dirDeleteRequest({ path }).then((res: any) => res.ok),
    list: (path: string) =>
        r.dirListRequest({ path }).then((res: any) => res.entries),
    exists: (path: string) =>
        r.dirExistsRequest({ path }).then((res: any) => res.value),
});

// vja.os（外部プログラムの起動）。open=開けたらtrue、run=終了まで待って{ok,exitCode,stdout,stderr}（起動できなければok=false）
export const makeOsWrappers = (r: any) => ({
    open: (target: string) =>
        r.osOpenRequest({ target }).then((res: any) => res.ok),
    run: (command: string, args?: string[]) =>
        r.osRunRequest({ command, args }).then((res: any) => ({
            ok: res.ok, exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr,
        })),
});

// vja.report（帳票）。
// pdf=帳票定義(名前)＋データ({head, tables:{表名:[行…]}})からPDFを作り、{ok,path,error}を返す。保存先を省略すると一時ファイル（同名の保存先は上書き）。
// begin=入力用のオブジェクトを作る（帳票の名前一覧を取得するのでawaitが要る）。field/cell/row/size/isLimited/pdf。
export const makeReportWrappers = (r: any) => {
    const pdf = (name: string, data?: { head?: Record<string, any>; tables?: Record<string, any[]> }, savePath?: string) =>
        r.reportPdfRequest({ name, head: data?.head, tables: data?.tables, savePath }).then((res: any) => ({
            ok: res.ok, path: res.path, error: res.error,
        }));
    return {
        pdf,
        begin: async (name: string) => {
            const res = await r.reportSchemaRequest({ name });
            if (!res.ok) throw new Error(res.error);
            return makeReportDoc(res.schema, (data, savePath) => pdf(name, data, savePath));
        },
    };
};

// 帳票の入力用オブジェクト。入力の関数は同期で、値をその場で貯めるだけ。名前・行番号・行数の誤りは、入力の時点で例外にする
// （帳票の名前一覧 schema と照合。メッセージに、有効な名前の一覧を添える）。表の行番号は0始まりで、飛んだ行は空行で埋める。
// 【AIメモ】field/cellなどの名前は、AIが書く vja.report.begin(...) の戻り値に対する呼び出し。vja.で始まらないため、
//  生成コードのAPI名検査（getVjaApiWhitelist）には掛からない。
export const makeReportDoc = (
    schema: { fields: string[]; computed?: string[]; tables: { name: string; columns: string[]; limit: number }[] },
    pdfFn: (data: { head: Record<string, any>; tables: Record<string, Record<string, any>[]> }, savePath?: string) => Promise<any>,
) => {
    const head: Record<string, any> = {};
    const rows: Record<string, Record<string, any>[]> = {};
    const table = (t: string) => {
        const x = schema.tables.find((a) => a.name === t);
        if (!x) throw new Error(`表「${t}」はありません（ある表: ${schema.tables.map((a) => a.name).join(", ") || "なし"}）`);
        return x;
    };
    const column = (x: { name: string; columns: string[] }, c: string) => {
        if (!x.columns.includes(c)) throw new Error(`表「${x.name}」に列「${c}」はありません（ある列: ${x.columns.join(", ")}）`);
    };
    const rowAt = (x: { name: string; limit: number }, n: number) => {
        if (!Number.isInteger(n) || n < 0) throw new Error(`表「${x.name}」の行番号は0以上の整数で指定してください（${n}）`);
        if (x.limit >= 0 && n >= x.limit) throw new Error(`表「${x.name}」は${x.limit}行までです（行番号は0〜${x.limit - 1}。${n}は範囲外です）`);
        const arr = rows[x.name] || (rows[x.name] = []);
        while (arr.length <= n) arr.push({});
        return arr[n];
    };
    return {
        field: (name: string, value: any) => {
            if ((schema.computed || []).includes(name)) throw new Error(`差し込み「${name}」は税の集計で自動計算されるため、渡せません`);
            if (!schema.fields.includes(name)) throw new Error(`差し込み「${name}」はありません（ある名前: ${schema.fields.join(", ") || "なし"}）`);
            head[name] = value;
        },
        cell: (t: string, row: number, col: string, value: any) => {
            const x = table(t);
            column(x, col);
            rowAt(x, row)[col] = value;
        },
        row: (t: string, row: number, values: Record<string, any>) => {
            const x = table(t);
            if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error(`表「${t}」の行は {列名: 値} のオブジェクトで指定してください`);
            for (const c of Object.keys(values)) column(x, c);
            Object.assign(rowAt(x, row), values);
        },
        // 行数が固定の表はその行数、上限が無い表(一覧ページ)は -1
        size: (t: string) => table(t).limit,
        isLimited: (t: string) => table(t).limit >= 0,
        pdf: (savePath?: string) => pdfFn({ head, tables: rows }, savePath),
    };
};

// ── ダイアログ（showDialog/showConfirm）生成ヘルパー ──
// bridge.ts / project-bridge.ts の両方で、フロント側 #dialog-root を使った
// ダイアログ表示ロジックが重複していたため共通化する。
export const makeDialogHelpers = (w: any) => ({
    showDialog: (message: string) =>
        new Promise<void>((resolve) => {
            // ダイアログ表示中にローディングオーバーレイが重なって見えなく
            // なる問題があったため、ダイアログ表示前に自動的にローディングを
            // OFFにする。必要であれば呼び出し側（生成コード）が再度ONにする。
            w.vja?.ui?.loading?.(false);
            w.showVjaAlert?.(message, () => resolve());
        }),
    showConfirm: (message: string) =>
        new Promise<boolean>((resolve) => {
            w.vja?.ui?.loading?.(false);
            w.showVjaDialog?.(message, (confirmed: boolean) => resolve(confirmed));
        }),
    // 入力欄つきダイアログ。OKなら入力した文字列、キャンセルなら null を返す。
    // 【AIメモ】showVjaPrompt（vja-runtime.js）はキャンセル時にコールバックへfalseを渡す
    // （確認ダイアログと共通の_onVjaDialogCancelを使うため）。ここで文字列以外はnullへ統一する。
    showPrompt: (message: string, defaultValue?: string) =>
        new Promise<string | null>((resolve) => {
            w.vja?.ui?.loading?.(false);
            w.showVjaPrompt?.(message, defaultValue ?? "", (v: any) => resolve(typeof v === "string" ? v : null));
        }),
});



// ── 実行時エラー（実行ウィンドウ→デザイナーへ報告される内容。2026-10-07追加） ──
// 【AIメモ】実行側の生成コードは src/bun/runtime-error-snippet.ts。ここはデザイナー側の受け取り・一覧管理。
export type RuntimeErrorReport = {
    kind: "thrown" | "swallowed"; formName: string; widgetName: string; eventName: string;
    name: string; message: string; line: number | null; column: number | null;
    stack: string; excerpt: string; time: number;
};
export type RuntimeErrorEntry = RuntimeErrorReport & { count: number };
export const RUNTIME_ERRORS_MAX = 50;

// 受け取った生データを検証・整形する。必須項目（widgetName/eventName/message）が無ければnull。
export const normalizeRuntimeError = (raw: any): RuntimeErrorReport | null => {
    if (!raw || typeof raw !== "object") return null;
    const s = (v: any, max: number) => String(v ?? "").slice(0, max);
    const widgetName = s(raw.widgetName, 200), eventName = s(raw.eventName, 100), message = s(raw.message, 500);
    if (!widgetName || !eventName || !message) return null;
    const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
        kind: raw.kind === "swallowed" ? "swallowed" : "thrown",
        formName: s(raw.formName, 200), widgetName, eventName, name: s(raw.name, 100), message,
        line: num(raw.line), column: num(raw.column),
        stack: s(raw.stack, 2000), excerpt: s(raw.excerpt, 2000),
        time: num(raw.time) ?? Date.now(),
    };
};

// 一覧へ追加する。同じ（フォーム・ウィジェット・イベント・種別・メッセージ・行）は新規にせず、
// 件数を増やして先頭へ移す。上限を超えたら古いものから捨てる。
export const addRuntimeError = (list: RuntimeErrorEntry[], r: RuntimeErrorReport, max = RUNTIME_ERRORS_MAX): RuntimeErrorEntry[] => {
    const k = (x: RuntimeErrorReport) => [x.formName, x.widgetName, x.eventName, x.kind, x.message, x.line].join("\u0000");
    const i = list.findIndex((x) => k(x) === k(r));
    const next: RuntimeErrorEntry[] = i >= 0
        ? [{ ...r, count: list[i].count + 1 }, ...list.slice(0, i), ...list.slice(i + 1)]
        : [{ ...r, count: 1 }, ...list];
    return next.slice(0, max);
};
