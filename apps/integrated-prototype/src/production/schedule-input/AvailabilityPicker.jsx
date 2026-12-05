// 日程案の空き日の入力（出演者・場所ごと）。名前ごとに状態（未指定・全日空き・どの日も不可・一部の日）を出し、
// 「全日空き」「どの日も不可」を1手で明示できる（FR-PROD-SCHED-077）。未指定は未指定のまま残し、日程案の受け口が断る。
import React from 'react';
import {availabilityState, fillUnset, setAvailable, STATE_LABELS, toggleDate, unsetNames} from './availability-model.mjs';

const GROUPS = [['cast', '出演者'], ['locations', '場所']];

export function AvailabilityPicker({entities, dates, availability, onChange}) {
  const left = unsetNames(availability, entities);
  return (
    <div className="workflow-availability">
      <p className={left.length ? 'workflow-warn' : 'note'}>
        {left.length ? `空き日が未指定の名前が${left.length}件あります（${left.slice(0, 3).map((x) => x.name).join('、')}${left.length > 3 ? ' ほか' : ''}）。名前ごとに選んでください。` : 'すべての名前の空き日を指定しました。'}
      </p>
      {GROUPS.map(([group, label]) => {
        const unset = entities[group].filter((name) => availabilityState(availability[group]?.[name], dates) === 'unset');
        return (
          <div key={group}>
            <h4>{label}の可用日</h4>
            {unset.length > 0 && dates.length > 0 && (
              <button type="button" className="text" onClick={() => onChange(fillUnset(availability, group, unset, dates))}>未指定の{label}{unset.length}件を全日空きにする</button>
            )}
            {entities[group].map((name) => {
              const state = availabilityState(availability[group]?.[name], dates);
              return (
                <fieldset key={name} className={`workflow-avail is-${state}`}>
                  <legend>{name}<span className="workflow-avail-state">{STATE_LABELS[state]}</span></legend>
                  {dates.map((date) => (
                    <label key={date}><input type="checkbox" checked={(availability[group]?.[name] || []).includes(date)} onChange={(e) => onChange(toggleDate(availability, group, name, date, e.target.checked))} />{date}</label>
                  ))}
                  <button type="button" className="text" disabled={!dates.length} onClick={() => onChange(setAvailable(availability, group, name, dates))}>全日空き</button>
                  <button type="button" className="text" onClick={() => onChange(setAvailable(availability, group, name, []))}>どの日も不可</button>
                </fieldset>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export default AvailabilityPicker;
