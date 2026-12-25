## DB操作 (vja.db.*)

- 関数名: await vja.db.query(sql, params?):
  - 説明: SQLのSELECT文を実行して結果行を返す
  - 引数:
    - sql: string - 実行するSQL文（プレースホルダー ? を使用）
    - params?: (string|number|boolean|null)[] - プレースホルダーに渡す値の配列（省略可）
  - 戻り値: "Record<string, any>[] - 結果行の配列（エラー時は例外をスロー）"
  - 使用例: "const result = await vja.db.query('SELECT * FROM users WHERE id = ?', [1]);"
  - 使用例説明: usersテーブルからid=1のレコードを取得する

- 関数名: await vja.db.execute(sql, params?):
  - 説明: SQLのINSERT/UPDATE/DELETE文を実行する
  - 引数:
    - sql: string - 実行するSQL文（プレースホルダー ? を使用）
    - params?: (string|number|boolean|null)[] - プレースホルダーに渡す値の配列（省略可）
  - 戻り値: "{ changes: number, lastInsertRowid: number } | null - 実行結果。失敗時はnull"
  - 使用例: "await vja.db.execute('INSERT INTO users (name, age) VALUES (?, ?)', ['山田', 30]);"
  - 使用例説明: usersテーブルに新しいレコードを挿入する

- 関数名: await vja.db.transaction(statements[]):
  - 説明: 複数のSQL文をトランザクションとして実行する。複数SQLの実行では、これを利用する事で「高速化」が図れる。
  - 引数:
    - statements: "{ sql: string, params?: any[] }[] - 実行するSQL文と引数のペアの配列"
  - 戻り値: boolean - 全文実行成功でtrue、失敗時はロールバックしてfalse
  - 使用例: |
      await vja.db.transaction([
        { sql: 'INSERT INTO orders (item) VALUES (?)', params: ['商品A'] },
        { sql: 'UPDATE stock SET qty = qty - 1 WHERE item = ?', params: ['商品A'] }
      ]);
  - 使用例説明: 注文登録と在庫更新を1つのトランザクションで実行する

- 関数名: await vja.db.backup(destPath):
  - 説明: 現在のプロジェクトDBを指定パスへバックアップする
  - 引数:
    - destPath: string - バックアップ先のファイルパス（vja.dir.create()等で事前にフォルダを用意しておくこと）
  - 戻り値: なし（失敗時は例外をスロー）
  - 使用例: |
      await vja.dir.create('backups');
      await vja.db.backup('backups/backup_' + vja.util.today() + '.db');
  - 使用例説明: backupsフォルダに、今日の日付を付けたバックアップファイルを作成する

- 関数名: await vja.db.restore(srcPath):
  - 説明: 指定パスのバックアップファイルから現在のプロジェクトDBを復元する（現在のDBは上書きされる）
  - 引数:
    - srcPath: string - 復元元のバックアップファイルパス
  - 戻り値: なし（失敗時は例外をスロー）
  - 使用例: "await vja.db.restore('backups/backup_2026-01-01.db');"
  - 使用例説明: 指定したバックアップファイルの内容でDBを復元する

## ウィジェット操作 (vja.widget.*)

- 関数名: vja.widget.get(name):
- 関数名: vja.widget.getValue(name):
  - 説明: 指定名のウィジェットの現在値を、既に展開済みの生の値として直接返す（オブジェクトではない。ウィジェットの種類によって戻り値の型は変わるが、いずれの場合も value のようなプロパティで包まれてはいない）
  - 引数:
    - name: string - ウィジェット名
  - 戻り値: "ウィジェットの種類によって以下のいずれかの型がそのまま返る（すべてプリミティブ値または配列であり、プロパティアクセスは不要）:
      - datagrid（データグリッド）: Record<string, any>[] - 行データの配列
      - checkbox / radioButton: boolean
      - progressbar / slider / hscroll / vscroll: number
      - inputType(number): number
      - 上記以外（text / textarea / selectBox / listBox / label 等）: string"
  - 使用例: "const name = vja.widget.getValue('txtName'); const checked = vja.widget.getValue('chkAgree'); const rows = vja.widget.getValue('tableView');"
  - 使用例説明: txtNameウィジェットの入力値（string）、chkAgreeの状態（boolean）、tableViewの行データ（配列）をそれぞれ取得する
  - 誤った使用例（絶対にしないこと）: "const v = vja.widget.getValue('txtName'); if (v.value) { ... }"
  - 誤りの説明: 戻り値は既に生の値そのものであり、DOM要素のようにvalueプロパティで包まれていない。v.valueのようなアクセスは誤り（vが文字列ならv.valueはundefinedになり、実行時エラーにはならず静かに意図と異なる挙動になる）。正しくはvをそのまま使う

- 関数名: vja.widget.set(name, value, options?):
- 関数名: vja.widget.setValue(name, value, options?):
  - 説明: 指定名のウィジェットに値をセットする。ウィジェットの種類に応じて自動的に適切な処理を行う
  - 引数:
    - name: string - ウィジェット名
    - value: string|number|boolean|array|object[] - セットする値
      - テキスト系（text/label等）: string/number
      - checkbox/radio: boolean
      - selectBox/listBox（選択）: string（value値を指定）
      - selectBox/listBox（項目更新）: array（例: ['項目1', '項目2'] または [{label:'表示名', value:'値'}]）
      - datagrid（データグリッド）: object[]（行データの配列）
      - picture（画像）: string（画像管理に登録した画像名、またはhttp(s)のURL・data:image/で始まるdata URI）
    - options?: object - オプション（datagrid時のみ有効）
      - startNo?: number - No列の自動採番開始値（省略時は1）
  - 戻り値: なし
  - 使用例: "vja.widget.setValue('txtResult', '処理完了');"
  - 使用例（データグリッド）: "vja.widget.setValue('tblUsers', rows, { startNo: 1 });"
  - 使用例（選択肢更新）: "vja.widget.setValue('selCategory', ['食品', '電化製品', '衣類']);"
  - 使用例（画像）: "vja.widget.set('imgLogo', 'ロゴ');"（画像管理に登録した画像名）
  - 使用例（画像のURL）: "vja.widget.set('imgPhoto', 'https://example.com/a.png');"
  - 使用例説明: ウィジェットの種類に応じて値・データ・選択肢をセットする

- 関数名: vja.widget.setItems(name, items[]):
  - 説明: selectBoxまたはlistBoxのアイテムをセットする
  - 引数:
    - name: string - ウィジェット名
    - "items: string[] | { label: string, value: string }[] - アイテムの配列"
  - 戻り値: なし
  - 使用例: "vja.widget.setItems('selCategory', ['食品', '電化製品', '衣類']);"
  - 使用例説明: カテゴリー選択ボックスにアイテムをセットする

- 関数名: vja.widget.setTableData(name, rows[], options?):
  - 説明: データグリッドウィジェットにデータをセットする
  - 引数:
    - name: string - データグリッドウィジェット名
    - rows: Record<string, any>[] - 行データの配列
    - options?: object - オプション（省略可）
      - startNo?: number - No列の自動採番開始値（省略時は1）。ページング時に使用
  - 戻り値: なし
  - 使用例: |
      vja.widget.setTableData('tblUsers', [
        { name: '山田', age: 30 },
        { name: '鈴木', age: 25 }
      ]);
  - 使用例（ページング）: |
      // 101件目から表示する場合
      vja.widget.setTableData('tblUsers', rows, { startNo: 101 });
  - 使用例説明: ユーザーデータグリッドに2行のデータをセットする

- 関数名: vja.widget.getAllInputs():
  - 説明: フォーム内の全入力ウィジェットの値を取得する
  - 引数: なし
  - 戻り値: "Record<string, any> - { ウィジェット名: 値 } の形式"
  - 使用例: "const inputs = vja.widget.getAllInputs();"
  - 使用例説明: フォーム内の全入力値を一括取得する

- 関数名: vja.widget.getSelectedIndex(name):
  - 説明: datagrid で選んでいる行の添字の配列を返す（選択なしは空配列）。添字は vja.widget.get(name) が返す配列の添字
  - 引数: name: string - datagrid のウィジェット名
  - 戻り値: "number[] - 選んだ行の添字（昇順）"
  - 使用例: "const rows = vja.widget.get('tblUsers'); const picked = vja.widget.getSelectedIndex('tblUsers').map(i => rows[i]);"
  - 使用例説明: データグリッドで選んだ行のデータを取り出す

  - 関数名: vja.widget.setVisible(name, visible):
    - 説明: 指定名のウィジェットの表示/非表示を切り替える
    - 引数:
      - name: string - ウィジェット名
      - visible: boolean - trueで表示、falseで非表示
    - 戻り値: なし
    - 使用例: "vja.widget.setVisible('btnDelete', isAdmin);"
    - 使用例説明: isAdminがtrueの場合のみ削除ボタンを表示する

  - 関数名: vja.widget.show(name):
    - 説明: 指定名のウィジェットを表示する
  - 関数名: vja.widget.hide(name):
    - 説明: 指定名のウィジェットを非表示にする
  - 関数名: vja.widget.enable(name):
    - 説明: 指定名のウィジェットを有効にする
  - 関数名: vja.widget.disable(name):
    - 説明: 指定名のウィジェットを無効にする

  - 関数名: vja.widget.setSuggestions(name, list):
    - 説明: テキストボックス(inputtype)のサジェスト候補を表示する。対象ウィジェットのプロパティ「SuggestEnabled」がtrueの場合のみ有効（falseの場合は何も起きない）。呼び出し元は必ず対象ウィジェットのSuggestイベント内であること（Suggestイベントは入力の度に自動発火する）
    - 引数:
      - name: string - ウィジェット名（Suggestイベントが発火した対象と同じ名前を指定する）
      - list: (string|{label:string, value:string})[] - サジェスト候補のリスト。プロパティ「SuggestMaxCount」（デフォルト3）を超える件数を渡した場合は先頭からその件数だけが表示される
    - 戻り値: なし
    - 使用例: "vja.widget.setSuggestions('txtName', ['山田太郎', '山田花子', '山田次郎']);"
    - 使用例説明: txtNameのSuggestイベント内で、入力中の文字列に応じたDB検索結果などをサジェスト候補として表示する
    - 注意: SuggestイベントとTextChangedイベントはどちらも入力の度に発火する。サジェスト候補の生成にはSuggestイベントのみを使うこと（TextChangedと重複定義した場合、両方が独立に実行される）

## 定数 (vja.const.*)

- 関数名: vja.const.get(key, default?):
  - 説明: 定数を取得する。フォーム定数が優先され、なければグローバル定数を返す
  - 引数:
    - key: string - 定数名
    - default?: any - 定数が存在しない場合のデフォルト値（省略可）
  - 戻り値: any - 定数値またはデフォルト値
  - 使用例: "const apiUrl = vja.const.get('API_URL', 'http://localhost:3000');"
  - 使用例説明: API_URL定数を取得し、未定義の場合はデフォルト値を返す

- 関数名: vja.const.getAll():
  - 説明: 全定数を取得する（フォーム定数がグローバル定数を上書き）
  - 引数: なし
  - 戻り値: "Record<string, any> - { 定数名: 値 } の形式"
  - 使用例: "const allConst = vja.const.getAll();"
  - 使用例説明: 全定数をまとめて取得する

## 画面遷移 (vja.form.*)

- 関数名: vja.form.navigate(formName, options?):
  - 説明: 指定した画面に遷移する。デフォルトで現在の入力値を保存する
  - 引数:
    - formName: string - 遷移先のフォーム名
    - options?: { save?: boolean } - save=falseで入力値を保存しない（省略時はtrue）
  - 戻り値: なし
  - 例外: showFormが未定義の場合は警告を出力
  - 使用例: "vja.form.navigate('Form2');"
  - 使用例説明: 現在の入力を保存してForm2に遷移する

- 関数名: vja.form.back():
  - 説明: 前の画面に戻り、入力内容を復元する
  - 引数: なし
  - 戻り値: なし
  - 使用例: "await vja.form.back();"
  - 使用例説明: 前の画面に戻り、その時点の入力値を復元する

- 関数名: vja.form.setParam(key, value):
  - 説明: 次の画面に渡すパラメータをセットする
  - 引数:
    - key: string - パラメータ名
    - value: any - パラメータ値
  - 戻り値: なし
  - 使用例: |
      vja.form.setParam('userId', 123);
      vja.form.navigate('Form2');
  - 使用例説明: userIdパラメータをセットしてForm2に遷移する

- 関数名: vja.form.getParam(key, default?):
  - 説明: 前の画面から渡されたパラメータを取得する
  - 引数:
    - key: string - パラメータ名
    - default?: any - パラメータが存在しない場合のデフォルト値（省略可）
  - 戻り値: any - パラメータ値またはデフォルト値
  - 使用例: "const userId = vja.form.getParam('userId', null);"
  - 使用例説明: 前の画面からuserIdパラメータを取得する

## セッション (vja.session.*)

- 関数名: await vja.session.set(key, value):
  - 説明: セッションにキーと値を保存する（永続化）
  - 引数:
    - key: string - セッションキー
    - value: any - 保存する値（JSON変換される）
  - 戻り値: boolean - 成功時true
  - 使用例: "await vja.session.set('loginUser', { id: 1, name: '山田' });"
  - 使用例説明: ログインユーザー情報をセッションに保存する

- 関数名: await vja.session.delete(key):
  - 説明: セッションから指定キーを削除する
  - 引数:
    - key: string - セッションキー
  - 戻り値: boolean - 成功時true
  - 使用例: "await vja.session.delete('loginUser');"
  - 使用例説明: セッションからログインユーザー情報を削除する

- 関数名: await vja.session.clear():
  - 説明: セッションの全データを削除する
  - 引数: なし
  - 戻り値: boolean - 成功時true
  - 使用例: "await vja.session.clear();"
  - 使用例説明: セッションを全クリアする

- 関数名: await vja.session.get(key, default?):
  - 説明: セッションからキーに対応する値を取得する
  - 引数:
    - key: string - セッションキー
    - default?: any - 存在しない場合のデフォルト値（省略可）
  - 戻り値: any - セッション値またはデフォルト値
  - 使用例: "const user = await vja.session.get('loginUser', null);"
  - 使用例説明: セッションからログインユーザー情報を取得する

## バリデーション (vja.validate.*)

- 関数名: vja.validate.run(name):
  - 説明: GUIで定義したバリデーションルールを実行する。YAMLに「検証: 定義名」と記載すると、AIコード生成時にJSの先頭へ自動挿入される。AIが直接呼び出すことは不要。
  - 引数:
    - name: string - バリデーション定義名（GUIのバリデーション管理で設定した名前）
  - 戻り値: boolean - true=合格 / false=エラー（エラー時はトーストメッセージを表示）
  - 使用例: "if (!await vja.validate.run('入力チェック')) return;"
  - 使用例説明: 「入力チェック」定義のバリデーションを実行し、エラーなら処理を中断する

## ユーティリティ (vja.util.*)

- 関数名: vja.util.uuid():
  - 説明: UUID v4形式の一意な文字列を生成する
  - 引数: なし
  - 戻り値: string UUID形式の文字列が返却されます.
  - 使用例: "const id = vja.util.uuid();"
  - 使用例説明: 新しいレコードのIDとして使用するUUIDを生成する

- 関数名: vja.util.today():
  - 説明: 今日の日付をYYYY-MM-DD形式で返す
  - 引数: なし
  - 戻り値: string - "YYYY-MM-DD" 形式の文字列
  - 使用例: "vja.widget.setValue('txtDate', vja.util.today());"
  - 使用例説明: 日付入力欄に今日の日付をセットする

- 関数名: vja.util.formatDate(date, format?):
  - 説明: 日付をフォーマットして文字列で返す
  - 引数:
    - date: Date|string - 日付文字列及びDateオブジェクト.
    - "format?: string - フォーマット文字列（デフォルト: 'YYYY-MM-DD'）
  - 戻り値: string - フォーマットされた日付文字列
  - 使用例: "const str = vja.util.formatDate(new Date(), 'YYYY年MM月DD日');"
  - 使用例説明: 今日の日付を「2026年06月11日」形式にフォーマットする

- 関数名: vja.util.formatNumber(n, decimals?):
  - 説明: 数値を桁区切り付きの文字列にフォーマットする
  - 引数:
    - n: number - フォーマットする数値
    - decimals?: number - 小数点以下の桁数（省略可）
  - 戻り値: string - フォーマットされた数値文字列
  - 使用例: "vja.widget.setValue('lblPrice', vja.util.formatNumber(1234567));"
  - 使用例説明: 価格を「1,234,567」形式で表示する

- 関数名: vja.util.parseDate(str, format?):
  - 説明: formatDate()で作られた形式の文字列をDateオブジェクトに変換する（逆変換）
  - 引数:
    - str: string - 変換する日付文字列
    - "format?: string - strのフォーマット（デフォルト: 'YYYY-MM-DD'）。formatDate()に渡したものと同じ形式を指定する"
  - 戻り値: Date|null - 変換できた場合はDate、失敗時はnull
  - 使用例: "const d = vja.util.parseDate('2026年06月11日', 'YYYY年MM月DD日');"
  - 使用例説明: 「2026年06月11日」形式の文字列をDateオブジェクトに変換する

- 関数名: vja.util.parseNumber(str):
  - 説明: formatNumber()で作られたようなカンマ区切りの数値文字列を数値に変換する（逆変換）
  - 引数:
    - str: string - 変換する数値文字列（カンマ区切り可）
  - 戻り値: number|null - 変換できた場合は数値、失敗時はnull
  - 使用例: "const n = vja.util.parseNumber(vja.widget.getValue('txtPrice'));"
  - 使用例説明: 「1,234,567」のようなカンマ区切り入力を数値に変換する

- 関数名: await vja.util.copyToClipboard(text):
  - 説明: テキストをクリップボードにコピーする
  - 引数:
    - text: string - コピーするテキスト
  - 戻り値: boolean - コピー成功でtrue
  - 使用例: "await vja.util.copyToClipboard(vja.widget.getValue('txtCode'));"
  - 使用例説明: 入力コードをクリップボードにコピーする

- 関数名: await vja.util.readClipboard():
  - 説明: クリップボードのテキストを読み取る
  - 戻り値: string|null - クリップボードのテキスト。読み取れない場合はnull
  - 使用例: "const text = await vja.util.readClipboard();"
  - 使用例説明: Excelなどでコピーした内容を取得する（表として使うときはvja.io.parseTsvに渡す）

## ファイルI/O (vja.io.*)

- 関数名: await vja.io.openCsv():
  - 説明: ファイル選択ダイアログでCSVファイルを選択して読み込む
  - 引数: なし
  - 戻り値: "Record<string, string>[] | null - CSVの各行をオブジェクトにした配列"
  - 例外: ファイル選択をキャンセルした場合はnullを返す
  - 使用例: |
      const rows = await vja.io.openCsv();
      if (rows) vja.widget.setTableData('tblData', rows);
  - 使用例説明: CSVを読み込んでデータグリッドに表示する

- 関数名: await vja.io.openJson():
  - 説明: ファイル選択ダイアログでJSONファイルを選択して読み込む
  - 引数: なし
  - 戻り値: "any | null - パースされたJSONデータ"
  - 例外: JSON解析失敗時はエラーをスロー
  - 使用例: |
      const data = await vja.io.openJson();
      if (data) vja.widget.setValue('txtData', JSON.stringify(data));
  - 使用例説明: JSONファイルを読み込んで内容を表示する

- 関数名: vja.io.parseCsv(csvText, hasHeader):
  - 説明: 既に取得済みのCSV文字列をパースする（ファイル選択ダイアログは開かない）
  - 引数:
    - csvText: string - パース対象のCSV文字列
    - hasHeader: boolean - 省略可（既定true）。trueなら1行目をヘッダーとして扱いオブジェクトのキーにする。falseなら「col1」「col2」...という自動採番のキー名を使う
  - 戻り値: "Record<string, string>[] - 常に配列オブジェクト形式（vja.widget.setのdatagrid等と同じ形式）"
  - 使用例: |
      const res = await vja.http.get('https://example.com/data.csv');
      const rows = vja.io.parseCsv(res);
  - 使用例説明: HTTP経由で取得したCSV文字列をその場でパースする

- 関数名: vja.io.parseTsv(tsvText, headerOrCols):
  - 説明: Excel等からコピーしたタブ区切りテキスト（vja.util.readClipboard()の戻り値など）をパースする
  - 引数:
    - tsvText: string - パース対象のタブ区切り文字列
    - headerOrCols: boolean|string[] - 省略可（既定true）。trueなら1行目を列名にする。falseなら「col1」「col2」...のキー名を使う。文字列の配列なら、その名前を列名にして全行をデータとして扱う（datagridのカラム名を渡すと、そのままdatagridへセットできる）
  - 戻り値: "Record<string, string>[] - 常に配列オブジェクト形式（vja.widget.setValueのdatagrid等と同じ形式）"
  - 使用例: |
      const text = await vja.util.readClipboard();
      if (text) vja.widget.setValue('gridList', vja.io.parseTsv(text, ['ID', '名前', '値']));
  - 使用例説明: Excelでコピーした表をクリップボードから読み取り、datagridに貼り付ける

- 関数名: vja.io.toCsv(rows, headers):
  - 説明: 行データ配列をCSV文字列に変換する（ダウンロードはしない。vja.io.parseCsvと対になるAPI）
  - 引数:
    - rows: "Record<string, any>[] | any[][]" - 変換対象の行データ配列（配列オブジェクト形式・配列の配列形式どちらも可）
    - headers: string[] - 省略可。配列オブジェクト形式の場合、省略時はrows[0]のキーから自動生成される。配列の配列形式の場合、省略するとヘッダー行なしのCSVになる（キーが無く自動生成できないため）
  - 戻り値: string - CSV文字列
  - 使用例: |
      const csv = vja.io.toCsv(rows);
      await vja.http.post('https://example.com/upload', csv);
  - 使用例説明: 行データをCSV文字列に変換してHTTPでアップロードする

- 関数名: await vja.io.saveCsv(rows, filename):
  - 説明: 保存ダイアログを開いて、データをCSV形式で保存する
  - 引数:
    - rows: Record<string, any>[] - 保存する行データの配列
    - filename: string - ダウンロードするファイル名
  - 戻り値: "boolean - 保存できたらtrue、キャンセルされたらfalse"
  - 例外: 書き込みに失敗した時はエラーをスロー
  - 使用例: "if (await vja.io.saveCsv(rows, 'users.csv')) vja.notify.toast('保存しました');"
  - 使用例説明: ユーザーデータをCSVファイルとして保存し、保存できた時だけ知らせる

- 関数名: await vja.io.saveJson(data, filename):
  - 説明: 保存ダイアログを開いて、データをJSON形式で保存する
  - 引数:
    - data: any - 保存するデータ
    - filename: string - ダウンロードするファイル名
  - 戻り値: "boolean - 保存できたらtrue、キャンセルされたらfalse"
  - 例外: 書き込みに失敗した時はエラーをスロー
  - 使用例: "if (await vja.io.saveJson({ users: rows }, 'backup.json')) vja.notify.toast('保存しました');"
  - 使用例説明: データをJSONファイルとして保存し、保存できた時だけ知らせる

## ファイル操作 (vja.file.*)

- 関数名: await vja.file.read(path):
  - 説明: 指定パスのファイルをテキストとして読み込む
  - 引数:
    - path: string - ファイルの絶対パス
  - 戻り値: string | null - 成功時はファイル内容、失敗時はnull

- 関数名: await vja.file.write(path, content):
  - 説明: 指定パスにテキストを書き込む（ファイルが存在しない場合は作成）
  - 引数:
    - path: string - ファイルの絶対パス
    - content: string - 書き込む内容
  - 戻り値: boolean - 成功時true

- 関数名: await vja.file.readBytes(path):
  - 説明: 指定パスのファイルをバイナリ（Uint8Array）で読み込む
  - 引数:
    - path: string - ファイルの絶対パス
  - 戻り値: Uint8Array | null

- 関数名: await vja.file.writeBytes(path, data):
  - 説明: バイナリデータを指定パスのファイルに書き込む
  - 引数:
    - path: string - ファイルの絶対パス
    - data: Uint8Array - 書き込むバイナリデータ
  - 戻り値: boolean - 成功時true

- 関数名: await vja.file.exists(path):
  - 説明: 指定パスのファイルが存在するか確認する
  - 引数:
    - path: string - ファイルの絶対パス
  - 戻り値: boolean

- 関数名: await vja.file.delete(path):
  - 説明: 指定パスのファイルを削除する
  - 引数:
    - path: string - ファイルの絶対パス
  - 戻り値: boolean - 成功時true

- 関数名: await vja.file.copy(src, dest):
  - 説明: ファイルをコピーする
  - 引数:
    - src: string - コピー元パス
    - dest: string - コピー先パス
  - 戻り値: boolean - 成功時true

## ディレクトリ操作 (vja.dir.*)

- 関数名: await vja.dir.create(path):
  - 説明: ディレクトリを作成する（再帰的に作成）
  - 引数:
    - path: string - 作成するディレクトリパス
  - 戻り値: boolean - 成功時true

- 関数名: await vja.dir.delete(path):
  - 説明: ディレクトリを削除する（再帰的に削除）
  - 引数:
    - path: string - 削除するディレクトリパス
  - 戻り値: boolean - 成功時true

- 関数名: await vja.dir.list(path):
  - 説明: ディレクトリ内のファイル/フォルダ名一覧を取得する
  - 引数:
    - path: string - 対象ディレクトリパス
  - 戻り値: string[]

- 関数名: await vja.dir.exists(path):
  - 説明: ディレクトリが存在するか確認する
  - 引数:
    - path: string - 対象ディレクトリパス
  - 戻り値: boolean

## 外部プログラムの起動 (vja.os.*)

- 関数名: await vja.os.open(target):
  - 説明: ファイル・フォルダ・URLを、OSの関連付けのアプリで開く（PDFならPDFビューア、フォルダならファイルマネージャ、URLならブラウザ）。開いたアプリの終了は待たない。引数は1つだけで、プログラムへ引数を渡すことはできない（プログラムの起動はvja.os.runを使う）
  - 引数:
    - target: string - 開く対象（ファイルパス・フォルダパス・URL）
  - 戻り値: boolean - 起動できたらtrue
  - 使用例: "await vja.os.open('C:/work/report.pdf');"

- 関数名: await vja.os.run(command, args):
  - 説明: 外部プログラムを起動（引数あり・なし）し、終了まで待って結果を得る。シェルは使わない（コマンドと引数配列をそのまま渡す）
  - 引数:
    - command: string - プログラム名またはパス
    - args: string[] - 引数の配列（1つの文字列ではなく配列。省略可）
  - 戻り値: { ok: boolean, exitCode: number, stdout: string, stderr: string } - 起動できなければok=false。exitCodeが0なら正常終了
  - 使用例: "const r = await vja.os.run('git', ['--version']); vja.notify.toast(r.stdout);"

## 帳票のPDF生成 (vja.report.*)

- 関数名: await vja.report.begin(name):
  - 説明: プロジェクトに登録した帳票（name=帳票名）への入力を始め、入力用のオブジェクト`doc`を返す。帳票の名前一覧を取得するので、必ずawaitを付ける。ページ構成・1ページの行数・改ページは帳票の定義が決めるので、行をページに分ける処理は書かない。合計や税額は帳票側では計算しない（レイアウトに表示欄があれば、自分で計算してdoc.fieldで入れる）
  - 引数:
    - name: string - 帳票名
  - doc.field(差し込み名, 値): 差し込み項目（ヘッダ）の値を入れる（同期）
  - doc.cell(表名, 行番号, 列名, 値): 表の1つのセルに値を入れる。行番号は0始まり（同期）
  - doc.row(表名, 行番号, {列名: 値}): 表の1行をまとめて入れる（同期）
  - doc.size(表名): 行数の上限が無い表（一覧ページの表。件数が多いと次のページへ続く）は-1、行数が決まっている表はその行数を返す（同期）
  - doc.isLimited(表名): 行数に上限がある表ならtrueを返す（同期）
  - await doc.pdf(保存先): PDFを作り、{ ok: boolean, path: string, error: string }を返す。保存先は省略可（省略すると一時ファイル。同名のファイルがあれば上書き）
  - 注意: 差し込み名・表名・列名が帳票に無い、行数が決まっている表の範囲外の行番号を指定すると、エラー（例外）になる。名前は、帳票一覧に書かれたものを使う。PDFを開く・印刷するにはvja.os.open(path)を使う
  - 使用例: "const doc = await vja.report.begin('請求書'); doc.field('客先', 'A社'); doc.cell('明細', 0, '品名', 'りんご'); doc.cell('明細', 0, '金額', 100); const r = await doc.pdf(); if (r.ok) await vja.os.open(r.path);"

- 関数名: await vja.report.pdf(name, data, savePath):
  - 説明: プロジェクトに登録した帳票と、データから、一度にPDFを作る。セルごとに入れる場合はvja.report.beginを使う。ルールはvja.report.beginと同じ（行をページに分けない。合計や税額は計算しない）
  - 引数:
    - name: string - 帳票名
    - data: { head: object, tables: object } - head=差し込み項目の値（差し込み名→値）、tables=表の行（表名→行の配列。1行=列名→値のオブジェクト）
    - savePath: string - 保存先のファイルパス（省略可。省略すると一時ファイル）
  - 戻り値: { ok: boolean, path: string, error: string } - 帳票名や表名・列名の誤り等はok=false。PDFを開く・印刷するにはvja.os.open(path)を使う
  - 使用例: "const r = await vja.report.pdf('請求書', { head: { 客先: 'A社' }, tables: { 明細: [{ 品名: 'りんご', 金額: 100 }] } }); if (r.ok) await vja.os.open(r.path);"

## イベントトリガー実行 (vja.trigger.*)

指定したウィジェットのイベントを発火させる。

- 重要: 「name」にはウィジェット名の文字列そのもの（例: 'btnSearch'）を指定してください。

- 関数名: vja.trigger.click(name):
  - 説明: 指定ウィジェットのクリックイベントを発火する
  - 使用例: "vja.trigger.click('btnSearch');"

- 関数名: vja.trigger.focus(name):
  - 説明: 指定ウィジェットにフォーカスを当てる

- 関数名: vja.trigger.blur(name):
  - 説明: 指定ウィジェットのフォーカスを外す

- 関数名: vja.trigger.change(name):
  - 説明: 指定ウィジェットの値変更イベントを発火する

- 関数名: vja.trigger.mouseDown(name):
  - 説明: マウス押下イベントを発火する

- 関数名: vja.trigger.mouseUp(name):
  - 説明: マウス離すイベントを発火する

- 関数名: vja.trigger.mouseEnter(name):
  - 説明: マウス進入イベントを発火する

- 関数名: vja.trigger.mouseLeave(name):
  - 説明: マウス離脱イベントを発火する

- 関数名: vja.trigger.scroll(name):
  - 説明: スクロールイベントを発火する

## イベント情報 (vja.event.*)

get() は全イベントで必ずオブジェクトを返す（nullにはならない）。
getKey()/getKeyCode()/isEnter()等はKeyDown/KeyUpイベント専用で、それ以外では null/false を返す。

- 関数名: vja.event.get():
  - 説明: イベントデータを取得する（同期関数。awaitや.then()は使用禁止）
  - 戻り値: object（nullになることはありません。全てのイベントで必ずオブジェクトを返します）
  - RowClick時: {type:'rowClick', row:行インデックス, column:'カラム名'}
  - HeaderClick時: {type:'headerClick', column:'カラム名'}
  - CellChange時（編集可のデータグリッドで、利用者がセルを変更した時）: {type:'cellChange', row:行インデックス, column:'カラム名', value:'変更後の値（文字列）', oldValue:'変更前の値', changes:[{row,column,value,oldValue}, …]}（貼り付け・削除・元に戻す等で複数のセルが変わっても、イベントは1回だけ。row/column/value/oldValueは最初のセル、全部は changes に入る）
  - RowChange時（編集可のデータグリッドで、利用者が行を挿入・削除した時。元に戻す・やり直すでも出る）: {type:'rowChange', action:'insert'または'delete', row:先頭の行インデックス, count:行数}
  - Click時: データグリッドの行クリックなら rowClick、ヘッダークリックなら headerClick の結果を返す。typeで判別して処理を分岐できる
  - それ以外の全てのイベント（KeyDown/KeyUp/TextChanged/CheckedChanged等）: {type: そのイベント名の先頭文字を小文字にしたもの}（例: KeyDownイベントなら{type:'keyDown'}、TextChangedイベントなら{type:'textChanged'}）
  - 【重要】ev.type の値は、上記のルール（rowClick/headerClick、またはイベント名の先頭を小文字にしたもの）以外には絶対に存在しません。実際のイベント名から機械的に導ける値以外（推測や創作した値）と比較してはいけません。なお、KeyDown/KeyUpイベントで押されたキーそのものを判定したい場合は、vja.event.get()ではなく vja.event.getKey() / vja.event.isEnter() 等を使用してください（下記参照）。
  - 使用例（行データ取得）: "const ev = vja.event.get(); const rows = vja.widget.get('tableView'); const rowData = rows[ev.row];"
  - 使用例（セル単位のデータ取得）: "const ev = vja.event.get(); const rows = vja.widget.get('tableView'); const rowData = rows[ev.row]; const cellValue = rowData[ev.column];"
  - 使用例説明: RowClickイベントで、クリックした行全体のデータ（rowData）だけでなく、クリックした特定のセルの値（cellValue）が必要な場合は ev.column（クリックされたカラム名）でrowDataから絞り込む

- 関数名: vja.event.getKey():
  - 説明: 押されたキー名を返す（例: "Enter", "Escape", "ArrowUp"）
  - 戻り値: string | null
  - 使用例: "if (vja.event.getKey() === 'Enter') { /* 処理 */ }"

- 関数名: vja.event.getKeyCode():
  - 説明: 押されたキーコードを返す（例: 13, 27, 38）
  - 戻り値: number | null
  - 使用例: "if (vja.event.getKeyCode() === 13) { /* 処理 */ }"

- 関数名: vja.event.isEnter():
  - 説明: Enterキーが押されたか
  - 戻り値: boolean
  - 使用例: "if (vja.event.isEnter()) { /* 処理 */ }"

- 関数名: vja.event.isEscape():
  - 説明: Escapeキーが押されたか
  - 戻り値: boolean

- 関数名: vja.event.isShift():
  - 説明: Shiftキーが押されているか
  - 戻り値: boolean

- 関数名: vja.event.isCtrl():
  - 説明: Ctrlキーが押されているか
  - 戻り値: boolean

## 通知 (vja.notify.*)

- 関数名: vja.notify.toast(message, duration?):
  - 説明: 画面下部にトースト通知を表示する
  - 引数:
    - message: string - 表示するメッセージ
    - duration?: number - 表示時間ミリ秒（デフォルト: 2500）
  - 戻り値: なし
  - 使用例: "vja.notify.toast('保存しました');"
  - 使用例説明: 保存完了のトースト通知を表示する

## 外部API (vja.http.*)

- 関数名: await vja.fetch(url, options?):
  - 説明: Bun経由でHTTPリクエストを送信する低レベルAPI（vja.http.*の内部でも使用）
  - 引数:
    - url: string - リクエスト先URL
    - options?: { method?, headers?, body?, responseType? } - リクエストオプション（省略可）。bodyは文字列またはUint8Array/ArrayBuffer（バイナリ）。responseType: 'binary'でレスポンスをバイナリのまま受け取る（省略時はテキスト）
  - 戻り値: { ok, status, headers, text(), json() } - fetchライクなレスポンスオブジェクト。responseType:'binary'の場合は bytes()（Uint8Array）/arrayBuffer()/blob() も使える（text()/json()はUTF-8として解釈）
  - 例外: ネットワークエラー時はエラーをスロー
  - 使用例: "const res = await vja.fetch('https://api.example.com/data', { method: 'GET' }); const data = await res.json();"
  - 使用例（バイナリ取得）: "const res = await vja.fetch('https://example.com/a.png', { responseType: 'binary' }); const bytes = await res.bytes();"
  - 備考: vja.http.* で対応できない場合（独自ヘッダー等）に使用する

- 関数名: await vja.http.get(url, headers?):
  - 説明: HTTP GETリクエストを送信する
  - 引数:
    - url: string - リクエスト先URL
    - headers?: Record<string, string> - リクエストヘッダー（省略可）
  - 戻り値: any - レスポンスのJSONオブジェクトまたはテキスト
  - 例外: HTTPエラー時はエラーをスロー
  - 使用例: "const data = await vja.http.get('https://api.example.com/users');"
  - 使用例説明: ユーザー一覧をAPIから取得する
  - 類似関数:
    - await vja.http.delete(url, headers?):
      - 説明: HTTP DELETEリクエストを送信する

- 関数名: await vja.http.post(url, body, headers?):
  - 説明: HTTP POSTリクエストを送信する
  - 引数:
    - url: string - リクエスト先URL
    - body: object|string - リクエストボディ（オブジェクトはJSON変換される）
    - headers?: Record<string, string> - リクエストヘッダー（省略可）
  - 戻り値: any - レスポンスのJSONオブジェクトまたはテキスト
  - 例外: HTTPエラー時はエラーをスロー
  - 使用例: "const res = await vja.http.post('https://api.example.com/users', { name: '山田', age: 30 });"
  - 使用例説明: 新しいユーザーをAPIに登録する
  - 類似関数:
    - await vja.http.put(url, body, headers?):
      - 説明: HTTP PUTリクエストを送信する

## UI (vja.ui.*)

- 関数名: vja.ui.loading(show, message?):
  - 説明: ローディングオーバーレイを表示/非表示にする。エラー発生対策として try/ finally 機構を入れ、finally で ローディングのOFFを行う必要がある。
  - 引数:
    - show: boolean - trueで表示、falseで非表示
    - message?: string - 表示するメッセージ（デフォルト: 「処理中…」）
  - 戻り値: なし
  - 使用例: |
      vja.ui.loading(true, 'データを取得中...');
      try {
        const rows = await vja.db.query('SELECT * FROM users');
      } finally {
        vja.ui.loading(false);
      }
  - 使用例説明: DB取得中にローディングを表示し try/finally で確実に完了後に非表示にする

## 暗号化 (vja.crypto.*)

- 関数名: await vja.crypto.encrypt(text, key):
  - 説明: テキストをAES-GCMで暗号化してBase64文字列で返す
  - 引数:
    - text: string - 暗号化するテキスト
    - key: string - 暗号化キー（32文字以内）
  - 戻り値: string - Base64形式の暗号化文字列
  - 使用例: "const encrypted = await vja.crypto.encrypt('秘密情報', 'mySecretKey');"
  - 使用例説明: テキストを暗号化して保存用の文字列を生成する

- 関数名: await vja.crypto.decrypt(b64, key):
  - 説明: Base64形式の暗号化文字列を復号する
  - 引数:
    - b64: string - Base64形式の暗号化文字列
    - key: string - 復号キー（暗号化時と同じキー）
  - 戻り値: string - 復号されたテキスト
  - 例外: キーが異なる場合はエラーをスロー
  - 使用例: "const text = await vja.crypto.decrypt(encrypted, 'mySecretKey');"
  - 使用例説明: 暗号化されたテキストを元の内容に復号する

- 関数名: await vja.crypto.sha1(text) / await vja.crypto.sha256(text) / await vja.crypto.sha512(text):
  - 説明: テキストを一方向ハッシュ化し、16進数文字列で返す（暗号化とは異なり復号は不可能）
  - 引数:
    - text: string - ハッシュ化する文字列
  - 戻り値: string - 16進数文字列のハッシュ値（sha1は40文字、sha256は64文字、sha512は128文字）
  - 【重要】パスワードそのものの保存目的でこれらの単純ハッシュを使うのは非推奨（ソルト・ストレッチングが無いため）。改ざん検知・重複チェック・簡易フィンガープリント等の用途に使用すること
  - 【重要】引数は必ず文字列(string)をそのまま渡すこと。TextEncoder().encode(...)等で事前にUint8Array/ArrayBufferへ変換して渡してはならない（このAPIは文字列を直接受け取り、内部でエンコードまで行う設計であり、変換した値を渡すと正しく動作しない）
  - 【重要】戻り値は最初から16進数文字列（string）であり、ArrayBufferやUint8Arrayではない。Array.from(new Uint8Array(...)).map(b=>b.toString(16))のような変換処理を戻り値に対して行ってはならない
  - 誤った使用例（絶対にしないこと）: |
      const encoder = new TextEncoder();
      const data = encoder.encode('入力テキスト');
      const digest = await vja.crypto.sha256(data); // NG: 文字列でなくUint8Arrayを渡している
  - 使用例: "const digest = await vja.crypto.sha256('入力テキスト');"
  - 使用例説明: テキストのSHA-256ハッシュ値（改ざん検知用など）を取得する

## クラウドインフラ (vja.getCloudInfraCredential)

- 関数名: await vja.getCloudInfraCredential(infra, service?):
  - 説明: |
      クラウドインフラのクレデンシャル（認証情報）を取得する。
      vja側で定義したクレデンシャルが最優先となり、appInput=ONのキーはアプリ側入力ファイル（~/vja/credential.json等）から取得する
  - 引数:
    - "infra: string - インフラ名（例: 'AWS', 'GCP (Firebase)', 'Azure (Standard)'）"
    - "service?: string - サービス名（例: 's3', 'dynamodb'）。省略時はinfraの最初のクレデンシャルを使用"
  - 戻り値: "Record<string, string> | null - クレデンシャルのキーと値のオブジェクト。取得できない場合はnull"
  - 使用例: |
      const cred = await vja.getCloudInfraCredential('AWS', 's3');
      if (!cred) { vja.notify.toast('クレデンシャルが取得できません'); return; }
      // cred = { AWS_ACCESS_KEY_ID: 'xxx', AWS_SECRET_ACCESS_KEY: 'yyy', AWS_REGION: 'ap-northeast-1' }
  - 使用例説明: AWSのS3サービス向けクレデンシャルを取得する

## AWS S3 (vja.aws.s3.*)

- 前提: クラウド設定に AWS の s3 を登録して有効にしておく。イベントの右パネル「拡張API（任意）」で「AWS S3」をONにしたときだけAIへ渡される
- 関数名: await vja.aws.s3.put(bucket, key, body, options?):
  - 説明: S3にオブジェクトを登録（アップロード）する。bodyが文字列の場合はUTF-8のテキストとして保存する
  - 引数:
    - bucket: string - バケット名
    - key: string - オブジェクトのキー
    - body: string | Uint8Array | ArrayBuffer - 保存する内容
    - options?: { contentType?: string } - Content-Type（省略時、文字列はtext/plain; charset=utf-8）
  - 戻り値: なし
  - 使用例: "await vja.aws.s3.put('my-bucket', 'memo/a.txt', 'こんにちは');"
  - 使用例説明: テキストファイルをS3に登録する

- 関数名: await vja.aws.s3.get(bucket, key, options?):
  - 説明: S3からオブジェクトを取得する。既定は文字列。バイナリで受け取るには options に { as: 'bytes' } を指定する
  - 引数:
    - bucket: string - バケット名
    - key: string - オブジェクトのキー
    - options?: { as?: 'text' | 'bytes' } - 取得形式
  - 戻り値: "string | Uint8Array | null - キーが存在しない場合はnull"
  - 使用例: "const text = await vja.aws.s3.get('my-bucket', 'memo/a.txt'); if (text === null) { vja.notify.toast('ファイルがありません'); }"
  - 使用例説明: S3のテキストファイルを取得する

- 関数名: await vja.aws.s3.list(bucket, options?):
  - 説明: S3のオブジェクト一覧を取得する
  - 引数:
    - bucket: string - バケット名
    - options?: { prefix?: string, maxKeys?: number } - キーの接頭辞（フォルダ指定）、最大件数（既定1000）
  - 戻り値: "{ key: string, size: number, lastModified: string }[] - lastModifiedはISO形式の日付文字列"
  - 使用例: "const items = await vja.aws.s3.list('my-bucket', { prefix: 'memo/' });"
  - 使用例説明: memo/ 以下のオブジェクト一覧を取得する

- 関数名: await vja.aws.s3.delete(bucket, key):
  - 説明: S3のオブジェクトを削除する（存在しないキーを指定してもエラーにならない）
  - 引数:
    - bucket: string - バケット名
    - key: string - オブジェクトのキー
  - 戻り値: なし
  - 使用例: "await vja.aws.s3.delete('my-bucket', 'memo/a.txt');"
  - 使用例説明: S3のオブジェクトを削除する

## AWS DynamoDB (vja.aws.dynamodb.*)

- 前提: クラウド設定に AWS の dynamodb を登録して有効にしておく。イベントの右パネル「拡張API（任意）」で「AWS DynamoDB」をONにしたときだけAIへ渡される。値はDynamoDB独自の形式ではなく、普通のJSオブジェクトで読み書きする（数値はNumber）

- 関数名: await vja.aws.dynamodb.get(table, key):
  - 説明: プライマリキーの完全一致で1件取得する
  - 引数:
    - table: string - テーブル名
    - key: object - プライマリキー（例: { id: 'u1' }）
  - 戻り値: "object | null - 存在しない場合はnull"
  - 使用例: "const user = await vja.aws.dynamodb.get('users', { id: 'u1' });"
  - 使用例説明: 1件取得する

- 関数名: await vja.aws.dynamodb.put(table, item):
  - 説明: 1件登録する（同じキーがあれば置き換える）
  - 引数:
    - table: string - テーブル名
    - item: object - 登録する内容
  - 戻り値: なし
  - 使用例: "await vja.aws.dynamodb.put('users', { id: 'u1', name: '山田', age: 30 });"
  - 使用例説明: 1件登録する

- 関数名: await vja.aws.dynamodb.delete(table, key):
  - 説明: プライマリキーの完全一致で1件削除する
  - 引数:
    - table: string - テーブル名
    - key: object - プライマリキー
  - 戻り値: なし
  - 使用例: "await vja.aws.dynamodb.delete('users', { id: 'u1' });"
  - 使用例説明: 1件削除する

- 関数名: await vja.aws.dynamodb.query(table, keyName, keyValue, options?):
  - 説明: パーティションキーが一致する項目を検索する（パーティションキーの一致検索のみ）
  - 引数:
    - table: string - テーブル名
    - keyName: string - パーティションキーの名前
    - keyValue: any - 検索する値
    - options?: { index?: string, limit?: number } - インデックス名、最大件数（既定100）
  - 戻り値: object[]
  - 使用例: "const rows = await vja.aws.dynamodb.query('orders', 'userId', 'u1', { limit: 20 });"
  - 使用例説明: userIdが一致する注文を検索する

- 関数名: await vja.aws.dynamodb.scan(table, options?):
  - 説明: テーブルを全件走査する（件数が多いと時間と費用がかかるため、limitで絞る）
  - 引数:
    - table: string - テーブル名
    - options?: { limit?: number } - 最大件数（既定100）
  - 戻り値: object[]
  - 使用例: "const rows = await vja.aws.dynamodb.scan('users', { limit: 50 });"
  - 使用例説明: 先頭50件を取得する

## AWS SQS (vja.aws.sqs.*)

- 前提: クラウド設定に AWS の sqs を登録して有効にしておく。「拡張API（任意）」で「AWS SQS」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.sqs.send(queueUrl, body):
  - 説明: キューにメッセージを送信する
  - 引数:
    - queueUrl: string - キューのURL
    - body: string - メッセージ本文（オブジェクトはJSON.stringifyで文字列にする）
  - 戻り値: string - メッセージID
  - 使用例: "const id = await vja.aws.sqs.send(queueUrl, JSON.stringify({ orderId: 1 }));"
  - 使用例説明: キューにメッセージを送信する

- 関数名: await vja.aws.sqs.receive(queueUrl, options?):
  - 説明: キューからメッセージを受信する。処理が終わったメッセージはdeleteで削除する（削除しないと一定時間後に再び受信される）
  - 引数:
    - queueUrl: string - キューのURL
    - options?: { max?: number, waitSeconds?: number } - 最大件数（1〜10、既定1）、待ち時間（0〜20秒、既定0）
  - 戻り値: "{ id: string, body: string, receiptHandle: string }[]"
  - 使用例: "const msgs = await vja.aws.sqs.receive(queueUrl, { max: 5 });"
  - 使用例説明: 最大5件受信する

- 関数名: await vja.aws.sqs.delete(queueUrl, receiptHandle):
  - 説明: 受信したメッセージを削除する
  - 引数:
    - queueUrl: string - キューのURL
    - receiptHandle: string - 受信したメッセージのreceiptHandle
  - 戻り値: なし
  - 使用例: "await vja.aws.sqs.delete(queueUrl, msgs[0].receiptHandle);"
  - 使用例説明: 処理済みのメッセージを削除する

## AWS SNS (vja.aws.sns.*)

- 前提: クラウド設定に AWS の sns を登録して有効にしておく。「拡張API（任意）」で「AWS SNS」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.sns.publish(topicArn, message, options?):
  - 説明: トピックにメッセージを発行する
  - 引数:
    - topicArn: string - トピックのARN
    - message: string - メッセージ本文
    - options?: { subject?: string } - 件名
  - 戻り値: string - メッセージID
  - 使用例: "const id = await vja.aws.sns.publish(topicArn, '処理が完了しました', { subject: '完了通知' });"
  - 使用例説明: トピックにメッセージを発行する

## AWS Lambda (vja.aws.lambda.*)

- 前提: クラウド設定に AWS の lambda を登録して有効にしておく。「拡張API（任意）」で「AWS Lambda」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.lambda.invoke(functionName, payload?):
  - 説明: Lambda関数を同期で呼び出す。payloadはJSONで送る。結果はJSONならオブジェクトに変換して返し、JSONでなければ文字列で返す。関数内でエラーになった場合は例外になる
  - 引数:
    - functionName: string - 関数名またはARN
    - payload?: any - 関数へ渡す値
  - 戻り値: any
  - 使用例: "const result = await vja.aws.lambda.invoke('my-func', { name: '山田' });"
  - 使用例説明: Lambda関数を呼び出して結果を受け取る

## AWS SES (vja.aws.ses.*)

- 前提: クラウド設定に AWS の ses を登録して有効にしておく。送信元は、SESで確認済み（検証済み）のメールアドレスまたはドメインであること。「拡張API（任意）」で「AWS SES」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.ses.sendEmail(mail):
  - 説明: メールを送信する
  - 引数:
    - mail: { from: string, to: string | string[], subject: string, text?: string, html?: string, cc?: string | string[], bcc?: string | string[] } - textまたはhtmlのどちらかは必須
  - 戻り値: string - メッセージID
  - 使用例: "await vja.aws.ses.sendEmail({ from: 'info@example.com', to: 'a@example.com', subject: 'お知らせ', text: '本文' });"
  - 使用例説明: メールを送信する

## AWS STS (vja.aws.sts.*)

- 前提: クラウド設定に AWS の sts を登録して有効にしておく。「拡張API（任意）」で「AWS STS」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.sts.getCallerIdentity():
  - 説明: 今使っているクレデンシャルの持ち主を確認する（接続・認証の確認に使える）
  - 戻り値: { account: string, arn: string, userId: string }
  - 使用例: "const me = await vja.aws.sts.getCallerIdentity();"
  - 使用例説明: 接続中のAWSアカウントを確認する

## AWS Secrets Manager (vja.aws.secretsmanager.*)

- 前提: クラウド設定に AWS の secretsmanager を登録して有効にしておく。「拡張API（任意）」で「AWS Secrets Manager」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.secretsmanager.getSecret(secretId):
  - 説明: シークレットの値を文字列で取得する（JSONで保存した値はJSON.parseで変換する）
  - 引数:
    - secretId: string - シークレットの名前またはARN
  - 戻り値: string
  - 使用例: "const value = await vja.aws.secretsmanager.getSecret('my-secret');"
  - 使用例説明: シークレットを取得する

## AWS CloudWatch Logs (vja.aws.cloudwatch.*)

- 前提: クラウド設定に AWS の cloudwatch を登録して有効にしておく。ロググループは事前に作っておくこと。「拡張API（任意）」で「AWS CloudWatch Logs」をONにしたときだけAIへ渡される

- 関数名: await vja.aws.cloudwatch.putLog(logGroup, logStream, message):
  - 説明: ログを1行書き込む。ログストリームが無ければ作る
  - 引数:
    - logGroup: string - ロググループ名
    - logStream: string - ログストリーム名
    - message: string - ログの内容
  - 戻り値: なし
  - 使用例: "await vja.aws.cloudwatch.putLog('/vja/app', 'main', '処理を開始しました');"
  - 使用例説明: CloudWatch Logsにログを書き込む

## Slack (vja.slack.*)

- 前提: クラウド設定に Slack を登録して有効にしておく。クラウド設定のサービスを「Webhook」（送信URLにSlackアプリで作ったIncoming Webhookの URLを設定。送信先のチャンネルはWebhook側で固定）または「Slack Web API」（トークンを設定。送信URLは省略可で既定はchat.postMessage。送信時にチャンネルを指定できる）から選ぶ。イベントの右パネル「拡張API（任意）」で「Slack」をONにしたときだけAIへ渡される
- 関数名: await vja.slack.send(text, options?):
  - 説明: Slackにテキストのメッセージを送る
  - 引数:
    - text: string - 送信するメッセージ
    - options?: { channel?: string, username?: string, icon_emoji?: string } - 送信先のチャンネル、表示名、アイコン絵文字（例: 'smile' または ':smile:'。前後の : が無ければ補う）。Slack Web API方式のみで、省略時はクラウド設定の既定値。Webhook方式で指定するとエラーになる
  - 戻り値: なし
  - 使用例: "await vja.slack.send('処理が完了しました');"
  - 使用例説明: Slackにメッセージを通知する

## Chatwork (vja.chatwork.*)

- 前提: クラウド設定に Chatwork（APIトークンと、既定のルームID）を登録して有効にしておく。イベントの右パネル「拡張API（任意）」で「Chatwork」をONにしたときだけAIへ渡される
- 関数名: await vja.chatwork.send(text, options?):
  - 説明: Chatworkのルームにテキストのメッセージを送る
  - 引数:
    - text: string - 送信するメッセージ
    - options?: { roomId?: string | number } - 送信先のルームID（省略時はクラウド設定の既定のルームID）
  - 戻り値: なし
  - 使用例: "await vja.chatwork.send('処理が完了しました');"
  - 使用例説明: Chatworkにメッセージを通知する

## 汎用Webhook (vja.webhook.*)

- 前提: クラウド設定に 汎用Webhook（送信URL、任意で認証ヘッダー）を登録して有効にしておく。Zapier / Make / n8n など、URLにPOSTすると動くサービスへの橋渡しに使う。イベントの右パネル「拡張API（任意）」で「汎用Webhook」をONにしたときだけAIへ渡される
- 関数名: await vja.webhook.post(payload):
  - 説明: クラウド設定の送信URLへデータをPOSTする。オブジェクト・配列はJSONで、文字列はそのまま（text/plain）で送る
  - 引数:
    - payload: any - 送信するデータ
  - 戻り値: "any - 応答の本文。JSONならオブジェクトに変換して返し、JSONでなければ文字列、空ならnull。2xx以外は例外"
  - 使用例: "const result = await vja.webhook.post({ event: 'order', id: 123 });"
  - 使用例説明: 外部サービスにデータを送る

## ログ出力 (vja.log.*)

- 関数名: await vja.log.info(message):
  - 説明: INFOレベルのログをBun側に記録する
  - 引数:
    - message: string - ログメッセージ
  - 戻り値: なし
  - 使用例: "await vja.log.info('処理が完了しました');"
  - 使用例説明: 処理完了をログに記録する
  - 類似関数:
    - await vja.log.warn(message):
      - 説明: WARNレベルのログをBun側に記録する
    - await vja.log.error(message):
      - 説明: ERRORレベルのログをBun側に記録する

## ダイアログ出力 (vja.app.*)

- 関数名: await vja.app.showDialog(message):
  - 説明: アラートダイアログを表示する
  - 引数:
    - message: string - 表示するメッセージ
  - 戻り値: なし
  - 使用例: "await vja.app.showDialog('処理が完了しました');"
  - 使用例説明: 完了メッセージをアラートで表示する

- 関数名: await vja.app.showConfirm(message):
  - 説明: 確認ダイアログを表示する
  - 引数:
    - message: string - 表示するメッセージ
  - 戻り値: boolean - OKを押した場合true、キャンセルの場合false
  - 使用例: |
      const ok = await vja.app.showConfirm('削除しますか？');
      if (!ok) return;
  - 使用例説明: 削除確認ダイアログを表示し、キャンセル時は処理を中断する

- 関数名: await vja.app.showPrompt(message, defaultValue):
  - 説明: 入力欄つきのダイアログを表示し、利用者が入力した文字列を受け取る
  - 引数:
    - message: string - 表示するメッセージ
    - defaultValue: string - 省略可。入力欄の初期値
  - 戻り値: string|null - OKを押した場合は入力した文字列（空のままOKなら空文字）、キャンセルの場合はnull
  - 使用例: |
      const name = await vja.app.showPrompt('名前を入力してください', '');
      if (name === null) return;
      vja.widget.setValue('lblName', name);
  - 使用例説明: 入力ダイアログで名前を受け取り、キャンセル時は処理を中断する

- 関数名: vja.app.closeWindow():
  - 説明: 実行中のアプリ（フォームウィンドウ）を終了する。タイトルバーの✕ボタンと同じ終了処理
  - 引数: なし
  - 戻り値: なし
  - 使用例: "vja.app.closeWindow();"
  - 使用例説明: 「終了」ボタン等が押された時にアプリを閉じる

## ログ出力 (console.*)

- 関数名: console.info(message):
  - 説明: INFOレベルのログをブラウザ側のコンソールに出力する
  - 引数:
    - message: any - ログメッセージ
  - 戻り値: なし
  - 使用例: "console.info('処理が完了しました');"
  - 使用例説明: 処理完了をログに出力する
  - 類似関数:
    - console.log(message):
      - 説明: 通常のログを出力する（デバッグ用途）
    - console.warn(message):
      - 説明: WARNレベルのログを出力する
    - console.error(message, error?):
      - 説明: ERRORレベルのログを出力する。エラー終了時は第2引数にErrorオブジェクト自体も渡すこと（例: console.error(e.message, e);）
