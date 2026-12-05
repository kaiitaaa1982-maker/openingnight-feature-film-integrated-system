import React, {useEffect, useRef, useState} from 'react';
import {Notice} from '../ui/Notice.jsx';
import {sha256HexOfBlob} from './source-upload-model.mjs';
import {revisionMismatch, revisionProblem, revisionRequestPath} from './source-revision-model.mjs';

// 見る画面の「直した版を置く」（会社ルートの plans/2026-11-22-source-viewer.md の手順4b）。直したファイルを落とす（見る画面のどこでもよい）か「選ぶ」と、
// 同じ受け口（＋原本）に replaces を付けて送り、同じ名前の新しい版として重ねる。名前か種類（拡張子）が違うときだけ、置く前に確かめる。
// 見る画面（SourceViewer.jsx）が、置き場と許可申請のどちらから開いても同じに使う（置ける原本かは開いた画面が決めて渡す）。
// takeRef: 見る画面が落としたファイルを渡す先（開いている間だけ入れる）。initialFile: 閉じているときに落とされて開いたときのファイル。
// 送っている途中に別の原本へ移る・閉じると、この部品は消え、送信を止める（止める前にサーバーが置き終えていれば、一覧の読み直しだけをする）
function mismatchText(document, mismatch) {
  const kinds = [mismatch.differentName && '名前', mismatch.differentType && `種類（${mismatch.from || '拡張子なし'} → ${mismatch.to || '拡張子なし'}）`].filter(Boolean).join('・');
  return `別の${kinds}のファイルです。「${document.fileName}」の新しい版として置きますか`;
}

export default function SourceRevision({document, request, takeRef, initialFile = null, onRevised, onOpen = null, onSettled, onClose}) {
  const [pending, setPending] = useState(null); // 確かめ待ちの {file, mismatch}
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [error, setError] = useState(null);
  const [over, setOver] = useState(false);
  const alive = useRef(true);
  const busyRef = useRef(false); // 同じ tick に2本目を入れない（busy の state が立つ前）
  const controller = useRef(null);
  useEffect(() => {
    alive.current = true; // StrictMode で effect が2回走っても、消えた扱いのままにしない
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  const send = async (file) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setPending(null); setBusy(true); setProblem(null); setError(null);
    const abort = new AbortController();
    controller.current = abort;
    let sent = false;
    try {
      const sha256 = await sha256HexOfBlob(file);
      if (!alive.current) return;
      const stop = revisionProblem({size: file.size, sha256, previousSha256: document.sha256});
      if (stop) { setProblem(stop); return; }
      sent = true;
      const made = await request(revisionRequestPath({replaces: document.id, mediaType: file.type}), {method: 'POST', body: file, signal: abort.signal,
        headers: {'content-type': 'application/octet-stream', 'x-content-sha256': sha256}});
      if (alive.current) onRevised(made.id);
      else onSettled?.();
    } catch (e) {
      if (alive.current) setError(e);
      else if (sent) onSettled?.(); // 止める前に置き終えていたかもしれないので、一覧だけ読み直す
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const take = (file) => {
    if (!file) return;
    if (busyRef.current) { setProblem('いま置いている途中です'); return; }
    setProblem(null); setError(null);
    const stop = revisionProblem({size: file.size});
    if (stop) { setPending(null); setProblem(stop); return; }
    const mismatch = revisionMismatch(document.fileName, file.name);
    if (mismatch) setPending({file, mismatch});
    else send(file);
  };
  useEffect(() => {
    takeRef.current = take;
    return () => { takeRef.current = null; };
  });
  useEffect(() => { if (initialFile) take(initialFile); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    take(file);
  };
  const existingId = error?.status === 409 ? Number(error.details?.id) || null : null;
  return <section className="sv-revise" aria-label="直した版を置く">
    <div className="sv-drop" data-over={over ? 'true' : undefined}
      onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
      <span className="sv-drop-text">ここに落とす</span>
      <label className="sv-pick">選ぶ<input type="file" onChange={pick} disabled={busy} /></label>
      {!pending && <button type="button" onClick={onClose} disabled={busy}>やめる</button>}
    </div>
    {busy && <p className="sv-revise-line" role="status" aria-busy="true">送信中</p>}
    {pending && <div className="sv-revise-line" role="alert">
      <p>{mismatchText(document, pending.mismatch)}</p>
      <div className="sv-revise-actions">
        <button type="button" className="sv-primary" onClick={() => send(pending.file)}>置く</button>
        <button type="button" onClick={() => setPending(null)}>やめる</button>
      </div>
    </div>}
    {problem && <Notice tone="error" compact message={problem} />}
    {error && <Notice error={error} compact actions={existingId && existingId !== document.id && onOpen ? <button type="button" className="secondary" onClick={() => onOpen(existingId)}>見る</button> : null} />}
  </section>;
}
