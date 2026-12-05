// 売上管理表（販売方式別と、部門×取引先×サービス×販売方式の月別）。旧の売上管理表の形: 上に販売方式ごとの合計と全体の比、
// 下に部門・各社・サービス名・販売方式の行と部門の比・実績合計。金額は税別。数字は年間売上の受け口（axis=method・management）から作る。
import React, {useEffect, useMemo, useState} from 'react';
import {useShell} from '../shell/context.mjs';
import {useConditions, ConditionBar} from '../ui/ConditionBar.jsx';
import {describeConditions} from '../ui/condition-model.mjs';
import {ReportOutputBar} from '../ui/ReportOutputBar.jsx';
import {Notice} from '../ui/Notice.jsx';
import {yen, rate, dateTimeJst} from '../ui/format.mjs';
import {managementCheck, managementDetail, managementSummary} from './sales-management-model.mjs';
import './reports.css';

const CONDITIONS = ['fiscalYear', 'period'];
const TITLE = '売上管理表（販売方式・部門×取引先×サービス）';
const monthHead = (ym) => `${Number(ym.slice(5, 7))}月`;

export function SalesManagement({fiscal}) {
  const shell = useShell();
  const values = useConditions(CONDITIONS, {fiscalStartMonth: fiscal?.fiscalStartMonth});
  const [state, setState] = useState({});
  const query = useMemo(() => (values.from && values.to ? new URLSearchParams({from: values.from, to: values.to, tax: 'ex'}).toString() : ''), [values.from, values.to]);

  useEffect(() => {
    if (!query || !values.valid) { setState({}); return undefined; }
    let live = true;
    setState((previous) => ({...previous, loading: true, error: null}));
    Promise.all([shell.request(`/reports/annual-sales?${query}&axis=method`), shell.request(`/reports/annual-sales?${query}&axis=management`)])
      .then(([method, management]) => live && setState({method, management}))
      .catch((error) => live && setState({error}));
    return () => { live = false; };
  }, [query, values.valid, shell]);

  const summary = state.method ? managementSummary(state.method) : null;
  const detail = state.management ? managementDetail(state.management) : null;
  const check = summary && detail ? managementCheck(summary, detail) : null;
  const months = summary?.months || [];

  function sheets() {
    const conditions = [...describeConditions(values, CONDITIONS), ['金額', '税別']];
    const monthCols = months.map((m, index) => ({key: `m${index}`, label: monthHead(m), type: 'yen'}));
    const columns = [{key: 'department', label: '部門', type: 'text'}, {key: 'partner', label: '各社', type: 'text'}, {key: 'service', label: 'サービス名', type: 'text'},
      {key: 'method', label: '販売方式', type: 'text'}, ...monthCols, {key: 'share', label: '全体/% ・部門/%', type: 'text'}, {key: 'total', label: '実績合計', type: 'yen'}];
    const monthValues = (list) => Object.fromEntries(list.map((v, index) => [`m${index}`, v]));
    const top = [...summary.rows.map((row) => ({department: '', partner: '', service: '', method: row.label, ...monthValues(row.values), share: row.share === null ? '' : rate(row.share), total: row.total})),
      {department: '', partner: '', service: '', method: '合計', ...monthValues(summary.total.values), share: '', total: summary.total.total}];
    const blank = {department: '', partner: '', service: '', method: '', share: ''};
    const head = {department: '部門', partner: '各社', service: 'サービス名', method: '販売方式', share: '部門/%'};
    const bottom = detail.rows.map((row) => ({department: row.department, partner: row.partner, service: row.service, method: row.method, ...monthValues(row.values),
      share: row.departmentShare === null ? '' : rate(row.departmentShare), total: row.total}));
    return [{name: '売上管理表', title: TITLE, conditions, dataAsOf: state.method.dataAsOf?.latestImportAt, columns, freezeCols: 4, paperSize: 'A3',
      rows: [...top, blank, head, ...bottom]}];
  }

  return (
    <section className="card rp-report" aria-label={TITLE}>
      <header className="rp-head">
        <h2>{TITLE}</h2>
        {summary && detail && <ReportOutputBar sheets={sheets} name="売上管理表" period={values.from && values.to ? `${values.from}〜${values.to}` : ''} title={TITLE} subtitle={values.periodLabel} />}
      </header>
      <ConditionBar conditions={CONDITIONS} values={values} fiscalConfirmed={fiscal?.confirmed} />
      {state.error && <Notice error={state.error} />}
      {state.loading && !summary && <p className="rp-muted" aria-busy="true">集計中…</p>}
      {summary && detail && (
        <>
          <div className="table-wrap sheet">
            <table className="rp-breakdown" aria-label="販売方式別">
              <caption>販売方式別（税別）</caption>
              <thead><tr><th scope="col">販売方式</th>{months.map((m) => <th key={m} scope="col">{monthHead(m)}</th>)}<th scope="col">全体/%</th><th scope="col">実績合計</th></tr></thead>
              <tbody>
                {summary.rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    {row.values.map((value, index) => <td key={months[index]}>{value ? yen(value) : ''}</td>)}
                    <td>{row.share === null ? '' : rate(row.share)}</td>
                    <td><strong>{yen(row.total)}</strong></td>
                  </tr>
                ))}
                <tr className="sheet-total"><th scope="row">合計</th>{summary.total.values.map((value, index) => <td key={months[index]}>{yen(value)}</td>)}<td /><td><strong>{yen(summary.total.total)}</strong></td></tr>
              </tbody>
            </table>
          </div>
          <div className="table-wrap sheet">
            <table className="rp-breakdown" aria-label="部門×取引先×サービス×販売方式">
              <caption>部門×各社×サービス名×販売方式（税別）</caption>
              <thead><tr><th scope="col">部門</th><th scope="col">各社</th><th scope="col">サービス名</th><th scope="col">販売方式</th>
                {months.map((m) => <th key={m} scope="col">{monthHead(m)}</th>)}<th scope="col">部門/%</th><th scope="col">実績合計</th></tr></thead>
              <tbody>
                {detail.rows.map((row) => (
                  <tr key={row.key} className={row.firstOfDept ? 'rp-dept-first' : undefined}>
                    <th scope="row">{row.department}</th><td>{row.partner}</td><td>{row.service}</td><td>{row.method}</td>
                    {row.values.map((value, index) => <td key={months[index]}>{value ? yen(value) : ''}</td>)}
                    <td>{row.departmentShare === null ? '' : rate(row.departmentShare)}</td>
                    <td><strong>{yen(row.total)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {check.diff !== 0 && <Notice tone="warn" message={`販売方式別の合計と、部門の行と調整金額の和が ${yen(check.diff)} 合いません`} />}
          <p className="rp-muted">{state.method.basisNote} {state.method.scope} サービス名は売上明細の流通の分類で選んだサービスです（未分類は —）。</p>
          <p className="rp-muted">データ時点: 最終取込 {state.method.dataAsOf?.latestImportAt ? dateTimeJst(state.method.dataAsOf.latestImportAt) : 'なし'}（JST）</p>
        </>
      )}
    </section>
  );
}

export default SalesManagement;
