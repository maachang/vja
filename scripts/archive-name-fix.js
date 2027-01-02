// vjaで作ったアプリをコンパイルする時に、Electrobunのコマンドへ先に読み込ませる処理（src/bun/index.tsのcompileProjectが BUN_OPTIONS で指定）。
// 【AIメモ】Electrobun 1.18.1のコマンドは古いbun（1.3.13）を内蔵しており、そのBun.Archiveは、英数字以外のファイル名を含むと
// 「Failed to create tarball: ArchiveHeaderError」で失敗する。プロジェクト名か画面名が日本語だと、コンパイルできなかった（2027-01-03）。
// コマンドがファイル名を渡してまとめを作るのは、版を見分ける番号（hash）の計算だけで、配布物には使わない。そこで、名前だけを英数字の形に変えて渡す。
// Electrobunを上げて、内蔵のbunで直っていれば不要になる。
const Original = Bun.Archive;
if (Original) {
    Bun.Archive = class extends Original {
        constructor(data, ...rest) {
            // ファイル名をキーにした表の時だけ変える（既にあるまとめファイルを読む時は、そのまま渡す）
            const isFileMap = data && Object.getPrototypeOf(data) === Object.prototype;
            super(isFileMap ? Object.fromEntries(Object.entries(data).map(([k, v]) => [encodeURI(k), v])) : data, ...rest);
        }
    };
}
