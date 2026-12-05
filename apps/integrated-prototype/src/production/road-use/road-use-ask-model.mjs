// 道路使用の依頼を Claude に頼む文（代表 2026-11-30「AI に頼むボタンをつくって、申請中から手動で作業を依頼できませんか」。答え「Claude に送る文を作る」）。
// 画面の「Claude に頼む」がこの文をコピーし、代表が Claude に貼って送る。Claude は会社ルートのスキル「道路使用許可申請」の「地点の依頼から作る」で
// 申請書・略図・付近地図を作り、許可申請の準備の版に入れる。純関数。試験は test/road-use-ask-model.test.mjs
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');

// Claude に頼める依頼か: 依頼中（まだ下書きが無い）だけ。下書き済み・取り下げは頼まない（受け口の下書きが依頼中だけを受けるため）
export const canAskClaude = (view) => Boolean(view?.key) && view.state === 'requested';

// 頼む文。作品・依頼の番号と版、地点、使う日と時刻、まだ測っていない寸法を入れる（Claude が一覧から同じ依頼を見つけ、読み直して確かめられる）
export function askClaudeText({workId, workTitle = '', view, point = null, location = null}) {
  if (!canAskClaude(view)) return null;
  const when = [md(view.startsOn), view.endsOn && view.endsOn !== view.startsOn ? `〜${md(view.endsOn)}` : '', view.startTime ? ` ${view.startTime}` : '', view.endTime ? `〜${view.endTime}` : ''].join('');
  const unmeasured = (view.unmeasured || []).map(text).filter(Boolean);
  const lines = [
    '道路使用の依頼を、申請の下書きにしてください（会社ルートのスキル「道路使用許可申請」の「地点の依頼から作る」）。',
    `- staging の作品 ${workId}${text(workTitle) ? `（${text(workTitle)}）` : ''}・依頼 ${view.key}（版 ${view.version}）`,
    `- 地点: ${text(point?.name) || '—'}${text(location?.name) ? `（${text(location.name)}）` : ''}`,
    `- 使う日: ${when || '—'}`,
    `- まだ測っていない寸法: ${unmeasured.length ? unmeasured.join('・') : 'なし'}`,
    '入れたら、提出先と申請の最終日・聞きたいことを教えてください。',
  ];
  return lines.join('\n');
}

// Claude を開く先（新しい会話）
export const CLAUDE_URL = 'https://claude.ai/code';
