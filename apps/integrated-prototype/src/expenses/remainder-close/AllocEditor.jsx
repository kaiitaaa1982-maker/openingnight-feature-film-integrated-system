// お金の1枚の行き先のカードで、行を直して「決める」（締め）の欄（会社ルートの plans/2026-11-28-production-money-line.md の手順9。承認されたモック
// plans/_mocks/2026-11-28-production-money-line/10-remainder.html の行き先のカード）。要件 FR-EXP-REMAIN-024・037・041・042・044・046。
// 行の欄は条件の画面（RemainderTerms.jsx）と同じ欄の形（remainder-terms-screen-model の form）で持ち、「決める」で条件の版と締めの記録を同じ batch で足す
// （要確認2 の (b)）。決まりは先回りして書かず、「決める」を押して外れたときにだけ、その場所に何が外れたかと直し方の一手を出す（ui-guidelines §10）。
// 状態と送る本文は親（ProjectMoney.jsx）が持ち、ここは欄と知らせを出して、変えた欄と押した一手を親へ渡すだけ
import React from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {HOLDING_LABELS, KIND_LABELS, SELF_VALUE, amountsUnderTexts, destinationWithholding, destinationYenText, partyLabel, shareTotalText}
  from '../remainder-terms/remainder-terms-screen-model.mjs';

const FIX_LABELS = Object.freeze({left_to_company: '残りを会社へ', over_from_company: '多い分を会社から引く', confirm: '確かめる', tax: '実費で直す', budget: '予算書へ',
  terms: '条件へ'});

// editable が false（超過のあいだ。行き先を分けない）のときは行の欄を出さず、知らせと「決める」だけを出す
export default function AllocEditor({form, amounts, partners = [], works = [], items = [], canFix = () => true, notice = null, busy = false, done = null,
  editable = true, showCheck = false, onRow, onRemove, onAdd, onFix, onCheck, onDecide}) {
  const people = form.parties.filter((p) => p.choice && p.choice !== SELF_VALUE);
  const under = amountsUnderTexts(amounts);
  const total = shareTotalText(form);
  return (
    <div className="pmo-ed">
      {editable && <>
      <div className="pmo-ed-rows">
        {form.destinations.map((d, index) => (
          <div className={`pmo-ed-row is-${d.kind}`} key={d.key}>
            <span className="pmo-kind">{KIND_LABELS[d.kind]}</span>
            <div className="pmo-ed-who">
              {d.kind === 'company' && <span className="pmo-ed-self">自社</span>}
              {d.kind === 'person' && (
                <select aria-label="個人の受け手" className={d.party ? '' : 'is-empty'} value={d.party} onChange={(event) => onRow(index, {party: event.target.value})}>
                  <option value=""></option>
                  {people.map((p) => <option key={p.key} value={p.key}>{partyLabel(p, partners)}</option>)}
                </select>
              )}
              {d.kind === 'pool' && (
                <select aria-label="プールの送り先" className={d.poolTarget ? '' : 'is-empty'} value={d.poolTarget} onChange={(event) => onRow(index, {poolTarget: event.target.value})}>
                  <option value=""></option>
                  {works.map((w) => <option key={w.id} value={String(w.id)}>{w.title}</option>)}
                  <option value="undecided">未定</option>
                </select>
              )}
            </div>
            <div className="pmo-ed-a">
              <input className="pmo-ed-in" inputMode="decimal" aria-label={`${KIND_LABELS[d.kind]}の${d.mode === 'pct' ? '割合' : '額'}`} value={d.value}
                onChange={(event) => onRow(index, {value: event.target.value})} />
              <span className="pmo-ed-unit" role="group" aria-label="単位">
                {[['pct', '%'], ['yen', '円']].map(([mode, text]) => <button key={mode} type="button" aria-pressed={d.mode === mode}
                  onClick={() => d.mode !== mode && onRow(index, {mode, value: ''})}>{text}</button>)}
              </span>
              <span className="pmo-ed-conv">{destinationYenText(amounts, index, form)}</span>
            </div>
            <button type="button" className="pmo-ed-rm" aria-label={`${KIND_LABELS[d.kind]}の行を外す`} onClick={() => onRemove(index)}>外す</button>
            {d.kind === 'pool' && (
              <div className="pmo-ed-h" role="group" aria-label="持ち方">
                {Object.entries(HOLDING_LABELS).map(([value, text]) => <button key={value} type="button" aria-pressed={d.poolHolding === value}
                  onClick={() => onRow(index, {poolHolding: value})}>{text}</button>)}
              </div>
            )}
            {destinationWithholding(d) && <span className="pmo-ed-wh"><span className="pmo-tag">源泉 確定前</span></span>}
          </div>
        ))}
      </div>
      {(total || under.left || under.keep) && (
        <div className="pmo-ed-under">
          {total && <span>和 <b>{total}</b></span>}
          {under.left && <span className={under.left.stop ? 'is-stop' : ''}>{under.left.label} <b>{under.left.text}</b></span>}
          {under.keep && <span className="pmo-ed-keep">会社に残る <b className={under.keep.minus ? 'is-stop' : ''}>{under.keep.text}</b></span>}
        </div>
      )}
      <div className="pmo-ed-adds">
        {['company', 'person', 'pool'].map((kind) => <button key={kind} type="button" className="pmo-btn" onClick={() => onAdd(kind)}>＋ {KIND_LABELS[kind]}</button>)}
      </div>
      </>}
      {items.map((item, i) => (
        <div className="pmo-err" role="alert" key={`${item.kind}${i}`}>
          <span>{item.tag && <span className="pmo-tag is-stop">{item.tag}</span>}{item.text}</span>
          {item.fix && item.fix !== 'check' && canFix(item.fix) && <button type="button" className="pmo-btn is-small" onClick={() => onFix(item.fix)}>{FIX_LABELS[item.fix]}</button>}
        </div>
      ))}
      {showCheck && (
        <label className={`pmo-check${form.contractChecked ? ' is-on' : ''}`}>
          <input type="checkbox" checked={form.contractChecked} onChange={(event) => onCheck(event.target.checked)} /><span>契約書で確かめた</span>
        </label>
      )}
      {notice && <Notice {...notice} />}
      <button type="button" className="pmo-btn is-fill is-wide" disabled={busy} onClick={onDecide}>{busy ? '決めています…' : '決める'}</button>
      {done && <p className="pmo-done" role="status">{done}</p>}
    </div>
  );
}
