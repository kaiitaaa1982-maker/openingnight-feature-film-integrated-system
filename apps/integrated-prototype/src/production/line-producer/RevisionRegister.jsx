// 台本の稿を登録する（ロケ香盤 › 稿を登録する）。JSON ファイルを選ぶと、まず検査だけを行い（何も書かない）、
// 件数と欠けている欄を見てから「この稿を登録する」を押す（FR-PROD-LPO-001・002・050）。人が選んだファイルだけを送る。
import React, {useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {MAX_FILE_BYTES, problemRows, readRevisionText, sceneCountWarning} from './line-producer-view-model.mjs';

const SAMPLE = `{
  "label": "決定稿＋差し込み",
  "receivedOn": "2026-12-03",
  "scenes": [
    {"sceneNo": "1", "dayNight": "D", "location": "駅前", "synopsis": "…", "cast": ["花", "空"], "estimatedMinutes": 3, "pageEighths": 6}
  ]
}`;

function Summary({summary}) {
  const gaps = [['尺', summary.scenesWithoutMinutes], ['場所', summary.scenesWithoutLocation], ['昼夜', summary.scenesWithoutDayNight], ['出演', summary.scenesWithoutCast]].filter(([, n]) => n > 0);
  return (
    <>
      <dl className="lp-summary" aria-label="検査の結果">
        <div><dt>シーン</dt><dd>{summary.sceneCount}</dd></div>
        <div><dt>役</dt><dd>{summary.roleCount}</dd></div>
        <div><dt>ロケ地</dt><dd>{summary.locationCount ?? '—'}</dd></div>
        <div><dt>夜シーン</dt><dd>{summary.nightScenes ?? '—'}</dd></div>
        <div><dt>総分</dt><dd>{summary.totalMinutes ?? '—'}</dd></div>
      </dl>
      {gaps.length > 0
        ? <p className="lp-sub">空の欄があります（数えるときは未入力として扱います）: {gaps.map(([name, n]) => `${name}が空のシーン ${n}`).join('、')}</p>
        : <p className="lp-sub">尺・場所・昼夜・出演は、すべてのシーンに入っています。</p>}
    </>
  );
}

export function RevisionRegister({workId, request, revisions = [], onDone, onClose}) {
  const input = useRef(null);
  const [file, setFile] = useState(null); // {name, body}
  const [checked, setChecked] = useState(null); // {summary}
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const base = `/production/works/${workId}/script-revisions`;
  const warning = checked ? sceneCountWarning(revisions.at(-1)?.sceneCount, checked.summary.sceneCount) : null;

  async function choose(event) {
    const picked = event.target.files?.[0];
    setFile(null); setChecked(null); setNotice(null);
    if (!picked) return;
    if (picked.size > MAX_FILE_BYTES) { setNotice({tone: 'error', message: 'ファイルが大きすぎます（500KB まで）。台本の稿の JSON ファイルを選んでください'}); return; }
    const read = readRevisionText(await picked.text());
    if (!read.ok) { setNotice({tone: 'error', message: read.message}); return; }
    setBusy(true);
    try {
      const result = await request(`${base}/check`, {method: 'POST', body: JSON.stringify(read.body)});
      setFile({name: picked.name, body: read.body});
      setChecked(result);
    } catch (error) {
      setNotice({tone: 'error', error, details: problemRows(error)});
    } finally { setBusy(false); }
  }

  async function register() {
    setBusy(true); setNotice(null);
    try {
      const result = await request(base, {method: 'POST', body: JSON.stringify(file.body)});
      onDone(result);
    } catch (error) {
      setNotice({tone: 'error', error, details: problemRows(error)});
    } finally { setBusy(false); }
  }

  return (
    <section className="lp-register" aria-label="稿を登録する">
      <h3>稿を登録する</h3>
      <p className="lp-sub">台本の稿の JSON ファイルを選んでください。選ぶとすぐ検査します（この時点では何も登録しません）。稿は足すだけで、あとから書き換えません。</p>
      <div className="lp-fields">
        <label className="lp-field"><span>台本の稿（JSON ファイル）</span>
          <input ref={input} type="file" accept=".json,application/json" onChange={choose} disabled={busy} /></label>
      </div>
      <details>
        <summary>JSON の形の例</summary>
        <pre>{SAMPLE}</pre>
        <p className="lp-sub">シーンの欄は sceneNo・dayNight（D・N・DN）・location・synopsis・cast（役の名前の配列）・estimatedMinutes・pageEighths。知らない欄は誤りになります。</p>
      </details>
      {busy && <p className="lp-sub" aria-busy="true">確かめています…</p>}
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
      {checked && file && (
        <>
          <h3>{file.body.label}<span className="lp-sub">　{file.name}</span></h3>
          <Summary summary={checked.summary} />
          {warning && <p className="lp-red" role="status"><b>確かめてください</b>　{warning}</p>}
        </>
      )}
      <div className="lp-fields">
        <button type="button" className="lp-btn" disabled={!checked || busy} onClick={register}>この稿を登録する</button>
        <button type="button" className="lp-btn ghost" onClick={onClose}>閉じる</button>
      </div>
    </section>
  );
}

export default RevisionRegister;
