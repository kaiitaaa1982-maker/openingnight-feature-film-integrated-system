// ロケハンの画面の上の4つの段（1 地点 → 2 回る順 → 3 道路使用 → 4 許可申請）。段ごとに件数を出す。4 は許可申請の画面へ移る。
// 段と件数の文字は scout-steps-model.mjs
import React from 'react';
import './scout-steps.css';
import {SCOUT_STEPS} from './scout-steps-model.mjs';

export default function ScoutSteps({step, counts = {}, onSelect, onOpenPermits}) {
  return (
    <nav className="ss-steps" aria-label="ロケハンから申請まで">
      <ol>
        {SCOUT_STEPS.map((item, index) => {
          const current = item.id === step;
          const out = item.id === 'permit';
          return (
            <li key={item.id}>
              <button type="button" aria-current={current ? 'step' : undefined} className={current ? 'is-current' : ''}
                onClick={() => (out ? onOpenPermits?.() : onSelect?.(item.id))}>
                <span className="ss-no">{index + 1}</span>
                <span className="ss-name">{item.label}{out && <span aria-hidden="true"> ↗</span>}</span>
                <span className={`ss-count${counts.alert?.[item.id] ? ' is-alert' : ''}`}>{counts[item.id] ?? '—'}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
