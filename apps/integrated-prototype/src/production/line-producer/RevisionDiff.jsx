// 稿の比べ（ロケ香盤 › 稿の比べ）。前の稿から、追加・消えた・変わった場面を並べ、S# の結びを直せる（FR-PROD-LPO-020〜022）。
// 同じ場面かどうかは、人が結んだ S#（結びが無ければ S# が同じ場面）で決める。別の場面かもしれない所には「別の場面か」の札を出す。
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';

const DN = {D: '昼', N: '夜', DN: '昼夜'};
const show = (field, value) => (value == null || value === '' ? '（空）' : field === 'dayNight' ? DN[value] ?? value : Array.isArray(value) ? value.join('・') : String(value));

function ChangeText({change}) {
  if (change.field === 'cast') {
    return <span>{change.label}: {change.castAdded.length > 0 && <>＋{change.castAdded.join('・')} </>}{change.castRemoved.length > 0 && <>－{change.castRemoved.join('・')}</>}</span>;
  }
  if (change.field === 'synopsis') return <span>{change.label}が変わった</span>;
  return <span>{change.label}: <span className="lp-was">{show(change.field, change.from)}</span><span aria-label="から">→ </span>{show(change.field, change.to)}</span>;
}

function SceneLine({scene}) {
  return <span><b>S#{scene.sceneNo}</b> {scene.location ?? '場所なし'} {DN[scene.dayNight] ?? ''}{scene.cast.length > 0 && <span className="lp-faint">　{scene.cast.join('・')}</span>}</span>;
}

// 結びを直す: 今の稿の場面に、前の稿のどの場面から続くかを選ぶ（「新しい場面」も選べる）
function MatchRow({sceneNo, fromNos, onSave, busy}) {
  const [value, setValue] = useState('');
  return (
    <div className="lp-fields" style={{margin: '4px 0'}}>
      <span className="lp-nw" style={{minHeight: 40, display: 'flex', alignItems: 'center'}}><b>S#{sceneNo}</b></span>
      <label className="lp-field"><span>前の稿の場面</span>
        <select value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="" disabled>選ぶ</option>
          <option value="__new">新しい場面</option>
          {fromNos.map((no) => <option key={no} value={no}>前の稿の S#{no}</option>)}
        </select></label>
      <button type="button" className="lp-btn ghost" disabled={!value || busy} onClick={() => onSave(sceneNo, value === '__new' ? null : value)}>S#{sceneNo}を結ぶ</button>
    </div>
  );
}

export function RevisionDiff({workId, request, revisions, revNo, onChanged}) {
  const earlier = revisions.filter((r) => r.revisionNo < revNo);
  const [fromNo, setFromNo] = useState(earlier.at(-1)?.revisionNo ?? null);
  const [state, setState] = useState({loading: true});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const base = `/production/works/${workId}/script-revisions/${revNo}`;

  useEffect(() => { setFromNo(revisions.filter((r) => r.revisionNo < revNo).at(-1)?.revisionNo ?? null); }, [revNo, revisions]);
  const load = useCallback(() => setRetry((n) => n + 1), []);
  useEffect(() => {
    if (!fromNo) { setState({none: true}); return undefined; }
    let alive = true;
    setState({loading: true});
    request(`${base}/diff?from=${fromNo}`).then((body) => { if (alive) setState({body}); }).catch((error) => { if (alive) setState({error}); });
    return () => { alive = false; };
  }, [base, fromNo, retry, request]);

  async function match(sceneNo, prevSceneNo) {
    setBusy(true); setNotice(null);
    try {
      await request(`${base}/scene-matches`, {method: 'POST', body: JSON.stringify({sceneNo, prevSceneNo})});
      setNotice({tone: 'ok', message: prevSceneNo == null ? `S#${sceneNo} を新しい場面にしました` : `S#${sceneNo} を、前の稿の S#${prevSceneNo} に結びました`});
      load(); onChanged?.();
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  if (state.none) return <div className="lp-empty">この稿より前の稿がありません。2つ目の稿を登録すると、ここに変わった場面が並びます。</div>;
  if (state.error) return <Notice error={state.error} onRetry={load} />;
  if (!state.body) return <p className="lp-sub" aria-busy="true">読み込み中…</p>;
  const {diff, canMatch, from, revision} = state.body;
  const total = diff.added.length + diff.removed.length + diff.changed.length;

  return (
    <div>
      <div className="lp-fields">
        <label className="lp-field"><span>比べる前の稿</span>
          <select value={fromNo ?? ''} onChange={(e) => setFromNo(Number(e.target.value))}>
            {earlier.map((r) => <option key={r.revisionNo} value={r.revisionNo}>第{r.revisionNo}稿 {r.label}</option>)}
          </select></label>
      </div>
      <p className="lp-legend"><b>{from.label}</b><span aria-hidden="true">→</span><b>{revision.label}</b>
        <span><span className="lp-tag fill">追加</span> {diff.added.length}</span><span><span className="lp-tag dim">消えた</span> {diff.removed.length}</span><span><span className="lp-tag">変更</span> {diff.changed.length}</span><span className="lp-sub">変わらない {diff.unchanged}</span></p>
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
      {total === 0 && <div className="lp-empty">2つの稿の間で、変わった場面はありません。</div>}

      {diff.added.length > 0 && (
        <section className="lp-block lp-section"><h3>追加された場面 {diff.added.length}</h3>
          <ul className="lp-warn-list">{diff.added.map((s) => <li key={s.sceneNo}><SceneLine scene={s} /></li>)}</ul></section>)}
      {diff.removed.length > 0 && (
        <section className="lp-block lp-section"><h3>消えた場面 {diff.removed.length}</h3>
          <ul className="lp-warn-list">{diff.removed.map((s) => <li key={s.sceneNo}><SceneLine scene={s} /></li>)}</ul></section>)}
      {diff.changed.length > 0 && (
        <section className="lp-block lp-section"><h3>変わった場面 {diff.changed.length}</h3>
          <div className="lp-wrap"><table className="lp-grid">
            <thead><tr><th className="lp-sticky" scope="col">S#</th><th scope="col">変わったところ</th></tr></thead>
            <tbody>{diff.changed.map((c) => (
              <tr key={c.sceneNo}>
                <td className="lp-sticky lp-num"><b>{c.sceneNo}</b>{c.renumbered && <div className="lp-faint" style={{fontSize: 12}}>旧 S#{c.fromSceneNo}</div>}</td>
                <td>{c.suspected && <div><span className="lp-tag alert">別の場面か</span> <span className="lp-sub">S# は同じですが、場所もあらすじも違います</span></div>}
                  {c.changes.map((ch) => <div key={ch.field}><ChangeText change={ch} /></div>)}
                  {c.renumbered && c.changes.length === 0 && <span className="lp-sub">S# だけが変わりました</span>}</td>
              </tr>))}</tbody>
          </table></div></section>)}

      {canMatch && diff.candidates.to.length > 0 && (
        <section className="lp-block lp-section" aria-label="S# の結びを直す"><h3>S# の結びを直す</h3>
          <p className="lp-sub">S# を振り直した稿では、同じ場面が追加と消えたに分かれて見えます。今の稿の場面に、前の稿のどの場面から続くかを結ぶと、差分と見通しが正しく動きます。</p>
          {diff.candidates.to.map((no) => <MatchRow key={no} sceneNo={no} fromNos={diff.candidates.from} onSave={match} busy={busy} />)}
        </section>)}
    </div>
  );
}

export default RevisionDiff;
