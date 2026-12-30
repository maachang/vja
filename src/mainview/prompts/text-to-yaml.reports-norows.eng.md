This request also says what to do when there are no such rows. "が無ければ" means that the number of rows is 0. It is NOT a condition on a column value.
Write the steps like this:
- {{getStep}}
- 取得した行が0件の場合:
    - 「(message)」とダイアログを表示して処理を終了する
(table), (column) = names in the tables context. Choose the (column) that holds that kind of word: a product → the product name column, a company or a person → the customer column. Keep the condition as it is: do not reverse it.
(message) = the message in the request. If the request does not give the text, write 「該当するデータがありません」.
Then write step 2 and step 4 of the pattern at the same level, using the rows of the first step. Do not get the rows again. Write step 3 only when the request says what to put in a field. Do not add any other step.
