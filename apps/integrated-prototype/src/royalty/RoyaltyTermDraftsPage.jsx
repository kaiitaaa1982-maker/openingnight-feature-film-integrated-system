// ロイヤリティの条件版の下書き（精算 › ロイヤリティ › 条件の下書き。ページ ID `ロイヤリティ条件の下書き`、`?p=royalty-term-drafts`。段 B2）。
// 一覧（判定待ちが既定）と1件の画面（`&draft=<id>`）。会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B2 の作り」と、
// モック plans/_mocks/2026-11-23-deal-terms-language/b2-approval-layout.html の案A（表だけ）に、条項・頁から原本を開く導線を足した形。
// 画面は受け口を呼ぶだけ: 一覧と1件は GET /api/royalty/term-drafts…、予行は POST …/:draftId/preview（何も書かない）、承認・差し戻しは POST …/approve・return。
// 額は画面で計算しない。論理は royalty-term-draft-view-model.mjs（試験 test/royalty-term-draft-view-model.test.mjs）。
// 見た目の決まり: core の docs/design/integrated-system-visual.md（色7つ・赤は要確認と止まっている印だけ・角丸0・影なし・説明の文を書かない・行を並べる画面は表 §7）
import React, {useCallback, useEffect, useId, useMemo, useRef, useState} from 'react';
import {useShell} from '../shell/context.mjs';
import {DataGrid} from '../ui/DataGrid.jsx';
import {Notice} from '../ui/Notice.jsx';
import {describeError} from '../ui/api-client.mjs';
import {int, dateTimeJst} from '../ui/format.mjs';
import SourceViewer from '../source-documents/SourceViewer.jsx';
import {
  DRAFT_STATE_FILTERS, DRAFT_STATE_LABELS, READ_LABELS, approveBody, conditionRows, decisionView, emptyCell, errorDetails, filledText, listRows, needCounts,
  placeErrors, previewRows, remaining, signedText, sourceItem, unsupportedRows, valuesComplete,
} from './royalty-term-draft-view-model.mjs';
import './royalty-term-drafts.css';

const LIST_COLUMNS = [
  {key: 'agreement', label: '契約', type: 'text', sticky: true},
  {key: 'holder', label: '権利者', type: 'text'},
  {key: 'effectiveFrom', label: '効く月', type: 'text'},
  {key: 'needs', label: '要確認', type: 'int', total: 'none'},
  {key: 'state', label: '状態', type: 'text'},
  {key: 'createdAt', label: '足した日', type: 'datetime'},
];
const draftIdOf = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number(raw) > 0 ? Number(raw) : null);

export function RoyaltyTermDraftsPage({onNavigate}) {
  const shell = useShell();
  const draftId = draftIdOf(shell.getParam('draft', ''));
  const open = (id) => shell.setParam('draft', id == null ? null : String(id));
  return draftId
    ? <DraftDetail key={draftId} draftId={draftId} onList={() => open(null)} />
    : <DraftList onOpen={open} onNavigate={onNavigate || shell.navigate} />;
}
export default RoyaltyTermDraftsPage;

// ---------- 一覧 ----------

function DraftList({onOpen, onNavigate}) {
  const shell = useShell();
  const request = shell.request;
  const raw = shell.getParam('state', 'pending');
  const state = DRAFT_STATE_FILTERS.includes(raw) ? raw : 'pending';
  const [result, setResult] = useState({body: null, error: null});
  const load = useCallback(() => {
    let live = true;
    setResult((r) => ({...r, error: null}));
    request(`/royalty/term-drafts?state=${state}`).then((body) => live && setResult({body, error: null})).catch((error) => live && setResult({body: null, error}));
    return () => { live = false; };
  }, [request, state]);
  useEffect(() => load(), [load]);
  const rows = useMemo(() => listRows(result.body?.drafts ?? []), [result.body]);
  return (
    <section className="rtd" data-page="royalty-term-drafts">
      <div className="rtd-filter" role="group" aria-label="状態">
        {DRAFT_STATE_FILTERS.map((id) => (
          <button key={id} type="button" aria-pressed={id === state} onClick={() => shell.setParam('state', id === 'pending' ? null : id)}>{DRAFT_STATE_LABELS[id]}</button>
        ))}
        {result.body && <span className="rtd-count" role="status">{int(result.body.count)}件{result.body.more ? '（先頭のみ）' : ''}</span>}
      </div>
      {result.error && <Notice error={result.error} onRetry={load} retryLabel="読み直す" />}
      {!result.body && !result.error && <p aria-busy="true">読込中…</p>}
      {result.body && rows.length > 0 && (
        <DataGrid ariaLabel="条件の下書き" columns={LIST_COLUMNS} rows={rows} rowKey={(row) => row.id} showTotals={false} blankZero={false} onRowClick={(row) => onOpen(row.id)}
          persistKey="royalty-term-drafts" initialSort={{key: 'createdAt', dir: 'desc'}} />
      )}
      {result.body && rows.length === 0 && (
        <div className="rtd-empty" role="status">
          <p className="rtd-empty-state"><b>{DRAFT_STATE_LABELS[state]}</b> 0件</p>
          <p className="rtd-sub">AI が契約書を2回読んで足した下書きが、ここに並ぶ</p>
          <div className="rtd-empty-actions">
            {DRAFT_STATE_FILTERS.filter((id) => id !== state).map((id) => (
              <button key={id} type="button" className="rtd-btn" onClick={() => shell.setParam('state', id === 'pending' ? null : id)}>{DRAFT_STATE_LABELS[id]}を見る</button>
            ))}
            <button type="button" className="rtd-btn" onClick={() => onNavigate?.('ロイヤリティ契約')}>契約・サイクルへ</button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- 1件 ----------

function CellInput({row, cell, onChange, errors, disabled}) {
  const id = useId();
  const spec = row.input;
  const set = (patch) => onChange({...cell, ...patch});
  const described = `${id}-why`;
  const common = {'aria-label': row.name, 'aria-describedby': described, 'aria-invalid': errors.length ? true : undefined, disabled: disabled || cell.none};
  let control;
  if (spec.type === 'month') control = <input type="month" className="rtd-in" value={cell.text} onChange={(e) => set({text: e.target.value})} {...common} />;
  else if (spec.type === 'select') {
    control = (
      <select className="rtd-in" value={cell.none ? '' : cell.text} onChange={(e) => set({text: e.target.value})} {...common}>
        <option value="">—</option>
        {spec.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    );
  } else if (spec.type === 'channels') {
    control = (
      <fieldset className="rtd-in rtd-checks" aria-describedby={described} disabled={disabled || cell.none}>
        <legend className="rtd-sr">{row.name}</legend>
        {spec.options.map((option) => (
          <label key={option.value}><input type="checkbox" checked={cell.list.includes(option.value)}
            onChange={() => set({list: cell.list.includes(option.value) ? cell.list.filter((v) => v !== option.value) : [...cell.list, option.value]})} />{option.label}</label>
        ))}
      </fieldset>
    );
  } else if (spec.multiline) control = <textarea className="rtd-in" rows={2} value={cell.text} onChange={(e) => set({text: e.target.value})} {...common} />;
  else control = <input type="text" className="rtd-in" value={cell.text} onChange={(e) => set({text: e.target.value})} {...common} />;
  const noneLabel = spec.type === 'select' ? 'なし' : spec.noneLabel;
  return (
    <div className="rtd-cell">
      {control}
      {spec.nullable && (
        <label className="rtd-none"><input type="checkbox" checked={cell.none} disabled={disabled} onChange={(e) => set({none: e.target.checked})} />{noneLabel}</label>
      )}
      <div id={described} className="rtd-why">
        {row.note && <span>{row.note}</span>}
        {errors.map((message) => <span key={message} role="alert">{message}</span>)}
      </div>
    </div>
  );
}

function ClauseLinks({clauses, canOpen, onOpen}) {
  if (!clauses.length) return null;
  return clauses.map((c) => {
    const text = `${c.clause}・${c.page}頁`;
    return canOpen
      ? <button key={`${c.clause}|${c.page}`} type="button" className="rtd-clause" aria-label={`${text}を原本で開く`} onClick={() => onOpen(c.page)}>{text}</button>
      : <span key={`${c.clause}|${c.page}`} className="rtd-clause-text">{text}</span>;
  });
}

function DraftDetail({draftId, onList}) {
  const shell = useShell();
  const request = shell.request;
  // 原本の見る画面は URL に載せない。入れかけの値がある間は履歴の戻りを未保存の確認が止めるので、URL で開閉すると閉じられなくなる
  const [viewerId, setViewerId] = useState(null);
  const [result, setResult] = useState({body: null, error: null});
  const [cells, setCells] = useState({});
  const [reason, setReason] = useState('');
  const [handled, setHandled] = useState(false);
  const [returning, setReturning] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState({message: '', errors: [], mustReturn: false});
  const [done, setDone] = useState('');
  const [preview, setPreview] = useState({body: null, errors: [], loading: false});
  const [openPage, setOpenPage] = useState(null);
  const unsavedId = useId();

  const load = useCallback(() => {
    let live = true;
    request(`/royalty/term-drafts/${draftId}`).then((body) => live && setResult({body, error: null})).catch((error) => live && setResult({body: null, error}));
    return () => { live = false; };
  }, [request, draftId]);
  useEffect(() => load(), [load]);

  const body = result.body;
  const draft = body?.draft ?? null;
  const pendingState = draft?.state === 'pending';
  const pending = useMemo(() => draft?.pending ?? [], [draft]);
  const rows = useMemo(() => (draft ? conditionRows(draft) : []), [draft]);
  const unsupported = useMemo(() => unsupportedRows(draft), [draft]);
  const counts = needCounts(draft);
  const reasonRequired = Boolean(body?.order?.reasonRequired);
  const previewErrorCount = Object.values(placeErrors(preview.errors).fields).reduce((sum, list) => sum + list.length, 0);
  const sendBody = approveBody({pending, cells, reason, unsupportedHandled: handled});
  const complete = valuesComplete({pending, cells});
  // いまの値の予行が返るまでと、予行が失敗したときは承認させない（前の値の表を根拠に押させない）
  const previewStatus = !complete || (preview.body && !preview.loading) ? 'ready' : preview.loading || !preview.message ? 'loading' : 'failed';
  const left = remaining({pending, cells, unsupportedCount: unsupported.length, unsupportedHandled: handled, reasonRequired, reason, errorCount: previewErrorCount, preview: previewStatus});
  const valuesKey = JSON.stringify(sendBody.values);
  const typed = pendingState && (Object.keys(sendBody.values).length > 0 || Boolean(reason.trim()) || Boolean(returning?.trim()));

  useEffect(() => {
    shell.registerUnsaved?.(unsavedId, typed ? 1 : 0, '条件の下書き');
  }, [typed, unsavedId, shell]);
  useEffect(() => () => shell.registerUnsaved?.(unsavedId, 0, '条件の下書き'), [unsavedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 予行: 人が埋める値がそろったら、入れた値で予行の受け口に頼み直す（画面で額を計算しない）。打つたびに送らないよう少し待つ
  const previewSeq = useRef(0);
  useEffect(() => {
    if (!pendingState || !complete) { previewSeq.current += 1; setPreview({body: null, errors: [], loading: false}); return undefined; }
    const seq = ++previewSeq.current;
    setPreview((p) => ({...p, loading: true}));
    const timer = setTimeout(() => {
      request(`/royalty/term-drafts/${draftId}/preview`, {method: 'POST', body: JSON.stringify({values: JSON.parse(valuesKey)})})
        .then((r) => { if (seq === previewSeq.current) setPreview({body: r.preview, errors: [], loading: false}); })
        .catch((error) => { if (seq === previewSeq.current) setPreview({body: null, errors: errorDetails(error).errors, mustReturn: errorDetails(error).mustReturn, message: describeError(error), loading: false}); });
    }, 350);
    // 値が変わった・画面を離れたあとに届いた前の応答は捨てる
    return () => { clearTimeout(timer); previewSeq.current += 1; };
  }, [pendingState, complete, valuesKey, draftId, request]);

  if (result.error) {
    return (
      <section className="rtd" data-page="royalty-term-draft">
        <button type="button" className="rtd-link" onClick={onList}>下書きの一覧</button>
        <Notice error={result.error} onRetry={load} retryLabel="読み直す" />
      </section>
    );
  }
  if (!body) return <section className="rtd"><p aria-busy="true">読込中…</p></section>;

  const decision = decisionView(draft.decision);
  const agreement = body.agreement;
  const source = body.source;
  const placed = placeErrors([...failure.errors, ...preview.errors]);
  const openSource = (page) => { setOpenPage(page ?? null); setViewerId(source.id); };
  const viewItems = source ? [sourceItem(source, openPage)] : [];
  const setCell = (field) => (next) => { setCells((all) => ({...all, [field]: next})); setFailure({message: '', errors: [], mustReturn: false}); };
  const previewTable = previewRows(preview.body);
  const nextVersion = (body.order.previousVersionNo ?? 0) + 1;

  async function send(action, payload) {
    setBusy(true);
    setFailure({message: '', errors: [], mustReturn: false});
    try {
      const r = await request(`/royalty/term-drafts/${draftId}/${action}`, {method: 'POST', body: JSON.stringify(payload)});
      setDone(action === 'approve' ? `承認した（版 ${r.versionNo}）` : '差し戻した');
      setReturning(null);
      setCells({});
      setReason('');
      setHandled(false);
      load();
    } catch (error) {
      const details = errorDetails(error);
      setFailure({message: describeError(error), errors: details.errors, mustReturn: details.mustReturn});
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rtd" data-page="royalty-term-draft" aria-busy={busy || undefined}>
      <button type="button" className="rtd-link" onClick={onList}>下書きの一覧</button>
      <div className="rtd-head">
        <h2>{[agreement.code, agreement.title].filter(Boolean).join(' ')}</h2>
        <span className="rtd-tag" data-state={draft.state}>{DRAFT_STATE_LABELS[draft.state]}</span>
      </div>
      <dl className="rtd-meta">
        <div><dt>作品</dt><dd>{agreement.workTitle || '—'}</dd></div>
        <div><dt>権利者</dt><dd>{agreement.holderName || '—'}</dd></div>
        <div><dt>版</dt><dd>{decision ? (decision.versionNo ?? '—') : nextVersion}{!decision && body.order.previousVersionNo ? `（いま 版${body.order.previousVersionNo}・${body.order.previousEffectiveFrom} から）` : ''}</dd></div>
        <div><dt>読み</dt><dd>2回（{draft.models.first}・{draft.models.second}）</dd></div>
        <div><dt>原本</dt><dd>{source
          ? <button type="button" className="rtd-clause" onClick={() => openSource(null)}>{source.fileName}</button>
          : 'なし'}</dd></div>
        <div><dt>足した日</dt><dd>{dateTimeJst(draft.createdAt)}</dd></div>
      </dl>

      {pendingState && counts.total > 0 && (
        <div className="rtd-alert" role="status" data-need={counts.total}>
          <strong>! 要確認 {counts.total}</strong>
          {counts.split > 0 && <span>割れた欄 {counts.split}</span>}
          {counts.unread > 0 && <span>読めない欄 {counts.unread}</span>}
          {counts.unsupported > 0 && <span>書けない条件 {counts.unsupported}</span>}
        </div>
      )}

      {decision && (
        <section className="rtd-block" aria-label="判定">
          <h3>判定</h3>
          <dl className="rtd-meta rtd-decision">
            <div><dt>判定</dt><dd><span className="rtd-tag" data-state={draft.state}>{decision.label}</span></dd></div>
            <div><dt>理由</dt><dd>{decision.reason || '—'}</dd></div>
            <div><dt>人</dt><dd>{decision.who || '—'}</dd></div>
            <div><dt>日時</dt><dd>{dateTimeJst(decision.at)}</dd></div>
            {decision.versionNo != null && <div><dt>足した版</dt><dd>版 {decision.versionNo}</dd></div>}
            {unsupported.length > 0 && <div><dt>書けない条件</dt><dd>{decision.unsupportedHandled ? '版の外で扱う' : '—'}</dd></div>}
          </dl>
        </section>
      )}

      <section className="rtd-block" aria-labelledby={`${unsavedId}-terms`}>
        <h3 id={`${unsavedId}-terms`}>条件</h3>
        <div className="rtd-scroll">
          <table className="rtd-sheet" aria-label="条件">
            <thead><tr><th className="rtd-n" scope="col"><span className="rtd-sr">行</span></th><th scope="col">欄</th><th scope="col">{READ_LABELS.first}</th><th scope="col">{READ_LABELS.second}</th>
              <th scope="col" className="rtd-value-col">値</th><th scope="col">条項</th></tr></thead>
            <tbody>
              {rows.map((row, index) => {
                const errors = placed.fields[row.field] ?? [];
                const filled = decision?.filled?.[row.field];
                return (
                  <tr key={row.field} className={pendingState && (row.state !== 'agreed' || errors.length) ? 'is-need' : undefined} data-field={row.field}>
                    <td className="rtd-n">{index + 1}</td>
                    <th scope="row" className="rtd-k">{row.label}</th>
                    <td className={row.first.muted ? 'rtd-muted' : undefined}>{row.first.text}</td>
                    <td className={row.second.muted ? 'rtd-muted' : undefined}>{row.second.text}</td>
                    <td>
                      {row.state === 'agreed' && <>{row.value}{errors.map((m) => <div key={m} className="rtd-why" role="alert">{m}</div>)}</>}
                      {row.state !== 'agreed' && pendingState && <CellInput row={row} cell={cells[row.field] ?? emptyCell()} onChange={setCell(row.field)} errors={errors} disabled={busy} />}
                      {row.state !== 'agreed' && !pendingState && <span className={filled === undefined ? 'rtd-muted' : undefined}>{filledText(row.field, filled)}</span>}
                    </td>
                    <td className="rtd-src"><ClauseLinks clauses={row.clauses} canOpen={Boolean(source)} onOpen={openSource} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {unsupported.length > 0 && (
        <section className="rtd-block" aria-labelledby={`${unsavedId}-unsup`}>
          <h3 id={`${unsavedId}-unsup`}>書けない条件</h3>
          <div className="rtd-scroll">
            <table className="rtd-sheet" aria-label="書けない条件">
              <thead><tr><th className="rtd-n" scope="col"><span className="rtd-sr">行</span></th><th scope="col">条件</th><th scope="col">読み</th><th scope="col">条項</th></tr></thead>
              <tbody>
                {unsupported.map((u) => (
                  <tr key={u.n} className={pendingState ? 'is-need' : undefined}>
                    <td className="rtd-n">{u.n}</td><td>{u.summary}</td><td className="rtd-src">{u.reads}</td>
                    <td className="rtd-src"><ClauseLinks clauses={[{clause: u.clause, page: u.page}]} canOpen={Boolean(source)} onOpen={openSource} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pendingState && (
            <label className="rtd-check"><input type="checkbox" checked={handled} disabled={busy} onChange={(e) => { setHandled(e.target.checked); setFailure({message: '', errors: [], mustReturn: false}); }} />
              <span>この条件は版の外で扱う</span></label>
          )}
          {placed.unsupported.map((m) => <p key={m} className="rtd-why" role="alert">{m}</p>)}
        </section>
      )}

      {pendingState && (
        <section className="rtd-block" aria-labelledby={`${unsavedId}-preview`}>
          <h3 id={`${unsavedId}-preview`}>予行</h3>
          <div className="rtd-scroll">
            <table className="rtd-sheet rtd-num" aria-label="予行">
              <thead><tr><th className="rtd-n" scope="col"><span className="rtd-sr">行</span></th><th scope="col">月</th><th scope="col">売上（架空の型）</th><th scope="col">いまの版</th>
                <th scope="col">この版</th><th scope="col">差</th></tr></thead>
              <tbody>
                {previewTable
                  ? previewTable.months.map((m) => (
                    <tr key={m.month}><td className="rtd-n">{m.n}</td><td>{m.month}</td><td>{m.salesYen == null ? '—' : int(m.salesYen)}</td><td>{m.beforeYen == null ? '—' : int(m.beforeYen)}</td>
                      <td>{m.afterYen == null ? '—' : int(m.afterYen)}</td><td>{signedText(m.diffYen)}</td></tr>
                  ))
                  : <tr><td className="rtd-n">1</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>}
              </tbody>
              <tfoot><tr><td className="rtd-n" /><td>{previewTable ? `${previewTable.monthsCount}か月` : '12か月'}</td><td>—</td>
                <td data-sum="before">{previewTable ? int(previewTable.totals.beforeYen) : '—'}</td>
                <td data-sum="after">{previewTable ? int(previewTable.totals.afterYen) : '—'}</td>
                <td data-sum="diff">{previewTable ? signedText(previewTable.totals.diffYen) : '—'}</td></tr></tfoot>
            </table>
          </div>
          <p className="rtd-status" role="status">
            {preview.loading ? '予行中…' : ''}
            {!preview.loading && preview.message && !preview.errors.length ? preview.message : ''}
            {unsupported.length > 0 && previewTable ? `書けない条件 ${unsupported.length} はこの額に入っていない` : ''}
          </p>
        </section>
      )}

      {pendingState && (
        <div className="rtd-actions">
          <div className="rtd-approve">
            <label className="rtd-field" htmlFor={`${unsavedId}-reason`}>版の理由</label>
            <textarea id={`${unsavedId}-reason`} value={reason} disabled={busy} aria-invalid={placed.reason.length ? true : undefined}
              onChange={(e) => { setReason(e.target.value); setFailure({message: '', errors: [], mustReturn: false}); }} />
            {placed.reason.map((m) => <p key={m} className="rtd-why" role="alert">{m}</p>)}
            <div className="rtd-row">
              <button type="button" className="rtd-btn rtd-primary" disabled={busy || Boolean(done) || left.length > 0} onClick={() => send('approve', sendBody)}>承認する</button>
              <span className="rtd-status" data-left={left.length}>{left.length ? `${left.join('・')} が残っている` : ''}</span>
            </div>
            {preview.mustReturn && !failure.message && <p className="rtd-fail" role="alert">{preview.message}</p>}
            {(failure.message || placed.general.length > 0) && (
              <div className="rtd-fail" role="alert">
                <p>{failure.message}</p>
                {placed.general.map((m) => <p key={m}>{m}</p>)}
              </div>
            )}
          </div>
          <div className="rtd-return">
            <button type="button" className="rtd-btn" aria-expanded={returning !== null} disabled={busy || Boolean(done)} onClick={() => setReturning(returning === null ? '' : null)}>差し戻す</button>
            {returning !== null && (
              <form className="rtd-return-box" onSubmit={(e) => { e.preventDefault(); if (returning.trim()) send('return', {reason: returning.trim()}); }}>
                <label className="rtd-field" htmlFor={`${unsavedId}-return`}>差し戻す理由</label>
                <textarea id={`${unsavedId}-return`} autoFocus value={returning} disabled={busy} onChange={(e) => setReturning(e.target.value)} />
                <button type="submit" className="rtd-btn" disabled={busy || !returning.trim()}>理由を添えて差し戻す</button>
              </form>
            )}
          </div>
        </div>
      )}
      {done && <p className="rtd-status" role="status">{done}</p>}

      {source && viewerId === source.id && (
        <SourceViewer items={viewItems} currentId={viewerId} request={request} onMove={setViewerId} onClose={() => { setOpenPage(null); setViewerId(null); }} />
      )}
    </section>
  );
}
