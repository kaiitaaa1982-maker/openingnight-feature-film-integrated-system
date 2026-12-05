// 案件の「お金」の画面（ページ ID `お金`、`?p=money&project=<案件ID>`。F02 プロデュース管理の「案件・作品」の下。会社ルートの
// plans/2026-11-28-production-money-line.md の手順3。形は承認されたモック plans/_mocks/2026-11-28-production-money-line/10-remainder.html）。
// 要件 FR-EXP-PCOST-061・062。いちばん上に残金（目的までの距離）、その下に5段の鎖、止まっている段のカードを先頭に、内訳は下に畳む。
// 型「受託制作」の案件は、いちばん上に行き先の帯と会社に残る額、カードに行き先（超過は負担）、内訳に会社に残る額を出す（計画の手順8。FR-EXP-REMAIN-040・041）。
// 未確認・税抜が不明の行は、その作品の実費の画面へ移って確かめる・直す（書き込みは実費の受け口）。行き先は条件の画面で直すか、締められる人（管理者の人のログイン）は
// 行き先のカードで直して「決める」（締め。計画の手順9。FR-EXP-REMAIN-030〜034・041・046。欄は src/expenses/remainder-close/AllocEditor.jsx）。
// 決めた（最新の締めといまの材料が同じ）ときは帯を確定の枠にし、カードに「締め N」と「決め直す」。決まりの注意書きは常設しない。
// 論理は純関数 project-money-screen-model.mjs（試験 test/project-money-screen-model.test.mjs）。見た目の決まり: core の docs/design/integrated-system-visual.md・ui-guidelines.md §10。
// 締めたあとは「渡す」のカードで、個人の行き先の取り分を経費の行として出金予定・支払に乗せる（計画の手順12。FR-EXP-REMAIN-036・040・049〜051。
// 中身は src/expenses/remainder-payout/HandRows.jsx。経費の請求書の日付・費用区分・源泉は経費集計シートで入れる）。
// 取り分の条件を入れる画面は同じページの `view=terms`（RemainderTerms.jsx。計画の手順7。モック 20-terms の「お金 › 条件」）。
// 案件の PL・BS は同じページの `view=plbs`（ProjectPlBs.jsx。計画の手順10。内訳のいちばん下の「PL・BS」から移る。型「受託制作」の案件だけ）
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useShell} from '../../shell/context.mjs';
import {Notice} from '../../ui/Notice.jsx';
import {isApiError} from '../../ui/api-client.mjs';
import {moneyBand, moneyCards, moneyChain, moneyDetails, moneyHeadline} from './project-money-screen-model.mjs';
import RemainderTerms from '../remainder-terms/RemainderTerms.jsx';
import ProjectPlBs from '../project-plbs/ProjectPlBs.jsx';
import LineLedger from "./LineLedger.jsx";
import AllocEditor from '../remainder-close/AllocEditor.jsx';
import HandRows from '../remainder-payout/HandRows.jsx';
import {handProblemItems} from '../remainder-payout/remainder-payout-screen-model.mjs';
import {amountsWithNames, canFixLeft, closeFormFrom, closeProblemItems, closeRequestBody, closingDetails, fixLeftToCompany} from '../remainder-close/remainder-close-screen-model.mjs';
import {emptyDestination, formAmounts, formOwnShare, overageNotice, termsProblems} from '../remainder-terms/remainder-terms-screen-model.mjs';
import {overageJudgement} from '../remainder-terms/remainder-terms-model.mjs';
import './project-money.css';

const projectIdOf = (value) => (/^\d+$/.test(String(value ?? '')) && Number(value) > 0 ? Number(value) : null);

export default function ProjectMoney({request, projects = [], selectedWork = null, onNavigate}) {
  const shell = useShell();
  const chosen = projectIdOf(shell.getParam('project')) ?? projectIdOf(selectedWork?.project_id);
  const choose = (id) => shell.setParam('project', id ? String(id) : null);
  const asked = shell.getParam('view');
  const view = chosen !== null && (asked === 'terms' || asked === 'plbs') ? asked : 'money';
  const openTerms = () => shell.setParam('view', 'terms', {replace: false});
  const openPlBs = () => shell.setParam('view', 'plbs', {replace: false});
  const openMoney = () => shell.setParam('view', null, {replace: false});
  if (view === 'plbs') {
    return (
      <section className="pmo" data-page="project-money">
        <ProjectPlBs key={chosen} request={request} projectId={chosen} onOpenMoney={openMoney} onOpenTerms={openTerms} />
      </section>
    );
  }
  if (view === 'terms') {
    return (
      <section className="pmo" data-page="project-money">
        <RemainderTerms key={chosen} request={request} projectId={chosen} onNavigate={onNavigate} onOpenMoney={openMoney} />
      </section>
    );
  }
  return (
    <section className="pmo" data-page="project-money">
      <header className="pmo-head">
        <select className="pmo-project" aria-label="案件" value={chosen ?? ''} onChange={(event) => choose(event.target.value)}>
          {chosen === null && <option value="">案件</option>}
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        {chosen !== null && <button type="button" className="pmo-btn" onClick={() => shell.setParam('view', asked==='ledger'?null:'ledger',{replace:false})}>{asked==='ledger'?'案件のお金へ':'請求・支払確認'}</button>}
        {chosen !== null && <button type="button" className="pmo-btn" onClick={openTerms}>条件</button>}
      </header>
      {chosen === null
        ? <ul className="pmo-pick">{projects.map((p) => <li key={p.id}><button type="button" className="pmo-btn" onClick={() => choose(p.id)}>{p.title}<span>{p.code}</span></button></li>)}</ul>
        : <ProjectMoneyBody ledgerView={asked==='ledger'} key={chosen} request={request} projectId={chosen} onNavigate={onNavigate} onOpenTerms={openTerms} onOpenPlBs={openPlBs} />}
    </section>
  );
}

// 札（語だけか、{text, stop, fill}）
const Tags = ({tags}) => tags.map((tag) => {
  const t = typeof tag === 'string' ? {text: tag} : tag;
  return <span key={t.text} className={`pmo-tag${t.stop ? ' is-stop' : ''}${t.fill ? ' is-fill' : ''}`}>{t.text}</span>;
});

// いちばん上の行き先の帯（枠だけ＝行き先を入れただけ）と、会社に残る額・行き先ごとの額
function Band({band}) {
  return (
    <>
      <div className={`pmo-bar is-${band.tone}`} role="img" aria-label={band.ariaLabel}>
        {band.segments.map((seg) => (
          <div key={seg.key} className={`pmo-seg is-${seg.kind} is-${seg.state}`} style={{flex: `${seg.grow} 1 0`}} title={`${seg.label} ${seg.valueText}`}>
            {seg.labelled && <><span>{seg.label}</span><b>{seg.valueText}</b></>}
          </div>
        ))}
        {band.left && <div className="pmo-seg is-left" style={{flex: `${band.left.grow} 1 0`}}>{band.left.labelled && <b>{band.left.valueText}</b>}</div>}
      </div>
      {(band.overText || (band.left && !band.left.labelled)) && (
        <ul className="pmo-legend">{band.left && !band.left.labelled && <li>残り <b>{band.left.valueText}</b></li>}
          {band.overText && <li className="is-stop">{band.overText}</li>}</ul>
      )}
      {band.result && (
        <div className="pmo-result">
          <div className="is-main" data-keep={band.result.keep.valueText}>
            <span className="pmo-who">{band.result.keep.label}<Tags tags={band.result.keep.tags} /></span>
            <span className={`pmo-rv${band.result.keep.minus || band.result.keep.stop ? ' is-minus' : ''}`}>{band.result.keep.valueText}</span>
            <span className="pmo-parts">{band.result.keep.parts.map((part) => <span key={part.key}>{part.text}</span>)}</span>
          </div>
          {band.result.others.map((row) => (
            <div key={row.key}>
              <span className="pmo-who">{row.kindLabel}{row.who && `　${row.who}`}</span>
              <span className="pmo-rv">{row.valueText}</span>
              {row.tags.length > 0 && <span className="pmo-parts"><Tags tags={row.tags} /></span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// 「決める」の知らせのうち、カードの欄の形の外れ（受け口と同じ判定。条件の画面の termsProblems）を、カードに出す語にする
const SHAPE_FIXES = Object.freeze({share_rest_to_company: 'left_to_company', share_over_from_company: 'over_from_company'});
const shapeItems = (checked) => [...Object.values(checked.cards).flat().map((item) => ({kind: item.kind, text: item.text, fix: SHAPE_FIXES[item.fix] ?? null})),
  ...checked.otherErrors.map((text) => ({kind: 'other', text, fix: null}))];

// 行き先（超過は負担）の行を読むだけで出す（種類の札・受け取り手・額と割合）
function ReadRows({rows = []}) {
  if (!rows.length) return null;
  return (
    <ul className="pmo-rows">
      {rows.map((row) => (
        <li key={row.key} className={row.company ? 'is-company' : row.pool ? 'is-pool' : ''}>
          <span className="pmo-kind">{row.kindLabel}</span>
          <span className="pmo-who">{row.who}{row.tags.length > 0 && <span><Tags tags={row.tags} /></span>}</span>
          <span className="pmo-amt"><b>{row.valueText}</b>{row.sub && <span>{row.sub}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

function ProjectMoneyBody({ledgerView,request, projectId, onNavigate, onOpenTerms, onOpenPlBs}) {
  const [data, setData] = useState(null), [error, setError] = useState(null);
  // 行き先のカードで直す欄（締められる人だけ。条件の版があるとき）。inherited は前の版から引き継いだ「契約書で確かめた」（行を直したら外す）
  const [termsData, setTermsData] = useState(null), [form, setForm] = useState(null), [inherited, setInherited] = useState(false), [dirty, setDirty] = useState(false);
  const [reopened, setReopened] = useState(false), [items, setItems] = useState([]), [closeNotice, setCloseNotice] = useState(null);
  const [busy, setBusy] = useState(false), [done, setDone] = useState(null);
  // 渡すのカードの知らせ（外れた操作のときだけ）・読み直しの知らせ・済んだ知らせ
  const [handItems, setHandItems] = useState([]), [handNotice, setHandNotice] = useState(null), [handDone, setHandDone] = useState(null);
  const refs = useRef({});
  const load = useCallback(async () => {
    try {
      const view = await request(`/expenses/projects/${projectId}/money`);
      const terms = view.canClose && view.terms ? await request(`/expenses/projects/${projectId}/remainder-terms`) : null;
      setData(view);
      setError(null);
      setTermsData(terms);
      const start = terms ? closeFormFrom(terms) : {form: null, inherited: false};
      setForm(start.form); setInherited(start.inherited); setDirty(false); setReopened(false); setItems([]);
    } catch (failed) {
      setError(failed);
    }
  }, [request, projectId]);
  useEffect(() => { load(); }, [load]);
  if (error && !data) return <Notice error={error} onRetry={load} retryLabel="読み直す" />;
  if (!data) return <p aria-busy="true">読込中…</p>;

  if (ledgerView) return <LineLedger key={projectId} project={data.project} request={request} />;

  const partners = termsData?.partners ?? [];
  const contract = termsData?.contract ?? null;
  const contractSummary = contract && {versionNo: contract.versionNo, markupBps: contract.markupBps, feeYen: contract.feeYen, complete: contract.complete};
  // カードで直しているあいだは、欄のままの版で出した取り分の額（お金の1枚と同じ remainderAmounts）を帯とカードに出す。決めた枠はいまの材料が締めと同じときだけ
  const editing = Boolean(form) && data.canClose && (data.close?.state !== 'closed' || reopened);
  const amounts = editing && dirty ? amountsWithNames(formAmounts(form, {money: data, partners, contract: contractSummary}), partners) : data.amounts;
  const shown = editing && dirty ? {...data, amounts, close: {...data.close, state: 'editing'}} : data;
  const head = moneyHeadline(data);
  const chain = moneyChain(data);
  const band = moneyBand(shown);
  const cards = moneyCards(shown);
  const details = moneyDetails(data);
  const closings = closingDetails(data);
  // いまの段のカード（鎖の「いま」と同じ段の最初のカード）を太枠にする
  const nowIndex = cards.findIndex((card) => card.step === data.now);
  const jumpTo = (target) => {
    if (!target) return;
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView?.({block: 'start', behavior: 'smooth'});
  };
  const go = (action) => {
    if (action.reopen) { setReopened(true); setDone(null); return; }
    if (action.view === 'terms') { onOpenTerms?.(); return; }
    onNavigate?.(action.page, action.params ?? {}, action.workId ? {workId: action.workId} : {});
  };
  // 鎖の段を押すと、その段のカード（無ければ内訳）へ移る
  const jump = (step) => {
    const card = cards.find((c) => c.step === step);
    jumpTo(card ? refs.current[`card:${card.kind}`] : refs.current[step === 'budget' ? 'd-budget' : 'd-actual']);
  };

  // 欄を直す（読み込んだ版の「確かめた」は、行を直したら外す。直した版に確かめた印を自動で付けない。要確認2 の (d)）
  const edit = (next) => {
    setForm(inherited ? {...next, contractChecked: false} : next);
    if (inherited) setInherited(false);
    setDirty(true); setItems([]); setCloseNotice(null); setDone(null);
  };
  const onRow = (index, patch) => edit({...form, destinations: form.destinations.map((d, i) => (i === index ? {...d, ...patch} : d))});
  const onRemove = (index) => edit({...form, destinations: form.destinations.filter((_, i) => i !== index)});
  const onAdd = (kind) => {
    // 外れた操作: 超過のあいだと、超過か判定できないあいだに個人・プールを足す（FR-EXP-REMAIN-028。条件の画面と同じ判定）
    const notice = kind === 'company' ? null : overageNotice(overageJudgement({remainder: data.remainder,
      ownShare: formOwnShare(form, {partners, contract: contractSummary})}), kind, {});
    if (notice) { setItems([{kind: notice.kind, tag: notice.tag, text: notice.text, fix: notice.fix === 'open_money' || notice.fix === 'reload' ? null : 'terms'}]); return; }
    edit({...form, destinations: [...form.destinations, emptyDestination(kind)]});
  };
  const onFix = (fix) => {
    if (fix === 'left_to_company' || fix === 'over_from_company') edit(fixLeftToCompany(form, amounts));
    else if (fix === 'confirm') jumpTo(refs.current['card:unconfirmed']);
    else if (fix === 'tax') jumpTo(refs.current['card:tax_unknown']);
    else if (fix === 'budget') onNavigate?.('予算書', {});
    else if (fix === 'terms') onOpenTerms?.();
  };
  const onCheck = (checked) => {
    // 外れた操作: 原本を選ばずに確かめた（条件の画面と同じ決まり）
    if (checked && !form.sourceDocumentId) {
      setItems((now) => [...now.filter((item) => item.kind !== 'check_without_document'), {kind: 'check_without_document', text: '原本が未選択', fix: 'terms'}]);
      return;
    }
    setInherited(false); setForm({...form, contractChecked: checked}); setDirty(true); setDone(null);
  };
  const showCheck = items.some((item) => item.fix === 'check') || (dirty && form?.contractChecked);

  // 渡す・取り消す（計画の手順12）。経費へは経費集計シートへ移る（請求書の日付・費用区分・源泉を入れる所）
  const openExpenses = () => onNavigate?.('経費集計シート', {});
  async function handAct(action, row) {
    if (action.kind === 'expense') { openExpenses(); return; }
    setHandItems([]); setHandNotice(null); setHandDone(null);
    setBusy(true);
    try {
      const path = action.kind === 'cancel' ? `/expenses/projects/${projectId}/remainder-payouts/cancel` : `/expenses/projects/${projectId}/remainder-payouts`;
      await request(path, {method: 'POST', body: action.body});
      await load();
      setHandDone(`${row.who} ${action.kind === 'cancel' ? 'を取り消した' : 'を経費に足した'}`);
    } catch (failed) {
      const problems = isApiError(failed) ? failed.body?.details?.problems ?? null : null;
      if (problems?.length) setHandItems(handProblemItems(problems));
      else setHandNotice({error: failed, onRetry: load, retryLabel: '読み直す'});
    } finally {
      setBusy(false);
    }
  }
  const onHandFix = (fix) => {
    if (fix === 'reopen') { setReopened(true); setHandItems([]); jumpTo(refs.current['card:alloc']); }
    else if (fix === 'expense') openExpenses();
    else if (fix === 'reload') { setHandItems([]); load(); }
  };

  async function decide() {
    setItems([]); setCloseNotice(null); setDone(null);
    let terms = null;
    if (dirty) {
      const checked = termsProblems(form, {previousVersionNo: termsData?.latestVersionNo ?? 0, partners});
      if (!checked.ok) { setItems(shapeItems(checked)); return; }
      terms = checked.body;
    }
    setBusy(true);
    try {
      const result = await request(`/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', body: closeRequestBody({view: data, amounts, terms})});
      await load();
      setDone(`締め${result.closingNo} を足した`);
      refs.current.goal?.scrollIntoView?.({block: 'start', behavior: 'smooth'});
    } catch (failed) {
      const problems = isApiError(failed) ? failed.body?.details?.problems ?? null : null;
      if (problems?.length) setItems(problems.some((p) => p.kind === 'overage_destination') ? [{kind: 'overage', text: failed.message, fix: 'terms'}] : closeProblemItems(problems));
      else setCloseNotice({error: failed, onRetry: load, retryLabel: '読み直す'});
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pmo-app" data-ready={`${projectId}:${data.budget.versionNo ?? 'none'}:${data.actual.all.count}:${data.close?.latestNo ?? 0}:${(data.hand?.lines ?? []).map((l) => l.state).join(',')}`}>
      <div className="pmo-main">
        <section className={`pmo-goal${head.tone === 'minus' ? ' is-minus' : ''}`} aria-labelledby="pmo-goal-k" data-remainder={data.remainder.yen ?? ''}
          ref={(el) => { refs.current.goal = el; }}>
          <div className="pmo-k" id="pmo-goal-k"><b>{head.label}</b>{head.tags.map((tag) => <span key={tag.text} className={`pmo-tag${tag.stop ? ' is-stop' : ''}${tag.fill ? ' is-fill' : ''}`}>{tag.text}</span>)}</div>
          <div className="pmo-big">{head.valueText}</div>
          {band && <Band band={band} />}
        </section>

        <ol className="pmo-chain" aria-label="段">
          {chain.map((step) => (
            <li key={step.key} className={`is-${step.tone}`} aria-current={step.key === data.now ? 'step' : undefined}>
              {step.pressable
                ? <button type="button" onClick={() => jump(step.key)}><span aria-hidden="true">{step.glyph}</span>{step.label}</button>
                : <span className="pmo-step-off" aria-disabled="true"><span aria-hidden="true">{step.glyph}</span>{step.label}</span>}
            </li>
          ))}
        </ol>

        {cards.length > 0 && (
          <div className="pmo-cards">
            {cards.map((card, index) => (
              <section key={card.kind} className={`pmo-card${index === nowIndex ? ' is-now' : ''}`} ref={(el) => { refs.current[`card:${card.kind}`] = el; }}
                aria-label={card.title} data-stop={card.kind}>
                <h2><span>{card.title}{card.closed && <span className={`pmo-tag${card.closed.state === 'closed' ? ' is-fill' : ''}`}>締め{card.closed.no}</span>}
                  <Tags tags={card.tags ?? []} /></span>{card.value && <span className={`pmo-r${card.valueStop ? ' is-stop' : ''}`}>{card.value}</span>}</h2>
                {card.sub && <p className="pmo-sub">{card.sub}</p>}
                {card.kind === 'hand' ? (
                  <HandRows card={card} busy={busy} items={handItems} notice={handNotice} done={handDone} onAct={handAct} onFix={onHandFix} />
                ) : card.kind === 'alloc' && editing ? (
                  <>
                    {/* 超過のあいだは行き先を分けないので、負担の行（条件の版の赤字の負担から）を読むだけで出し、「決める」だけを置く */}
                    {amounts?.state === 'over' && <ReadRows rows={card.rows} />}
                    <AllocEditor form={form} amounts={amounts} partners={partners} works={termsData?.works ?? []} items={items} notice={closeNotice} busy={busy} done={done}
                      editable={amounts?.state !== 'over'} showCheck={showCheck}
                      canFix={(fix) => (fix === 'left_to_company' || fix === 'over_from_company' ? canFixLeft(form, amounts) : true)}
                      onRow={onRow} onRemove={onRemove} onAdd={onAdd} onFix={onFix} onCheck={onCheck} onDecide={decide} />
                  </>
                ) : (
                  <>
                    <ReadRows rows={card.rows} />
                    {card.lines.length > 0 && (
                      <ul className="pmo-lines">
                        {card.lines.map((line) => <li key={line.id}><span className="pmo-who">{line.who}<span>{line.meta}</span></span><b>{line.amount}</b></li>)}
                        {card.more > 0 && <li className="pmo-more">ほか {card.more}行</li>}
                      </ul>
                    )}
                    <div className="pmo-actions">{card.actions.map((action) => <button key={`${action.reopen ? 'reopen' : action.page ?? action.view}:${action.workId ?? ''}`}
                      type="button" className={`pmo-btn${!action.reopen && index === nowIndex ? ' is-fill' : ''}`} onClick={() => go(action)}>{action.label}</button>)}</div>
                    {card.kind === 'alloc' && done && <p className="pmo-done" role="status">{done}</p>}
                  </>
                )}
              </section>
            ))}
          </div>
        )}
      </div>

      <section className="pmo-aside" aria-label="内訳">
        <details ref={(el) => { refs.current['d-budget'] = el; }}>
          <summary><span className="pmo-s">予算書</span>{details.budget.tag && <span className="pmo-tag">{details.budget.tag}</span>}<span className="pmo-v">{details.budget.total}</span></summary>
          <div className="pmo-in">
            {details.budget.rows.length ? (
              <div className="pmo-scroll"><table className="pmo-calc" aria-label="区分ごとの予算と実費">
                <thead><tr><th scope="col">区分</th><th scope="col">予算</th><th scope="col">実費</th><th scope="col">差</th></tr></thead>
                <tbody>{details.budget.rows.map((row) => <tr key={row.key}><th scope="row">{row.label}</th><td>{row.budget}</td><td>{row.actual}{row.unconfirmed && <span className="pmo-un">{row.unconfirmed}</span>}</td>
                  <td className={row.minus ? 'is-minus' : ''}>{row.diff}</td></tr>)}</tbody>
              </table></div>
            ) : <p className="pmo-sub">—</p>}
          </div>
        </details>
        <details ref={(el) => { refs.current['d-actual'] = el; }}>
          <summary><span className="pmo-s">実費</span><span className="pmo-v">{details.actual.total}</span></summary>
          <div className="pmo-in">
            <table className="pmo-calc" aria-label="実費"><tbody>
              {details.actual.rows.map((row) => <tr key={row.key} className={row.stop ? 'is-stop' : ''}><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}
              {details.actual.works.map((row) => <tr key={row.key} className="pmo-subrow"><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}
            </tbody></table>
          </div>
        </details>
        <details>
          <summary><span className="pmo-s">残金の式</span><span className="pmo-v">{details.formula.total}</span></summary>
          <div className="pmo-in">
            <table className="pmo-calc" aria-label="残金の式"><tbody>
              {details.formula.rows.map((row) => <tr key={row.key} className={row.eq ? 'is-eq' : row.stop ? 'is-stop' : ''}><td className="pmo-op">{row.op}</td><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}
            </tbody></table>
          </div>
        </details>
        {details.keep && (
          <details>
            <summary><span className="pmo-s">会社に残る</span><Tags tags={details.keep.tags} /><span className="pmo-v">{details.keep.total}</span></summary>
            <div className="pmo-in">
              <table className="pmo-calc" aria-label="会社に残る額"><tbody>
                {details.keep.rows.map((row) => <tr key={row.key} className={row.eq ? 'is-eq' : row.sub ? 'pmo-subrow' : ''}><td className="pmo-op">{row.op}</td>
                  <th scope="row">{row.label}</th><td className={row.minus ? 'is-minus' : ''}>{row.value}</td></tr>)}
              </tbody></table>
            </div>
          </details>
        )}
        {closings && (
          <details ref={(el) => { refs.current['d-closings'] = el; }}>
            <summary><span className="pmo-s">締め</span><span className="pmo-v">{closings.total}</span></summary>
            <div className="pmo-in">
              <table className="pmo-calc" aria-label="締めの記録"><tbody>
                {closings.rows.map((row) => <tr key={row.key} className={row.current ? 'is-eq' : 'pmo-subrow'}><th scope="row">{row.label}<span className="pmo-at">{row.at}</span></th><td>{row.remainder}</td>
                  <td className="pmo-two"><span>会社に残る</span> <span>{row.keep}</span></td></tr>)}
              </tbody></table>
            </div>
          </details>
        )}
        {data.project.contractProduction && (
          <button type="button" className="pmo-open" onClick={() => onOpenPlBs?.()}>
            <span className="pmo-s">PL・BS</span><span className="pmo-tag">試算</span><span className="pmo-v" aria-hidden="true">›</span>
          </button>
        )}
      </section>
    </div>
  );
}
