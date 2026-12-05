// キャストの NG 日（制作 › キャストの「NG 日」）。受け取りごとに、受け取った期間・日・経路と NG 日を並べ、
// 受け取りを足し（NG 日が0件でもよい）、NG 日を1つずつ取り下げる（FR-PROD-CAST-010・011・030・035・036）。取り下げた行は消さずに線で消す。
import React, {useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';

const emptyDay = () => ({date: '', timeBand: 'all_day', timeFrom: '', timeTo: '', certainty: 'firm'});
const emptyForm = () => ({periodFrom: '', periodTo: '', receivedOn: '', channel: 'agency', note: '', days: []});
const slash = (value) => String(value || '').slice(0, 10).replaceAll('-', '/');
const dayText = (d) => `${slash(d.date)}・${d.timeBand === 'range' ? `${d.timeFrom}〜${d.timeTo}` : d.timeBandLabel}・${d.certaintyLabel}`;

export function CastNgDays({cast, request, onChanged}) {
  const [state, setState] = useState({loading: true});
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => request(`/production/cast/${cast.id}/ng`).then((body) => setState({body})).catch((error) => setState({error}));
  useEffect(() => { setState({loading: true}); load(); }, [cast.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(action, message) {
    setBusy(true); setNotice(null);
    try { await action(); await load(); onChanged?.(); setNotice({tone: 'ok', message}); return true; } catch (error) { setNotice({tone: 'error', error}); return false; } finally { setBusy(false); }
  }
  const save = async (event) => {
    event.preventDefault();
    const days = form.days.map((d) => ({date: d.date, timeBand: d.timeBand, certainty: d.certainty, ...(d.timeBand === 'range' ? {timeFrom: d.timeFrom, timeTo: d.timeTo} : {})}));
    const ok = await run(() => request(`/production/cast/${cast.id}/ng-receipts`, {method: 'POST', body: JSON.stringify({...form, days})}),
      days.length ? `${cast.name} の NG 日を ${days.length} 日入れました` : `${cast.name} の受け取った期間を入れました（NG 日なし）`);
    if (ok) setForm(null);
  };
  const withdraw = (d) => run(() => request(`/production/cast-ng-days/${d.id}/withdraw`, {method: 'POST', body: JSON.stringify({})}), `${slash(d.date)} の NG を取り下げました`);

  if (state.error) return <Notice error={state.error} onRetry={load} />;
  if (!state.body) return <p className="production-note" aria-busy="true">読み込み中…</p>;
  const {receipts, canEdit, channels, timeBands, certainties} = state.body;
  const setDay = (index, key) => (event) => setForm({...form, days: form.days.map((d, i) => (i === index ? {...d, [key]: event.target.value} : d))});
  return (
    <section className="cast-ng" aria-label={`${cast.name} の NG 日`}>
      <h4>{cast.name} の NG 日</h4>
      {receipts.length === 0 ? <p className="empty">受け取った NG 日はまだありません。</p> : (
        <ul className="cast-ng-receipts">
          {receipts.map((r) => (
            <li key={r.id}>
              <div className="cast-ng-receipt-head">{slash(r.periodFrom)}〜{slash(r.periodTo)}<span className="muted">（{slash(r.receivedOn)} {r.channelLabel}から）</span>{r.note ? <span className="muted">{r.note}</span> : null}</div>
              {r.days.length === 0 ? <p className="muted">この期間に NG 日なし</p> : (
                <ul className="cast-ng-days">
                  {r.days.map((d) => (
                    <li key={d.id} className={d.withdrawn ? 'withdrawn' : d.certainty === 'firm' ? 'firm' : 'tentative'}>
                      {d.withdrawn ? <s>{dayText(d)}</s> : dayText(d)}{d.withdrawn ? <span className="muted">（取り下げ）</span> : null}
                      {canEdit && !d.withdrawn && <button type="button" className="text" disabled={busy} onClick={() => withdraw(d)} aria-label={`${slash(d.date)} の NG を取り下げる`}>取り下げ</button>}
                    </li>))}
                </ul>
              )}
            </li>))}
        </ul>
      )}
      {canEdit && !form && <button type="button" className="secondary" onClick={() => setForm(emptyForm())}>受け取った NG 日を入れる</button>}
      {form && (
        <form className="cast-ng-form" onSubmit={save} aria-label="受け取った NG 日を入れる">
          <label>期間の始まり<input type="date" value={form.periodFrom} required onChange={(e) => setForm({...form, periodFrom: e.target.value})} /></label>
          <label>期間の終わり<input type="date" value={form.periodTo} required onChange={(e) => setForm({...form, periodTo: e.target.value})} /></label>
          <label>受け取った日<input type="date" value={form.receivedOn} required onChange={(e) => setForm({...form, receivedOn: e.target.value})} /></label>
          <label>経路<select value={form.channel} onChange={(e) => setForm({...form, channel: e.target.value})}>
            {Object.entries(channels).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
          <label className="wide">備考<input value={form.note} maxLength={500} onChange={(e) => setForm({...form, note: e.target.value})} /></label>
          <fieldset className="wide"><legend>NG 日（無ければ空のまま）</legend>
            {form.days.map((d, i) => (
              <div className="cast-row" key={i}>
                <input aria-label={`NG 日${i + 1}の日付`} type="date" value={d.date} required onChange={setDay(i, 'date')} />
                <select aria-label={`NG 日${i + 1}の時間帯`} value={d.timeBand} onChange={setDay(i, 'timeBand')}>
                  {Object.entries(timeBands).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
                {d.timeBand === 'range' && <>
                  <input aria-label={`NG 日${i + 1}の始まりの時刻`} type="time" value={d.timeFrom} required onChange={setDay(i, 'timeFrom')} />
                  <input aria-label={`NG 日${i + 1}の終わりの時刻`} type="time" value={d.timeTo} required onChange={setDay(i, 'timeTo')} />
                </>}
                <select aria-label={`NG 日${i + 1}の確からしさ`} value={d.certainty} onChange={setDay(i, 'certainty')}>
                  {Object.entries(certainties).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
                <button type="button" className="text" onClick={() => setForm({...form, days: form.days.filter((_, j) => j !== i)})}>外す</button>
              </div>))}
            <button type="button" className="secondary" onClick={() => setForm({...form, days: [...form.days, emptyDay()]})}>NG 日を足す</button>
          </fieldset>
          <div className="actions"><button disabled={busy}>入れる</button><button type="button" className="secondary" onClick={() => setForm(null)}>やめる</button></div>
        </form>
      )}
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
    </section>
  );
}

// 作品の組んだ撮影日と、キャストの NG 日の重なり（FR-PROD-CAST-014）。重なりが無ければ何も出さない
export function NgOverlapNotice({workId, request, refreshKey = 0}) {
  const [state, setState] = useState({overlaps: []});
  const load = () => request(`/production/works/${workId}/cast-ng-overlaps`).then((body) => setState({overlaps: body.overlaps || []})).catch((error) => setState({overlaps: [], error}));
  useEffect(() => { load(); }, [workId, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (state.error) return <Notice error={state.error} onRetry={load} />;
  const {overlaps} = state;
  if (!overlaps.length) return null;
  return (
    <div className="cast-ng-overlaps" role="alert" aria-label="キャストの NG 日と重なる撮影日">
      <strong>キャストの NG 日と重なる撮影日 {overlaps.length} 件</strong>
      <ul>
        {overlaps.map((o) => (
          <li key={`${o.ngDayId}-${o.dayId}-${o.characterKey}`} className={o.certainty === 'firm' ? 'firm' : 'tentative'}>
            {slash(o.date)}・{o.castName}・S#{o.sceneNos.join('・')}・{o.timeBand === 'range' ? `${o.timeFrom}〜${o.timeTo}` : o.timeBandLabel}・{o.certaintyLabel}
          </li>))}
      </ul>
    </div>
  );
}

export default CastNgDays;
