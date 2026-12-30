This request prints ALL rows when an input box is empty. For step 1 of the pattern, write two branches like this:
- {{widget}} の値が空の場合:
    - (table) テーブルの全件を取得する
- それ以外の場合:
    - (table) テーブルから、{{column}} が {{widget}} の値と同じレコードを取得する
Then write step 2 and step 4 of the pattern at the same level as the branches, using the rows of step 1. Write step 3 only when the request says what to put in a field. Do not add any other step.
