# イベントJS生成（フロント）で、APIの説明をAIへ見せる語。YAMLと追加指示の本文にこの語（正規表現・大文字小文字は区別しない）が出た時だけ見せる。
# 書式: 「名前: 語1|語2|…」。名前は、任意APIのカテゴリ名（form, session…）か、必須API説明の行頭のAPI名（vja.app.showConfirm…）。
# ここに無い必須API（widget.get/set、app.showDialog、console.*）は常に見せる。人が右パネルでON/OFFにした場合は、そちらを優先する。
# 読み込みと解釈は prompt-def.js（API_WHEN）。判定は src/shared/api-auto.ts。

# ── 必須APIの行 ──
vja.app.showConfirm: 確認|キャンセル|\bYES\b|\bNO\b
vja.app.showPrompt: 入力ダイアログ|入力させ|入力を求め|プロンプト
vja.app.closeWindow: 閉じ|終了|クローズ
vja.widget.setVisible: 非表示|隠|表示にする|表示状態|有効|無効|活性|入力不可|押せな|visible|enable|disable
vja.widget.show: 非表示|隠|表示にする|表示状態|有効|無効|活性|入力不可|押せな|visible|enable|disable
vja.widget.getAllInputs: (すべて|全て|全)(の)?(入力|項目)|getAllInputs
vja.widget.setSuggestions: 候補|サジェスト|オートコンプリート|予測変換
vja.trigger.click: クリック|フォーカス|押す|押した|押下|トリガ|カーソル
vja.trigger.focus: クリック|フォーカス|押す|押した|押下|トリガ|カーソル
vja.ui.loading: ローディング
vja.crypto.encrypt: 暗号|復号|ハッシュ|SHA|MD5|パスワード|encrypt|decrypt|hash
vja.crypto.sha1: 暗号|復号|ハッシュ|SHA|MD5|パスワード|encrypt|decrypt|hash
vja.notify.toast: トースト|toast

# ── 任意APIのカテゴリ ──
event: キー|イベント情報|Enter|Esc|Shift|Ctrl
form: 画面遷移|遷移|戻る|画面を開く|パラメータ
session: セッション
const: 定数
util: 今日|日付|現在日時|クリップボード|桁区切り|書式
file: ファイル|存在
io: CSV|JSON|TSV|開くダイアログ|保存ダイアログ
dir: フォルダ|ディレクトリ
os: 外部プログラム|外部アプリ|コマンド|ブラウザ|既定のアプリ
http: http|URL|\bAPI\b|\bGET\b|\bPOST\b
report: 帳票|PDF
aws_s3: S3|バケット
aws_dynamodb: DynamoDB
aws_sqs: SQS|キュー
aws_sns: SNS
aws_lambda: Lambda
aws_ses: \bSES\b|メール送信
aws_sts: \bSTS\b
aws_secretsmanager: Secrets|シークレット
aws_cloudwatch: CloudWatch|クラウドウォッチ
slack: Slack|スラック
chatwork: Chatwork|チャットワーク
webhook: Webhook|ウェブフック
