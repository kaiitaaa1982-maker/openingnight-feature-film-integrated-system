// 道路使用の依頼の上に出す7つの段と、いまの段ですること（road-use-guide-model.mjs）
import React from 'react';
import {GUIDE_STEPS, guideStep} from './road-use-guide-model.mjs';

export default function RoadUseGuide({view, editor, point}) {
  const {no, done} = guideStep({view, editor, point});
  const current = GUIDE_STEPS.find((s) => s.no === no);
  return (
    <div className="ru-guide">
      <ol className="ru-guide-steps" aria-label="道路使用の申請までの段">
        {GUIDE_STEPS.map((s) => (
          <li key={s.no} aria-current={s.no === no ? 'step' : undefined} className={s.no === no ? 'is-now' : s.no < no || done ? 'is-done' : ''}>
            <span className="ru-guide-no">{s.no}</span>{s.label}
          </li>
        ))}
      </ol>
      {/* 保存済みの依頼は「次にすること」の箱がすることを出すので、ここでは段だけを見せる（案A） */}
      {!view && <p className="ru-guide-text" role="status">{done ? '許可が出ました' : current.text}</p>}
    </div>
  );
}
