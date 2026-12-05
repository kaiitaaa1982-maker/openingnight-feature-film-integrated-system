// 香盤の上に出す「撮影日に入らなかったシーン（日程案の未割当）」の知らせ。重大な課題として件数と S#・理由を出す（FR-PROD-SCHED-025）。
// 撮影日が登録済みなら、シーンごとに撮影日を選んで、その日の最後に足せる（FR-PROD-SCHED-094）。足したシーンは課題から外れる。
import React, {useState} from 'react';

const dayText = (day) => `${String(day.shoot_date || '').replaceAll('-', '/')}${day.unit ? ` ${day.unit}` : ''}`;

function AssignRow({issue, days, busy, onAssign}) {
  const [dayId, setDayId] = useState('');
  return (
    <li>
      <span>S#{issue.sceneNo}{issue.location ? `・${issue.location}` : ''}：{issue.reason}</span>
      {days.length > 0 && (
        <span className="production-unassigned-assign">
          <select aria-label={`S#${issue.sceneNo} を入れる撮影日`} value={dayId} disabled={busy} onChange={(event) => setDayId(event.target.value)}>
            <option value="">撮影日を選ぶ</option>
            {days.map((day) => <option key={day.id} value={String(day.id)}>{dayText(day)}</option>)}
          </select>
          <button type="button" className="text" disabled={!dayId || busy} onClick={() => onAssign(days.find((day) => String(day.id) === dayId), issue)}>この撮影日に入れる</button>
        </span>
      )}
    </li>
  );
}

export function UnassignedNotice({unassigned, days = [], busy = false, onAssign}) {
  if (unassigned?.error) return <p className="production-note">日程案の未割当を読めませんでした（{unassigned.error}）。</p>;
  if (!unassigned?.count) return null;
  return (
    <div className="production-unassigned" role="alert">
      <strong>撮影日に入らなかったシーン {unassigned.count}件</strong>
      <span>{days.length ? '撮影日を選んで入れると、課題から外れます（その日の最後に足します。時刻は日々スケで入れてください）。' : '撮影日がまだありません。日々スケで撮影日を作ってから入れてください。'}</span>
      <ul>{unassigned.issues.map((issue) => <AssignRow key={issue.sceneId} issue={issue} days={days} busy={busy} onAssign={onAssign} />)}</ul>
    </div>
  );
}

export default UnassignedNotice;
