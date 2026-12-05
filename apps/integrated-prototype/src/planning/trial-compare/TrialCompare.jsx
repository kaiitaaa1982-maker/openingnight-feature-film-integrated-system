// 作品ごとのシナリオの比較（F01 シナリオの比較の「作品ごと」）。案件を選ぶと、試算（xlsx の写しか画面の試算の新しい方）と予算書の最新の版から、
// 列＝シナリオ・行＝項目の表を出す。試算の xlsx を入れると、企画の試算の原本として置き、読めれば写しの版が足されて表が変わる。
// 要件 docs/requirements/planning/trial-compare.md。見た目は core の docs/design/integrated-system-visual.md、画面の決まりは会社ルートのスキル ui-design-basics。
// - 比べた結果は保存しない。目標の粗利率は画面の中だけに持つ（読み直すたびに受け口が計算する）
// - 案件は URL の trialProject に持つ（再読み込みで同じ案件を開く）
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useShell} from '../../shell/context.mjs';
import {Notice} from '../../ui/Notice.jsx';
import {compareRows, projectOptionText, sourceChips, uploadMessage} from './trial-compare-view-model.mjs';
import './trial-compare.css';

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('ファイルを読めません'));
    reader.readAsDataURL(file);
  });
}

// 表と札だけの部分（状態を持たない）。試験は応答を渡してこれを描く
export function TrialCompareTable({response}) {
  const rows = compareRows(response);
  return (
    <>
      <ul className="tc-chips" aria-label="比べている元">
        {sourceChips(response).map((chip) => <li key={chip} className="tc-chip">{chip}</li>)}
      </ul>
      {response.notes?.length > 0 && (
        <ul className="tc-notes">{response.notes.map((note) => <li key={note.code}>{note.text}</li>)}</ul>
      )}
      {rows.length > 0 && (
        <div className="tc-table-wrap" tabIndex={0} role="region" aria-label="シナリオごとの比較（横にスクロールできます）">
          <table className="tc-table">
            <thead>
              <tr><th scope="col">項目</th>{response.columns.map((c) => <th key={c.scenarioNo} scope="col">{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={`tc-${row.kind}`} data-row={row.key}>
                  <th scope="row">{row.label}</th>
                  {row.cells.map((cell, i) => <td key={i} className={cell.stop ? 'tc-stop' : undefined}>{cell.text}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function TrialCompare({request: requestProp}) {
  const shell = useShell();
  const request = requestProp || shell.request;
  const [projects, setProjects] = useState(null);
  const [listError, setListError] = useState(null);
  const [localProject, setLocalProject] = useState(null);
  const paramProject = Number(shell.getParam('trialProject', '')) || null;
  const projectId = shell.isFallback ? localProject : paramProject;
  const [target, setTarget] = useState('');
  const [applied, setApplied] = useState('');
  const [response, setResponse] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef(null);

  const loadList = useCallback(async () => {
    setListError(null);
    try {
      const out = await request('/planning/trial-compare');
      setProjects(out.projects);
    } catch (e) { setListError(e); }
  }, [request]);
  useEffect(() => { loadList(); }, [loadList]);

  const choose = useCallback((id) => {
    setMessage(null);
    if (shell.isFallback) setLocalProject(id);
    else shell.setParam('trialProject', id ? String(id) : null);
  }, [shell]);

  // 案件がまだ選ばれていなければ、試算のある最初の案件を開く
  useEffect(() => {
    if (projectId || !projects?.length) return;
    const first = projects.find((p) => p.bookVersionNo || p.screenTrialRevision) ?? projects[0];
    choose(first.id);
  }, [projects, projectId, choose]);

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const query = applied.trim() ? `?targetMargin=${encodeURIComponent(applied.trim())}` : '';
      setResponse(await request(`/planning/projects/${projectId}/trial-compare${query}`));
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [projectId, applied, request]);
  useEffect(() => { load(); }, [load]);

  const upload = async (file) => {
    if (!file || !projectId) return;
    setUploading(true);
    setMessage(null);
    try {
      const out = await request(`/planning/kikaku/${projectId}/documents`, {method: 'POST',
        body: {kind: 'trial', fileName: file.name, mediaType: file.type, base64: await readFileBase64(file)}});
      setMessage(uploadMessage(out.trialBook));
      await Promise.all([load(), loadList()]);
    } catch (e) {
      setMessage({tone: 'error', text: e?.message ?? '試算を入れられませんでした'});
    } finally { setUploading(false); }
  };

  if (listError) return <section className="tc" aria-label="作品ごとの比較"><Notice error={listError} onRetry={loadList} retryLabel="読み直す" /></section>;
  if (!projects) return <section className="tc" aria-label="作品ごとの比較" aria-busy="true"><p role="status">読み込んでいます…</p></section>;
  if (!projects.length) return <section className="tc" aria-label="作品ごとの比較"><p className="tc-empty">財務の権限がある案件がありません</p></section>;

  return (
    <section className="tc" aria-label="作品ごとの比較" aria-busy={loading || uploading || undefined} data-ready={response && !loading ? String(response.project.id) : undefined}>
      <div className="tc-bar">
        <div className="tc-field">
          <label htmlFor="tc-project">案件</label>
          <select id="tc-project" value={projectId ?? ''} onChange={(e) => choose(Number(e.target.value) || null)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{projectOptionText(p)}</option>)}
          </select>
        </div>
        <form className="tc-field" onSubmit={(e) => { e.preventDefault(); setApplied(target); }}>
          <label htmlFor="tc-target">目標の粗利率（%）</label>
          <span className="tc-inline">
            <input id="tc-target" inputMode="decimal" autoComplete="off" value={target} onChange={(e) => setTarget(e.target.value)} onBlur={() => setApplied(target)} />
            <button type="submit" className="tc-ghost">反映する</button>
          </span>
        </form>
        <button type="button" className="tc-primary" disabled={uploading} onClick={() => fileInput.current?.click()}>{uploading ? '入れています…' : '試算を入れる'}</button>
        <input ref={fileInput} type="file" hidden accept=".xlsx" aria-label="試算の xlsx" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
      </div>
      {message && <p className={`tc-message tc-${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</p>}
      {error && <Notice error={error} onRetry={load} retryLabel="読み直す" />}
      {!response && !error && <p role="status">読み込んでいます…</p>}
      {response && <div className={loading ? 'is-stale' : undefined}><TrialCompareTable response={response} /></div>}
    </section>
  );
}
