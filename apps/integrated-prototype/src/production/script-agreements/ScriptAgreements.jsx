// 台本の確認版への合意（制作 › 役目の下）。原本ごとの最新の確認版に、監督・助監督・脚本家の役目ごとの合意を並べ、
// 自分の役目で「合意する」を押せる（FR-PROD-SCHED-065・066）。役目を持つ人がいない役目は「合意できない」と出す。
import React, {useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';

const slash = (value) => String(value || '').slice(0, 10).replaceAll('-', '/');

export function ScriptAgreements({workId, request}) {
  const [state, setState] = useState({loading: true});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => request(`/production/works/${workId}/script-agreements`).then((body) => setState({body})).catch((error) => setState({error}));
  useEffect(() => { setState({loading: true}); load(); }, [workId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function agree(review, role) {
    setBusy(true); setNotice(null);
    try {
      await request(`/production/script-reviews/${review.reviewId}/agreements`, {method: 'POST', body: JSON.stringify({roleCode: role.roleCode})});
      await load();
      setNotice({tone: 'ok', message: `${review.fileName ?? '台本'} 第${review.versionNo}版に、${role.roleLabel}として合意しました`});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  if (state.error) return <Notice error={state.error} onRetry={load} />;
  if (!state.body) return <p className="production-note" aria-busy="true">読み込み中…</p>;
  const {reviews} = state.body;
  return (
    <section className="card production-card script-agreements" aria-label="台本の確認版の合意">
      <header className="section-head"><h3>台本の合意</h3><span className="count">{reviews.length} 版</span></header>
      {reviews.length === 0 ? <p className="empty">確認した台本はまだありません。</p> : reviews.map((review) => (
        <article className="script-agreement" key={review.reviewId} aria-label={`${review.fileName ?? '台本'} 第${review.versionNo}版`}>
          <h4>{review.fileName ?? '台本'}<span className="muted"> 第{review.versionNo}版（{slash(review.reviewedAt)}）</span>
            {review.complete ? <span className="tag">合意済み</span> : review.missingRoles.length ? <span className="tag bad">合意できない</span> : <span className="tag">合意待ち</span>}</h4>
          <table className="work-roles-table">
            <thead><tr><th scope="col">役目</th><th scope="col">役目の人</th><th scope="col">合意</th><th scope="col" aria-label="合意する"></th></tr></thead>
            <tbody>
              {review.roles.map((role) => (
                <tr key={role.roleCode}>
                  <td>{role.roleLabel}</td>
                  <td>{role.holders.length ? role.holders.map((h) => h.userName).join('・') : <span className="bad-text">いない</span>}</td>
                  <td>{role.agreedBy.length ? role.agreedBy.map((a) => `${a.userName}（${slash(a.agreedAt)}）`).join('・') : '—'}</td>
                  <td>{role.canAgree && <button type="button" disabled={busy} onClick={() => agree(review, role)}>{role.roleLabel}として合意する</button>}</td>
                </tr>))}
            </tbody>
          </table>
        </article>))}
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
    </section>
  );
}

export default ScriptAgreements;
