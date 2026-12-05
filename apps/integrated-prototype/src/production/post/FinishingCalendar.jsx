import React, {useEffect, useRef, useState} from 'react';
import FinishingSheet from './FinishingSheet.jsx';
import FinishingGantt from './FinishingGantt.jsx';
import {downloadReportXlsx} from '../../xlsx-report.mjs';
import {entriesOn, monthDays, participantLabel, scheduleSheet, validSchedule, weekdays} from './schedule-model.mjs';

export default function FinishingCalendar({work, today, request}) {
  const base = '/post/works/' + work.id + '/schedule';
  const [events, setEvents] = useState(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [view, setView] = useState('gantt');
  const [draft, setDraft] = useState(null);
  const [peopleText, setPeopleText] = useState('');
  const [day, setDay] = useState(today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    request(base).then(data => { if (active) setEvents(data.events); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [base, request, reload]);
  const editor = useRef(null);
  const editing = Boolean(draft);
  useEffect(() => { if (editing) editor.current?.showModal(); }, [editing]);
  const days = monthDays(month);
  function openDay(date, event) {
    setDay(date);
    setPeopleText((event?.participants || []).join('、'));
    setError('');
    setDraft(event || {event_key: crypto.randomUUID(), version: 0, title: '', start_on: date, end_on: date, day_details: {}});
  }
  function setDetail(change) {
    const detail = {...{note: '', tentative: false}, ...draft.day_details[day], ...change};
    const details = {...draft.day_details, [day]: detail};
    if (!detail.note && !detail.tentative) delete details[day];
    setDraft({...draft, day_details: details});
  }
  async function save(e) {
    e.preventDefault();
    const participants = [...new Set(peopleText.split(/[、,，\n]/).map(name => name.trim()).filter(Boolean))];
    if (participants.length > 100 || participants.some(name => name.length > 100)) {
      setError('参加者は100名まで、1人の名前は100文字以内で入力してください。');
      return;
    }
    const updated = {...draft, participants};
    if (!validSchedule(updated)) {
      setError('予定名と期間を確認してください。期間を短くする場合は、範囲外になる日の備考・仮指定を先に解除してください。');
      return;
    }
    setBusy(true);
    try {
      await request(base, {method: 'POST', body: updated});
      const data = await request(base);
      setEvents(data.events);
      setMonth(draft.start_on.slice(0, 7));
      setDraft(null);
      setError('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const changeMonth = shift => setMonth(monthDays(month, shift)[0].slice(0, 7));
  const detail = draft?.day_details[day];
  return <section className="pp-calendar" aria-label="仕上げ予定表">
    <header><div><button aria-label="前月" onClick={() => changeMonth(-1)}>‹</button>
      <input aria-label="表示月・出力開始月" type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
      <button aria-label="翌月" onClick={() => changeMonth(1)}>›</button></div>
      <div role="group" aria-label="予定表の表示">
        <button aria-pressed={view === 'gantt'} onClick={() => setView('gantt')}>ガントチャート</button>
        <button aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>配布用の表</button>
        <button aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>カレンダー</button>
      </div>
      <button disabled={!events || busy} onClick={() => downloadReportXlsx(work.title + '_仕上げ予定表_' + month,
        {sheets: [scheduleSheet(work.title, events, month, today)]})}>この月から3か月をExcel出力</button></header>
    {error && !draft && <p role="alert">{error} <button disabled={busy} onClick={() => {setDraft(null); setError(''); setReload(reload + 1);}}>読み直す</button></p>}
    {!events ? <p>予定を読込中…</p> : <>
      {view === 'gantt' ? <FinishingGantt days={days} events={events} today={today} openDay={openDay} busy={busy}/> :
      view === 'sheet' ? <FinishingSheet sheet={scheduleSheet(work.title, events, month, today)}/> :
      <div className="pp-month">{[...weekdays].map(w => <b key={w}>{w}</b>)}
        {Array.from({length: new Date(days[0]).getUTCDay()}, (_, i) => <div key={i} />)}
        {days.map(date => <div key={date} className={date === today ? 'pp-today' : ''}>
          <button className="pp-day" disabled={busy} aria-label={date + 'に予定を追加'} onClick={() => openDay(date)}>{Number(date.slice(8))} ＋</button>
          {entriesOn(events, date).map(event => <button className="pp-entry" disabled={busy} key={event.event_key} onClick={() => openDay(date, event)}>
            {event.title}{event.day_details[date]?.tentative && '（仮）'}
            {participantLabel(event) && <small>{participantLabel(event)}</small>}
            {event.day_details[date]?.note && <small>{event.day_details[date].note}</small>}</button>)}
        </div>)}</div>}
      {draft && <dialog ref={editor} onCancel={e => {e.preventDefault(); if (!busy) setDraft(null);}} aria-label="予定の編集"><form onSubmit={save}><fieldset disabled={busy}>
        <legend>{draft.version ? '予定を編集' : '予定を追加'}</legend>
        <label>活動内容<input autoFocus required maxLength={160} value={draft.title} onChange={e => setDraft({...draft, title:e.target.value})}/></label>
        <label>参加者（複数名は「、」で区切る）<input value={peopleText} onChange={e => setPeopleText(e.target.value)}/></label>
        <label>開始日<input required type="date" value={draft.start_on} onChange={e => {
          const start = e.target.value;
          setDraft({...draft,start_on:start,end_on:draft.end_on < start ? start : draft.end_on});
          setDay(start);
        }}/></label>
        <label>終了日<input required type="date" min={draft.start_on} value={draft.end_on} onChange={e => {
          setDraft({...draft,end_on:e.target.value});
          if (day > e.target.value) setDay(draft.start_on);
        }}/></label>
        <label>備考・仮指定の対象日<input required type="date" min={draft.start_on} max={draft.end_on} value={day} onChange={e => setDay(e.target.value)}/></label>
        <label><input type="checkbox" checked={Boolean(detail?.tentative)} onChange={e => setDetail({tentative:e.target.checked})}/> この日は仮予定</label>
        <label>この日の備考<textarea maxLength={500} value={detail?.note || ''} onChange={e => setDetail({note:e.target.value})}/></label>
        {error && <p role="alert">{error}</p>}
        <footer><button type="button" onClick={() => setDraft(null)}>閉じる</button><button>保存</button></footer>
      </fieldset></form></dialog>}
    </>}
  </section>;
}
