// 予算書の読み取りの定義の画面（要件 FR-PLAN-BUDGET-044〜053。会社ルートの plans/2026-11-12-ingest-definitions.md の手順5。モックは代表が了承した
// list-and-add.html と approve.html の A）。3つの画面: 定義の一覧／版を足す（見本 → 語を当てる → 予行）／承認（確かめる点を赤で1つ・4つの数・変わる行だけの表）。
// 承認の画面には定義の語を出さない。定義の名前・費目名は受け口から届いた文字のまま出す（HTML として解釈させない）。値は受け口から読むだけ
import React, {useCallback, useEffect, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {BUDGET_CATEGORIES} from './budget-model.mjs';
import {BUDGET_READ_SEEDS} from './budget-read-seeds.mjs';
import {addCategoryWords, canAddCategoryWords, suggestWord} from './budget-read-form-model.mjs';

const BASE = '/planning/budget-read-definitions';
const yen = (value) => (value == null ? '—' : Number(value).toLocaleString('ja-JP'));
const CATEGORY_NAME = new Map([...BUDGET_CATEGORIES.map((c) => [c.code, `${c.code} ${c.name}`]), ['managementFee', '制作管理費'], ['contingency', '予備費']]);
const TARGETS = [...BUDGET_CATEGORIES.map((c) => c.code), 'managementFee', 'contingency'];
const ALERT = {unreadable: '見本を読めない', unread: '読めない行', exceptions: '例外', baseline_unreadable: '使用中の版はこの見本を読めない',
  category_changed: '区分が変わる行', amount_changed: '金額が変わる行', total_changed: '総合計が変わる', line_count_changed: '明細の数が変わる'};
const STATE = {in_use: ['使用中', 'on'], approved: ['承認済', ''], rejected: ['差し戻し', 'off'], pending: ['案', '']};
// 新しい定義の型: 初期値の Code・Detail・Description の写し（名前だけ替える）
const NEW_TEMPLATE = {...BUDGET_READ_SEEDS[1].definition, name: '新しい書式'};

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('ファイルを読めません'));
    reader.readAsDataURL(file);
  });
}

function SampleInput({onFile, busy}) {
  return (
    <label className="bd-drop">
      {busy ? '読取中…' : '見本（xlsx）を置く'}
      <input type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onFile(file); }} />
    </label>
  );
}

function CategoryTag({value}) {
  if (value == null) return <span className="bd-tag warn">—</span>;
  if (value === 'unread') return <span className="bd-tag bad">読めない</span>;
  return <span className="bd-tag">{CATEGORY_NAME.get(value) ?? value}</span>;
}

export default function BudgetReadDefinitions({request}) {
  const [view, setView] = useState({kind: 'list'});
  if (view.kind === 'new') return <NewDefinition request={request} onBack={() => setView({kind: 'list'})} onCreated={(profileId) => setView({kind: 'detail', profileId})} />;
  if (view.kind === 'detail') return <DefinitionDetail request={request} profileId={view.profileId} initialVersionNo={view.versionNo} onBack={() => setView({kind: 'list'})} />;
  return <DefinitionList request={request} onOpen={(profileId) => setView({kind: 'detail', profileId})} onNew={() => setView({kind: 'new'})} />;
}

function DefinitionList({request, onOpen, onNew}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await request(BASE)); } catch (failure) { setError(failure); }
  }, [request]);
  useEffect(() => { load(); }, [load]);
  return (
    <section className="bd bdr" data-page="budget-read-list">
      {error && <Notice error={error} onRetry={load} retryLabel="読み直す" />}
      <div className="bdr-frame">
        <div className="bdr-bar"><b>予算書の読み取り</b><span className="bdr-sp" /><button type="button" className="main" onClick={onNew}>＋定義</button></div>
        {data?.awaitingCount > 0 && <div className="bdr-alert" role="alert">! 承認待ち {data.awaitingCount}</div>}
        {!data ? <p aria-busy="true">読込中…</p> : (
          <div className="bdr-scroll"><table className="bd-table" data-table="read-definitions">
            <thead><tr><th>定義</th><th>使用中</th><th>案</th><th className="n">読んだ冊</th><th className="n">読めない</th><th>最後に読んだ日</th></tr></thead>
            <tbody>
              {data.definitions.map((d) => (
                <tr key={d.id} className="bd-row" data-definition={d.name} onClick={() => onOpen(d.id)}>
                  <td><b>{d.name}</b></td>
                  <td>{d.inUseVersionNo ? <span className="bd-tag on">版{d.inUseVersionNo}</span> : <span className="bd-tag warn">—</span>}</td>
                  <td>{d.draft ? <span className={`bd-tag${d.draft.state === 'awaiting' ? ' bad' : ''}`}>版{d.draft.versionNo} {d.draft.state === 'awaiting' ? '承認待ち' : '下書き'}</span>
                    : <span className="bd-tag warn">—</span>}</td>
                  <td className="n">{d.bookCount}</td><td className="n">{d.unreadCount ?? '—'}</td><td>{d.lastReadAt ? d.lastReadAt.slice(0, 10) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </section>
  );
}

function NewDefinition({request, onBack, onCreated}) {
  const [text, setText] = useState(() => JSON.stringify(NEW_TEMPLATE, null, 2));
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      let definition;
      try { definition = JSON.parse(text); } catch { throw new Error('定義を JSON として読めません'); }
      const result = await request(BASE, {method: 'POST', body: {definition, reason}});
      onCreated(result.profileId);
    } catch (failure) { setError(failure); } finally { setBusy(false); }
  };
  return (
    <section className="bd bdr" data-page="budget-read-new">
      <button type="button" onClick={onBack}>← 一覧</button>
      {error && <Notice error={error} />}
      <div className="bdr-frame">
        <div className="bdr-bar"><b>＋定義</b></div>
        <div className="bdr-pad"><textarea className="bdr-json" aria-label="定義" value={text} onChange={(e) => setText(e.target.value)} rows={18} spellCheck={false} /></div>
        <div className="bdr-foot"><input aria-label="理由" placeholder="理由" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" onClick={onBack}>やめる</button><button type="button" className="main" disabled={busy || !reason.trim()} onClick={create}>作る</button></div>
      </div>
    </section>
  );
}

function DefinitionDetail({request, profileId, initialVersionNo, onBack}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [mode, setMode] = useState(initialVersionNo ? {kind: 'version', versionNo: initialVersionNo} : {kind: 'versions'});
  const load = useCallback(async () => {
    setError(null);
    try { setData(await request(`${BASE}/${profileId}`)); } catch (failure) { setError(failure); }
  }, [request, profileId]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <section className="bd bdr"><button type="button" onClick={onBack}>← 一覧</button>{error ? <Notice error={error} onRetry={load} retryLabel="読み直す" /> : <p aria-busy="true">読込中…</p>}</section>;
  const latest = data.versions.at(-1);
  const back = () => { setMode({kind: 'versions'}); load(); };
  if (mode.kind === 'add') {
    return <AddVersion request={request} profile={data.profile} base={latest} inUseVersionNo={data.inUseVersionNo} onCancel={back}
      onDone={async (versionNo, previewError) => { await load(); setMode({kind: 'version', versionNo, error: previewError}); }} />;
  }
  if (mode.kind === 'version') {
    const version = data.versions.find((v) => v.versionNo === mode.versionNo);
    if (!version) return <section className="bd bdr"><button type="button" onClick={back}>← 版</button><p aria-busy="true">読込中…</p></section>;
    return <VersionPanel key={version.versionNo} request={request} profile={data.profile} version={version} inUseVersionNo={data.inUseVersionNo} canDecide={data.canDecide}
      initialError={mode.error ?? null} onBack={back} onDecided={back} />;
  }
  return (
    <section className="bd bdr" data-page="budget-read-detail" data-ready={`${data.profile.id}:${latest?.versionNo ?? 0}`}>
      <button type="button" onClick={onBack}>← 一覧</button>
      {error && <Notice error={error} />}
      <div className="bdr-frame">
        <div className="bdr-bar"><b>{data.profile.name}</b>
          {data.inUseVersionNo && <span className="bd-tag on">版{data.inUseVersionNo} 使用中</span>}
          <span className="bdr-sp" /><button type="button" className="main" onClick={() => setMode({kind: 'add'})}>版を足す</button></div>
        <div className="bdr-scroll"><table className="bd-table" data-table="read-versions">
          <thead><tr><th>版</th><th>状態</th><th>予行</th><th>足した人</th><th>日</th><th>理由</th></tr></thead>
          <tbody>
            {data.versions.map((v) => {
              const [label, tone] = STATE[v.state];
              return (
                <tr key={v.versionNo} className="bd-row" data-version={v.versionNo} onClick={() => setMode({kind: 'version', versionNo: v.versionNo})}>
                  <td>版{v.versionNo}</td><td><span className={`bd-tag ${tone}`}>{label}</span></td>
                  <td>{v.latestPreview ? `${v.latestPreview.runNo}回` : '—'}</td>
                  <td>{v.source === 'seed' ? '初期値' : v.createdByName ?? '—'}</td><td>{String(v.createdAt).slice(0, 10)}</td><td className="bd-sub">{v.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>
    </section>
  );
}

// 版を足す: 1 見本 → 2 語を当てる → 3 予行（版を足して予行し、承認の画面へ）
function AddVersion({request, profile, base, inUseVersionNo, onCancel, onDone}) {
  const [step, setStep] = useState(1);
  const [sample, setSample] = useState(null);
  const [trial, setTrial] = useState(null);
  const [choices, setChoices] = useState([]);
  const [text, setText] = useState(() => JSON.stringify(base.definition, null, 2));
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const words = canAddCategoryWords(base.definition);
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (failure) { setError(failure); } finally { setBusy(false); } };
  const pick = (file) => act(async () => {
    const chosen = {fileName: file.name, base64: await readFileBase64(file)};
    const result = await request(`${BASE}/trial`, {method: 'POST', body: {definition: base.definition, ...chosen}});
    setSample(chosen); setTrial(result);
    setChoices((result.changedRows ?? []).map((row) => ({cell: row.cell, to: '', word: suggestWord(row.name)})));
    setStep(2);
  });
  const run = () => act(async () => {
    let definition;
    if (words && trial?.changedRows?.length) {
      const added = addCategoryWords(base.definition, choices.filter((c) => c.to));
      if (!added.ok) throw new Error(added.errors.join('／'));
      definition = added.definition;
    } else {
      try { definition = JSON.parse(text); } catch { throw new Error('定義を JSON として読めません'); }
    }
    const created = await request(`${BASE}/${profile.id}/versions`, {method: 'POST', body: {definition, reason, baseVersionNo: base.versionNo}});
    setStep(3);
    // 版はできたので、予行が失敗しても版の画面へ移す（予行はそこでやり直せる）
    let previewError = null;
    try { await request(`${BASE}/${profile.id}/versions/${created.versionNo}/previews`, {method: 'POST', body: sample}); } catch (failure) { previewError = failure; }
    await onDone(created.versionNo, previewError);
  });
  const rows = trial?.changedRows ?? [];
  return (
    <section className="bd bdr" data-page="budget-read-add">
      {error && <Notice error={error} />}
      <div className="bdr-frame">
        <div className="bdr-bar"><b>{profile.name}</b>{inUseVersionNo && <span className="bd-tag warn">版{inUseVersionNo} 使用中</span>}
          <span className="bd-tag on">版{base.versionNo + 1} 下書き</span><span className="bdr-sp" />{sample && <span className="bd-sub">見本 {sample.fileName}</span>}</div>
        <div className="bdr-steps">{['1 見本', '2 語を当てる', '3 予行'].map((label, i) => <div key={label} className={step === i + 1 ? 'now' : ''}>{label}</div>)}</div>
        {step === 1 && <div className="bdr-pad"><SampleInput onFile={pick} busy={busy} /></div>}
        {step >= 2 && trial && <>
          {!trial.candidate.readable ? <div className="bdr-alert" role="alert">! 見本を読めない</div>
            : rows.length > 0 && <div className="bdr-alert" role="alert">! 読めない行 {rows.length}</div>}
          {words && rows.length > 0 ? (
            <div className="bdr-scroll"><table className="bd-table" data-table="read-words">
              <thead><tr><th className="n">行</th><th>費目</th><th>区分</th><th>足す語</th><th className="n">金額</th></tr></thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={`${row.sheet ?? ''}!${row.cell}`}>
                    <td className="n">{row.cell}</td><td>{row.name}</td>
                    <td><select aria-label={`${row.cell} の区分`} value={choices[i]?.to ?? ''} onChange={(e) => setChoices((list) => list.map((c, k) => (k === i ? {...c, to: e.target.value} : c)))}>
                      <option value="">—</option>{TARGETS.map((to) => <option key={to} value={to}>{CATEGORY_NAME.get(to)}</option>)}</select></td>
                    <td><input aria-label={`${row.cell} の足す語`} value={choices[i]?.word ?? ''} onChange={(e) => setChoices((list) => list.map((c, k) => (k === i ? {...c, word: e.target.value} : c)))} /></td>
                    <td className="n">{yen(row.amountExTaxYen)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ) : <div className="bdr-pad"><textarea className="bdr-json" aria-label="定義" value={text} onChange={(e) => setText(e.target.value)} rows={18} spellCheck={false} /></div>}
          <div className="bdr-foot"><input aria-label="理由" placeholder="理由" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button type="button" onClick={onCancel}>やめる</button>
            <button type="button" className="main" disabled={busy || !reason.trim()} onClick={run}>予行へ</button></div>
        </>}
      </div>
    </section>
  );
}

// 版の画面: 予行が無ければ見本を置いて予行する。予行があれば承認の画面（A）
function VersionPanel({request, profile, version, inUseVersionNo, canDecide, initialError, onBack, onDecided}) {
  const [preview, setPreview] = useState(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const path = `${BASE}/${profile.id}/versions/${version.versionNo}`;
  const load = useCallback(async () => {
    if (!version.latestPreview) { setPreview(false); return; }
    setError(null);
    try { setPreview(await request(`${path}/preview`)); } catch (failure) { setError(failure); }
  }, [request, path, version.latestPreview]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (failure) { setError(failure); } finally { setBusy(false); } };
  const runPreview = (file) => act(async () => {
    setPreview(await request(`${path}/previews`, {method: 'POST', body: {fileName: file.name, base64: await readFileBase64(file)}}));
  });
  const decide = (action) => act(async () => {
    await request(`${path}/decisions`, {method: 'POST', body: {action, reason, previewRunNo: preview?.runNo}});
    onDecided();
  });
  const [stateLabel] = STATE[version.state];
  const head = (
    <div className="bdr-bar"><b>{profile.name}</b><span className="bd-tag on">版{version.versionNo} {stateLabel}</span>
      {inUseVersionNo && inUseVersionNo !== version.versionNo && <span className="bd-tag warn">版{inUseVersionNo} 使用中</span>}
      <span className="bdr-sp" /><span className="bd-sub">{version.source === 'seed' ? '初期値' : version.createdByName} ／ {String(version.createdAt).slice(0, 10)}</span></div>
  );
  const canApprove = canDecide && version.state !== 'in_use' && version.state !== 'approved';
  const canReject = canDecide && version.state !== 'rejected';
  if (preview === null) return <section className="bd bdr"><button type="button" onClick={onBack}>← 版</button>{error ? <Notice error={error} onRetry={load} retryLabel="読み直す" /> : <p aria-busy="true">読込中…</p>}</section>;
  if (preview === false) {
    return (
      <section className="bd bdr" data-page="budget-read-preview">
        <button type="button" onClick={onBack}>← 版</button>
        {error && <Notice error={error} />}
        <div className="bdr-frame">{head}<div className="bdr-pad"><SampleInput onFile={runPreview} busy={busy} /></div></div>
      </section>
    );
  }
  const c = preview.candidate;
  const b = preview.baseline;
  const was = preview.baselineVersionNo;
  const rows = preview.changedRows ?? [];
  return (
    <section className="bd bdr" data-page="budget-read-approve" data-ready={`${profile.id}:${version.versionNo}:${preview.runNo}`}>
      <button type="button" onClick={onBack}>← 版</button>
      {error && <Notice error={error} />}
      <div className="bdr-frame">
        {head}
        {preview.alert && <div className="bdr-alert" role="alert" data-alert={preview.alert.kind}>! {ALERT[preview.alert.kind]}{preview.alert.count != null ? ` ${preview.alert.count}` : ''}</div>}
        <div className="bdr-kpis">
          <div><div className="l">明細</div><div className="v">{c.lineCount}</div><div className="d">{b ? (b.lineCount === c.lineCount ? `版${was}と同じ` : `版${was} は ${b.lineCount}`) : '—'}</div></div>
          <div><div className="l">総合計（税抜）</div><div className="v">{yen(c.totalExTaxYen)}</div>
            <div className={`d${c.totalMatches === false ? ' stop' : ''}`}>{c.totalMatches === true ? '原本と一致' : c.totalMatches === false ? '原本と違う' : '原本に無い'}
              {preview.totalChanged && b ? ` ／ 版${was} は ${yen(b.totalExTaxYen)}` : ''}</div></div>
          <div><div className="l">読めない</div><div className="v">{c.unreadCount}</div><div className="d">{b ? `版${was} は ${b.unreadCount}` : '—'}</div></div>
          <div><div className="l">区分が変わる</div><div className="v">{preview.categoryChanged}</div><div className={`d${preview.categoryChanged ? ' stop' : ''}`}>{preview.categoryChanged ? '確かめる' : '—'}</div></div>
        </div>
        {rows.length > 0 && (
          <div className="bdr-scroll"><table className="bd-table" data-table="read-changes">
            <thead><tr><th className="n">行</th><th>費目</th><th>{was ? `版${was}` : '前'}</th><th>版{version.versionNo}</th><th className="n">金額</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.sheet ?? ''}!${row.cell}`}><td className="n">{row.cell}</td><td>{row.name}</td><td><CategoryTag value={row.before} /></td><td><CategoryTag value={row.after} /></td>
                  <td className="n">{row.before != null && row.after != null && row.beforeAmountExTaxYen !== row.amountExTaxYen
                    ? <><span className="bd-sub">{yen(row.beforeAmountExTaxYen)} →</span> <b className="bad">{yen(row.amountExTaxYen)}</b></> : yen(row.amountExTaxYen ?? row.beforeAmountExTaxYen)}</td></tr>
              ))}
            </tbody>
          </table></div>
        )}
        {(canApprove || canReject) && (
          <div className="bdr-foot"><input aria-label="理由" placeholder="理由" value={reason} onChange={(e) => setReason(e.target.value)} />
            {canReject && <button type="button" disabled={busy || !reason.trim()} onClick={() => decide('reject')}>戻す</button>}
            {canApprove && <button type="button" className="main" disabled={busy || !reason.trim() || !c.readable} onClick={() => decide('approve')}>承認</button>}</div>
        )}
      </div>
    </section>
  );
}
