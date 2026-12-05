// 帳票センターの「放送の売上とウィンドウ（作品×放送局）」。年度を選び、作品×放送局×契約の1行に、放送ウィンドウ・契約期間・許諾回数・
// 放送実績・契約額・月別の売上・状態を並べる。放送枠に紐付いていない放送の売上は、作品×局の「枠なし」の行に出す。表と Excel は同じ行（broadcast-ledger-model.mjs）から作る。受け口は GET /api/broadcast/ledger。
import React, {useEffect, useMemo, useState} from 'react';
import {useShell} from '../shell/context.mjs';
import {useConditions, ConditionBar} from '../ui/ConditionBar.jsx';
import {DataGrid} from '../ui/DataGrid.jsx';
import {ReportOutputBar} from '../ui/ReportOutputBar.jsx';
import {Notice} from '../ui/Notice.jsx';
import {yen, int} from '../ui/format.mjs';
import {ledgerColumns, ledgerSheet, ledgerTableRows, LEDGER_STATUSES} from './broadcast-ledger-model.mjs';
import '../reports/reports.css';

const CONDITIONS = ['fiscalYear'];
const TITLE = '放送の売上とウィンドウ（作品×放送局）';

export function BroadcastLedgerReport({fiscal}) {
  const shell = useShell();
  const values = useConditions(CONDITIONS, {fiscalStartMonth: fiscal?.fiscalStartMonth});
  const [state, setState] = useState({loading: true});
  useEffect(() => {
    if (!values.valid || !values.from) return undefined;
    let live = true;
    setState((previous) => ({...previous, loading: true, error: null}));
    shell.request(`/broadcast/ledger?from=${values.from}&to=${values.to}`).then((body) => live && setState({body})).catch((error) => live && setState({error}));
    return () => { live = false; };
  }, [values.from, values.to, values.valid, shell]);
  const body = state.body;
  const columns = useMemo(() => (body ? ledgerColumns(body.months) : []), [body]);
  const rows = useMemo(() => (body ? ledgerTableRows(body) : []), [body]);
  const notes = body ? [
    `状態は契約期間と ${body.asOf} の比べ。売上は放送枠に紐付けた売上明細（税抜・計上月）。`,
    `放送枠に紐付いていない放送の売上は、作品×局の「枠なし」の行に出す（契約・回数は未確認）: ${body.counts.no_slot}件`,
    `契約額の合計に入れていない契約（未確認）: ${body.totals.contract_amount_unknown}件`,
  ] : [];
  return (
    <section className="card rp-report" aria-label={TITLE}>
      <header className="rp-head">
        <div><h2>{TITLE}</h2></div>
        {body && <ReportOutputBar name={TITLE} period={`${values.from}〜${values.to}`} title={TITLE} subtitle={values.periodLabel}
          sheets={() => [ledgerSheet(body, {title: TITLE, conditions: [['年度', values.periodLabel], ['状態の基準日', body.asOf]], dataAsOf: body.dataAsOf?.latestImportAt, notes})]} />}
      </header>
      <ConditionBar conditions={CONDITIONS} values={values} fiscalConfirmed={fiscal?.confirmed} />
      {state.error && <Notice error={state.error} />}
      {body && (
        <>
          <div className="rp-tiles">
            <div><span>契約</span><strong>{int(body.rows.length)}</strong></div>
            {Object.entries(LEDGER_STATUSES).map(([key, label]) => <div key={key}><span>{label}</span><strong>{int(body.counts[key])}</strong></div>)}
            <div><span>枠なし</span><strong>{int(body.counts.no_slot)}</strong></div>
            <div><span>年度の売上</span><strong>{yen(body.totals.year_total)}</strong></div>
            <div><span>契約額</span><strong>{yen(body.totals.contract_amount)}</strong></div>
          </div>
          <div className="rp-meta">{notes.map((n) => <span key={n}>{n}</span>)}</div>
          <DataGrid columns={columns} rows={rows} rowKey="key" persistKey="broadcast-ledger" showTotals={false} ariaLabel={TITLE}
            emptyText="この年度に重なる放送の契約・放送枠・売上はありません" />
        </>
      )}
      {state.loading && !body && <p className="rp-muted" aria-busy="true">集計中…</p>}
    </section>
  );
}
