// 年度の売上推移（流通区分別・取引先別）。年度の各月を列に、流通区分ごとの行と、取引先ごとの上位12件＋その他の行を並べ、
// 年度計と構成比を出す。金額は税別。数字は年間売上の受け口（/api/reports/annual-sales の family・partner の軸）から作る。
import React, {useEffect, useMemo, useState} from 'react';
import {useShell} from '../shell/context.mjs';
import {useConditions, ConditionBar} from '../ui/ConditionBar.jsx';
import {describeConditions} from '../ui/condition-model.mjs';
import {ReportOutputBar} from '../ui/ReportOutputBar.jsx';
import {Notice} from '../ui/Notice.jsx';
import {yen, rate, dateTimeJst} from '../ui/format.mjs';
import {DISTRIBUTION_FAMILIES} from './annual-sales-model.mjs';
import {familyRows, topPartnerRows, breakdownCheck, TOP_PARTNERS} from './annual-breakdown-model.mjs';
import './reports.css';

const CONDITIONS = ['fiscalYear', 'period'];
const TITLE = '年度の売上推移（流通区分別・取引先別）';
const monthHead = (ym) => `${ym.slice(2, 4)}/${ym.slice(5, 7)}`;

function BreakdownTable({caption, months, rows, total}) {
  return (
    <div className="table-wrap sheet">
      <table className="rp-breakdown">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">区分</th>{months.map((m) => <th key={m} scope="col">{monthHead(m)}</th>)}<th scope="col">年度計</th><th scope="col">構成比</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={row.others ? 'rp-others' : undefined}>
              <th scope="row">{row.label}{row.sub && <small>{row.sub}</small>}</th>
              {row.values.map((value, index) => <td key={months[index]}>{yen(value)}</td>)}
              <td><strong>{yen(row.total)}</strong></td>
              <td>{row.share === null ? '—' : rate(row.share)}</td>
            </tr>
          ))}
          <tr className="sheet-total"><th scope="row">合計</th>{total.values.map((value, index) => <td key={months[index]}>{yen(value)}</td>)}<td><strong>{yen(total.total)}</strong></td><td>{total.total ? rate(1) : '—'}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

export function AnnualBreakdown({fiscal}) {
  const shell = useShell();
  const values = useConditions(CONDITIONS, {fiscalStartMonth: fiscal?.fiscalStartMonth});
  const [state, setState] = useState({});
  const query = useMemo(() => (values.from && values.to ? new URLSearchParams({from: values.from, to: values.to, tax: 'ex'}).toString() : ''), [values.from, values.to]);

  useEffect(() => {
    if (!query || !values.valid) { setState({}); return undefined; }
    let live = true;
    setState((previous) => ({...previous, loading: true, error: null}));
    Promise.all([shell.request(`/reports/annual-sales?${query}&axis=family`), shell.request(`/reports/annual-sales?${query}&axis=partner`), shell.request('/partners')])
      .then(([family, partner, partners]) => live && setState({family, partner, partners: new Map((partners.rows || partners.items || []).map((p) => [p.id, p.code]))}))
      .catch((error) => live && setState({error}));
    return () => { live = false; };
  }, [query, values.valid, shell]);

  const {family, partner} = state;
  const familyList = family ? familyRows(family, DISTRIBUTION_FAMILIES) : [];
  const partnerList = partner ? topPartnerRows(partner, {partners: state.partners}) : [];
  const check = partner ? breakdownCheck(partnerList, partner) : null;

  function sheets() {
    const conditions = [...describeConditions(values, CONDITIONS), ['金額', '税別']];
    const columns = [{key: 'label', label: '区分', type: 'text'}, {key: 'sub', label: '取引先コード・件数', type: 'text'},
      ...family.months.map((m, index) => ({key: `m${index}`, label: monthHead(m), type: 'yen'})), {key: 'total', label: '年度計', type: 'yen'}, {key: 'share', label: '構成比', type: 'text'}];
    const toRow = (row) => ({label: row.label, sub: row.sub || '', ...Object.fromEntries(row.values.map((v, index) => [`m${index}`, v])), total: row.total, share: row.share === null ? '—' : rate(row.share)});
    const dataAsOf = family.dataAsOf?.latestImportAt;
    return [
      {name: '流通区分別', title: `${TITLE} 流通区分別`, conditions, dataAsOf, columns, freezeCols: 1, rows: familyList.map(toRow)},
      {name: '取引先別', title: `${TITLE} 取引先別（上位${TOP_PARTNERS}件＋その他）`, conditions, dataAsOf, columns, freezeCols: 1, rows: partnerList.map(toRow)},
    ];
  }

  return (
    <section className="card rp-report" aria-label={TITLE}>
      <header className="rp-head">
        <h2>{TITLE}</h2>
        {family && partner && <ReportOutputBar sheets={sheets} name="年度の売上推移" period={values.from && values.to ? `${values.from}〜${values.to}` : ''} title={TITLE} subtitle={values.periodLabel} />}
      </header>
      <ConditionBar conditions={CONDITIONS} values={values} fiscalConfirmed={fiscal?.confirmed} />
      {state.error && <Notice error={state.error} />}
      {state.loading && !family && <p className="rp-muted" aria-busy="true">集計中…</p>}
      {family && partner && (
        <>
          <BreakdownTable caption="流通区分別（税別）" months={family.months} rows={familyList} total={family.totals} />
          <BreakdownTable caption={`取引先別（上位${TOP_PARTNERS}件＋その他・税別）`} months={partner.months} rows={partnerList} total={partner.totals} />
          {check.diff !== 0 && <Notice tone="warn" message={`取引先別の行の和と合計が ${yen(check.diff)} 合いません`} />}
          <p className="rp-muted">{family.basisNote} {family.scope}</p>
          <p className="rp-muted">データ時点: 最終取込 {family.dataAsOf?.latestImportAt ? dateTimeJst(family.dataAsOf.latestImportAt) : 'なし'}（JST）</p>
        </>
      )}
    </section>
  );
}

export default AnnualBreakdown;
