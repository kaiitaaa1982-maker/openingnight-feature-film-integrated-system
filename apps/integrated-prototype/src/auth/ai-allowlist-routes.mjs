// AI（サービストークン）の経路の中間処理（FR-CORE-DATA-067）。src/app.mjs が認証と組織の照合のあと、全受け口の前で1回だけ登録する。
// - 方法とパスで許可の一覧（ai-allowlist-model.mjs）を引き、一覧に無い書き込みは 403
// - 読み取りは、原本の中身を返す受け口の一覧（同じファイルの AI_ORIGINAL_CONTENT_DENYLIST。FR-CORE-DATA-079）に当たるものだけ 403
// - 一覧の行が問い合わせの決まり（query）を持てば URL の問い合わせで判定する
// - 一覧の行が本文の決まり（body）を持てば、JSON の本文を写しで読んで判定する（受け口は本文をそのまま読める）
// - AI の経路なら c.set('aiCaller', true) を置く。DB を読んで決める決まり（香盤の行を減らさない・目録の場所の移動）は受け口がこれを読む
import {aiWriteCheck} from './ai-allowlist-model.mjs';

export function registerAiAllowlist(app, {bad, mode, aiStage = null}) {
  app.use('/api/*', async (c, next) => {
    const check = aiWriteCheck(c.get('identity'), c.req.method, c.req.path, {mode, stage: aiStage});
    c.set('aiCaller', check.ai);
    if (check.refusal) return bad(c, check.refusal, 403);
    // 問い合わせの決まり（原本を上げる受け口の replaces など。本文で受けない指定）
    if (check.query) {
      const refusal = check.query(c.req.query());
      if (refusal) return bad(c, refusal, 403);
    }
    if (check.body) {
      let input = null;
      try { input = await c.req.raw.clone().json(); } catch (error) { if (!(error instanceof SyntaxError)) throw error; } // 読めない本文は受け口が 400 にする
      const refusal = check.body(input);
      if (refusal) return bad(c, refusal, 403);
    }
    return next();
  });
}
