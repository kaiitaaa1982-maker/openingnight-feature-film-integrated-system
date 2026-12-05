import React from 'react';
import {participantLabel, weekdays} from './schedule-model.mjs';

const shortDate = day => day.slice(5).replace('-', '/');

export default function FinishingGantt({days, events, today, openDay, busy}) {
  const first = days[0], last = days.at(-1);
  const visible = events.filter(event => event.start_on <= last && event.end_on >= first)
    .sort((a, b) => a.start_on.localeCompare(b.start_on) || b.end_on.localeCompare(a.end_on));
  return <div className="pp-gantt" role="region" aria-label="ガントチャート" tabIndex={0}>
    <table><thead><tr><th scope="col">工程・予定</th>
      {days.map(day => <th scope="col" key={day} className={day === today ? 'current' : ''}>
        <button disabled={busy} aria-label={day + 'に予定を追加'} title={day + 'に予定を追加'} onClick={() => openDay(day)}>
          {Number(day.slice(8))}<small>{weekdays[new Date(day).getUTCDay()]}</small>
        </button></th>)}</tr></thead>
      <tbody>{visible.map(event => {
        const single = event.start_on === event.end_on;
        return <tr key={event.event_key}><th scope="row">
          <button disabled={busy} onClick={() => openDay(event.start_on < first ? first : event.start_on, event)}>
            {event.title}<small>{shortDate(event.start_on)}{!single && ' 〜 ' + shortDate(event.end_on)}</small>
            {participantLabel(event) && <small>{participantLabel(event)}</small>}
          </button></th>
          {days.map(day => {
            const detail = event.day_details[day];
            const label = [event.title, day, participantLabel(event), detail?.tentative && '仮予定', detail?.note].filter(Boolean).join('　');
            return <td key={day} className={day === today ? 'current' : ''}>
              {day >= event.start_on && day <= event.end_on &&
                <button disabled={busy} className={'pp-gantt-mark' + (single ? ' single' : '') + (detail?.tentative ? ' tentative' : '')}
                  aria-label={label} title={label} onClick={() => openDay(day, event)}>
                  {detail?.tentative ? '仮' : single ? '◆' : detail?.note ? '•' : ''}
                </button>}
            </td>;
          })}</tr>;
      })}</tbody></table>
    {!visible.length && <p>この月の予定はありません。</p>}
  </div>;
}
