export const weekdays = '日月火水木金土';
export function monthDays(month, shift = 0) {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number + shift, 0));
  const prefix = last.toISOString().slice(0, 7);
  return Array.from({length: last.getUTCDate()}, (_, i) => prefix + '-' + String(i + 1).padStart(2, '0'));
}
export function validDay(day) {
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}
export function participantLabel(event) {
  return event.participants?.length ? '参加者：' + event.participants.join('、') : '';
}

export function validSchedule(v) {
  if (v.participants !== undefined && (!Array.isArray(v.participants) || v.participants.length > 100 ||
      !v.participants.every(name => typeof name === 'string' && name.trim() === name && name.length > 0 && name.length <= 100))) return false;
  if (typeof v.title !== 'string' || !v.title.trim() || v.title.length > 160 ||
      !validDay(v.start_on) || !validDay(v.end_on) || v.start_on > v.end_on ||
      !v.day_details || typeof v.day_details !== 'object' || Array.isArray(v.day_details)) return false;
  return Object.entries(v.day_details).every(([day, detail]) =>
    validDay(day) && day >= v.start_on && day <= v.end_on && detail &&
    typeof detail.note === 'string' && detail.note.length <= 500 && typeof detail.tentative === 'boolean');
}
export function entriesOn(events, day) {
  return events.filter(event => event.start_on <= day && day <= event.end_on);
}
export function scheduleSheet(title, events, month, edition) {
  const months = [0, 1, 2].map(i => monthDays(month, i));
  const columns = months.flatMap((_, i) => ['日', '曜', '活動内容', '備考'].map((label, j) =>
    ({key: i + '-' + j, label, type: j === 0 ? 'date' : 'text', dateFormat: 'm/d', width: [9, 4, 24, 13][j], wrap: j >= 2})));
  const rows = Array.from({length: Math.max(...months.map(days => days.length))}, (_, i) => months.flatMap(days => {
    const day = days[i];
    if (!day) return ['', '', '', ''];
    const active = entriesOn(events, day);
    const activity = active.map(event => {
      const tentative = event.day_details[day]?.tentative;
      const label = day === event.start_on || day === months[0][0] || tentative ? event.title : '↓';
      return label + (tentative ? '（仮）' : '');
    });
    const notes = active.map(event => {
      const people = participantLabel(event);
      const note = [people, event.day_details[day]?.note].filter(Boolean).join('\n');
      return people && active.length > 1 ? event.title + '｜' + note : note;
    }).filter(Boolean);
    return [day, weekdays[new Date(day).getUTCDay()], activity.join('\n'), notes.join('\n')];
  }));
  return {name: month + 'から', title: '「' + title + '」仕上げスケジュール表（' + edition + '版）', compactCalendar: true, columns, rows, freezeCols: 0};
}
