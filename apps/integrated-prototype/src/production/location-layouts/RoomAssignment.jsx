// 部屋割り（制作 › ロケ地の配置図の「部屋割り」。会社ルートの plans/2026-11-23-location-scout.md の手順5b。モックの案A の表を案C の図の下に置く）。
// 撮影日を選び、人 × 格 × 部屋 × 基準 × 入り の共通の表（EditSheet）で見る・直す。「割り振る」で R1〜R7 の案を表に入れ、「確定」で確定の印を付けて保存する。
// 部屋を手で変えた行は人の直し（手）になって基準の番号が外れ、理由を1行残せる。赤は要確認の数の枠だけ（R7 の知らせは文字の札）。
// 論理は room-assignment-model.mjs（試験: test/room-assignment-model.test.mjs）。この部品は状態と描画と受け口の呼び出しだけを持つ。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（§2 赤は要確認だけ・§7 の表）
import React, {useEffect, useMemo, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {EditSheet} from '../../ui/EditSheet.jsx';
import {useShell} from '../../shell/context.mjs';
import {TIERS, assignRooms, assignmentChecks, changedTiers, editFromSheet, roomSheetRows, roomsOf} from './room-assignment-model.mjs';

const sameRows = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const stamp = (text) => { const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(String(text ?? '')); return m ? `${Number(m[2])}/${Number(m[3])} ${m[4]}:${m[5]}` : ''; };
// 保存する行（出る人ぜんいん。下書きに無い人は部屋なし）
const payloadRows = (people, rows) => {
  const byKey = new Map(rows.map((r) => [r.characterKey, r]));
  return people.map((p) => byKey.get(p.key) ?? {characterKey: p.key, zoneKey: null, rules: null, source: 'auto', reason: null});
};

export default function RoomAssignment({workId, location, rooms, day, request, editable = false, disabled = false, onSaved}) {
  const shell = useShell();
  const savedTiers = useMemo(() => new Map(Object.entries(rooms.tiers || {})), [rooms]);
  const baseRows = useMemo(() => day.assignment?.rows || [], [day]);
  const [rows, setRows] = useState(baseRows), [tiers, setTiers] = useState(savedTiers), [reasons, setReasons] = useState(new Map()), [stops, setStops] = useState([]);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(null), [epoch, setEpoch] = useState(0);
  useEffect(() => { setRows(baseRows); setTiers(savedTiers); setReasons(new Map()); setStops([]); setEpoch((e) => e + 1); }, [baseRows, savedTiers]);

  const people = day.people.map((p) => ({...p, tier: tiers.has(p.key) ? tiers.get(p.key) : p.tier}));
  const tierEdits = changedTiers(new Map(people.map((p) => [p.key, p.tier])), savedTiers);
  const rowsDirty = !sameRows(payloadRows(day.people, rows), payloadRows(day.people, baseRows));
  const dirty = rowsDirty || tierEdits.length > 0;
  const checks = assignmentChecks({people, zones: rooms.zones, rows: payloadRows(day.people, rows), reasons, stale: Boolean(day.assignment?.stale), extra: stops});
  const alerts = checks.items.filter((i) => i.alert), notes = checks.items.filter((i) => !i.alert);
  const {rooms: usable} = roomsOf(rooms.zones);
  const write = editable && rooms.canWrite && !disabled && !busy;

  const registerUnsaved = shell.registerUnsaved, unsavedKey = `room-assignment:${location.key}:${day.dayId}`;
  useEffect(() => { registerUnsaved?.(unsavedKey, dirty ? 1 : 0, `${location.name}の部屋割り`); }, [registerUnsaved, unsavedKey, dirty, location.name]);
  useEffect(() => () => registerUnsaved?.(unsavedKey, 0, ''), [registerUnsaved, unsavedKey]);

  function propose() {
    const result = assignRooms({people, zones: rooms.zones});
    // 主演が1人部屋に入れずに止めたとき（R4）は、主演の人数と1人部屋の数を要確認に出す（表を直すと消える）
    setRows(result.rows); setReasons(new Map(result.unassignable.map((u) => [u.characterKey, u.reason]))); setStops(result.notices.filter((n) => n.code === 'lead_stop')); setEpoch((e) => e + 1);
    setNotice(null);
  }
  async function save(confirm) {
    setBusy(true); setNotice(null);
    try {
      if (tierEdits.length) await request(`/production/${workId}/character-tiers`, {method: 'PUT', headers: {'If-Match': String(rooms.tierVersion)}, body: JSON.stringify({tiers: tierEdits})});
      if (rowsDirty || confirm) {
        await request(`/production/${workId}/room-assignments/${day.dayId}/${encodeURIComponent(location.key)}`, {method: 'PUT',
          headers: {'If-Match': String(day.assignment?.version ?? 0)}, body: JSON.stringify({rows: payloadRows(day.people, rows), confirm, productionVersion: rooms.productionVersion})});
      }
      await onSaved();
      setNotice({tone: 'ok', message: confirm ? '部屋割りを確定しました' : '部屋割りを保存しました'});
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  const sheetRows = roomSheetRows({people: day.people, zones: rooms.zones, draftRows: rows, tiers});
  const columns = [
    {key: 'who', label: '俳優', value: (r) => r.who, width: 120},
    {key: 'tier', label: '格', type: 'choice', options: TIERS, width: 92, badge: (r) => (r.tier === '' ? 'stop' : null), text: (r) => (r.tier === '' ? '未' : TIERS.find((t) => t.value === r.tier)?.label ?? '')},
    {key: 'room', label: '部屋', type: 'choice', options: usable.map((z) => ({value: z.key, label: z.name})), width: 100, badge: (r) => (r.room === '' ? 'stop' : null), text: (r) => r.roomName || '—'},
    {key: 'rules', label: '基準', value: (r) => (r.source ? `${r.source}${r.rules ? ` ${r.rules}` : ''}` : r.rules), width: 84},
    {key: 'call', label: '入り', value: (r) => r.call, width: 88},
    {key: 'reason', label: '理由', type: 'text', width: 160},
  ];
  const confirmed = day.assignment?.confirmedAt;

  return (
    <section className="ra" aria-label={`${location.name}の部屋割り`}>
      <header className="ll-tools">
        {alerts.length > 0 && <span className="ll-alert" role="status">! 要確認 {alerts.length}</span>}
        <span className="ll-tag">{day.assignment?.stale ? '確定のあとに変わった' : confirmed ? `確定 ${stamp(confirmed)}${day.assignment.confirmedName ? ` ${day.assignment.confirmedName}` : ''}` : '未確定'}</span>
        {notes.map((n) => <span key={`${n.code}:${n.zoneKey ?? ''}`} className="ll-tag">{n.rule ? `${n.rule} ` : ''}{n.message}</span>)}
      </header>
      {alerts.length > 0 && <ul className="ra-alerts" aria-label="要確認">{alerts.map((a, i) => <li key={`${a.code}:${a.characterKey ?? a.zoneKey ?? i}`}>{a.message}</li>)}</ul>}
      {day.people.length === 0 ? <p className="ll-empty">出る人なし</p> : (
        <EditSheet label={`${location.name} ${day.date}の部屋割り`} historyEpoch={`${epoch}:${day.dayId}`}
          sheets={[{id: 'rooms', label: '部屋割り', editable: write, rows: sheetRows, columns}]}
          onChange={({rows: next}) => { setStops([]); const edited = editFromSheet({rows: next, draftRows: payloadRows(day.people, rows), tiers}); setRows(edited.rows); setTiers(edited.tiers); }} />
      )}
      {notice && <Notice tone={notice.tone} message={notice.message} error={notice.error} onDismiss={() => setNotice(null)} compact />}
      {editable && rooms.canWrite && day.people.length > 0 && (
        <div className="ll-tools" role="group" aria-label="部屋割りの操作">
          <button type="button" className="ll-main" disabled={!write || !usable.length} onClick={propose}>割り振る</button>
          <button type="button" disabled={!write || !dirty} onClick={() => save(false)}>{busy ? '保存中…' : '部屋割りを保存'}</button>
          <button type="button" disabled={!write || alerts.some((a) => a.code !== 'changed_after_confirm')} onClick={() => save(true)}>確定</button>
          {dirty && <button type="button" disabled={busy} onClick={() => { setRows(baseRows); setTiers(savedTiers); setReasons(new Map()); setStops([]); setEpoch((e) => e + 1); }}>取り消す</button>}
        </div>
      )}
    </section>
  );
}
