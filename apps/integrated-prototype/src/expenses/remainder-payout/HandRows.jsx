// お金の1枚の「渡す」のカードの中身（会社ルートの plans/2026-11-28-production-money-line.md の手順12。要件 FR-EXP-REMAIN-036・040・042・044・049〜051）。
// 行ごとに受け取り手・額・状態の札と押す所（渡す・経費へ・取り消す）、前の締めの差、外れた操作のときだけの知らせ（その場所に、何が外れたかと直し方の一手）。
// 行と札と押す所は純関数 remainder-payout-screen-model.mjs の handCard、知らせの語は handProblemItems が決める。書き込みは呼び出し側（ProjectMoney.jsx）が受け口へ送る
import React from 'react';
import {Notice} from '../../ui/Notice.jsx';
import {fixLabel} from './remainder-payout-screen-model.mjs';

const tagClass = (tag) => `pmo-tag${tag.stop ? ' is-stop' : ''}${tag.fill ? ' is-fill' : ''}`;
const TagList = ({tags}) => (tags.length ? <span>{tags.map((tag) => <span key={tag.text} className={tagClass(tag)}>{tag.text}</span>)}</span> : null);

export default function HandRows({card, busy = false, items = [], notice = null, done = null, onAct, onFix}) {
  const buttons = (row) => (row.actions.length > 0 && (
    <span className="pmo-do">
      {row.actions.map((action) => (
        <button key={`${action.kind}:${action.body?.payoutNo ?? ''}:${action.body?.closingNo ?? ''}`} type="button" disabled={busy}
          className={`pmo-btn is-small${action.primary ? ' is-fill' : ''}`} onClick={() => onAct?.(action, row)}>{action.label}</button>
      ))}
    </span>
  ));
  return (
    <>
      <ul className="pmo-hand" aria-label="渡す行">
        {card.rows.map((row) => (
          <li key={row.key} className={[row.kind === 'pool' ? 'is-pool' : '', row.actions.length ? 'has-do' : ''].filter(Boolean).join(' ') || undefined}
            data-state={row.state ?? row.kind}>
            <span className="pmo-kind">{row.kindLabel}</span>
            <span className="pmo-who">{row.who}<TagList tags={row.tags} /></span>
            <span className="pmo-amt"><b>{row.valueText}</b></span>
            {buttons(row)}
          </li>
        ))}
        {card.earlier.map((row) => (
          <li key={row.key} className={`is-earlier${row.actions.length ? ' has-do' : ''}`} data-state="earlier">
            <span className="pmo-kind">{row.kindLabel}</span>
            <span className="pmo-who">{row.who}<span className="pmo-parts">{row.parts.map((part) => <span key={part}>{part}</span>)}</span><TagList tags={row.tags} /></span>
            {buttons(row)}
          </li>
        ))}
      </ul>
      {items.map((item, i) => (
        <div className="pmo-err" role="alert" key={`${item.kind}${i}`}>
          <span>{item.text}</span>
          {item.fix && fixLabel(item.fix) && <button type="button" className="pmo-btn is-small" onClick={() => onFix?.(item.fix)}>{fixLabel(item.fix)}</button>}
        </div>
      ))}
      {notice && <Notice {...notice} />}
      {done && <p className="pmo-done" role="status">{done}</p>}
    </>
  );
}
