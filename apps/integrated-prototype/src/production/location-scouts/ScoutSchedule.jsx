// ロケハン香盤（制作 › ロケハン。会社ルートの plans/2026-11-23-location-scout.md の手順4・判断4。モックの案B＝時刻の帯と順路の地図）。
// 上に日付・出発・同行、左に時刻の帯（地点の着の時刻と滞在、点線の移動の分と「手」「地図」の札）、右に順路の地図（鍵があるときだけ）、下に地点の表（共通の表）。
// 地点は段「地点」で保存した地点から選ぶ。移動の分は「移動を出し直す」で地図（Routes API）から出し、手で直した区間は「手の区間も出し直す」のときだけ上書きする。
// 保存はロケハンごとの受け口（版で止める）。制作情報の保存とは別。印刷は A4 縦の黒1色（productionPrintHtml）。
// 論理は scout-model.mjs（試験: test/location-scouts-model.test.mjs）、地図の移動の時間は travel-time-client.mjs。この部品は状態と描画と受け口の呼び出しだけを持つ。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（色7つ・赤は止まっている印だけ・角丸0・影なし・§7 の表）
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {EditSheet} from '../../ui/EditSheet.jsx';
import {useShell} from '../../shell/context.mjs';
import {productionPrintHtml} from '../../work/production-print.mjs';
import {jstToday} from '../../work/catalog-model.mjs';
import {readMapsKey} from '../google-maps-loader.mjs';
import ScoutMap from './ScoutMap.jsx';
import {legMinutes} from './travel-time-client.mjs';
import {TRAVEL_FAILURE_TEXT} from './travel-time-model.mjs';
import {
  TRAVEL_SOURCE_LABELS, clockText, editStopsFromSheet, mapLegs, moveStop, parseClock, pointRef, removeStop, scoutPrintSheet, scoutProblems, scoutTimeline, stopSheetRows, withLegMinutes,
} from './scout-model.mjs';
import './scout-schedule.css';

let stopSeq = 0;
const nextStopId = () => `stop${++stopSeq}`;
const withIds = (scout) => ({...scout, stops: scout.stops.map(({no, ...stop}) => ({id: nextStopId(), ...stop}))});
const blankScout = () => ({key: null, version: 0, date: jstToday(), departTime: null, departPlace: null, firstTravelMinutes: null, members: null, note: null, stops: []});
const payload = (draft) => ({date: draft.date, departTime: draft.departTime, departPlace: draft.departPlace, firstTravelMinutes: draft.firstTravelMinutes, members: draft.members, note: draft.note,
  stops: draft.stops.map(({id, ...stop}) => stop)});
const sameDraft = (a, b) => JSON.stringify(payload(a)) === JSON.stringify(payload(b));
const minutesInput = (text) => { const s = String(text).normalize('NFKC').trim(); return s === '' ? null : /^\d+$/.test(s) ? Number(s) : s; };

function MoveLine({minutes, source, label}) {
  return (
    <li className="ls-move">
      <span className="ls-time" />
      <span>{minutes == null ? <span className="ls-tag is-alert">移動 未定</span> : <>車 {minutes}分 {source && <span className="ls-tag">{TRAVEL_SOURCE_LABELS[source]}</span>}</>}</span>
      <span className="ls-hide">{label}</span>
    </li>
  );
}

// roadTagFor(ロケ地, 地点) は、ロケハンの画面が渡す地点の道路使用の札（無ければ出さない）
export default function ScoutSchedule({workId, workTitle = '', locations = [], request: requestProp, roadTagFor}) {
  const shell = useShell();
  const request = requestProp || shell.request;
  const readOnly = Boolean(shell.readOnly);
  const [scouts, setScouts] = useState(null), [canWrite, setCanWrite] = useState(false), [loadError, setLoadError] = useState(null);
  const [selected, setSelected] = useState(null), [draft, setDraft] = useState(null), [base, setBase] = useState(null);
  const [notice, setNotice] = useState(null), [busy, setBusy] = useState(false), [mapsKey, setMapsKey] = useState(null);
  const [rowId, setRowId] = useState(null), [confirmDelete, setConfirmDelete] = useState(false), [epoch, setEpoch] = useState(0);
  const editable = canWrite && !readOnly;
  const loadNo = useRef(0);

  // 地点の候補（ロケハンの地点で保存した地点）・名前・座標
  const {options, labels, coords} = useMemo(() => {
    const opts = [], names = new Map(), xy = new Map();
    for (const location of locations) {
      for (const point of Array.isArray(location.points) ? location.points : []) {
        const ref = pointRef(location.key, point.key), label = `${location.name} ${point.no ?? ''} ${point.name || ''}`.replace(/\s+/g, ' ').trim();
        opts.push({value: ref, label}); names.set(ref, label);
        if (point.lat != null && point.lng != null) xy.set(ref, {lat: point.lat, lng: point.lng});
      }
    }
    return {options: opts, labels: names, coords: xy};
  }, [locations]);
  const pointRefs = useMemo(() => new Set(options.map((o) => o.value)), [options]);

  const open = useCallback((scout) => { const next = scout ? withIds(scout) : null; setSelected(scout?.key ?? null); setDraft(next); setBase(next); setConfirmDelete(false); setRowId(null); setEpoch((n) => n + 1); }, []);
  const load = useCallback(async (keep) => {
    const n = ++loadNo.current;
    try {
      const result = await request(`/production/${workId}/location-scouts`);
      if (n !== loadNo.current) return;
      setScouts(result.scouts); setCanWrite(Boolean(result.canWrite)); setLoadError(null);
      const found = result.scouts.find((s) => s.key === keep) || result.scouts[0] || null;
      open(found);
    } catch (error) { if (n === loadNo.current) setLoadError(error); }
  }, [request, workId, open]);
  useEffect(() => { setScouts(null); setDraft(null); setNotice(null); load(null); }, [workId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { let alive = true; readMapsKey(request).then((key) => { if (alive) setMapsKey(key); }); return () => { alive = false; }; }, [request]);

  const dirty = Boolean(draft && (!draft.key || !base || !sameDraft(draft, base)));
  const registerUnsaved = shell.registerUnsaved;
  useEffect(() => { registerUnsaved?.('location-scouts', dirty && editable ? 1 : 0, 'ロケハン香盤'); }, [registerUnsaved, dirty, editable]);
  useEffect(() => () => registerUnsaved?.('location-scouts', 0, 'ロケハン香盤'), [registerUnsaved]);

  if (loadError && !scouts) return <section className="ls"><Notice error={loadError} onRetry={() => load(selected)} retryLabel="読み直す" /></section>;
  if (!scouts) return <section className="ls"><p aria-busy="true">読込中…</p></section>;

  const timeline = draft ? scoutTimeline(draft) : null;
  const problems = draft && editable ? scoutProblems(payload(draft), pointRefs) : [];
  const manualLegs = draft ? draft.stops.slice(0, -1).filter((s) => s.travelSource === 'manual').length : 0;
  const set = (patch) => setDraft((current) => ({...current, ...patch}));
  const rowIndex = draft ? draft.stops.findIndex((s) => s.id === rowId) : -1;

  function choose(scout) {
    if (dirty && editable && !window.confirm('保存していない変更を捨てて切り替えますか')) return;
    setNotice(null); open(scout);
  }
  async function save() {
    if (problems.length) { setNotice({tone: 'warn', message: `${problems[0]}。保存していません。`}); return; }
    setBusy(true); setNotice(null);
    try {
      const body = JSON.stringify(payload(draft));
      const result = draft.key
        ? await request(`/production/${workId}/location-scouts/${draft.key}`, {method: 'PUT', headers: {'If-Match': String(draft.version)}, body})
        : await request(`/production/${workId}/location-scouts`, {method: 'POST', body});
      await load(result.key);
      setNotice({tone: 'ok', message: 'ロケハンを保存しました'});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setNotice(null);
    try {
      await request(`/production/${workId}/location-scouts/${draft.key}`, {method: 'DELETE', headers: {'If-Match': String(draft.version)}});
      await load(null);
      setNotice({tone: 'ok', message: 'ロケハンを消しました'});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); setConfirmDelete(false); }
  }
  async function routeLegs(includeManual) {
    const legs = mapLegs(draft.stops, coords, {includeManual});
    if (!legs.length) { setNotice({tone: 'info', message: '地図で出せる区間がありません（座標のある地点が2か所続くところだけ出せます）'}); return; }
    setBusy(true); setNotice(null);
    const results = [], failures = new Map();
    for (const leg of legs) {
      const result = await legMinutes({key: mapsKey, from: leg.from, to: leg.to});
      results.push({...leg, minutes: result.minutes});
      if (result.minutes == null) failures.set(result.reason, (failures.get(result.reason) || 0) + 1);
      if (result.reason === 'denied' || result.reason === 'quota') break;
    }
    setBusy(false);
    // 出している間は表と欄を止めている。それでも区間の地点が替わっていれば、その区間には入れない（withLegMinutes が区間ごとに確かめる）
    setDraft((current) => ({...current, stops: withLegMinutes(current.stops, results)}));
    const done = results.filter((r) => r.minutes != null).length;
    const failText = [...failures].map(([reason, count]) => `${TRAVEL_FAILURE_TEXT[reason] || reason}（${count}）`).join('・');
    setNotice(failures.size ? {tone: 'warn', message: `${done}区間を地図で出しました。出せなかった: ${failText}。その区間は手で入れてください`} : {tone: 'ok', message: `${done}区間を地図で出しました。保存はまだです`});
  }
  function print() {
    try {
      const html = productionPrintHtml({title: `ロケハン香盤 ${workTitle}`.trim(), sheets: [scoutPrintSheet(payload(draft), (ref) => labels.get(ref) || '')], paper: 'A4 portrait'});
      const popup = window.open('', '_blank');
      if (!popup) throw Error('印刷画面を開けませんでした。ポップアップを許可してください');
      popup.document.open(); popup.document.write(html); popup.document.close();
    } catch (error) { setNotice({tone: 'error', error}); }
  }

  const sheetRows = draft ? stopSheetRows(draft) : [];
  const sheets = [{
    id: 'stops', label: 'ロケハンの地点', editable: editable && !busy, rows: sheetRows,
    newRow: () => ({id: nextStopId(), point: '', stay: null, travel: null, source: '', arrive: '', leave: '', note: ''}),
    columns: [
      {key: 'point', label: '地点', type: 'lookup', options, width: 220},
      {key: 'stay', label: '滞在 分', type: 'int', width: 112},
      {key: 'travel', label: '次まで 分', type: 'int', width: 124},
      {key: 'source', label: '移動', value: (row) => row.source, width: 88},
      {key: 'arrive', label: '着', value: (row) => row.arrive, width: 88},
      {key: 'leave', label: '発', value: (row) => row.leave, width: 88},
      {key: 'note', label: 'メモ', type: 'text', width: 180},
    ],
  }];
  const depart = draft ? parseClock(draft.departTime) : null;

  return (
    <section className="ls" aria-label="ロケハン香盤">
      <div className="ls-head">
        <h3>ロケハン</h3>
        <div className="ls-pick" role="group" aria-label="ロケハンを選ぶ">
          {scouts.map((s) => <button key={s.key} type="button" aria-pressed={selected === s.key} disabled={busy} onClick={() => choose(s)}>{s.date.slice(5).replace('-', '/')}{s.departTime ? ` ${clockText(parseClock(s.departTime))}` : ''}</button>)}
        </div>
        {editable && <button type="button" className="ls-add" disabled={busy || (draft && !draft.key)} onClick={() => choose(blankScout())}>＋ ロケハン</button>}
      </div>
      {notice && <Notice tone={notice.tone} message={notice.message} error={notice.error} onDismiss={() => setNotice(null)} compact />}
      {!draft && <p className="ls-empty">ロケハンはまだありません</p>}
      {draft && !options.length && <p className="ls-empty">地点がありません。段「1 地点」で足せます</p>}
      {draft && (
        <>
          <div className="ls-meta" role="group" aria-label="日付・出発・同行">
            <label><span>日</span><input type="date" aria-label="ロケハンの日付" value={draft.date || ''} disabled={!editable || busy} onChange={(e) => set({date: e.target.value})} /></label>
            <label><span>出発</span><input type="time" aria-label="出発の時刻" value={draft.departTime || ''} disabled={!editable || busy} onChange={(e) => set({departTime: e.target.value || null})} /></label>
            <label className="ls-wide"><span>場所</span><input aria-label="出発の場所" value={draft.departPlace || ''} disabled={!editable || busy} onChange={(e) => set({departPlace: e.target.value || null})} /></label>
            <label><span>1か所目まで 分</span><input inputMode="numeric" aria-label="1か所目までの移動の分" value={draft.firstTravelMinutes ?? ''} disabled={!editable || busy} onChange={(e) => set({firstTravelMinutes: minutesInput(e.target.value)})} /></label>
            <label className="ls-wide"><span>同行</span><input aria-label="同行" value={draft.members || ''} disabled={!editable || busy} onChange={(e) => set({members: e.target.value || null})} /></label>
            <label className="ls-wide"><span>メモ</span><input aria-label="ロケハンのメモ" value={draft.note || ''} disabled={!editable || busy} onChange={(e) => set({note: e.target.value || null})} /></label>
          </div>
          <div className="ls-body">
            <ol className="ls-band" aria-label="時刻の帯">
              <li className="ls-stop is-depart"><span className="ls-time">{clockText(depart)}</span><span>出発 {draft.departPlace || ''}</span></li>
              {draft.stops.length > 0 && <MoveLine minutes={draft.firstTravelMinutes} source={draft.firstTravelMinutes == null ? null : 'manual'} label="出発から1か所目" />}
              {draft.stops.map((stop, index) => (
                <React.Fragment key={stop.id}>
                  <li className="ls-stop"><span className="ls-time">{clockText(timeline.rows[index].arrive)}</span>
                    <span><b>{index + 1}</b> {labels.get(pointRef(stop.locationKey, stop.pointKey)) || <span className="ls-tag is-alert">地点なし</span>}（{stop.stayMinutes == null ? '滞在 未定' : `${stop.stayMinutes}分`}）</span>
                    {roadTagFor && <span className="ls-road">{roadTagFor(stop.locationKey, stop.pointKey, labels.get(pointRef(stop.locationKey, stop.pointKey)) || '')}</span>}</li>
                  {index < draft.stops.length - 1 && <MoveLine minutes={stop.travelMinutes} source={stop.travelSource} label={`地点${index + 1}から地点${index + 2}`} />}
                </React.Fragment>
              ))}
              {draft.stops.length > 0 && <li className="ls-stop is-end"><span className="ls-time">{clockText(timeline.totals.end)}</span><span>終わり（滞在 {timeline.totals.stayMinutes}分・移動 {timeline.totals.travelMinutes}分）</span></li>}
            </ol>
            <ScoutMap mapsKey={mapsKey} label="ロケハンの順路" points={draft.stops.map((s, index) => ({no: index + 1, name: labels.get(pointRef(s.locationKey, s.pointKey)) || '', ...(coords.get(pointRef(s.locationKey, s.pointKey)) || {})}))} />
          </div>
          <EditSheet label="ロケハンの地点" sheets={sheets} historyEpoch={epoch}
            onChange={({rows}) => setDraft((current) => editStopsFromSheet(current, rows))}
            onSelect={({rowKeys}) => setRowId(rowKeys?.length === 1 ? rowKeys[0] : null)} />
          {editable && (
            <div className="ls-tools" role="group" aria-label="選んだ地点">
              <button type="button" disabled={busy || rowIndex <= 0} onClick={() => setDraft((d) => moveStop(d, rowIndex, -1))}>選んだ地点を上へ</button>
              <button type="button" disabled={busy || rowIndex < 0 || rowIndex >= draft.stops.length - 1} onClick={() => setDraft((d) => moveStop(d, rowIndex, 1))}>選んだ地点を下へ</button>
              <button type="button" disabled={busy || rowIndex < 0} onClick={() => { setDraft((d) => removeStop(d, rowIndex)); setRowId(null); }}>選んだ地点を外す</button>
            </div>
          )}
          <div className="ls-tools" role="group" aria-label="ロケハンの操作">
            {editable && <button type="button" className="ls-main" disabled={busy || !dirty} onClick={save}>{busy ? '保存中…' : 'ロケハンを保存'}</button>}
            {editable && dirty && draft.key && <button type="button" disabled={busy} onClick={() => open(scouts.find((s) => s.key === draft.key))}>変更を取り消す</button>}
            {editable && mapsKey && <button type="button" disabled={busy} onClick={() => routeLegs(false)}>移動を出し直す</button>}
            {editable && mapsKey && manualLegs > 0 && <button type="button" disabled={busy} onClick={() => routeLegs(true)}>手の区間も出し直す</button>}
            <button type="button" disabled={busy} onClick={print}>印刷</button>
            {editable && draft.key && !confirmDelete && <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>ロケハンを消す</button>}
            {editable && draft.key && confirmDelete && <><button type="button" className="ls-danger" disabled={busy} onClick={remove}>消す（戻せません）</button><button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>やめる</button></>}
          </div>
          {problems.length > 0 && <p className="ls-problem" role="status">{problems[0]}</p>}
        </>
      )}
    </section>
  );
}
