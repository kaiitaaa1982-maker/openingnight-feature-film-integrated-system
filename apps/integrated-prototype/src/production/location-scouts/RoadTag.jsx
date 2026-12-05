// 地点の道路使用の札（ロケハンの画面の回る順と地点の表）。押すと、依頼なし・依頼中は地点の詳細、申請があれば許可申請のその申請を開く。
// 札の中身は scout-steps-model.mjs の roadTag が決める。赤は差戻だけ
import React from 'react';
import './scout-steps.css';

// canWrite が偽（読むだけの人・AI）のときは、依頼の無い地点の札を押せない文字「依頼なし」にする（押しても依頼を出せないため）
export default function RoadTag({tag, pointName = '', canWrite = true, onOpen}) {
  if (!tag) return null;
  if (tag.kind === 'none' && !canWrite) return <span className="ss-road is-none is-text">依頼なし</span>;
  const kindLabel = tag.kind === 'permit' ? '許可申請' : tag.kind === 'request' ? '依頼' : null;
  const name = `${pointName}の道路使用 ${kindLabel ? `${kindLabel} ` : ''}${tag.kind === 'none' ? '依頼する' : tag.label}${tag.more ? `（ほか${tag.more}件）` : ''}`;
  return (
    <button type="button" className={`ss-road${tag.kind === 'none' ? ' is-none' : ''}${tag.red ? ' is-red' : ''}`} aria-label={name} onClick={() => onOpen?.(tag)}>
      {kindLabel && <span className="ss-road-kind">{kindLabel}</span>}
      <span>{tag.label}</span>
      {tag.more > 0 && <span className="ss-road-kind">ほか{tag.more}</span>}
    </button>
  );
}
