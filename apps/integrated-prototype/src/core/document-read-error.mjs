// 文書の読み取りで、ファイルのせいの失敗（ページが多すぎる・開けない・暗号化されている・画像が大きすぎる・時間内に終わらない）に固定の種類 code を付ける。
// 抽出器の側の故障（道具が無い・応答が読めない・Container が落ちた）には付けず、そのまま投げる。
// 受け口は code のある失敗だけを利用者向けの文にして返し、付いていない失敗は app.onError に渡してログに残す（docs/rules/logging.md）。
export class DocumentReadError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'DocumentReadError';
    this.code = code;
  }
}

// 抽出器の失敗の応答（{error, code?}）から投げるエラーを作る。code が文字列で付いているときだけ DocumentReadError
export const extractorFailure = (message, code) =>
  typeof code === 'string' && code ? new DocumentReadError(message, code) : new Error(message);
