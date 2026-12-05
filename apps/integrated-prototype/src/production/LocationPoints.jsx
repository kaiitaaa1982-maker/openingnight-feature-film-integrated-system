// ロケ地の下の地点と写真（ロケハン › 地点。会社ルートの plans/2026-11-23-location-scout.md の手順3。モックの案B と案C）。
// 上に地図（鍵があるときだけ）、下に地点の表（番号・地点・座標・写真・札）。番号を押すと、その地点の詳細（リンク・メモ・大きい写真）が開く。
// 地点そのものは「制作情報を保存」でまとめて送る。写真はその場で受け口へ上げ、保存済みの地点にだけ結べる。
// 論理は location-points-model.mjs（試験: test/location-points-model.test.mjs）。この部品は描画と受け口の呼び出しだけを持つ。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（色7つ・赤は止まっている印だけ・角丸0・影なし・§7 の表の見た目）
import React, {useEffect, useId, useRef, useState} from 'react';
import PointsMap from './PointsMap.jsx';
import RoadUse from './road-use/RoadUse.jsx';
import {readMapsKey} from './google-maps-loader.mjs';
import {readAsBase64, shrinkImage} from './shoot-records/ShootRecords.jsx';
import {uploadName} from '../source-documents/source-upload-model.mjs';
import {
  POINT_LIMITS, addPoint, coordsPatch, coordsText, editPoint, movePoint, pastePointLink, placePoint, pointMapHref, pointProblems, pointTag, removePoint,
  mapLinkStatus,
} from './location-points-model.mjs';
import './location-points.css';

// 写真の中身（data: の URL）は作品と原本の ID ごとに1回だけ読む（CSP は blob: を許さないので data: にする）
const photoCache = new Map();
function usePhotoUrl(request, workId, documentId) {
  const id = `${workId}:${documentId}`;
  const [url, setUrl] = useState(() => (typeof photoCache.get(id) === 'string' ? photoCache.get(id) : null));
  useEffect(() => {
    let alive = true;
    const cached = photoCache.get(id);
    if (typeof cached === 'string') { setUrl(cached); return undefined; }
    const loading = cached || request(`/production/${workId}/location-points/photos/${documentId}`).then((found) => {
      const value = `data:${found.mimeType};base64,${found.base64}`;
      photoCache.set(id, value);
      return value;
    }, (error) => { photoCache.delete(id); throw error; });
    photoCache.set(id, loading);
    loading.then((value) => { if (alive) setUrl(value); }, () => { if (alive) setUrl(''); });
    return () => { alive = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

export function PointPhoto({request, workId, photo, large = false, label}) {
  const url = usePhotoUrl(request, workId, photo.documentId);
  const className = large ? 'lp-photo is-large' : 'lp-photo';
  if (url) return <img className={className} src={url} alt={label} />;
  return <span className={className} role="img" aria-label={label} aria-busy={url === null ? 'true' : undefined}>{url === '' ? '読めない' : ''}</span>;
}

// 写真を撮る（スマホはカメラ）・選ぶ。保存していない地点では押せない
function PhotoButton({point, saved, disabled, capture = false, text, onFiles}) {
  const input = useRef(null);
  return (
    <>
      <button type="button" disabled={disabled || !saved} title={saved ? undefined : '保存してから'} aria-label={`${point.name || '地点'}の写真を${text === '撮る' ? '撮る' : '選ぶ'}`}
        onClick={() => input.current?.click()}>{text}</button>
      <input ref={input} className="lp-hide" type="file" accept="image/*" tabIndex={-1} aria-hidden="true" {...(capture ? {capture: 'environment'} : {multiple: true})}
        onChange={(event) => { const files = [...event.target.files]; event.target.value = ''; if (files.length) onFiles(files); }} />
    </>
  );
}

// roadTagFor(地点) はロケハンの画面が渡す道路使用の札（無ければ列を出さない）。focusPoint（{key, n}）を渡すとその地点の詳細を開く
// onFocus は道路使用の依頼を開いた・閉じたときに呼ぶ（ロケハンの画面がほかのロケ地を畳む。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順1）
export default function LocationPoints({workId, location, savedKeys = new Set(), editable = false, disabled = false, request, onChange, onPhotos, onError, roadTagFor, focusPoint = null, onFocus = null}) {
  const idBase = `lp${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const points = Array.isArray(location?.points) ? location.points : [];
  const [mapsKey, setMapsKey] = useState(null), [opened, setOpened] = useState(null), [drafts, setDrafts] = useState({}), [sending, setSending] = useState(false);
  // 道路使用の依頼を開いている間は、その地点の依頼だけを出す（地図が並びすぎて迷わないように。手順1）。closeNo が進むと依頼を閉じる
  const [roadOpen, setRoadOpen] = useState(false), [closeNo, setCloseNo] = useState(0);
  const [linkNote, setLinkNote] = useState(null);
  // 短いリンクの答えは待つ間に地点が変わりうるので、答えが来た時の最新の地点に当てる。答えは最後に貼った1件だけ使う
  const latest = useRef(points);
  latest.current = points;
  const linkSeq = useRef(0);
  const focusRoad = (open) => { setRoadOpen(open); onFocus?.(open ? location.key : null); };
  // focusPoint は {key, n}。同じ地点の札をもう一度押しても開くように、n が変わるたびに開く
  useEffect(() => { if (focusPoint?.key) setOpened(focusPoint.key); }, [focusPoint?.key, focusPoint?.n]);
  useEffect(() => { let alive = true; readMapsKey(request).then((key) => { if (alive) setMapsKey(key); }); return () => { alive = false; }; }, [request]);
  const problems = editable ? pointProblems(points) : [];
  const problemOf = (index, field) => problems.find((p) => p.index === index && p.field === field);
  const full = points.length >= POINT_LIMITS.perLocation;
  const label = `${location.name}の地点`;
  const busy = disabled || sending;
  const openIndex = points.findIndex((p) => p.key === opened);
  if (!editable && !points.length) return null;

  const change = (next) => onChange(next);
  const place = (key, lat, lng) => { const index = points.findIndex((p) => p.key === key); if (index >= 0 && editable && !busy) change(placePoint(points, index, lat, lng)); };
  // 地点を選ばずに地図を押したとき: 上限の前で、座標が読めるときだけ新しい地点を足して開く（座標の無い空の地点を足さない）
  const addAt = (lat, lng) => {
    if (!editable || busy || points.length >= POINT_LIMITS.perLocation) return;
    const next = addPoint(points, {}, [...savedKeys]), index = next.length - 1;
    const placed = placePoint(next, index, lat, lng);
    if (placed[index]?.lat == null) return;
    change(placed);
    setOpened(next[index].key);
  };
  const typeCoords = (index, key, value) => {
    setDrafts((current) => ({...current, [key]: value}));
    const patch = coordsPatch(value);
    if (patch) change(editPoint(points, index, patch));
  };
  // Google マップのリンクを貼る。座標のリンクはその場でピンを置き、短いリンクはサーバーで開いて座標を読む（手順2）
  async function pasteLink(index, value) {
    const status = mapLinkStatus(value, {pasted: true}), key = points[index]?.key;
    const seq = ++linkSeq.current;
    setLinkNote({...status, key});
    const pasted = pastePointLink(points, index, value), expected = pasted[index]?.mapUrl;
    change(pasted);
    if (status.kind !== 'short') return;
    let found = null, failure = null;
    try { found = await request(`/production/${workId}/map-link`, {method: 'POST', body: JSON.stringify({url: value.trim()})}); } catch (error) { failure = error; }
    // 待つ間に別のリンクを貼った・地点を消した・リンクを直したときは、古い答えを当てない
    const now = latest.current, at = now.findIndex((p) => p.key === key);
    if (seq !== linkSeq.current || at < 0 || now[at].mapUrl !== expected) return;
    if (failure) { setLinkNote({key, kind: 'bad', message: failure?.message || 'リンクを開けませんでした'}); return; }
    change(placePoint(now, at, found.lat, found.lng));
    setLinkNote({key, kind: 'ok', message: `短いリンクを開いて座標を読み取りました（${found.lat}, ${found.lng}）。地図のピンをその場所に置きました`});
  }
  async function upload(point, files) {
    setSending(true);
    try {
      for (const original of files) {
        const file = await shrinkImage(original);
        // スマホのカメラは毎回同じ名前（image.jpg）で渡すので、日本時間の日時の名前に替える（原本の置き場と同じ）
        const name = uploadName(file.name);
        const result = await request(`/production/${workId}/location-points/photos`, {method: 'POST',
          body: JSON.stringify({locationKey: location.key, pointKey: point.key, fileName: name, mimeType: file.type, base64: await readAsBase64(file)})});
        onPhotos(point.key, (photos) => [...photos, {documentId: result.documentId, no: result.photoNo, fileName: name}], result.version);
      }
    } catch (error) { onError(error); } finally { setSending(false); }
  }
  async function detach(point, photo) {
    setSending(true);
    try {
      const result = await request(`/production/${workId}/location-points/photos/${photo.documentId}?${new URLSearchParams({locationKey: location.key, pointKey: point.key})}`, {method: 'DELETE'});
      onPhotos(point.key, (photos) => photos.filter((p) => p.documentId !== photo.documentId), result.version);
    } catch (error) { onError(error); } finally { setSending(false); }
  }

  const detail = openIndex >= 0 ? points[openIndex] : null;
  return (
    <section className={`lp${roadOpen ? ' lp-road-focus' : ''}`} aria-label={label}>
      {roadOpen && detail && (
        // いまの依頼の道（ロケ地 › 地点）と一覧へ戻る。ほかの地図と地点は畳む
        <nav className="lp-crumb" aria-label="いまの道路使用の依頼">
          <span>{location.name} › <strong>{detail.name || `地点${openIndex + 1}`}</strong> › 道路使用の依頼</span>
          <button type="button" onClick={() => setCloseNo((n) => n + 1)}>一覧へ戻る</button>
        </nav>
      )}
      {!roadOpen && <header className="lp-head">
        <h4>地点</h4>
        <span className="lp-count">{points.length}件</span>
        {editable && <button type="button" disabled={busy || full} onClick={() => { const next = addPoint(points, {}, [...savedKeys]); change(next); setOpened(next.at(-1).key); }}>＋ 地点</button>}
        {editable && full && <span className="lp-count">{POINT_LIMITS.perLocation}件まで</span>}
      </header>}
      {!roadOpen && <PointsMap mapsKey={mapsKey} label={`${location.name}の地図`} points={points} selectedKey={openIndex >= 0 ? opened : null} editable={editable && !busy}
        full={full} address={location.address} onPick={(key) => setOpened(key)} onPlace={place} onAdd={addAt} />}
      {!roadOpen && points.length > 0 && (
        <div className="lp-wrap">
          <table className="lp-table" aria-label={label}>
            <colgroup><col className="lp-no-col" /><col /><col className="lp-xy-col" /><col className="lp-ph-col" /><col className="lp-tag-col" />{roadTagFor && <col className="lp-road-col" />}</colgroup>
            <thead><tr><th scope="col" className="lp-no">番号</th><th scope="col">地点</th><th scope="col">座標</th><th scope="col">写真</th><th scope="col"><span className="lp-hide">状態</span></th>{roadTagFor && <th scope="col">道路使用</th>}</tr></thead>
            <tbody>
              {points.map((point, index) => {
                const no = index + 1, tag = pointTag(point), photos = Array.isArray(point.photos) ? point.photos : [];
                const nameProblem = problemOf(index, 'name') || problemOf(index, 'row');
                const draft = drafts[point.key], badCoords = draft != null && coordsPatch(draft) == null;
                const saved = savedKeys.has(point.key);
                return (
                  <tr key={point.key} className={point.key === opened ? 'is-open' : ''}>
                    <th scope="row" className="lp-no"><button type="button" className="lp-open" aria-expanded={point.key === opened} aria-label={`地点${no}を開く`}
                      onClick={() => setOpened(point.key === opened ? null : point.key)}>{no}</button></th>
                    <td className={nameProblem ? 'is-bad' : ''}>
                      {editable ? <input aria-label={`地点${no}の地点名`} value={point.name ?? ''} disabled={busy} aria-invalid={nameProblem ? 'true' : undefined}
                        aria-describedby={nameProblem ? `${idBase}-${no}-name` : undefined} onChange={(event) => change(editPoint(points, index, {name: event.target.value}))} /> : point.name}
                      {nameProblem && <small id={`${idBase}-${no}-name`} className="lp-bad-text">{nameProblem.message}</small>}
                    </td>
                    <td className={badCoords ? 'is-bad' : ''}>
                      {editable ? <input aria-label={`地点${no}の座標`} inputMode="decimal" placeholder="緯度, 経度" value={draft ?? coordsText(point)} disabled={busy}
                        aria-invalid={badCoords ? 'true' : undefined} onChange={(event) => typeCoords(index, point.key, event.target.value)}
                        onBlur={() => { if (!badCoords) setDrafts(({[point.key]: _, ...rest}) => rest); }} /> : <span className="lp-xy">{coordsText(point) || '—'}</span>}
                      {badCoords && <small className="lp-bad-text">緯度, 経度</small>}
                    </td>
                    <td>
                      <div className="lp-photos">
                        {photos.slice(0, 3).map((photo, n) => <PointPhoto key={photo.documentId} request={request} workId={workId} photo={photo} label={`地点${no}の写真${n + 1}`} />)}
                        {photos.length > 3 && <span className="lp-count">＋{photos.length - 3}</span>}
                        {editable && <PhotoButton point={point} saved={saved} disabled={busy || photos.length >= POINT_LIMITS.photosPerPoint} capture text="撮る" onFiles={(files) => upload(point, files)} />}
                      </div>
                    </td>
                    <td>{tag && <span className={tag.alert ? 'lp-tag is-alert' : 'lp-tag'}>{tag.label}</span>}</td>
                    {roadTagFor && <td>{saved ? roadTagFor(point) : null}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {detail && (
        <article className="lp-detail" aria-label={`地点${openIndex + 1} ${detail.name || ''}`}>
          {!roadOpen && <>
          <header className="lp-head">
            <h5>{openIndex + 1} {detail.name || '地点'}</h5>
            {pointMapHref(detail) && <a className="lp-link" href={pointMapHref(detail)} target="_blank" rel="noopener noreferrer">地図</a>}
            {editable && (
              <span className="lp-ops">
                <button type="button" aria-label={`地点${openIndex + 1}を上へ`} disabled={busy || openIndex === 0} onClick={() => change(movePoint(points, openIndex, -1))}>↑</button>
                <button type="button" aria-label={`地点${openIndex + 1}を下へ`} disabled={busy || openIndex === points.length - 1} onClick={() => change(movePoint(points, openIndex, 1))}>↓</button>
                <button type="button" aria-label={`地点${openIndex + 1}を削除`} disabled={busy} onClick={() => { change(removePoint(points, openIndex)); setOpened(null); }}>削除</button>
              </span>
            )}
          </header>
          <dl className="lp-fields">
            <dt>Google マップのリンク</dt>
            <dd className={problemOf(openIndex, 'mapUrl') ? 'is-bad' : ''}>
              {editable ? <input className="lp-link-input" aria-label={`地点${openIndex + 1}のリンク`} inputMode="url" placeholder="Google マップの「共有」のリンクを貼る" value={detail.mapUrl ?? ''} disabled={busy}
                onChange={(event) => pasteLink(openIndex, event.target.value)} /> : detail.mapUrl || '—'}
              {editable && (() => {
                const note = linkNote?.key === detail.key ? linkNote : mapLinkStatus(detail.mapUrl);
                return <small className={note.kind === 'ok' ? 'lp-ok-text' : note.kind === 'empty' || note.kind === 'short' ? 'lp-count' : 'lp-bad-text'} role="status" aria-label="リンクの読み取り">{note.message}</small>;
              })()}
              {problemOf(openIndex, 'mapUrl') && <small className="lp-bad-text">{problemOf(openIndex, 'mapUrl').message}</small>}
            </dd>
            <dt>メモ</dt>
            <dd className={problemOf(openIndex, 'note') ? 'is-bad' : ''}>
              {editable ? <input aria-label={`地点${openIndex + 1}のメモ`} value={detail.note ?? ''} disabled={busy}
                onChange={(event) => change(editPoint(points, openIndex, {note: event.target.value}))} /> : detail.note || '—'}
              {problemOf(openIndex, 'note') && <small className="lp-bad-text">{problemOf(openIndex, 'note').message}</small>}
            </dd>
          </dl>
          {editable && (
            <div className="lp-tools">
              <PhotoButton point={detail} saved={savedKeys.has(detail.key)} disabled={busy} capture text="撮る" onFiles={(files) => upload(detail, files)} />
              <PhotoButton point={detail} saved={savedKeys.has(detail.key)} disabled={busy} text="選ぶ" onFiles={(files) => upload(detail, files)} />
              {!savedKeys.has(detail.key) && <span className="lp-count">保存してから</span>}
              {sending && <span className="lp-count" role="status">送信中…</span>}
            </div>
          )}
          <div className="lp-gallery">
            {(detail.photos || []).map((photo, n) => (
              <figure key={photo.documentId}>
                <PointPhoto request={request} workId={workId} photo={photo} large label={`地点${openIndex + 1}の写真${n + 1}`} />
                {editable && <button type="button" disabled={busy} aria-label={`写真${n + 1}を外す`} onClick={() => detach(detail, photo)}>外す</button>}
              </figure>
            ))}
          </div>
          </>}
          {/* 道路使用の依頼（移行 20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6）。地点の上に線を引き、Claude Code が申請の下書きを作る */}
          <RoadUse key={detail.key} workId={workId} location={location} point={detail} mapsKey={mapsKey} editable={editable} saved={savedKeys.has(detail.key)} request={request} onError={onError}
            onFocusChange={focusRoad} closeSignal={closeNo} />
        </article>
      )}
    </section>
  );
}
