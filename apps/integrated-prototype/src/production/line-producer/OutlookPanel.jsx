// 予算の見通し（ロケ香盤 › 見通し）。上に結論（信号・総額の差・予備費の使い方）、その下に数えられなかった行・差額の大きい行・量の増減・区分ごとの表を並べる
// （FR-PROD-LPO-030〜038）。見通しは保存せず、読むたびに計算し直す。数を出せない行は金額を出さず、理由と予算額を示す（0円で埋めない）。
// 予算書を読める人だけが開く。前提（基準稿・1日の撮影分）と印は、稿を登録できる人だけが直せる。
import React, {useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import OutlookMarks from './OutlookMarks.jsx';
import {BASIS_LABEL, SIGNAL_CLASS, contingencyUse, groupUnknown, percentOf, readDayMinutesInput, rowsOfCategory, signedQty, signedYenText, yenText} from './line-producer-view-model.mjs';

const effectText = (effect) => {
  if (!effect) return null;
  const parts = [...effect.added.map((n) => `＋S#${n}`), ...effect.removed.map((n) => `－S#${n}`), ...effect.changed.map((n) => `S#${n}`)];
  if (!parts.length) return null;
  return parts.length > 8 ? `${parts.slice(0, 8).join(' ')} ほか${parts.length - 8}` : parts.join(' ');
};

function Signal({outlook}) {
  const {totals} = outlook;
  const use = contingencyUse(totals);
  return (
    <section className={`lp-signal ${SIGNAL_CLASS[outlook.signal]}`} aria-label="見通しの信号" aria-live="polite">
      <span className="lp-word">{outlook.signalLabel}</span>
      <div><div className="lp-cap">総額の差{outlook.incomplete && outlook.signal !== 'unknown' ? '（数えた行だけ）' : ''}</div>
        <div className="lp-big">{outlook.signal === 'unknown' ? '—' : `${signedYenText(totals.deltaYen)} 円`}</div></div>
      {outlook.incomplete
        ? <div><div className="lp-cap">数えていない</div><div className="lp-red lp-nw"><b>{totals.unknownRows}行</b>・予算額 {yenText(totals.unknownBudgetYen)} 円</div></div>
        : outlook.signal !== 'unknown' && (
          <div><div className="lp-cap">予備費 {yenText(totals.contingencyYen)} 円のうち</div>
            <div className={`lp-meter${use.over ? ' lp-over' : ''}`} role="img" aria-label={`予備費の${use.percent}%を使う`}><i style={{width: `${use.percent}%`}} /></div>
            <div className="lp-nw" style={{fontSize: 12}}>{use.over ? <span className="lp-red">{yenText(use.overYen)} 円 超える</span> : totals.deltaYen > 0 ? `残り ${yenText(use.leftYen)} 円` : '予備費は使わない'}</div></div>)}
      <div><div className="lp-cap">予算書の総額（税抜）</div><div className="lp-nw">{yenText(totals.budgetTotalExTaxYen)} 円</div></div>
    </section>
  );
}

// 尺・場所・昼夜が空の場面、1日の撮影分を超える場面があるまま数えた量を使った行（少なく数えている可能性がある）
function PartialNote({outlook}) {
  const rows = outlook.rows.filter((r) => r.partial);
  const reasons = [...new Set(rows.flatMap((r) => r.partial))];
  return <p className="lp-red" role="status"><b>数え漏れのある行があります（{rows.length}行）</b>　{reasons.join('／')}。数は出していますが、総額の差は実際とずれている可能性があります（今の稿の欠けは差を小さく、基準稿の欠けは大きく見せます）</p>;
}

function Premises({setup, revisions, outlook, busy, onSave}) {
  const settings = setup.settings;
  const [base, setBase] = useState(settings.baseRevisionNo ? String(settings.baseRevisionNo) : '');
  const [minutes, setMinutes] = useState(settings.dayMinutes == null ? '' : String(settings.dayMinutes));
  useEffect(() => { setBase(settings.baseRevisionNo ? String(settings.baseRevisionNo) : ''); setMinutes(settings.dayMinutes == null ? '' : String(settings.dayMinutes)); }, [settings.baseRevisionNo, settings.dayMinutes]);
  const read = readDayMinutesInput(minutes);
  const baseChanged = base !== '' && Number(base) !== (settings.baseRevisionNo ?? 0);
  const minutesChanged = read.ok && read.value != null && read.value !== settings.dayMinutes;
  const edit = setup.canEdit;
  return (
    <div className="lp-fields" role="group" aria-label="前提">
      <label className="lp-field"><span>基準稿（この稿との比で動かす）</span>
        {edit
          ? <select id="lp-base" value={base} onChange={(e) => setBase(e.target.value)} style={!base ? {borderColor: 'var(--red)', borderWidth: 2} : undefined}>
            {!settings.baseRevisionNo && <option value="">未指定</option>}
            {revisions.map((r) => <option key={r.revisionNo} value={r.revisionNo}>第{r.revisionNo}稿 {r.label}</option>)}</select>
          : <span className="lp-fixed">{revisions.find((r) => r.revisionNo === settings.baseRevisionNo)?.label ?? '未指定'}</span>}</label>
      <label className="lp-field"><span>1日の撮影分（分）</span>
        {edit
          ? <input id="lp-daymin" className="lp-narrow" type="text" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="例 5" style={!read.ok || (settings.dayMinutes == null && minutes === '') ? {borderColor: 'var(--red)', borderWidth: 2} : undefined} />
          : <span className="lp-fixed">{settings.dayMinutes == null ? '未入力' : `${settings.dayMinutes}分`}</span>}</label>
      {edit && <button type="button" className="lp-btn ghost" disabled={busy || !read.ok || (!baseChanged && !minutesChanged)} onClick={() => onSave({baseRevisionNo: baseChanged ? Number(base) : undefined, dayMinutes: minutesChanged ? read.value : undefined})}>前提を保存する</button>}
      {!read.ok && <span className="lp-red" role="alert">{read.message}</span>}
      {outlook?.estimate?.ok === false && settings.dayMinutes == null && <span className="lp-sub">1日の撮影分を入れると、撮影日数で動く行を数えます</span>}
    </div>
  );
}

function Missing({outlook, canEdit}) {
  const groups = groupUnknown(outlook.unknownList);
  if (!groups.length) return null;
  const focus = (id) => document.getElementById(id)?.focus();
  return (
    <section className="lp-note" aria-label="数えられなかった行">
      <h3>前提が足りない {outlook.totals.unknownRows}行（予算額 {yenText(outlook.totals.unknownBudgetYen)} 円）は、総額の差に入れていません</h3>
      {groups.map((g) => (
        <div key={g.reason} style={{margin: '6px 0'}}>
          <b>{g.reason}</b>
          <div className="lp-sub">{g.rows.map((r) => `${r.categoryCode}-${r.lineNo} ${r.name}`).join('・')}</div>
          {canEdit && g.reason.includes('基準稿が指定されていません') && <button type="button" className="lp-btn ghost small" onClick={() => focus('lp-base')}>基準稿を選ぶ</button>}
          {canEdit && g.reason.includes('1日の撮影分') && <button type="button" className="lp-btn ghost small" onClick={() => focus('lp-daymin')}>1日の撮影分を入れる</button>}
        </div>))}
    </section>
  );
}

function TopRows({outlook}) {
  const rows = outlook.topRows.slice(0, 5);
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.deltaYen)));
  return (
    <section className="lp-section" aria-labelledby="lp-top-h"><h3 id="lp-top-h">差額の大きい行</h3>
      {rows.length === 0 ? <p className="lp-sub">増える行はありません。</p> : (
        <div className="lp-wrap"><table className="lp-grid">
          <thead><tr><th className="lp-sticky lp-wrapcell" scope="col">行</th><th scope="col" className="lp-num">差額</th><th scope="col">量</th><th scope="col" className="lp-barcol"><span className="lp-vh">大きさ</span></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.categoryCode}${r.lineNo}`}>
              <td className="lp-sticky lp-wrapcell"><span className="lp-faint">{r.categoryCode}</span> {r.name}</td>
              <td className="lp-num"><b>{signedYenText(r.deltaYen)}</b></td>
              <td className="lp-nw">{r.driverLabel} <span className="lp-faint">{r.baseQty ?? '—'}→{r.nowQty ?? '—'}</span></td>
              <td className="lp-barcol"><div className="lp-bar-cell" style={{width: `${percentOf(Math.abs(r.deltaYen), max)}%`}} role="img" aria-label="増える額の大きさ" /></td>
            </tr>))}</tbody>
        </table></div>)}
    </section>
  );
}

function Drivers({drivers, effects, baseLabel}) {
  return (
    <section className="lp-section" aria-labelledby="lp-drv-h"><h3 id="lp-drv-h">台本から数えた量</h3>
      <div className="lp-wrap"><table className="lp-grid">
        <thead><tr><th className="lp-sticky" scope="col">量</th><th scope="col" className="lp-num">{baseLabel ?? <span className="lp-red">基準稿 未指定</span>}</th><th scope="col" className="lp-num">今の稿</th><th scope="col" className="lp-num">増減</th><th scope="col">効いた場面</th></tr></thead>
        <tbody>{drivers.map((d) => {
          const cell = (value, reason) => (value == null ? <span className="lp-faint" title={reason ?? undefined}>—</span> : <>{value}<span className="lp-faint"> {d.unit}</span></>);
          return (
            <tr key={d.key}>
              <td className="lp-sticky">{d.label}{d.partial && <div className="lp-faint" style={{fontSize: 12, whiteSpace: 'normal'}}>{d.partial}</div>}</td>
              <td className="lp-num">{cell(d.baseQty, d.baseReason)}</td>
              <td className="lp-num">{cell(d.nowQty, d.nowReason)}{d.nowQty == null && d.nowReason && <div className="lp-red" style={{fontSize: 12, whiteSpace: 'normal', textAlign: 'right'}}>{d.nowReason}</div>}</td>
              <td className="lp-num">{d.deltaQty == null ? <span className="lp-faint">—</span> : <b>{signedQty(d.deltaQty)}</b>}</td>
              <td style={{fontSize: 12}}>{effectText(effects?.[d.key]) ?? <span className="lp-faint">—</span>}</td>
            </tr>);
        })}</tbody>
      </table></div>
    </section>
  );
}

function Categories({outlook}) {
  const [open, setOpen] = useState({});
  const shown = outlook.categories.filter((c) => c.budgetYen !== 0 || c.markedRows > 0);
  return (
    <section className="lp-block lp-section" aria-labelledby="lp-cat-h"><h3 id="lp-cat-h">区分</h3>
      <div className="lp-wrap"><table className="lp-grid">
        <thead><tr><th className="lp-sticky" scope="col">区分</th><th scope="col" className="lp-num">予算額</th><th scope="col" className="lp-num">差額</th><th scope="col">前提</th></tr></thead>
        <tbody>{shown.map((c) => {
          const isOpen = !!open[c.code];
          const rows = rowsOfCategory(outlook.rows, c.code);
          return (
            <React.Fragment key={c.code}>
              <tr>
                <td className="lp-sticky"><button type="button" className="lp-link" aria-expanded={isOpen} onClick={() => setOpen((o) => ({...o, [c.code]: !o[c.code]}))}>{isOpen ? '▾' : '▸'} {c.code} {c.name}</button></td>
                <td className="lp-num">{yenText(c.budgetYen)}</td>
                <td className="lp-num">{c.deltaYen ? <b>{signedYenText(c.deltaYen)}</b> : <span className="lp-faint">±0</span>}</td>
                <td>{c.unknownRows > 0 && <span className="lp-tag alert">足りない {c.unknownRows}</span>}{c.markedRows === 0 && <span className="lp-faint">印なし</span>}</td>
              </tr>
              {isOpen && (
                <tr><td colSpan={4} className="lp-nest"><table className="lp-grid">
                  <thead><tr><th scope="col">行</th><th scope="col" className="lp-num">予算額</th><th scope="col">量・比べ方</th><th scope="col" className="lp-num">基準→今</th><th scope="col" className="lp-num">見込額</th><th scope="col" className="lp-num">差額</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.lineNo}>
                      <td>{r.name}</td><td className="lp-num">{yenText(r.amountYen)}</td>
                      <td className="lp-nw">{r.driver ? <>{r.driverLabel}<span className="lp-faint">・{BASIS_LABEL[r.basis] ?? '—'}</span></> : <span className="lp-faint">固定</span>}</td>
                      <td className="lp-num">{r.driver && r.status === 'computed' ? `${r.baseQty ?? '—'}→${r.nowQty}` : ''}</td>
                      {r.status === 'unknown'
                        ? <td colSpan={2}><span className="lp-tag alert">前提が足りない</span> <span className="lp-red">{r.reason}</span></td>
                        : <><td className="lp-num">{yenText(r.projectedYen)}</td><td className="lp-num">{r.deltaYen ? <b>{signedYenText(r.deltaYen)}</b> : <span className="lp-faint">±0</span>}</td></>}
                    </tr>))}</tbody>
                </table></td></tr>)}
            </React.Fragment>);
        })}</tbody>
        <tfoot><tr><th className="lp-sticky" scope="row">計</th><td className="lp-num">{yenText(outlook.totals.budgetDirectYen)}</td><td className="lp-num">{outlook.signal === 'unknown' ? '—' : signedYenText(outlook.totals.deltaYen)}</td><td>{outlook.incomplete && <span className="lp-tag alert">足りない {outlook.totals.unknownRows}</span>}</td></tr></tfoot>
      </table></div>
      <p className="lp-legend lp-sub">予算額は直接費の合計（管理費・予備費を除く）です。</p>
    </section>
  );
}

export function OutlookPanel({workId, request, setup, revisions, revNo, onVersion, onSetupChanged, onAdvise}) {
  const [state, setState] = useState({loading: true});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [marking, setMarking] = useState(false);
  const [retry, setRetry] = useState(0);
  const versionNo = setup.budgetVersion.versionNo;

  useEffect(() => {
    let alive = true;
    setState({loading: true});
    request(`/production/works/${workId}/budget-outlook?budgetVersionNo=${versionNo}&revisionNo=${revNo}`)
      .then((body) => { if (alive) setState({body}); }).catch((error) => { if (alive) setState({error}); });
    return () => { alive = false; };
  }, [workId, versionNo, revNo, setup, retry, request]);

  async function saveSettings(patch) {
    setBusy(true); setNotice(null);
    try {
      const body = {budgetVersionNo: versionNo};
      if (patch.baseRevisionNo !== undefined) body.baseRevisionNo = patch.baseRevisionNo;
      if (patch.dayMinutes !== undefined) body.dayMinutes = patch.dayMinutes;
      await request(`/production/works/${workId}/outlook-settings`, {method: 'POST', body: JSON.stringify(body)});
      setNotice({tone: 'ok', message: '前提を保存しました。見通しを計算し直しました'});
      onSetupChanged();
    } catch (error) { setNotice({tone: 'error', error}); } finally { setBusy(false); }
  }

  const outlook = state.body?.outlook;
  const noMarks = state.body?.markCount === 0;

  return (
    <div>
      <div className="lp-fields" role="group" aria-label="予算書の版">
        <label className="lp-field"><span>予算書の版</span>
          <select value={versionNo} onChange={(e) => onVersion(Number(e.target.value))}>
            {setup.versions.map((v) => <option key={v.id} value={v.versionNo}>第{v.versionNo}版{v.title ? ` ${v.title}` : ''}</option>)}
          </select></label>
      </div>
      <Premises setup={setup} revisions={revisions} outlook={state.body} busy={busy} onSave={saveSettings} />
      {notice && <Notice {...notice} onDismiss={() => setNotice(null)} />}
      {state.error && <Notice error={state.error} onRetry={() => setRetry((n) => n + 1)} />}
      {!state.body && !state.error && <p className="lp-sub" aria-busy="true">計算しています…</p>}
      {outlook && (
        <>
          <div className="lp-block"><Signal outlook={outlook} />{outlook.partial && <PartialNote outlook={outlook} />}</div>
          {noMarks && (
            <div className="lp-empty">予算書の行に、まだ印がありません。印を付けた行だけが、稿の変わりで動きます。
              {setup.canEdit ? <> <button type="button" className="lp-btn" onClick={() => setMarking(true)}>印を付ける</button></> : <span className="lp-sub"> 印を付けられるのは、稿を登録できる人です。</span>}</div>)}
          <Missing outlook={outlook} canEdit={setup.canEdit} />
          <div className="lp-block"><TopRows outlook={outlook} /></div>
          <div className="lp-block"><Drivers drivers={state.body.drivers} effects={state.body.effects} baseLabel={state.body.baseRevision?.label} /></div>
          <Categories outlook={outlook} />
          <div className="lp-fields lp-block">
            {setup.canEdit && !marking && <button type="button" className="lp-btn ghost" onClick={() => setMarking(true)}>予算書の行に印を付ける</button>}
            <button type="button" className="lp-btn" onClick={onAdvise}>進言を書く</button>
          </div>
        </>)}
      {marking && setup.canEdit && <OutlookMarks workId={workId} request={request} setup={setup} outlook={outlook} onSaved={onSetupChanged} onClose={() => setMarking(false)} />}
    </div>
  );
}

export default OutlookPanel;
