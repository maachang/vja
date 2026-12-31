This request makes ONE SEPARATE PDF FOR EACH VALUE of the column {{column}}. Do not use a selected row or an input box. Write steps 1 to 4 of the pattern like this:
- (table) テーブルの全件を取得する
- 取得した行を {{column}} の値ごとのグループに分け、グループごとに以下を繰り返す:
    - 帳票「(report)」を新しく開始する
    - グループの各行を、帳票「(report)」の表「(table in the report)」に1行ずつ入れる
    - 帳票「(report)」のPDFを作成する
If the request has a filter condition, write it in the first step as in the pattern. Write a 差し込み step inside the loop, before the PDF step, only when the request says what to put in a field.
