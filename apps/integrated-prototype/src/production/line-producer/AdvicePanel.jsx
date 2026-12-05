// 進言（ロケ香盤 › 進言）。ラインプロデューサーから企画側のプロデューサーへ、見通しと工夫の案を出す。出した時点の結果を固定して残し、A4 の紙で開く（FR-PROD-LPO-040〜044）。
// 工夫の案ごとに「作品の中身に触れる」かどうかを必ず選ぶ（触れる案は監督・脚本の判断が要る）。見通しの数は、出すときにサーバーが計算し直して固定する。
// 予算書を読めない人には、いつ誰が出したかだけを出す。
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import AdvicePaper from './AdvicePaper.jsx';
import {MAX_IDEAS, adviceDraft, blankAdviceDraft, blankIdea, problemRows, signedYenText, slashDate} from './line-producer-view-model.mjs';

function IdeaRows({ideas, setIdeas, problems}) {
  const set = (index, patch) => setIdeas(ideas.map((idea, i) => (i === index ? {...idea, ...patch} : idea)));
  return (
    <div className="lp-ideas">
      {ideas.map((idea, index) => {
        const problem = problems.find((p) => p.index === index);
        return (
          <div className="lp-idea" key={index}>
            <span className="lp-no">{index + 1}</span>
            <input type="text" aria-label={`工夫の案${index + 1}`} placeholder="例 S#13 と S#7 を同じ日に撮る" maxLength={300} value={idea.text} onChange={(e) => set(index, {text: e.target.value})} />
            <select aria-label={`工夫の案${index + 1}が作品の中身に触れるか`} value={idea.touchesContent} onChange={(e) => set(index, {touchesContent: e.target.value})}>
              <option value="" disabled>作品の中身に…</option>
              <option value="no">触れない</option>
              <option value="yes">触れる</option>
            </select>
            <button type="button" className="lp-btn ghost small" onClick={() => setIdeas(ideas.length > 1 ? ideas.filter((_, i) => i !== index) : [blankIdea()])}>外す</button>
            {problem && <div className="lp-problem" role="alert">{problem.message}</div>}
          </div>);
      })}
      <div><button type="button" className="lp-btn ghost small" disabled={ideas.length >= MAX_IDEAS} onClick={() => setIdeas([...ideas, blankIdea()])}>工夫の案を足す</button></div>
    </div>
  );
}

// draft（工夫の案と本文）は親が持つ。タブを切り替えて見通しの数字を見に行っても、書きかけが消えないようにする
export function AdvicePanel({workId, request, revisions, revNo, setup, draft, setDraft}) {
  const [state, setState] = useState({loading: true});
  const {ideas, body} = draft;
  const setIdeas = (next) => setDraft((d) => ({...d, ideas: next}));
  const setBody = (next) => setDraft((d) => ({...d, body: next}));
  const [problems, setProblems] = useState([]);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [retry, setRetry] = useState(0);
  const base = `/production/works/${workId}/advices`;
  const closePaper = useCallback(() => setOpenId(null), []);

  useEffect(() => {
    let alive = true;
    request(base).then((result) => { if (alive) setState({result}); }).catch((error) => { if (alive) setState({error}); });
    return () => { alive = false; };
  }, [base, retry, request]);

  const revision = revisions.find((r) => r.revisionNo === revNo);

  async function submit(event) {
    event.preventDefault();
    const draft = adviceDraft({ideas, body});
    setProblems(draft.problems);
    if (draft.problems.length) return;
    setBusy(true); setNotice(null);
    try {
      const payload = {budgetVersionNo: setup.budgetVersion.versionNo, revisionNo: revNo, ideas: draft.ideas};
      if (draft.body) payload.body = draft.body;
      const result = await request(base, {method: 'POST', body: JSON.stringify(payload)});
      setDraft(blankAdviceDraft()); setProblems([]);
      setRetry((n) => n + 1);
      setOpenId(result.id);
    } catch (error) { setNotice({tone: 'error', error, details: problemRows(error)}); } finally { setBusy(false); }
  }

  if (state.error) return <Notice error={state.error} onRetry={() => setRetry((n) => n + 1)} />;
  if (!state.result) return <p className="lp-sub" aria-busy="true">読み込み中…</p>;
  const {canSeeResult, canCreate, advices} = state.result;

  return (
    <div>
      {canCreate && setup && revision && (
        <form className="lp-section" onSubmit={submit} aria-label="進言を書く">
          <h3>進言を書く</h3>
          <p className="lp-sub">第{revision.revisionNo}稿「{revision.label}」と、予算書 第{setup.budgetVersion.versionNo}版の見通しを、出した時点の結果として固定します。固定した進言は、あとから書き換えられません。</p>
          <fieldset style={{border: 0, padding: 0, margin: '8px 0'}}>
            <legend style={{fontWeight: 800, fontSize: 14}}>工夫の案</legend>
            <IdeaRows ideas={ideas} setIdeas={setIdeas} problems={problems} />
          </fieldset>
          <label className="lp-field" style={{maxWidth: 640}}><span>本文（企画側のプロデューサーへ。空でもよい）</span>
            <textarea value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder="例 第2稿で夜のシーンが3つ増え、撮影は1日延びる見込みです。" /></label>
          {problems.filter((p) => p.index == null).map((p) => <div key={p.message} className="lp-red" role="alert">{p.message}</div>)}
          {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
          <div className="lp-fields"><button type="submit" className="lp-btn" disabled={busy}>進言を出す</button></div>
        </form>)}
      {!canCreate && (
        <div className="lp-empty">{!canSeeResult ? '進言の信号と差額は、予算書を読める人にだけ見えます。いつ誰が出したかだけを、下に並べます。' : '進言を出せるのは、管理者か、この作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人です。'}</div>)}

      <section className="lp-block lp-section" aria-labelledby="lp-adv-h">
        <h3 id="lp-adv-h">出した進言 {advices.length}</h3>
        {advices.length === 0 ? <div className="lp-empty">まだ進言は出していません。{canCreate ? '上の欄に工夫の案を書いて、進言を出してください。' : ''}</div> : (
          <div className="lp-wrap"><table className="lp-grid">
            <thead><tr><th className="lp-sticky" scope="col">出した日</th>{canSeeResult && <><th scope="col">稿</th><th scope="col">見通し</th><th scope="col" className="lp-num">総額の差</th><th scope="col">工夫の案</th></>}<th scope="col">出した人</th><th scope="col"><span className="lp-vh">開く</span></th></tr></thead>
            <tbody>{advices.map((a) => (
              <tr key={a.id}>
                <td className="lp-sticky lp-num">{slashDate(a.createdAt)}</td>
                {canSeeResult && <>
                  <td>{a.revisionNo != null ? `第${a.revisionNo}稿 ${a.revisionLabel ?? ''}` : '—'}</td>
                  <td><span className="lp-tag">{a.signalLabel}</span>{a.incomplete && <> <span className="lp-tag alert">数えていない行あり</span></>}</td>
                  <td className="lp-num">{a.deltaYen == null ? '—' : `${signedYenText(a.deltaYen)} 円`}</td>
                  <td>{a.ideaCount}件{a.touchesContent && <span className="lp-faint">（中身に触れる案あり）</span>}</td></>}
                <td>{a.authorName ?? '—'}</td>
                <td>{canSeeResult && <button type="button" className="lp-btn ghost small" onClick={() => setOpenId(a.id)}>紙で開く</button>}</td>
              </tr>))}</tbody>
          </table></div>)}
      </section>
      {openId != null && <AdvicePaper workId={workId} adviceId={openId} request={request} onClose={closePaper} />}
    </div>
  );
}

export default AdvicePanel;
