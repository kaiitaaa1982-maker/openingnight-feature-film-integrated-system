// 日程案の空き日の入力（出演者・場所ごと）。純関数（表は読まない）。
// 一度も触っていない名前は「未指定」のまま残し、推測で埋めない（FR-PROD-SCHED-077。日程案の受け口も未指定を断る）。
// 「全日空き」「どの日も不可」は人が名前ごとに明示する操作で、未指定を空きとみなすのではない。

// いまの候補日に対する1つの名前の状態: unset（未指定）・none（どの日も不可）・all（全日空き）・some（一部の日）
export function availabilityState(list, dates) {
  if (!Array.isArray(list)) return 'unset';
  const picked = new Set(list.filter((d) => dates.includes(d)));
  if (picked.size === 0) return 'none';
  return dates.every((d) => picked.has(d)) ? 'all' : 'some';
}

export const STATE_LABELS = Object.freeze({unset: '未指定', none: 'どの日も不可', all: '全日空き', some: '一部の日'});

// 名前ごとの空き日を置き換える（dates は候補日の配列。[] でどの日も不可）
export function setAvailable(availability, group, name, dates) {
  return {...availability, [group]: {...availability[group], [name]: [...new Set(dates)].sort()}};
}

// 1日ずつ付け外しする
export function toggleDate(availability, group, name, date, on) {
  const now = availability[group]?.[name] || [];
  return setAvailable(availability, group, name, on ? [...now, date] : now.filter((d) => d !== date));
}

// まだ未指定の名前だけを、人が押したときに全日空きにする（指定済みの名前は変えない）
export function fillUnset(availability, group, names, dates) {
  return names.reduce((next, name) => (Array.isArray(next[group]?.[name]) ? next : setAvailable(next, group, name, dates)), availability);
}

// 未指定の名前（日程案を作る前に、どれが残っているかを出す）
export function unsetNames(availability, entities) {
  return Object.entries(entities).flatMap(([group, names]) => names.filter((name) => !Array.isArray(availability[group]?.[name])).map((name) => ({group, name})));
}
