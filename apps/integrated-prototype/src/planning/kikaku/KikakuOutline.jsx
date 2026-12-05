// 企画の骨子のタブ（会社ルートの plans/2026-11-23-kikaku-outline.md の案A、要件 docs/requirements/planning/kikaku-outline.md）。
// 6節を 3×2 の枠に並べ（幅 800px 以下は縦1列）、節ごとの「直す」で行を足す・直す・消して「保存」で版を足す。
// 「次」の行のチェックは押した時に済みの版を足す。AI の下書きの行は弱い札で分ける。書けない人（canEdit が偽）には直す・チェックを出さない。
// 見た目の決まりは core の docs/design/integrated-system-visual.md、画面の決まりは docs/design/ui-guidelines.md と会社ルートの ui-design-basics
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {editedLines, MAX_OUTLINE_BODY, MAX_OUTLINE_LINES} from './kikaku-outline-model.mjs';

let draftKey = 0;
const toDrafts = (lines) => lines.map((l) => ({key: ++draftKey, from: l.position, body: l.body, state: l.state, confirmed: false}));

export default function KikakuOutline({request, base}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [editing, setEditing] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await request(`${base}/outline`)); } catch (failure) { setError(failure); }
  }, [request, base]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn, done) => {
    setBusy(true); setError(null); setMessage(null);
    try { await fn(); setMessage(done); return true; } catch (failure) { setError(failure); return false; } finally { await load(); setBusy(false); }
  };
  const startEdit = (section) => { setEditing(section.code); setDrafts(toDrafts(section.lines)); setMessage(null); };
  const save = async (section) => {
    const ok = await run(() => request(`${base}/outline/${section.code}`, {method: 'POST', body: {expectedRevision: section.revision, lines: editedLines(section.lines, drafts)}}),
      `${section.label}を保存しました`);
    if (ok) setEditing(null);
  };
  // 押したらすぐ箱の印を変え、受け口の結果で読み直す（失敗したら読み直しで元に戻る）
  const toggle = (section, line) => (setData({...data, sections: data.sections.map((s) => (s.code !== section.code ? s
    : {...s, lines: s.lines.map((l) => (l.position === line.position ? {...l, done: !line.done} : l))}))}), run(() => request(`${base}/outline/next/done`, {method: 'POST', body: {expectedRevision: section.revision, position: line.position, done: !line.done}}),
    line.done ? '済みを外しました' : '済みにしました'));
  const setDraft = (key, patch) => setDrafts(drafts.map((d) => (d.key === key ? {...d, ...patch} : d)));

  if (!data) return error ? <Notice error={error} onRetry={load} retryLabel="読み直す" /> : <p aria-busy="true">読込中…</p>;
  return (
    <>
      {error && <Notice error={error} />}
      <p className="kk-message" role="status">{busy ? '保存中…' : message}</p>
      <div className="kk-ol" data-section-count={data.sections.length}>
        {data.sections.map((section) => (
          <section key={section.code} className={`kk-ol-cell ${section.code === 'next' ? 'next' : ''}`} aria-label={section.label}>
            <h3>
              <span>{section.label}</span>
              {section.code === 'next' && data.remaining > 0 && <span className="kk-ol-left">! 残り {data.remaining}</span>}
              {data.canEdit && editing !== section.code && <button type="button" className="kk-ol-edit" aria-label={`${section.label}を直す`} disabled={busy} onClick={() => startEdit(section)}>直す</button>}
            </h3>
            {editing === section.code ? (
              <div className="kk-ol-editor">
                {drafts.map((d, i) => (
                  <div key={d.key} className="kk-ol-row">
                    <input aria-label={`${section.label} ${i + 1}行目`} value={d.body} maxLength={MAX_OUTLINE_BODY} onChange={(e) => setDraft(d.key, {body: e.target.value})} />
                    {d.state === 'ai_draft' && !d.confirmed && <button type="button" aria-label={`${i + 1}行目を確かめる`} onClick={() => setDraft(d.key, {confirmed: true})}>確かめる</button>}
                    <button type="button" aria-label={`${i + 1}行目を消す`} onClick={() => setDrafts(drafts.filter((x) => x.key !== d.key))}>消す</button>
                  </div>
                ))}
                <div className="kk-inline">
                  <button type="button" disabled={drafts.length >= MAX_OUTLINE_LINES} onClick={() => setDrafts([...drafts, {key: ++draftKey, from: null, body: '', state: 'human_confirmed', confirmed: false}])}>＋行</button>
                  <button type="button" className="kk-primary" disabled={busy} onClick={() => save(section)}>保存</button>
                  <button type="button" disabled={busy} onClick={() => setEditing(null)}>やめる</button>
                </div>
              </div>
            ) : !section.lines.length ? <p className="kk-empty">—</p> : (
              <ul className={section.code === 'next' ? 'kk-ol-todo' : ''}>
                {section.lines.map((line) => (
                  <li key={line.position} className={line.done ? 'done' : ''}>
                    {section.code === 'next' && data.canEdit
                      ? <label><input type="checkbox" checked={line.done} disabled={busy || editing === 'next'} onChange={() => toggle(section, line)} /><span className="kk-ol-text">{line.body}</span></label>
                      : <span className="kk-ol-text">{section.code === 'next' && line.done ? '済 ' : ''}{line.body}</span>}
                    {line.state === 'ai_draft' && <span className="kk-ol-ai">AI 下書き</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
