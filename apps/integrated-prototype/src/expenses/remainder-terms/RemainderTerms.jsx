// 取り分の条件を入れる画面（案件の「お金」の下の「条件」。`?p=money&project=<案件ID>&view=terms`。会社ルートの plans/2026-11-28-production-money-line.md の手順7）。
// 形は代表が承認したモック plans/_mocks/2026-11-28-production-money-line/20-terms.html（いちばん上に「あと N」と10の枠、欄は契約書の並び、
// 「契約書で確かめた」と「版を足す」はスマホと iPad で下に固定）。要件 FR-EXP-REMAIN-003〜017・028・041〜044。行き先の節は、欄のままの版の
// 取り分の額（割合の行の円・残り・会社に残る額。超過は赤字の節に負担の額）をその場で出す（計画の手順8。FR-EXP-REMAIN-037・041）。
// 決まり（割合の和・受け手の選び忘れ・原本なしの確かめ・超過か判定できないあいだの個人とプール）は先回りして書かず、外れた操作のときだけその場所に出す（ui-guidelines §10）。
// 判定は受け口と同じ純関数（remainder-terms-model の normalizeTermsInput）を screen model から呼ぶ。版を足せるのは管理者の人のログインだけで、
// ほかの人には欄を施錠して出す（ui-guidelines §6）。制作委託費の率は受託制作の契約の版が持ち、ここで直すと契約の版が1つ増える
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {isApiError} from '../../ui/api-client.mjs';
import {
  ACCOUNT_LABELS, DEFICIT_LABELS, HOLDING_LABELS, KIND_LABELS, LEGAL_LABELS, PLACEMENT_LABELS, ROLE_LABELS, SELF_VALUE,
  amountsUnderTexts, canTakeOverFromCompany, deficitRowsText, destinationWithholding, destinationYenText, emptyDestination, emptyFee, emptyParty, feeTotalText,
  feeWithholding, fixShareTotal, formAmounts, formFromTerms, formOwnShare, goalBoxes, overageNotice, partyLabel, rateCard, rateVersionBody, remainderHeadText,
  shareTotalText, termsProblems,
} from './remainder-terms-screen-model.mjs';
import {overageJudgement} from './remainder-terms-model.mjs';
import './remainder-terms.css';

const Err = ({item, onFix, fixLabel}) => (
  <div className="rmt-err" role="alert">
    <span>{item.tag && <span className="rmt-tag">{item.tag}</span>}{item.text}</span>
    {onFix && fixLabel && <button type="button" className="rmt-btn is-small" onClick={onFix}>{fixLabel}</button>}
  </div>
);

function Seg({label, value, options, onChange, disabled}) {
  return (
    <div className={`rmt-seg${value ? ' is-set' : ''}`} role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} disabled={disabled} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

function Pick({label, value, options, onChange, disabled, two = false}) {
  return (
    <div className={`rmt-pick${two ? ' is-two' : ''}${value ? ' is-set' : ''}`} role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} disabled={disabled} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export default function RemainderTerms({request, projectId, onNavigate, onOpenMoney}) {
  const [data, setData] = useState(null), [money, setMoney] = useState(null), [docs, setDocs] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [form, setForm] = useState(null);
  const [inherited, setInherited] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [shown, setShown] = useState({});
  const [notice, setNotice] = useState(null), [saved, setSaved] = useState(null), [busy, setBusy] = useState(false);
  const [rateOpen, setRateOpen] = useState(false), [rateText, setRateText] = useState(''), [rateError, setRateError] = useState(null);
  const refs = useRef({});

  const load = useCallback(async ({keepForm = false} = {}) => {
    try {
      const [terms, view] = await Promise.all([request(`/expenses/projects/${projectId}/remainder-terms`), request(`/expenses/projects/${projectId}/money`)]);
      let list = [];
      try {
        list = (await request('/source-documents?kind=contract')).items ?? [];
      } catch (error) {
        if (!(isApiError(error) && error.status === 403)) throw error;
      }
      setData(terms); setMoney(view); setDocs(list); setLoadError(null);
      if (!keepForm) {
        const next = formFromTerms(terms.current);
        // 確かめたあとに契約の版が足された版は、印を引き継がない（確かめ直して版を足す。要確認5）
        next.contractChecked = Boolean(terms.current?.contractChecked) && !terms.contractStale;
        setForm(next); setInherited(next.contractChecked); setDirty(false); setShown({});
      }
    } catch (error) {
      setLoadError(error);
    }
  }, [request, projectId]);
  useEffect(() => { load(); }, [load]);

  const partners = data?.partners ?? [];
  const contract = data?.contract ?? null;
  const contractSummary = contract && {versionNo: contract.versionNo, markupBps: contract.markupBps, feeYen: contract.feeYen, complete: contract.complete};
  const goal = useMemo(() => (form ? goalBoxes(form, {partners, contract: contractSummary, saved: Boolean(data?.latestVersionNo) && !dirty}) : null),
    [form, partners, contractSummary?.versionNo, contractSummary?.markupBps, data?.latestVersionNo, dirty]);

  if (loadError && !data) return <Notice error={loadError} onRetry={() => load()} retryLabel="読み直す" />;
  if (!data || !form || !money) return <p aria-busy="true">読込中…</p>;

  const canWrite = data.canWrite;
  const remainder = money.remainder;
  // 超過か（FR-EXP-REMAIN-028）。いまの欄のままの版の自社の取り分で、受け口と同じ判定をする（判定できなければ unknown）
  const formShare = formOwnShare(form, {partners, contract: contractSummary});
  const judgement = overageJudgement({remainder, ownShare: formShare});
  // 欄のままの版の取り分の額（お金の1枚と同じ式。FR-EXP-REMAIN-041）と、行き先の節の見出しの右の残金
  const amounts = formAmounts(form, {money, partners, contract: contractSummary});
  const head = remainderHeadText(amounts);
  const under = amountsUnderTexts(amounts);
  const burden = deficitRowsText(amounts, form, partners);
  // 欄を直す（読み込んだ版の「確かめた」は、直したら外す。直した版に確かめた印を自動で付けない）
  const edit = (next, card) => {
    setForm(inherited ? {...next, contractChecked: false} : next);
    if (inherited) setInherited(false);
    setDirty(true); setSaved(null); setNotice(null);
    if (card) setShown((s) => { const copy = {...s}; delete copy[card]; return copy; });
  };
  const setRow = (list, index, patch, card) => edit({...form, [list]: form[list].map((row, i) => (i === index ? {...row, ...patch} : row))}, card);
  const removeRow = (list, index, card) => edit({...form, [list]: form[list].filter((_, i) => i !== index)}, card);
  const invalid = (card, at) => (shown[card] ?? []).some((item) => item.at.includes(at));
  const go = (card) => {
    const el = refs.current[card];
    if (!el) return;
    el.scrollIntoView?.({block: 'center', behavior: 'smooth'});
    el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
    setTimeout(() => el.querySelector('select,input,button')?.focus?.({preventScroll: true}), 250);
  };

  const removeParty = (index) => {
    const gone = form.parties[index].key;
    edit({...form, parties: form.parties.filter((_, i) => i !== index),
      fees: form.fees.map((f) => (f.party === gone ? {...f, party: ''} : f)), destinations: form.destinations.map((d) => (d.party === gone ? {...d, party: ''} : d))}, 'parties');
  };
  const addDestination = (kind) => {
    // 外れた操作: 超過のあいだと、超過か判定できないあいだに個人・プールを足す（FR-EXP-REMAIN-028。負担を入れていても足せない）
    const notice = kind === 'company' ? null : overageNotice(judgement, kind, {ownShare: formShare});
    if (notice) { setShown((s) => ({...s, destinations: [notice]})); return; }
    edit({...form, destinations: [...form.destinations, emptyDestination(kind)]}, 'destinations');
  };
  const toggleCheck = (checked) => {
    // 外れた操作: 原本を選ばずに確かめた
    if (checked && !form.sourceDocumentId) { setShown((s) => ({...s, save: [{kind: 'check_without_document', text: '原本が未選択', fix: 'document', at: []}]})); return; }
    setShown((s) => { const copy = {...s}; delete copy.save; return copy; });
    setInherited(false);
    setForm({...form, contractChecked: checked}); setDirty(true); setSaved(null);
  };

  async function save() {
    setNotice(null); setSaved(null);
    const checked = termsProblems(form, {previousVersionNo: data.latestVersionNo ?? 0, partners});
    if (!checked.ok) {
      setShown(checked.cards);
      if (checked.otherErrors.length) setNotice({tone: 'error', message: checked.otherErrors.join('。')});
      const first = ['parties', 'fees', 'destinations', 'deficit', 'save'].find((card) => checked.cards[card]);
      if (first) refs.current[first]?.scrollIntoView?.({block: 'center', behavior: 'smooth'});
      return;
    }
    setBusy(true);
    try {
      const result = await request(`/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', body: checked.body});
      await load();
      setSaved(`版${result.versionNo} を足した${result.contractChecked ? '' : '（未確認）'}`);
      refs.current.goal?.scrollIntoView?.({block: 'start', behavior: 'smooth'});
    } catch (error) {
      const problems = isApiError(error) ? error.body?.details?.problems ?? [] : [];
      const overage = problems.filter((p) => p.kind === 'overage_destination');
      if (overage.length) {
        const kinds = [...new Set(overage.map((p) => p.destinationKind))];
        const notice = overageNotice(error.body?.details?.overage ?? {state: overage[0].state, reason: overage[0].reason ?? null, yen: null},
          kinds.length === 1 ? kinds[0] : null, {ownShare: formShare});
        if (notice) setShown((s) => ({...s, destinations: [notice]}));
      } else setNotice({error});
      if (isApiError(error) && error.status === 409 && !problems.length) await load({keepForm: true});
    } finally {
      setBusy(false);
    }
  }

  async function saveRate() {
    const built = rateVersionBody(contract, rateText);
    if (!built.ok) { setRateError(built.error); return; }
    setBusy(true);
    try {
      await request(`/planning/projects/${projectId}/contract-versions`, {method: 'POST', body: built.body});
      setRateOpen(false); setRateError(null);
      await load({keepForm: true});
    } catch (error) {
      setRateError(isApiError(error) && error.status === 400 ? error.message : null);
      if (!(isApiError(error) && error.status === 400)) setNotice({error});
    } finally {
      setBusy(false);
    }
  }

  const rate = rateCard(contract);
  const partyOptions = [[SELF_VALUE, '自社'], ...partners.map((p) => [`p:${p.id}`, p.name])];
  const chosenParties = form.parties.filter((p) => p.choice);
  const docOptions = [...docs.map((d) => [String(d.id), d.fileName])];
  if (form.sourceDocumentId && !docOptions.some(([v]) => v === form.sourceDocumentId)) docOptions.push([form.sourceDocumentId, `原本 ${form.sourceDocumentId}`]);
  const all = goal.left === 0;
  const cardErrors = (card, fixes = {}) => (shown[card] ?? []).map((item, i) => (
    <Err key={`${item.kind}${i}`} item={item} onFix={fixes[item.fix]?.run} fixLabel={fixes[item.fix]?.label} />
  ));
  const shareFixes = {
    share_rest_to_company: {label: '残りを会社へ', run: () => edit(fixShareTotal(form), 'destinations')},
    share_over_from_company: canTakeOverFromCompany(form) ? {label: '多い分を会社から引く', run: () => edit(fixShareTotal(form), 'destinations')} : null,
    // 超過か判定できないときの一手（自社の取り分の欄・お金の1枚・読み直し）
    go_fees: {label: 'フィーへ', run: () => go('fees')},
    go_rate: {label: '内外・率へ', run: () => go('rate')},
    open_money: onOpenMoney ? {label: 'お金へ', run: onOpenMoney} : null,
    reload: {label: '読み直す', run: () => load({keepForm: true})},
  };

  return (
    <div className="rmt" data-page="remainder-terms" data-ready={`${projectId}:${data.latestVersionNo ?? 0}`}>
      <header className="rmt-head">
        <span className="rmt-t">{data.project.title}</span>
        <nav className="rmt-crumb" aria-label="現在地"><button type="button" className="rmt-link" onClick={onOpenMoney}>お金</button> › 条件</nav>
      </header>

      <div className="rmt-side">
        <section className="rmt-goal" aria-labelledby="rmt-goal-k" ref={(el) => { refs.current.goal = el; }}>
          <div className="rmt-k" id="rmt-goal-k"><b>条件</b>
            {all ? <span className="rmt-tag is-fill">確かめた</span> : data.latestVersionNo ? <span className="rmt-tag">版{data.latestVersionNo}{dirty ? ' を直し中' : ''}</span> : null}
          </div>
          <div className="rmt-big">{all ? `版${data.latestVersionNo}` : `あと ${goal.left}`}</div>
          <ol className="rmt-boxes" aria-label="欄">
            {goal.boxes.map((box) => (
              <li key={box.key} className={box.filled ? 'is-on' : ''}>
                <button type="button" aria-label={`${box.label} ${box.filled ? '入った' : 'まだ'}`} onClick={() => go(box.card)}>
                  <span aria-hidden="true">{box.filled ? '✓' : '○'}</span>{box.label}
                </button>
              </li>
            ))}
          </ol>
        </section>

        <div className="rmt-act" ref={(el) => { refs.current.save = el; }}>
          {cardErrors('save', {document: {label: '原本を選ぶ', run: () => go('document')}})}
          {notice && <Notice {...notice} />}
          {canWrite ? (
            <div className="rmt-bar">
              <label className={`rmt-check${form.contractChecked ? ' is-on' : ''}`}>
                <input type="checkbox" checked={form.contractChecked} onChange={(event) => toggleCheck(event.target.checked)} /><span>契約書で確かめた</span>
              </label>
              <button type="button" className="rmt-btn is-fill" disabled={busy} onClick={save}>{busy ? '足しています…' : '版を足す'}</button>
            </div>
          ) : <p className="rmt-lock">版を足すのは管理者（人のログイン）だけです</p>}
          {saved && <p className="rmt-done" role="status">{saved}</p>}
        </div>
      </div>

      <main className="rmt-main">
        <section className="rmt-card" ref={(el) => { refs.current.document = el; }} aria-labelledby="rmt-h-doc">
          <h2 id="rmt-h-doc"><span>原本</span></h2>
          <div className="rmt-doc">
            <select aria-label="原本" className={form.sourceDocumentId ? '' : 'is-empty'} value={form.sourceDocumentId} disabled={!canWrite}
              onChange={(event) => edit({...form, sourceDocumentId: event.target.value}, 'save')}>
              <option value=""></option>
              {docOptions.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
            </select>
            {form.sourceDocumentId && <button type="button" className="rmt-btn is-small is-quiet"
              onClick={() => onNavigate?.('原本の置き場', {doc: form.sourceDocumentId, open: form.sourceDocumentId})}>開く</button>}
          </div>
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.parties = el; }} aria-labelledby="rmt-h-parties">
          <h2 id="rmt-h-parties"><span>受け手</span></h2>
          <div className="rmt-rows">
            {form.parties.map((p, index) => {
              const partner = partners.find((x) => `p:${x.id}` === p.choice);
              const legal = p.legalForm || partner?.legalForm || '';
              return (
                <div className="rmt-row is-party" key={p.key}>
                  <select className={`rmt-p${p.choice ? '' : ' is-empty'}`} aria-label="取引先" value={p.choice} disabled={!canWrite}
                    aria-invalid={invalid('parties', `parties.${index}.choice`) || undefined}
                    onChange={(event) => setRow('parties', index, {choice: event.target.value, legalForm: ''}, 'parties')}>
                    <option value=""></option>
                    {partyOptions.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                  </select>
                  <select className={`rmt-r${p.role ? '' : ' is-empty'}`} aria-label="役" value={p.role} disabled={!canWrite}
                    onChange={(event) => setRow('parties', index, {role: event.target.value}, 'parties')}>
                    <option value=""></option>
                    {Object.entries(ROLE_LABELS).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                  </select>
                  {p.choice === SELF_VALUE
                    ? <span className="rmt-l" aria-hidden="true" />
                    : <div className="rmt-l"><Seg label="法人か個人か" value={legal === 'unverified' ? '' : legal} disabled={!canWrite || !partner}
                      options={Object.entries(LEGAL_LABELS)} onChange={(v) => setRow('parties', index, {legalForm: v}, 'parties')} /></div>}
                  {canWrite && <button type="button" className="rmt-rm" aria-label={`${partyLabel(p, partners) || '空'}の行を外す`} onClick={() => removeParty(index)}>外す</button>}
                </div>
              );
            })}
          </div>
          {cardErrors('parties')}
          {canWrite && <div className="rmt-adds is-one"><button type="button" className="rmt-btn" onClick={() => edit({...form, parties: [...form.parties, emptyParty()]}, 'parties')}>＋ 受け手</button></div>}
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.rate = el; }} aria-labelledby="rmt-h-rate">
          <h2 id="rmt-h-rate"><span>制作委託費</span>{rate.tag && <span className="rmt-tag">{rate.tag}</span>}</h2>
          <div className="rmt-rate">
            <span className={`rmt-v${rate.rate ? '' : ' is-none'}`}>{rate.rate}</span>
            <span className="rmt-amt">{rate.fee && <b>{rate.fee}</b>}</span>
            {canWrite && <button type="button" className="rmt-btn is-small" aria-expanded={rate.action === 'edit' ? rateOpen : undefined}
              onClick={() => {
                if (rate.action === 'navigate') { onNavigate?.('企画・作品', {}); return; }
                setRateOpen(!rateOpen); setRateText(contract?.markupBps === null ? '' : rate.rate.replace('%', '')); setRateError(null);
              }}>{rate.actionLabel}</button>}
          </div>
          {rateOpen && (
            <div className="rmt-edit">
              <label className="rmt-label" htmlFor="rmt-rate-in">制作委託費率</label>
              <input id="rmt-rate-in" className="rmt-in" inputMode="decimal" value={rateText} aria-invalid={rateError ? true : undefined}
                onChange={(event) => { setRateText(event.target.value); setRateError(null); }} onKeyDown={(event) => { if (event.key === 'Enter') saveRate(); }} />
              <span>%</span>
              <button type="button" className="rmt-btn is-small is-fill" disabled={busy} onClick={saveRate}>契約の版を足す</button>
            </div>
          )}
          {rateError && <div className="rmt-err" role="alert"><span>{rateError}</span></div>}
          <div className="rmt-inout">
            <span>予算書の</span>
            <Seg label="予算書の内か外か" value={form.feePlacement} disabled={!canWrite} options={Object.entries(PLACEMENT_LABELS)}
              onChange={(v) => edit({...form, feePlacement: v})} />
          </div>
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.account = el; }} aria-labelledby="rmt-h-account">
          <h2 id="rmt-h-account"><span>口座</span></h2>
          <Pick label="制作費を受け取る口座" two value={form.receivingAccount} disabled={!canWrite} options={Object.entries(ACCOUNT_LABELS)}
            onChange={(v) => edit({...form, receivingAccount: v})} />
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.fees = el; }} aria-labelledby="rmt-h-fees">
          <h2 id="rmt-h-fees"><span>フィー</span>{feeTotalText(form) && <span className="rmt-r">計 {feeTotalText(form)}</span>}</h2>
          <div className="rmt-rows">
            {form.fees.map((f, index) => (
              <div className="rmt-row is-fee" key={f.key}>
                <select className={`rmt-w${f.party ? '' : ' is-empty'}`} aria-label="フィーの受け手" value={f.party} disabled={!canWrite}
                  aria-invalid={invalid('fees', `fees.${index}.party`) || undefined} onChange={(event) => setRow('fees', index, {party: event.target.value}, 'fees')}>
                  <option value=""></option>
                  {chosenParties.map((p) => <option key={p.key} value={p.key}>{partyLabel(p, partners)}</option>)}
                </select>
                <div className="rmt-y rmt-yen"><input className="rmt-in" inputMode="numeric" aria-label="定額" value={f.yen} disabled={!canWrite}
                  aria-invalid={invalid('fees', `fees.${index}.yen`) || undefined} onChange={(event) => setRow('fees', index, {yen: event.target.value}, 'fees')} /><span>円</span></div>
                {feeWithholding(f, form) && <span className="rmt-wh"><span className="rmt-tag">源泉 確定前</span></span>}
                {canWrite && <button type="button" className="rmt-rm" aria-label="フィーの行を外す" onClick={() => removeRow('fees', index, 'fees')}>外す</button>}
              </div>
            ))}
          </div>
          {cardErrors('fees')}
          {canWrite && <div className="rmt-adds is-one"><button type="button" className="rmt-btn" onClick={() => edit({...form, fees: [...form.fees, emptyFee()]}, 'fees')}>＋ フィー</button></div>}
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.destinations = el; }} aria-labelledby="rmt-h-dest">
          <h2 id="rmt-h-dest"><span>行き先</span>{head && <span className={`rmt-r${head.red ? ' is-red' : ''}`}>{head.text}{head.tag && <span className="rmt-tag">{head.tag}</span>}</span>}</h2>
          <div className="rmt-rows">
            {form.destinations.map((d, index) => (
              <div className={`rmt-row is-dest is-${d.kind}`} key={d.key}>
                <span className="rmt-kind">{KIND_LABELS[d.kind]}</span>
                <div className="rmt-who">
                  {d.kind === 'company' && <span className="rmt-self">自社</span>}
                  {d.kind === 'person' && (
                    <select className={d.party ? '' : 'is-empty'} aria-label="個人の受け手" value={d.party} disabled={!canWrite}
                      aria-invalid={invalid('destinations', `destinations.${index}.party`) || undefined}
                      onChange={(event) => setRow('destinations', index, {party: event.target.value}, 'destinations')}>
                      <option value=""></option>
                      {chosenParties.filter((p) => p.choice !== SELF_VALUE).map((p) => <option key={p.key} value={p.key}>{partyLabel(p, partners)}</option>)}
                    </select>
                  )}
                  {d.kind === 'pool' && (
                    <select className={d.poolTarget ? '' : 'is-empty'} aria-label="プールの送り先" value={d.poolTarget} disabled={!canWrite}
                      onChange={(event) => setRow('destinations', index, {poolTarget: event.target.value}, 'destinations')}>
                      <option value=""></option>
                      {(data.works ?? []).map((w) => <option key={w.id} value={String(w.id)}>{w.title}</option>)}
                      <option value="undecided">未定</option>
                    </select>
                  )}
                </div>
                <div className="rmt-a">
                  <input className="rmt-in" inputMode="decimal" aria-label={`${KIND_LABELS[d.kind]}の${d.mode === 'pct' ? '割合' : '額'}`} value={d.value} disabled={!canWrite}
                    aria-invalid={invalid('destinations', `destinations.${index}.value`) || undefined}
                    onChange={(event) => setRow('destinations', index, {value: event.target.value}, 'destinations')} />
                  <span className="rmt-unit" role="group" aria-label="単位">
                    {[['pct', '%'], ['yen', '円']].map(([mode, text]) => <button key={mode} type="button" aria-pressed={d.mode === mode} disabled={!canWrite}
                      onClick={() => d.mode !== mode && setRow('destinations', index, {mode, value: ''}, 'destinations')}>{text}</button>)}
                  </span>
                  <span className="rmt-conv" data-yen={destinationYenText(amounts, index, form)}>{destinationYenText(amounts, index, form)}</span>
                </div>
                {destinationWithholding(d) && <span className="rmt-wh"><span className="rmt-tag">源泉 確定前</span></span>}
                {d.kind === 'pool' && <div className="rmt-h"><Seg label="持ち方" value={d.poolHolding} disabled={!canWrite} options={Object.entries(HOLDING_LABELS)}
                  onChange={(v) => setRow('destinations', index, {poolHolding: v}, 'destinations')} /></div>}
                {canWrite && <button type="button" className="rmt-rm" aria-label={`${KIND_LABELS[d.kind]}の行を外す`} onClick={() => removeRow('destinations', index, 'destinations')}>外す</button>}
              </div>
            ))}
          </div>
          {(shareTotalText(form) || under.left || under.keep) && (
            <div className="rmt-under">
              {shareTotalText(form) && <span>和 <b>{shareTotalText(form)}</b></span>}
              {under.left && <span className={under.left.stop ? 'is-stop' : ''}>{under.left.label} <b>{under.left.text}</b></span>}
              {under.keep && <span className="rmt-keep">会社に残る <b className={under.keep.minus ? 'is-stop' : ''}>{under.keep.text}</b></span>}
            </div>
          )}
          {cardErrors('destinations', shareFixes)}
          {canWrite && (
            <div className="rmt-adds">
              {['company', 'person', 'pool'].map((kind) => <button key={kind} type="button" className="rmt-btn" onClick={() => addDestination(kind)}>＋ {KIND_LABELS[kind]}</button>)}
            </div>
          )}
        </section>

        <section className="rmt-card" ref={(el) => { refs.current.deficit = el; }} aria-labelledby="rmt-h-deficit">
          <h2 id="rmt-h-deficit"><span>赤字</span></h2>
          <Pick label="赤字の負担" value={form.deficitBearing} disabled={!canWrite} options={Object.entries(DEFICIT_LABELS)}
            onChange={(v) => edit({...form, deficitBearing: v, parties: v === 'per_recipient' ? form.parties : form.parties.map((p) => ({...p, deficitShare: ''}))}, 'deficit')} />
          {burden.length > 0 && (
            <ul className="rmt-burden" aria-label="負担">
              {burden.map((row) => <li key={row.key}><span>{row.who}</span><b>{row.text}</b></li>)}
            </ul>
          )}
          {form.deficitBearing === 'per_recipient' && (
            <ul className="rmt-shares">
              {form.parties.map((p, index) => p.choice && (
                <li key={p.key}><span>{partyLabel(p, partners)}</span>
                  <input className="rmt-in" inputMode="decimal" aria-label={`${partyLabel(p, partners)}の負担の割合`} value={p.deficitShare} disabled={!canWrite}
                    onChange={(event) => setRow('parties', index, {deficitShare: event.target.value}, 'deficit')} /><span>%</span></li>
              ))}
            </ul>
          )}
          {cardErrors('deficit')}
        </section>
      </main>
    </div>
  );
}
