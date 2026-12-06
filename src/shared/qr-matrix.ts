// src/shared/qr-matrix.ts
// QRコードの行列（暗いマス=true）を作る純粋関数。誤り訂正レベルはL固定・8ビットバイト(UTF-8)のみ・型番1〜40。
// PDF（src/bun/report-pdf.ts）とデザイナーの帳票キャンバスの両方が使う（DOMを使わないため、bunでも動く）。
//
// 【AIメモ】
// - アルゴリズム（マスク選択・減点の数え方・型番/形式情報）は、フォームのQRコードウィジェットが使う
//   src/mainview/qrcode.js（davidshimjs/qrcodejs）と同じ結果になるよう移したもの。qr-matrix.test.ts が、
//   qrcode.js本体を読み込んで全マスの一致を確かめている（同梱ライブラリを更新したらテストで差が分かる）。
// - qrcode.jsは、非ASCIIの文字を含むとUTF-8のBOM(EF BB BF)を先頭へ足す癖がある。こちらはBOMを付けない
//   標準のUTF-8にする（読み取り側で文字化けしにくい）。そのためASCIIだけの文字列で完全一致を確かめている。
// - 型番は、必要なビット数が収まる最小のもの。qrcode.jsは常に「長さ+3」で型番を選ぶ癖がある（_getUTF8Lengthの
//   比較ミスでBOM分の3バイトを常に足す）ため、容量ぎりぎりの長さ（例: 14〜17バイト）だけ型番が1つ大きくなる。
//   標準の容量どおりに選ぶこちらが正しい。テストは、境界から離れた長さで全マス一致を確かめる。

// 型番ごとのブロック構成（レベルL）: [個数, 総コード語数, データコード語数] を1〜2組
const RS_L: number[][] = [[1,26,19],[1,44,34],[1,70,55],[1,100,80],[1,134,108],[2,86,68],[2,98,78],[2,121,97],[2,146,116],[2,86,68,2,87,69],[4,101,81],[2,116,92,2,117,93],[4,133,107],[3,145,115,1,146,116],[5,109,87,1,110,88],[5,122,98,1,123,99],[1,135,107,5,136,108],[5,150,120,1,151,121],[3,141,113,4,142,114],[3,135,107,5,136,108],[4,144,116,4,145,117],[2,139,111,7,140,112],[4,151,121,5,152,122],[6,147,117,4,148,118],[8,132,106,4,133,107],[10,142,114,2,143,115],[8,152,122,4,153,123],[3,147,117,10,148,118],[7,146,116,7,147,117],[5,145,115,10,146,116],[13,145,115,3,146,116],[17,145,115],[17,145,115,1,146,116],[13,145,115,6,146,116],[12,151,121,7,152,122],[6,151,121,14,152,122],[17,152,122,4,153,123],[4,152,122,18,153,123],[20,147,117,4,148,118],[19,148,118,6,149,119]];
// 位置合わせパターンの中心座標（型番1〜40）
const POS: number[][] = [[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50],[6,30,54],[6,32,58],[6,34,62],[6,26,46,66],[6,26,48,70],[6,26,50,74],[6,30,54,78],[6,30,56,82],[6,30,58,86],[6,34,62,90],[6,28,50,72,94],[6,26,50,74,98],[6,30,54,78,102],[6,28,54,80,106],[6,32,58,84,110],[6,30,58,86,114],[6,34,62,90,118],[6,26,50,74,98,122],[6,30,54,78,102,126],[6,26,52,78,104,130],[6,30,56,82,108,134],[6,34,60,86,112,138],[6,30,58,86,114,142],[6,34,62,90,118,146],[6,30,54,78,102,126,150],[6,24,50,76,102,128,154],[6,28,54,80,106,132,158],[6,32,58,84,110,136,162],[6,26,54,82,110,138,166],[6,30,58,86,114,142,170]];

const EXP: number[] = new Array(256), LOG: number[] = new Array(256);
for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
for (let i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;
const gexp = (n: number): number => { while (n < 0) n += 255; while (n >= 256) n -= 255; return EXP[n]; };

// 多項式（先頭が最高次）
const polyMul = (a: number[], b: number[]): number[] => {
    const r = new Array(a.length + b.length - 1).fill(0);
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] ^= gexp(LOG[a[i]] + LOG[b[j]]);
    return r;
};
// 誤り訂正コード語（data を生成多項式で割った余り）
const ecWords = (data: number[], ecCount: number): number[] => {
    let g = [1];
    for (let i = 0; i < ecCount; i++) g = polyMul(g, [1, gexp(i)]);
    const num = data.concat(new Array(ecCount).fill(0));
    for (let i = 0; i < data.length; i++) {
        const c = num[i];
        if (c === 0) continue;
        const ratio = LOG[c];
        for (let j = 0; j < g.length; j++) num[i + j] ^= gexp(LOG[g[j]] + ratio);
    }
    return num.slice(data.length);
};

const bchDigit = (d: number): number => { let n = 0; while (d !== 0) { n++; d >>>= 1; } return n; };
const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);
const bchTypeInfo = (data: number): number => {
    let d = data << 10;
    while (bchDigit(d) - bchDigit(G15) >= 0) d ^= G15 << (bchDigit(d) - bchDigit(G15));
    return ((data << 10) | d) ^ G15_MASK;
};
const bchTypeNumber = (data: number): number => {
    let d = data << 12;
    while (bchDigit(d) - bchDigit(G18) >= 0) d ^= G18 << (bchDigit(d) - bchDigit(G18));
    return (data << 12) | d;
};
const maskOf = (p: number, i: number, j: number): boolean => {
    switch (p) {
        case 0: return (i + j) % 2 === 0;
        case 1: return i % 2 === 0;
        case 2: return j % 3 === 0;
        case 3: return (i + j) % 3 === 0;
        case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
        case 5: return ((i * j) % 2) + ((i * j) % 3) === 0;
        case 6: return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
        default: return (((i * j) % 3) + ((i + j) % 2)) % 2 === 0;
    }
};

const blocksOf = (version: number): { total: number; data: number }[] => {
    const t = RS_L[version - 1], out: { total: number; data: number }[] = [];
    for (let i = 0; i < t.length / 3; i++) for (let j = 0; j < t[i * 3]; j++) out.push({ total: t[i * 3 + 1], data: t[i * 3 + 2] });
    return out;
};

// 入れられる最大のバイト数（型番40・レベルL）
export const QR_MAX_BYTES = 2953;

type Modules = (boolean | null)[][];

const build = (version: number, codewords: number[], mask: number, test: boolean): Modules => {
    const n = version * 4 + 17;
    const m: Modules = Array.from({ length: n }, () => new Array(n).fill(null));
    const probe = (row: number, col: number) => {
        for (let r = -1; r <= 7; r++) {
            if (row + r <= -1 || n <= row + r) continue;
            for (let c = -1; c <= 7; c++) {
                if (col + c <= -1 || n <= col + c) continue;
                m[row + r][col + c] = (0 <= r && r <= 6 && (c === 0 || c === 6)) || (0 <= c && c <= 6 && (r === 0 || r === 6)) || (2 <= r && r <= 4 && 2 <= c && c <= 4);
            }
        }
    };
    probe(0, 0); probe(n - 7, 0); probe(0, n - 7);
    const pos = POS[version - 1];
    for (const row of pos) for (const col of pos) {
        if (m[row][col] !== null) continue;
        for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) m[row + r][col + c] = r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0);
    }
    for (let r = 8; r < n - 8; r++) if (m[r][6] === null) m[r][6] = r % 2 === 0;
    for (let c = 8; c < n - 8; c++) if (m[6][c] === null) m[6][c] = c % 2 === 0;
    // 形式情報（レベルL=1）
    const bits = bchTypeInfo((1 << 3) | mask);
    for (let i = 0; i < 15; i++) {
        const mod = !test && ((bits >> i) & 1) === 1;
        if (i < 6) m[i][8] = mod; else if (i < 8) m[i + 1][8] = mod; else m[n - 15 + i][8] = mod;
        if (i < 8) m[8][n - i - 1] = mod; else if (i < 9) m[8][15 - i - 1 + 1] = mod; else m[8][15 - i - 1] = mod;
    }
    m[n - 8][8] = !test;
    if (version >= 7) {
        const vb = bchTypeNumber(version);
        for (let i = 0; i < 18; i++) {
            const mod = !test && ((vb >> i) & 1) === 1;
            m[Math.floor(i / 3)][(i % 3) + n - 8 - 3] = mod;
            m[(i % 3) + n - 8 - 3][Math.floor(i / 3)] = mod;
        }
    }
    // データの配置（右下から2列ずつ、上下に折り返す）
    let inc = -1, row = n - 1, bitIndex = 7, byteIndex = 0;
    for (let col = n - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (;;) {
            for (let c = 0; c < 2; c++) {
                if (m[row][col - c] === null) {
                    let dark = false;
                    if (byteIndex < codewords.length) dark = ((codewords[byteIndex] >>> bitIndex) & 1) === 1;
                    if (maskOf(mask, row, col - c)) dark = !dark;
                    m[row][col - c] = dark;
                    bitIndex--;
                    if (bitIndex === -1) { byteIndex++; bitIndex = 7; }
                }
            }
            row += inc;
            if (row < 0 || n <= row) { row -= inc; inc = -inc; break; }
        }
    }
    return m;
};

// 減点（小さいほど読み取りやすい）。qrcode.jsと同じ数え方
const lostPoint = (m: Modules): number => {
    const n = m.length, d = (r: number, c: number) => m[r][c] === true;
    let lp = 0;
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
        let same = 0;
        const dark = d(row, col);
        for (let r = -1; r <= 1; r++) {
            if (row + r < 0 || n <= row + r) continue;
            for (let c = -1; c <= 1; c++) {
                if (col + c < 0 || n <= col + c) continue;
                if (r === 0 && c === 0) continue;
                if (dark === d(row + r, col + c)) same++;
            }
        }
        if (same > 5) lp += 3 + same - 5;
    }
    for (let row = 0; row < n - 1; row++) for (let col = 0; col < n - 1; col++) {
        const cnt = (d(row, col) ? 1 : 0) + (d(row + 1, col) ? 1 : 0) + (d(row, col + 1) ? 1 : 0) + (d(row + 1, col + 1) ? 1 : 0);
        if (cnt === 0 || cnt === 4) lp += 3;
    }
    for (let row = 0; row < n; row++) for (let col = 0; col < n - 6; col++)
        if (d(row, col) && !d(row, col + 1) && d(row, col + 2) && d(row, col + 3) && d(row, col + 4) && !d(row, col + 5) && d(row, col + 6)) lp += 40;
    for (let col = 0; col < n; col++) for (let row = 0; row < n - 6; row++)
        if (d(row, col) && !d(row + 1, col) && d(row + 2, col) && d(row + 3, col) && d(row + 4, col) && !d(row + 5, col) && d(row + 6, col)) lp += 40;
    let dark = 0;
    for (let col = 0; col < n; col++) for (let row = 0; row < n; row++) if (d(row, col)) dark++;
    lp += (Math.abs((100 * dark) / n / n - 50) / 5) * 10;
    return lp;
};

// QRコードのSVG文字列（viewBoxは周囲の余白4マスつきの正方形。暗いマスは黒、背景は塗らない=置いた先の背景が見える）。
// フォームのQRコードウィジェット（デザイナーのプレビューと、実行時の画面）と帳票のキャンバスが使う。
// 入りきらない長さは例外（makeQrMatrixと同じ）
export const makeQrSvg = (text: string): string => {
    const m = makeQrMatrix(text), n = m.length;
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" width="100%" height="100%" shape-rendering="crispEdges" style="pointer-events:none"><path d="${d}" fill="#000"/></svg>`;
};

// 文字列からQRコードの行列を作る（[行][列]、暗いマス=true）。入りきらない長さはエラー
export const makeQrMatrix = (text: string): boolean[][] => {
    const bytes = Array.from(new TextEncoder().encode(text));
    let version = 0;
    for (let v = 1; v <= 40; v++) {
        const cap = blocksOf(v).reduce((s, b) => s + b.data, 0) * 8;
        if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap) { version = v; break; }
    }
    if (!version) throw new Error(`QRコードに入る長さを超えています（${bytes.length}バイト。最大${QR_MAX_BYTES}バイト）`);
    const blocks = blocksOf(version);
    const totalData = blocks.reduce((s, b) => s + b.data, 0);
    // ビット列: モード(0100) + 長さ + データ + 終端 + 詰め物(EC/11)
    const bits: number[] = [];
    const put = (num: number, len: number) => { for (let i = 0; i < len; i++) bits.push((num >>> (len - i - 1)) & 1); };
    put(4, 4); put(bytes.length, version < 10 ? 8 : 16);
    for (const b of bytes) put(b, 8);
    if (bits.length + 4 <= totalData * 8) put(0, 4);
    while (bits.length % 8 !== 0) bits.push(0);
    const buf: number[] = [];
    for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; buf.push(v); }
    for (let pad = 0xEC; buf.length < totalData; pad = pad === 0xEC ? 0x11 : 0xEC) buf.push(pad);
    // ブロックごとに誤り訂正を付け、データ→訂正の順に交互に並べる
    let off = 0, maxDc = 0, maxEc = 0;
    const dc: number[][] = [], ec: number[][] = [];
    for (const b of blocks) {
        const d = buf.slice(off, off + b.data); off += b.data;
        dc.push(d); ec.push(ecWords(d, b.total - b.data));
        maxDc = Math.max(maxDc, b.data); maxEc = Math.max(maxEc, b.total - b.data);
    }
    const words: number[] = [];
    for (let i = 0; i < maxDc; i++) for (const d of dc) if (i < d.length) words.push(d[i]);
    for (let i = 0; i < maxEc; i++) for (const e of ec) if (i < e.length) words.push(e[i]);
    // 減点が最小のマスクを選ぶ（同点は番号の小さい方）
    let best = 0, min = 0;
    for (let p = 0; p < 8; p++) {
        const lp = lostPoint(build(version, words, p, true));
        if (p === 0 || min > lp) { min = lp; best = p; }
    }
    return build(version, words, best, false).map((r) => r.map((x) => x === true));
};
