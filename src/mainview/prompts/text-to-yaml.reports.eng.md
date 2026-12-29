Pattern of the steps for a report request (always in this order):
1. Get the rows. Write EVERY filter condition and sort order of the request in this step.
   - "- (table) テーブルから、(column) が「(value)」のレコードを (column) の順に取得する". Without a condition: "- (table) テーブルの全件を取得する"
   - when the request says 一覧の内容 / 一覧の行 / 一覧に表示されている: "- <一覧ウィジェット名> の全行データを取得する"
2. "- 取得した各行を、帳票「(report)」の表「(table in the report)」に1行ずつ入れる". Add how to calculate a column only if the request says so.
3. "- 帳票「(report)」の差し込み「(field)」に (value) を入れる": ONLY for fields the request mentions. Never write the other fields.
4. "- 帳票「(report)」のPDFを作成する"
Then write the other work of the request (update, delete, message).
