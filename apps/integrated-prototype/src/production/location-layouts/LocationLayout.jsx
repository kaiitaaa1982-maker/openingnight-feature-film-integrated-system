// ロケ地の配置図（ロケハン › 地点。会社ルートの plans/2026-11-23-location-scout.md の手順5a。モックの案C＝図だけ。区画を押すと中身と写真が出る）。
// 図の上に区画（「控室A 1人」）・配線（電源・映像・音声を線の形で分ける）・備品の印（■）と、下地に手書きの線を描く。
// 切り替え「見る・区画・配線・備品・手書き」。区画は図の上をなぞって置き、押して選び、動かす・右下の角で大きさを変える。配線はなぞって引く。
// 備品は区画を選んで共通の表で直す。手書きは今の見取り図（ProductionLocationPlan。「制作情報を保存」で保存）。
// 保存は「配置図を保存」で配置図ごとの受け口へ（版で止める。制作情報の保存とは別）。写真・画像はその場で上げ、保存済みの区画・備品にだけ結べる。
// 切り替え「部屋割り」（手順5b）は撮影日を選んで部屋割りの表（RoomAssignment.jsx）を出す。見る・部屋割りで控室を押すと、その日にその部屋に入る人が出る。
// preset（{layout, rooms}）を渡すと受け口を呼ばず、読むだけの「見る・部屋割り」だけを出す（撮影日の画面 DayLocations.jsx。dayId でその日に固定し、撮影日の選択を出さない）。
// 論理は layout-model.mjs（試験: test/location-layouts-model.test.mjs）。この部品は状態と描画と受け口の呼び出しだけを持つ。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（色7つ・赤は止まっている印だけ・角丸0・影なし・§7 の表）
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {EditSheet} from '../../ui/EditSheet.jsx';
import {useShell} from '../../shell/context.mjs';
import ProductionLocationPlan from '../../ProductionLocationPlan.jsx';
import {readAsBase64, shrinkImage} from '../shoot-records/ShootRecords.jsx';
import {uploadName} from '../../source-documents/source-upload-model.mjs';
import {
  LAYOUT_LIMITS, LAYOUT_SCALE, ROOM_KINDS, SMOKING, WIRE_KINDS, ZONE_KINDS, addWire, addZone, editEquipmentFromSheet, editZone, emptyLayout, equipmentMarks,
  equipmentSheetRows, kindLabel, layoutDraft, layoutPayload, layoutProblem, moveZone, rectFrom, removeWire, removeZone, resizeZone, smokingWarnings, wireKind, wirePoints,
  afterPhotoChange, zoneLabel,
} from './layout-model.mjs';
import RoomAssignment from './RoomAssignment.jsx';
import {occupants} from './room-assignment-model.mjs';
import './location-layout.css';

const W = 640, H = 360;
const sx = (v) => (v * W) / LAYOUT_SCALE, sy = (v) => (v * H) / LAYOUT_SCALE;
let uidSeq = 0;
const nextUid = () => `lu${++uidSeq}`;
const MODES = [['view', '見る'], ['rooms', '部屋割り'], ['zone', '区画'], ['wire', '配線'], ['equip', '備品'], ['hand', '手書き']];
const READ_MODES = new Set(['view', 'rooms']);
const same = (a, b) => JSON.stringify(layoutPayload(a)) === JSON.stringify(layoutPayload(b));
const countText = (text) => { const s = String(text ?? '').normalize('NFKC').trim(); return s === '' ? null : /^\d+$/.test(s) ? Number(s) : s; };

// 写真の中身（data: の URL）は作品と原本の ID ごとに1回だけ読む（CSP は blob: を許さない）
const photoCache = new Map();
function Photo({request, workId, photo, label, large = false}) {
  const id = `${workId}:${photo.documentId}`;
  const [url, setUrl] = useState(() => (typeof photoCache.get(id) === 'string' ? photoCache.get(id) : null));
  useEffect(() => {
    let alive = true;
    const cached = photoCache.get(id);
    if (typeof cached === 'string') { setUrl(cached); return undefined; }
    const loading = cached || request(`/production/${workId}/location-layouts/photos/${photo.documentId}`).then((found) => {
      const value = `data:${found.mimeType};base64,${found.base64}`;
      photoCache.set(id, value);
      return value;
    }, (error) => { photoCache.delete(id); throw error; });
    photoCache.set(id, loading);
    loading.then((value) => { if (alive) setUrl(value); }, () => { if (alive) setUrl(''); });
    return () => { alive = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const className = large ? 'll-photo is-large' : 'll-photo';
  if (url) return <img className={className} src={url} alt={label} />;
  return <span className={className} role="img" aria-label={label}>{url === '' ? '読めない' : ''}</span>;
}
function FileButton({label, text, disabled, capture = false, onFile}) {
  const input = useRef(null);
  return (
    <>
      <button type="button" disabled={disabled} aria-label={label} onClick={() => input.current?.click()}>{text}</button>
      <input ref={input} className="ll-hide" type="file" accept="image/*" tabIndex={-1} aria-hidden="true" {...(capture ? {capture: 'environment'} : {})}
        onChange={(event) => { const [file] = event.target.files; event.target.value = ''; if (file) onFile(file); }} />
    </>
  );
}
// 手書きの線（見取り図）を下地に薄く描く。消しゴムの画は覆いで抜く
function HandStrokes({strokes, id}) {
  const ink = strokes.filter((s) => s.tool !== 'erase' && s.points.length), erase = strokes.filter((s) => s.tool === 'erase' && s.points.length);
  if (!ink.length) return null;
  const pts = (s) => s.points.map((p) => `${p.x * W},${p.y * H}`).join(' ');
  return (
    <g className="ll-hand" aria-hidden="true">
      {erase.length > 0 && <defs><mask id={id}><rect width={W} height={H} fill="var(--paper)" />{erase.map((s, i) => <polyline key={i} points={pts(s)} fill="none" stroke="var(--ink)" strokeWidth={s.width * W} strokeLinecap="round" strokeLinejoin="round" />)}</mask></defs>}
      <g mask={erase.length ? `url(#${id})` : undefined}>{ink.map((s, i) => <polyline key={i} points={pts(s)} fill="none" strokeWidth={Math.max(1, s.width * W)} strokeLinecap="round" strokeLinejoin="round" />)}</g>
    </g>
  );
}

export default function LocationLayout({workId, location, saved = true, editable = false, disabled = false, request: requestProp, plan = [], onPlanChange, planDisabled = false, planResetKey,
  preset = null, dayId: fixedDayId = null, initialMode = 'view'}) {
  const shell = useShell();
  const request = requestProp || shell.request;
  const [base, setBase] = useState(null), [draft, setDraft] = useState(null), [loadError, setLoadError] = useState(null), [canWrite, setCanWrite] = useState(false);
  const [mode, setMode] = useState(initialMode), [selected, setSelected] = useState(null), [wireIndex, setWireIndex] = useState(null);
  const [newKind, setNewKind] = useState('green_room'), [newWire, setNewWire] = useState('power');
  const [busy, setBusy] = useState(false), [confirmClear, setConfirmClear] = useState(false), [notice, setNotice] = useState(null), [epoch, setEpoch] = useState(0), [gesture, setGesture] = useState(null);
  const [rooms, setRooms] = useState(null), [roomsError, setRoomsError] = useState(null), [dayId, setDayId] = useState(null);
  const svgRef = useRef(null), loadNo = useRef(0), roomsNo = useRef(0);
  // 図の1単位あたりの画面の px（狭い画面でも文字と角のつまみが小さくならないよう、図の単位で大きくする）
  const [unit, setUnit] = useState(1);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => { const width = svg.getBoundingClientRect().width; if (width) setUnit(Math.max(1, W / width)); });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [mode, draft == null]); // eslint-disable-line react-hooks/exhaustive-deps
  const write = editable && canWrite && saved && !disabled && !busy;
  const label = `${location.name}の配置図`;

  const load = useCallback(async (keepIndex = null) => {
    const n = ++loadNo.current;
    try {
      const result = await request(`/production/${workId}/location-layouts?${new URLSearchParams({locationKey: location.key})}`);
      if (n !== loadNo.current) return null;
      const layout = layoutDraft(result.layouts[0] || emptyLayout(location.key), nextUid);
      setBase(layout); setDraft(layout); setCanWrite(Boolean(result.canWrite)); setLoadError(null); setEpoch((e) => e + 1);
      setSelected(keepIndex != null && layout.zones[keepIndex] ? layout.zones[keepIndex].uid : null);
      return layout;
    } catch (error) { if (n === loadNo.current) setLoadError(error); return null; }
  }, [request, workId, location.key]);
  // 部屋割り（撮影日ごとの出る人・格・入り・保存した部屋割り。区画は保存した配置図のもの）
  const loadRooms = useCallback(async () => {
    const n = ++roomsNo.current;
    try {
      const result = await request(`/production/${workId}/room-assignments?${new URLSearchParams({locationKey: location.key})}`);
      if (n !== roomsNo.current) return;
      setRooms(result); setRoomsError(null);
      setDayId((current) => (result.days.some((d) => d.dayId === current) ? current : result.days[0]?.dayId ?? null));
    } catch (error) { if (n === roomsNo.current) setRoomsError(error); }
  }, [request, workId, location.key]);
  useEffect(() => {
    if (preset) { setRooms(preset.rooms); setRoomsError(null); setDayId(fixedDayId ?? preset.rooms?.days[0]?.dayId ?? null); } else if (saved) loadRooms(); else setRooms(null);
  }, [workId, location.key, saved, preset, fixedDayId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (preset) { const layout = layoutDraft(preset.layout || emptyLayout(location.key), nextUid); setBase(layout); setDraft(layout); setCanWrite(false); setSelected(null); setEpoch((e) => e + 1); return; }
    if (saved) load(); else { const layout = layoutDraft(emptyLayout(location.key), nextUid); setBase(layout); setDraft(layout); }
  }, [workId, location.key, saved, preset]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = Boolean(draft && base && !same(draft, base));
  const registerUnsaved = shell.registerUnsaved;
  const unsavedKey = `location-layout:${location.key}`;
  useEffect(() => { registerUnsaved?.(unsavedKey, dirty ? 1 : 0, `${location.name}の配置図`); }, [registerUnsaved, unsavedKey, dirty, location.name]);
  useEffect(() => () => registerUnsaved?.(unsavedKey, 0, ''), [registerUnsaved, unsavedKey]);

  if (loadError && !draft) return <section className="ll" aria-label={label}><Notice error={loadError} onRetry={() => load()} retryLabel="読み直す" compact /></section>;
  if (!draft) return <section className="ll" aria-label={label}><p aria-busy="true">読込中…</p></section>;

  const savedKeys = {savedZoneKeys: base.zones.map((z) => z.key).filter(Boolean), savedEquipmentKeys: base.zones.flatMap((z) => z.equipment.map((e) => e.key)).filter(Boolean)};
  const problem = dirty ? layoutProblem(draft, savedKeys) : null;
  const warnings = smokingWarnings(draft.smoking, draft.zones);
  const zone = draft.zones.find((z) => z.uid === selected) || null;
  const set = (next) => setDraft(next);

  // 指の位置 → 図の座標（0〜10000）
  const at = (event) => {
    const r = svgRef.current.getBoundingClientRect();
    return {x: ((event.clientX - r.left) / (r.width || 1)) * LAYOUT_SCALE, y: ((event.clientY - r.top) / (r.height || 1)) * LAYOUT_SCALE};
  };
  function down(event) {
    if (event.button !== 0) return;
    const p = at(event), target = event.target.closest?.('[data-zone]'), handle = event.target.closest?.('[data-handle]');
    if (mode === 'zone' && write && handle && zone) { start(event, {type: 'resize', from: p, zone}); return; }
    if (target && (mode !== 'wire' || !write)) {
      const uid = target.getAttribute('data-zone');
      setSelected(uid); setWireIndex(null);
      if (mode === 'zone' && write) start(event, {type: 'move', from: p, zone: draft.zones.find((z) => z.uid === uid)});
      return;
    }
    const wire = event.target.closest?.('[data-wire]');
    if (mode === 'wire' && wire && write) { setWireIndex(Number(wire.getAttribute('data-wire'))); return; }
    if (mode === 'zone' && write && draft.zones.length < LAYOUT_LIMITS.zones) { setSelected(null); start(event, {type: 'draw', from: p, to: p}); return; }
    if (mode === 'wire' && write && draft.wires.length < LAYOUT_LIMITS.wires) { setWireIndex(null); start(event, {type: 'wire', points: [p]}); return; }
    if (mode !== 'hand') setSelected(null);
  }
  function start(event, g) { event.preventDefault(); svgRef.current.setPointerCapture?.(event.pointerId); setGesture({...g, pointerId: event.pointerId}); }
  function move(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    const p = at(event);
    if (gesture.type === 'draw') setGesture({...gesture, to: p});
    else if (gesture.type === 'wire') setGesture({...gesture, points: [...gesture.points, p]});
    else if (gesture.type === 'move') { const moved = moveZone(gesture.zone, p.x - gesture.from.x, p.y - gesture.from.y); set(editZone(draft, gesture.zone.uid, {x: moved.x, y: moved.y})); }
    else if (gesture.type === 'resize') { const sized = resizeZone(gesture.zone, gesture.zone.w + p.x - gesture.from.x, gesture.zone.h + p.y - gesture.from.y); set(editZone(draft, gesture.zone.uid, {w: sized.w, h: sized.h})); }
  }
  function up(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.type === 'draw') {
      const uid = nextUid(), next = addZone(draft, rectFrom(gesture.from, gesture.to), newKind, uid);
      if (next !== draft) { set(next); setSelected(uid); }
    } else if (gesture.type === 'wire') {
      const next = addWire(draft, newWire, wirePoints(gesture.points));
      if (next !== draft) { set(next); setWireIndex(next.wires.length - 1); }
    }
    setGesture(null);
  }
  function zoneKey(event, uid) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(uid); } }

  async function save() {
    if (problem) { setNotice({tone: 'warn', message: `${problem}。保存していません。`}); return; }
    setBusy(true); setNotice(null);
    const index = draft.zones.findIndex((z) => z.uid === selected);
    try {
      await request(`/production/${workId}/location-layouts/${encodeURIComponent(location.key)}`, {method: 'PUT', headers: {'If-Match': String(draft.version)}, body: JSON.stringify(layoutPayload(draft))});
      await load(index >= 0 ? index : null);
      await loadRooms();
      setNotice({tone: 'ok', message: '配置図を保存しました'});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }
  // 写真・画像の受け口は配置図の版を1つ進め、進めた版を返す。読み直した版がそれと同じときだけ写真を未保存の下書きに当て、
  // 違えば（間にほかの人の保存が入った）全部を読み直す。未保存の直しがあったら、消えたことを知らせる
  async function afterPhoto(version) {
    const result = await request(`/production/${workId}/location-layouts?${new URLSearchParams({locationKey: location.key})}`);
    const next = afterPhotoChange({base, draft, layout: result.layouts[0], version});
    if (next.action === 'merge') { setBase(next.base); setDraft(next.draft); return; }
    const index = draft.zones.findIndex((z) => z.uid === selected);
    await load(index >= 0 ? index : null);
    if (next.lostChanges) setNotice({tone: 'warn', message: 'ほかの人が配置図を直したので読み直しました。保存していなかった直しは消えています'});
  }
  async function clearLayout() {
    setBusy(true); setNotice(null);
    try {
      await request(`/production/${workId}/location-layouts/${encodeURIComponent(location.key)}`, {method: 'DELETE', headers: {'If-Match': String(base.version)}});
      await load();
      await loadRooms();
      setNotice({tone: 'ok', message: '配置図を消しました'});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); setConfirmClear(false); }
  }
  async function upload(target, original) {
    setBusy(true); setNotice(null);
    try {
      const file = await shrinkImage(original), name = uploadName(file.name);
      const result = await request(`/production/${workId}/location-layouts/${encodeURIComponent(location.key)}/photos`, {method: 'POST', headers: {'If-Match': String(base.version)},
        body: JSON.stringify({...target, fileName: name, mimeType: file.type, base64: await readAsBase64(file)})});
      await afterPhoto(result.version);
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }
  async function detach(documentId) {
    setBusy(true); setNotice(null);
    try {
      const result = await request(`/production/${workId}/location-layouts/${encodeURIComponent(location.key)}/photos/${documentId}`, {method: 'DELETE', headers: {'If-Match': String(base.version)}});
      await afterPhoto(result.version);
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  const preview = gesture?.type === 'draw' ? rectFrom(gesture.from, gesture.to) : null;
  const previewWire = gesture?.type === 'wire' ? gesture.points : null;
  const zoneSaved = zone?.key != null && base.zones.some((z) => z.key === zone.key);
  const photoWrite = editable && canWrite && saved && !disabled && !busy;
  const day = rooms?.days.find((d) => d.dayId === dayId) || null;
  const inRoom = zone?.kind === 'green_room' && day ? occupants(day.assignment?.rows || [], day.people, zone.key) : null;

  return (
    <section className="ll" aria-label={label}>
      <header className="ll-head">
        <h4>配置図</h4>
        {preset ? <span className="ll-tag">喫煙 {SMOKING[draft.smoking]}</span> : (
          <label className="ll-smoking"><span>喫煙</span>
            <select aria-label={`${location.name}の喫煙スペース`} value={draft.smoking} disabled={!write} onChange={(e) => set({...draft, smoking: e.target.value})}>
              {Object.entries(SMOKING).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
        )}
        {!preset && draft.smoking === 'unverified' && <span className="ll-tag">喫煙 未確認</span>}
        {warnings.map((w) => <span key={w} className="ll-tag is-alert" role="status">{w}</span>)}
        {!saved && <span className="ll-tag">ロケ地 未保存</span>}
      </header>
      <div className="ll-modes" role="group" aria-label={`${location.name}の配置図の切り替え`}>
        {MODES.filter(([id]) => !preset || READ_MODES.has(id)).map(([id, text]) => <button key={id} type="button" aria-pressed={mode === id} disabled={(!READ_MODES.has(id) && id !== 'hand' && !editable) || (id === 'hand' && !onPlanChange) || (id === 'rooms' && !saved)}
          onClick={() => { setMode(id); setGesture(null); setWireIndex(null); }}>{text}</button>)}
      </div>
      {READ_MODES.has(mode) && rooms?.days.length > 0 && fixedDayId == null && (
        <div className="ll-tools" role="group" aria-label="撮影日">
          <label><span>撮影日</span><select aria-label={`${location.name}の部屋割りの撮影日`} value={dayId ?? ''} onChange={(e) => setDayId(Number(e.target.value))}>
            {rooms.days.map((d) => <option key={d.dayId} value={d.dayId}>{`${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))} ${d.label}`}</option>)}
          </select></label>
          {day?.alerts > 0 && <span className="ll-tag is-alert">要確認 {day.alerts}</span>}
        </div>
      )}
      {mode === 'zone' && write && (
        <div className="ll-tools" role="group" aria-label="置く区画">
          <label><span>種類</span><select aria-label="置く区画の種類" value={newKind} onChange={(e) => setNewKind(e.target.value)}>
            {ZONE_KINDS.map((k) => <option key={k.value} value={k.value} disabled={k.value === 'smoking' && draft.smoking !== 'yes'}>{k.label}</option>)}
          </select></label>
          <span className="ll-count">{draft.zones.length}/{LAYOUT_LIMITS.zones}</span>
        </div>
      )}
      {mode === 'wire' && write && (
        <div className="ll-tools" role="group" aria-label="引く配線">
          {WIRE_KINDS.map((k) => <button key={k.value} type="button" aria-pressed={newWire === k.value} onClick={() => setNewWire(k.value)}>{k.label}</button>)}
          <button type="button" disabled={wireIndex == null} onClick={() => { set(removeWire(draft, wireIndex)); setWireIndex(null); }}>選んだ配線を消す</button>
        </div>
      )}
      {mode === 'hand' ? (
        <ProductionLocationPlan key={planResetKey} locationName={location.name} value={plan} onChange={onPlanChange} disabled={planDisabled} />
      ) : (
        <div className="ll-figure">
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={label} className={`is-${mode}${write ? ' is-write' : ''}`}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setGesture(null)}>
            <rect className="ll-ground" x="0" y="0" width={W} height={H} />
            <HandStrokes strokes={plan} id={`llm-${String(location.key).replace(/[^A-Za-z0-9_-]/g, '')}`} />
            {draft.zones.map((z) => {
              const on = z.uid === selected, text = zoneLabel(z), kind = kindLabel(z.kind), {marks, more} = equipmentMarks(z);
              return (
                <g key={z.uid} data-zone={z.uid} role="button" tabIndex={0} aria-pressed={on} aria-label={`${text}（${kind}）`} className={on ? 'll-zone is-on' : 'll-zone'} onKeyDown={(e) => zoneKey(e, z.uid)}>
                  <rect x={sx(z.x)} y={sy(z.y)} width={sx(z.w)} height={sy(z.h)} />
                  <text x={sx(z.x) + 4 * unit} y={sy(z.y) + 14 * unit} fontSize={12 * unit}>{text}</text>
                  {!ZONE_KINDS.some((k) => k.value === z.kind && (String(z.name).includes(k.short) || String(z.name).includes(k.label))) && <text className="ll-kind" x={sx(z.x) + 4 * unit} y={sy(z.y) + 27 * unit} fontSize={10 * unit}>{kind}</text>}
                  {marks.map((m, i) => <rect key={i} className="ll-mark" x={sx(m.x)} y={sy(m.y)} width={sx(m.size)} height={sx(m.size)} />)}
                  {more > 0 && <text className="ll-kind" x={sx(z.x + z.w) - 4 * unit} y={sy(z.y + z.h) - 4 * unit} fontSize={10 * unit} textAnchor="end">＋{more}</text>}
                  {on && mode === 'zone' && write && <g data-handle="1"><rect className="ll-hit" x={sx(z.x + z.w) - 16 * unit} y={sy(z.y + z.h) - 16 * unit} width={32 * unit} height={32 * unit} /><rect className="ll-handle" x={sx(z.x + z.w) - 6 * unit} y={sy(z.y + z.h) - 6 * unit} width={12 * unit} height={12 * unit} /></g>}
                </g>
              );
            })}
            {draft.wires.map((w, i) => {
              const pts = w.points.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');
              return (
                <g key={i} data-wire={i} className={i === wireIndex ? 'll-wire is-on' : 'll-wire'} aria-label={`${wireKind(w.kind).label}の配線${i + 1}`}>
                  {mode === 'wire' && <polyline className="ll-wirehit" points={pts} />}
                  <polyline points={pts} strokeDasharray={wireKind(w.kind).dash || undefined} />
                </g>
              );
            })}
            {preview && <rect className="ll-preview" x={sx(preview.x)} y={sy(preview.y)} width={sx(preview.w)} height={sy(preview.h)} />}
            {previewWire && <polyline className="ll-preview" points={previewWire.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} strokeDasharray={wireKind(newWire).dash || undefined} />}
          </svg>
          <ul className="ll-legend" aria-label="凡例">
            {WIRE_KINDS.map((k) => <li key={k.value}><svg viewBox="0 0 32 8" aria-hidden="true"><line x1="0" y1="4" x2="32" y2="4" strokeDasharray={k.dash || undefined} /></svg>{k.label}</li>)}
            <li><svg viewBox="0 0 8 8" aria-hidden="true"><rect className="ll-mark" width="8" height="8" /></svg>備品</li>
          </ul>
        </div>
      )}
      {mode === 'rooms' && zone && inRoom && (
        <article className="ll-panel" aria-label={`${zoneLabel(zone)}に入る人`}>
          <header><h5>{zoneLabel(zone)}</h5><span className="ll-count">{day.date}</span></header>
          <p className="ra-who">{inRoom.length ? inRoom.join('・') : '—'}</p>
        </article>
      )}
      {mode !== 'hand' && mode !== 'rooms' && zone && (
        <article className="ll-panel" aria-label={`${zoneLabel(zone)}の中身`}>
          <header><h5>{zoneLabel(zone)}</h5><span className="ll-count">{kindLabel(zone.kind)}</span></header>
          {mode === 'zone' && write ? (
            <div className="ll-fields">
              <label><span>種類</span><select aria-label="区画の種類" value={zone.kind} onChange={(e) => set(editZone(draft, zone.uid, {kind: e.target.value}))}>
                {ZONE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></label>
              <label><span>名前</span><input aria-label="区画の名前" value={zone.name ?? ''} maxLength={LAYOUT_LIMITS.zoneName} onChange={(e) => set(editZone(draft, zone.uid, {name: e.target.value}))} /></label>
              {ROOM_KINDS.includes(zone.kind) && <label><span>定員</span><input aria-label="区画の定員" inputMode="numeric" value={zone.capacity ?? ''} onChange={(e) => set(editZone(draft, zone.uid, {capacity: countText(e.target.value)}))} /></label>}
              <label className="ll-wide"><span>メモ</span><input aria-label="区画のメモ" value={zone.note ?? ''} onChange={(e) => set(editZone(draft, zone.uid, {note: e.target.value || null}))} /></label>
              <button type="button" onClick={() => { set(removeZone(draft, zone.uid)); setSelected(null); }}>区画を消す</button>
            </div>
          ) : (
            <dl className="ll-dl">
              {zone.capacity != null && <><dt>定員</dt><dd>{zone.capacity}人</dd></>}
              {zone.note && <><dt>メモ</dt><dd>{zone.note}</dd></>}
              {inRoom && <><dt>入る人</dt><dd>{inRoom.length ? inRoom.join('・') : '—'}</dd></>}
            </dl>
          )}
          {mode === 'equip' && write ? (
            <EditSheet label={`${zoneLabel(zone)}の備品`} historyEpoch={`${epoch}:${zone.uid}`}
              sheets={[{id: 'equipment', label: `${zoneLabel(zone)}の備品`, editable: true, rows: equipmentSheetRows(zone),
                newRow: () => ({id: nextUid(), name: '', quantity: 1, note: '', image: ''}),
                columns: [{key: 'name', label: '備品', type: 'text', width: 180}, {key: 'quantity', label: '数', type: 'int', width: 72}, {key: 'note', label: 'メモ', type: 'text', width: 160}, {key: 'image', label: '画像', value: (row) => row.image, width: 88}]}]}
              onChange={({rows}) => set(editEquipmentFromSheet(draft, zone.uid, rows, nextUid))} />
          ) : (
            <div className="ll-wrap">
              <table className="ll-table" aria-label={`${zoneLabel(zone)}の備品`}>
                <thead><tr><th scope="col">備品</th><th scope="col" className="ll-num">数</th><th scope="col">メモ</th><th scope="col">画像</th></tr></thead>
                <tbody>
                  {(zone.equipment || []).map((item) => (
                    <tr key={item.uid}><td>{item.name}</td><td className="ll-num">{item.quantity}</td><td>{item.note || ''}</td>
                      <td>{item.image ? <Photo request={request} workId={workId} photo={item.image} label={`${item.name}の画像`} /> : ''}</td></tr>
                  ))}
                  {!(zone.equipment || []).length && <tr><td colSpan="4" className="ll-empty">備品なし</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {mode === 'equip' && editable && (zone.equipment || []).some((item) => item.key) && (
            <ul className="ll-images" aria-label="備品の画像">
              {zone.equipment.filter((item) => item.key).map((item) => (
                <li key={item.uid}><span>{item.name}</span>
                  {item.image && <Photo request={request} workId={workId} photo={item.image} label={`${item.name}の画像`} />}
                  <FileButton label={`${item.name}の画像を選ぶ`} text={item.image ? '替える' : '画像'} disabled={!photoWrite} onFile={(file) => upload({equipmentKey: item.key}, file)} />
                  {item.image && <button type="button" disabled={!photoWrite} onClick={() => detach(item.image.documentId)}>外す</button>}
                </li>
              ))}
            </ul>
          )}
          <div className="ll-gallery">
            {(zone.photos || []).map((p, n) => (
              <figure key={p.documentId}><Photo request={request} workId={workId} photo={p} large label={`${zoneLabel(zone)}の写真${n + 1}`} />
                {editable && <button type="button" disabled={!photoWrite} onClick={() => detach(p.documentId)}>{`写真${n + 1}を外す`}</button>}</figure>
            ))}
          </div>
          {editable && (
            <div className="ll-tools">
              <FileButton label={`${zoneLabel(zone)}の写真を撮る`} text="撮る" capture disabled={!photoWrite || !zoneSaved || (zone.photos || []).length >= LAYOUT_LIMITS.photosPerZone} onFile={(file) => upload({zoneKey: zone.key}, file)} />
              <FileButton label={`${zoneLabel(zone)}の写真を選ぶ`} text="選ぶ" disabled={!photoWrite || !zoneSaved || (zone.photos || []).length >= LAYOUT_LIMITS.photosPerZone} onFile={(file) => upload({zoneKey: zone.key}, file)} />
              {!zoneSaved && <span className="ll-count">保存してから</span>}
            </div>
          )}
        </article>
      )}
      {mode === 'rooms' && roomsError && <Notice error={roomsError} onRetry={loadRooms} retryLabel="読み直す" compact />}
      {mode === 'rooms' && rooms && (day
        ? <RoomAssignment workId={workId} location={location} rooms={rooms} day={day} request={request} editable={editable} disabled={disabled || busy || dirty} onSaved={loadRooms} />
        : <p className="ll-empty">撮影日なし</p>)}
      {notice && <Notice tone={notice.tone} message={notice.message} error={notice.error} onDismiss={() => setNotice(null)} compact />}
      {problem && <p className="ll-problem" role="status">{problem}</p>}
      {editable && canWrite && mode !== 'hand' && (
        <div className="ll-tools" role="group" aria-label="配置図の保存">
          <button type="button" className="ll-main" disabled={!write || !dirty} onClick={save}>{busy ? '保存中…' : '配置図を保存'}</button>
          {dirty && <button type="button" disabled={busy} onClick={() => { setDraft(base); setSelected(null); setEpoch((e) => e + 1); }}>変更を取り消す</button>}
          {base.version > 0 && !confirmClear && <button type="button" disabled={!write || dirty} onClick={() => setConfirmClear(true)}>配置図を消す</button>}
          {base.version > 0 && confirmClear && <><button type="button" className="ll-danger" disabled={busy} onClick={clearLayout}>区画・配線・備品・写真・部屋割りを消す（戻せません）</button><button type="button" disabled={busy} onClick={() => setConfirmClear(false)}>やめる</button></>}
        </div>
      )}
    </section>
  );
}
