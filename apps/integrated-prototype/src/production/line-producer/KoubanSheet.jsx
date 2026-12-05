// ロケ香盤の一覧（ロケ香盤 › 一覧）。稿のシーンごとに S#・改稿の印・撮影日・場所・昼夜・尺・出演・小道具を1行にし、
// 下に役ごとの出演（シーン数・撮影日・日数・NG 日との重なり）を並べる（FR-PROD-LPO-010〜013）。ギャラ・契約額・連絡先は出さない。
import React, {useEffect, useMemo, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {DAY_NIGHT_FILTERS, monthDay, openPropCount, sceneMarks, sheetCounts, visibleRows} from './line-producer-view-model.mjs';

const DN = {D: '昼', N: '夜', DN: '昼夜'};

function MarkTag({mark}) {
  if (!mark) return null;
  return mark.kind === 'added' ? <span className="lp-tag fill">追加</span> : <span className="lp-tag">変更</span>;
}

function PropsCell({props}) {
  if (!props.count) return <span className="lp-faint">—</span>;
  const open = openPropCount(props);
  return (
    <>
      {props.count}点{open > 0 && <> <span className="lp-tag">未手配 {open}</span></>}
      <div className="lp-faint" style={{fontSize: 12}}>{props.items.map((p) => p.name + (p.quantity && p.quantity !== '1' ? `×${p.quantity}` : '')).join('・')}</div>
    </>
  );
}

function CastTable({status, onPick, picked}) {
  if (!status.length) return null;
  return (
    <section className="lp-block lp-section" aria-labelledby="lp-cast-h">
      <h3 id="lp-cast-h">出演</h3>
      <div className="lp-wrap"><table className="lp-grid">
        <thead><tr><th className="lp-sticky" scope="col">役／キャスト</th><th scope="col" className="lp-num">シーン</th><th scope="col">撮影日</th><th scope="col" className="lp-num">日数</th><th scope="col" className="lp-num">日が未定</th><th scope="col">NG 日との重なり</th></tr></thead>
        <tbody>
          {status.map((c) => (
            <tr key={c.role} style={picked === c.role ? {outline: '2px solid var(--ink)'} : undefined}>
              <td className="lp-sticky"><button type="button" className="lp-link" onClick={() => onPick(picked === c.role ? '' : c.role)} aria-pressed={picked === c.role}>{c.role}</button>
                {c.castName ? <span className="lp-faint">／{c.castName}</span> : <span className="lp-faint">／キャスト未設定</span>}</td>
              <td className="lp-num">{c.sceneCount}</td>
              <td className="lp-nw">{c.dates.length ? c.dates.map(monthDay).join(' ') : <span className="lp-faint">—</span>}</td>
              <td className="lp-num">{c.days ?? '—'}{c.daysSource === 'estimate' && <span className="lp-faint">（案）</span>}</td>
              <td className="lp-num">{c.unassignedScenes || '—'}</td>
              <td>{c.ngOverlaps.length
                ? c.ngOverlaps.map((o) => <span key={`${o.date}`} className="lp-tag alert" style={{marginRight: 4}}>{monthDay(o.date)} S#{o.sceneNos.join('・')}{o.certaintyLabel ? `（${o.certaintyLabel}）` : ''}</span>)
                : <span className="lp-faint">なし</span>}</td>
            </tr>))}
        </tbody>
      </table></div>
      <p className="lp-legend lp-sub">日数は、日々スケに割り当てた撮影日の数です。割り当てが無い役は、1日の撮影分から出した案（案）を出します。</p>
    </section>
  );
}

export function KoubanSheet({workId, request, revisions, revNo, dayMinutes, reloadKey}) {
  const earlier = revisions.filter((r) => r.revisionNo < revNo);
  const [fromNo, setFromNo] = useState(earlier.at(-1)?.revisionNo ?? null);
  const [filters, setFilters] = useState({dayNight: '', role: '', marked: false, sort: 'day'});
  const [state, setState] = useState({loading: true});
  const [retry, setRetry] = useState(0);
  const base = `/production/works/${workId}/script-revisions/${revNo}`;

  useEffect(() => { setFromNo(revisions.filter((r) => r.revisionNo < revNo).at(-1)?.revisionNo ?? null); }, [revNo, revisions]);

  useEffect(() => {
    let alive = true;
    setState({loading: true});
    const sheetUrl = `${base}/sheet${dayMinutes ? `?dayMinutes=${dayMinutes}` : ''}`;
    const pending = [request(sheetUrl), fromNo ? request(`${base}/diff?from=${fromNo}`) : Promise.resolve(null)];
    Promise.all(pending).then(([sheet, diff]) => { if (alive) setState({sheet, diff}); }).catch((error) => { if (alive) setState({error}); });
    return () => { alive = false; };
  }, [base, fromNo, dayMinutes, reloadKey, retry, request]);

  const {marks, removed} = useMemo(() => sceneMarks(state.diff?.diff), [state.diff]);
  const rows = useMemo(() => (state.sheet ? visibleRows(state.sheet.sheet.rows, filters, marks) : []), [state.sheet, filters, marks]);
  const set = (patch) => setFilters((f) => ({...f, ...patch}));

  if (state.error) return <Notice error={state.error} onRetry={() => setRetry((n) => n + 1)} />;
  if (!state.sheet) return <p className="lp-sub" aria-busy="true">読み込み中…</p>;
  const {sheet, estimate} = state.sheet;
  const counts = sheetCounts(sheet.rows);
  const diff = state.diff?.diff;
  const filtered = filters.dayNight || filters.role || filters.marked;
  const countOf = (n) => (diff ? n : 0);

  return (
    <div>
      <div className="lp-fields" role="group" aria-label="稿と絞り込み">
        <label className="lp-field"><span>比べる稿</span>
          <select value={fromNo ?? ''} onChange={(e) => setFromNo(e.target.value ? Number(e.target.value) : null)}>
            <option value="">なし</option>
            {earlier.map((r) => <option key={r.revisionNo} value={r.revisionNo}>第{r.revisionNo}稿 {r.label}</option>)}
          </select></label>
        <div className="lp-field"><span id="lp-dn">昼夜</span>
          <span className="lp-seg" role="group" aria-labelledby="lp-dn">
            {DAY_NIGHT_FILTERS.map((f) => <button key={f.id} type="button" aria-pressed={filters.dayNight === f.id} onClick={() => set({dayNight: f.id})}>{f.label}</button>)}
          </span></div>
        <label className="lp-field"><span>役</span>
          <select value={filters.role} onChange={(e) => set({role: e.target.value})}>
            <option value="">すべて</option>
            {sheet.castStatus.map((c) => <option key={c.role} value={c.role}>{c.role}{c.castName ? `／${c.castName}` : ''}</option>)}
          </select></label>
        <label className="lp-field"><span>並び</span>
          <select value={filters.sort} onChange={(e) => set({sort: e.target.value})}><option value="day">撮影日順</option><option value="no">S#順</option></select></label>
        {diff && <label className="lp-check"><input type="checkbox" checked={filters.marked} onChange={(e) => set({marked: e.target.checked})} />改稿の印だけ</label>}
      </div>

      <div className="lp-legend" aria-label="数">
        <span>{counts.scenes}シーン</span><span>{counts.minutes}分</span><span>夜 {counts.nights}</span><span>ロケ地 {counts.locations}</span>
        {estimate?.ok && <span>撮影日の案 {estimate.dayCount}日{estimate.lowerBound && <span className="lp-tag dim" style={{marginLeft: 4}}>下限の目安</span>}</span>}
        {diff && <span className="lp-legend-diff"><span><span className="lp-tag fill">追加</span> {countOf(diff.added.length)}</span><span><span className="lp-tag">変更</span> {countOf(diff.changed.length)}</span><span><span className="lp-tag dim">消えた</span> {countOf(diff.removed.length)}</span></span>}
      </div>

      <div className="lp-wrap" style={{marginTop: 8}}>
        <table className="lp-grid">
          <caption className="lp-vh">ロケ香盤（シーンごと）</caption>
          <thead><tr><th className="lp-rn" scope="col"><span className="lp-vh">行</span></th><th className="lp-sticky" scope="col">S#</th><th scope="col">改稿</th><th scope="col">撮影日</th><th scope="col">場所</th><th scope="col">昼夜</th><th scope="col" className="lp-num">分</th><th scope="col">あらすじ</th><th scope="col">出演</th><th scope="col">小道具</th></tr></thead>
          <tbody>
            {rows.map((row, i) => {
              const mark = marks.get(row.sceneNo);
              return (
                <tr key={row.sceneNo}>
                  <td className="lp-rn">{i + 1}</td>
                  <td className="lp-sticky lp-num"><b>{row.sceneNo}</b></td>
                  <td className="lp-mk"><MarkTag mark={mark} />{mark?.renumbered && <div className="lp-faint" style={{fontSize: 12}}>旧 S#{mark.fromSceneNo}</div>}{mark?.suspected && <div><span className="lp-tag alert">別の場面か</span></div>}</td>
                  <td className="lp-nw">{row.shootDates.length ? row.shootDates.map(monthDay).join(' ') : <span className="lp-faint">未定</span>}</td>
                  <td style={{minWidth: 120}}>{mark?.was.location != null && <span className="lp-was">{mark.was.location}</span>}{row.location ?? <span className="lp-faint">場所なし</span>}</td>
                  <td className="lp-c">{mark && 'dayNight' in mark.was && <span className="lp-was">{DN[mark.was.dayNight] ?? '—'}</span>}<b>{row.dayNightLabel ?? '—'}</b></td>
                  <td className="lp-num">{row.estimatedMinutes ?? '—'}</td>
                  <td style={{minWidth: 180}}>{row.synopsis ?? <span className="lp-faint">—</span>}</td>
                  <td className="lp-nw">{row.cast.length ? row.cast.map((c) => <div key={c.role}>{c.role}{c.castName && <span className="lp-faint">／{c.castName}</span>}</div>) : <span className="lp-faint">—</span>}</td>
                  <td style={{minWidth: 140}}><PropsCell props={row.props} /></td>
                </tr>);
            })}
            {rows.length === 0 && (
              <tr><td colSpan={10}>当てはまるシーンはありません。{filtered && <> <button type="button" className="lp-btn ghost small" onClick={() => setFilters({dayNight: '', role: '', marked: false, sort: filters.sort})}>絞り込みを外す</button></>}</td></tr>)}
            {!filters.dayNight && !filters.role && removed.map((s) => (
              <tr key={`gone-${s.sceneNo}`} className="lp-gone">
                <td className="lp-rn" /><td className="lp-sticky lp-num"><b>{s.sceneNo}</b></td><td className="lp-mk"><span className="lp-tag dim">消えた</span></td>
                <td /><td>{s.location ?? '—'}</td><td className="lp-c">{DN[s.dayNight] ?? '—'}</td><td className="lp-num">{s.estimatedMinutes ?? '—'}</td><td /><td>{s.cast.join('・')}</td><td /></tr>))}
          </tbody>
        </table>
      </div>

      {(sheet.propsDangling.length > 0 || sheet.propsUnknown.length > 0) && (
        <section className="lp-note" aria-label="小道具の確認">
          {sheet.propsDangling.length > 0 && <>
            <h3>指す先が無い小道具 {sheet.propsDangling.length}</h3>
            {sheet.propsDangling.map((p) => <div key={p.id}>{p.name} <span className="lp-tag alert">今の稿に無い S# を指す</span> <span className="lp-sub">{p.stateLabel}</span></div>)}</>}
          {sheet.propsUnknown.length > 0 && <p className="lp-sub">シーンが読めない小道具が {sheet.propsUnknown.length} 点あります（小道具の画面で、シーンの欄を直してください）。</p>}
        </section>)}

      <CastTable status={sheet.castStatus} picked={filters.role} onPick={(role) => set({role})} />
    </div>
  );
}

export default KoubanSheet;
