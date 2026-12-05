// 日々スケを表に起こした JSON を、取り込む前に確かめる純関数（会社ルートの plans/2026-11-06-r2-ingest.md の C）。
// 流れは「PDF → Claude が JSON に起こす → ここで形と中の食い違いを確かめる → 受け口に入れる」。AI を使わず決まりだけで判定する。
// 入れたあとの制作情報（入り・支度完了・バラしとシーン）の矛盾は call-sheet-check.mjs が見る。こちらは入れる前の JSON だけを見る。
// 言語 call-sheet/1 の形（型・必ず書く欄・選べる値・知らない欄）は call-sheet-language.mjs の定義が正本で、ここではその誤りに
// 手書きの決まりの誤りを重ねる。同じ場所（またはその上）を手書きの決まりが指していれば、定義の誤りは重ねて出さない。
// 形の見本は demo-fixtures/call-sheets/call-sheets-demo.json（架空）。
// 返すのは問題の一覧 [{sheet, row, field, message, path, allowed}]。sheet は file 名（無ければ「n枚目」）、row は 1 から数えた行の番号（rows は「n行目」、calls は「入りn」）、
// path は 0 から数えた JSON のパス（例 $.sheets[0].rows[2].cast）、allowed は何が許されるか。
import {CALL_SHEET_LANGUAGE_ID, SLOT_KINDS, WEEKDAYS, callSheetSchema} from './call-sheet-language.mjs';
import {allowedOf, pathText, schemaAt, shapeProblems, startsWithPath, valueText} from '../languages/language-problems-model.mjs';

export {CALL_SHEET_LANGUAGE_ID, SLOT_KINDS};
const WORK_FIELDS = ['projectCode', 'projectTitle', 'workCode', 'workTitle', 'unit'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isClock = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const absent = (value) => value === undefined || value === null;
// 名前（役・ロケ地のキー）は文字ならそのまま、ほかの値は表示できる形にして載せる（深い入れ子でも例外を出さない）
const nameText = (value) => (typeof value === 'string' ? (value.length > 60 ? `${value.slice(0, 60)}…` : value) : valueText(value));
const keyList = (label, keys) => (keys.length ? `${label}（${keys.join('・')}）` : `${label}（まだ1つも無い）`);
const ROW_KINDS = 'シーンの行（s を書く）・帯の行（slot と label を書く）・2回目の行（again: true と s と label を書く）のどれか1つ';

// YYYY-MM-DD で、暦に実在する日
export function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export const weekdayOf = (value) => WEEKDAYS[new Date(`${value}T00:00:00Z`).getUTCDay()];

export function formatProblem({sheet, row, field, message}) {
  const where = [sheet, row, field].filter(Boolean).join(' ');
  return where ? `${where}: ${message}` : message;
}

// formatProblem に場所（JSON のパス）と許される値を足した1行（道具が AI に返す）
export function describeProblem(problem) {
  const extra = [problem.path && `場所 ${problem.path}`, problem.allowed && `許される値: ${problem.allowed}`].filter(Boolean).join('。');
  return extra ? `${formatProblem(problem)}（${extra}）` : formatProblem(problem);
}

// 手書きの field（characters[1].key・groups.名前・date など。配列は 1 から）を、0 から数えた JSON のパスの部分にする
function fieldSegments(field) {
  if (!field) return [];
  if (field.startsWith('groups.')) return ['groups', field.slice('groups.'.length)];
  return field.split('.').flatMap((part) => {
    const indexed = /^(.+)\[(\d+)\]$/.exec(part);
    return indexed ? [indexed[1], Number(indexed[2]) - 1] : [part];
  });
}

// JSON のパスの部分を、手書きと同じ sheet・row・field の形にする
function fieldText(segments) {
  if (!segments.length) return null;
  if (segments[0] === 'groups' && segments.length > 1) return `groups.${segments.slice(1).join('.')}`;
  return segments.reduce((text, segment) => (typeof segment === 'number' ? `${text}[${segment + 1}]` : text ? `${text}.${segment}` : segment), '');
}

function placeOf(segments, source) {
  if (segments[0] !== 'sheets' || typeof segments[1] !== 'number') return {sheet: null, row: null, field: fieldText(segments)};
  const found = Array.isArray(source?.sheets) ? source.sheets[segments[1]] : undefined;
  const sheet = isObject(found) && isText(found.file) ? found.file : `${segments[1] + 1}枚目`;
  let rest = segments.slice(2), row = null;
  if ((rest[0] === 'rows' || rest[0] === 'calls') && typeof rest[1] === 'number') {
    row = rest[0] === 'rows' ? `${rest[1] + 1}行目` : `入り${rest[1] + 1}`;
    rest = rest.slice(2);
  }
  return {sheet, row, field: fieldText(rest)};
}

// 言語 call-sheet/1 の確かめ。定義（形）の誤りと手書きの決まりの誤りを、場所・何が悪いか・何が許されるかの一覧で返す（問題が無ければ []）
export function checkCallSheetJson(source) {
  const hand = handChecks(source);
  const problems = hand.map(({sheet, row, field, message, segments, allowed}) => ({sheet, row, field, message, path: pathText(segments),
    allowed: allowed ?? allowedOf(schemaAt(callSheetSchema, segments, source))}));
  for (const shape of shapeProblems(callSheetSchema, source)) {
    if (hand.some((h) => startsWithPath(shape.path, h.segments))) continue;
    problems.push({...placeOf(shape.path, source), message: shape.message, path: pathText(shape.path), allowed: shape.allowed});
  }
  return problems;
}

// 形では書けない食い違いと、定義より前からある手書きの決まり。segments は JSON のパスの部分、allowed は場所に合わせた許される値（無ければ定義から作る）
function handChecks(source) {
  const problems = [];
  const cursor = {sheet: null, list: null, item: null};
  const add = (sheet, row, field, message, allowed = null) => problems.push({sheet: sheet ?? null, row: row ?? null, field: field ?? null, message, allowed,
    segments: [...(sheet == null ? [] : ['sheets', cursor.sheet, ...(row == null ? [] : [cursor.list, cursor.item])]), ...fieldSegments(field)]});
  if (!isObject(source)) { add(null, null, null, 'JSON の一番外はオブジェクトにする'); return problems; }

  // 作品
  if (!isObject(source.work)) add(null, null, 'work', 'work（案件・作品・班）がない');
  else for (const field of WORK_FIELDS) if (!isText(source.work[field])) add(null, null, `work.${field}`, '空でない文字にする');

  // 役・グループ・ロケ地
  const characterKeys = new Set();
  if (!Array.isArray(source.characters)) add(null, null, 'characters', 'characters（役）の配列がない');
  else source.characters.forEach((c, index) => {
    const field = `characters[${index + 1}]`;
    if (!isObject(c)) { add(null, null, field, 'オブジェクトにする'); return; }
    if (!isText(c.key)) add(null, null, `${field}.key`, '空でない文字にする');
    else if (characterKeys.has(c.key)) add(null, null, `${field}.key`, `役 ${c.key} が2つある`, 'ほかの役と重ならない key');
    else characterKeys.add(c.key);
    if (!isText(c.name)) add(null, null, `${field}.name`, '空でない文字にする');
    for (const key of ['short', 'actor', 'group', 'note']) if (!absent(c[key]) && typeof c[key] !== 'string') add(null, null, `${field}.${key}`, '文字か null にする');
  });
  const groupNames = new Set();
  if (!absent(source.groups) && !isObject(source.groups)) add(null, null, 'groups', 'groups は {グループ名: [役]} にする');
  else for (const [name, members] of Object.entries(source.groups || {})) {
    groupNames.add(name);
    if (!Array.isArray(members) || !members.length) { add(null, null, `groups.${name}`, '役の配列（1人以上）にする'); continue; }
    for (const key of members) if (!characterKeys.has(key)) add(null, null, `groups.${name}`, `役 ${nameText(key)} が characters にない`, keyList('characters の key', [...characterKeys]));
  }
  const locationKeys = new Set();
  if (!Array.isArray(source.locations) || !source.locations.length) add(null, null, 'locations', 'locations（ロケ地）を1つ以上にする');
  else source.locations.forEach((l, index) => {
    const field = `locations[${index + 1}]`;
    if (!isObject(l)) { add(null, null, field, 'オブジェクトにする'); return; }
    if (!isText(l.key)) add(null, null, `${field}.key`, '空でない文字にする');
    else if (locationKeys.has(l.key)) add(null, null, `${field}.key`, `ロケ地 ${l.key} が2つある`, 'ほかのロケ地と重ならない key');
    else locationKeys.add(l.key);
    if (!isText(l.name)) add(null, null, `${field}.name`, '空でない文字にする');
  });

  // cast・who のキー（役か @グループ）
  const castAllowed = () => [keyList('characters の key', [...characterKeys]), groupNames.size ? keyList('@グループ名', [...groupNames].map((g) => `@${g}`)) : null].filter(Boolean).join('、または ');
  const checkKeys = (sheet, row, field, keys) => {
    if (!Array.isArray(keys)) { add(sheet, row, field, '役の配列にする'); return; }
    for (const key of keys) {
      if (typeof key !== 'string' || !key) add(sheet, row, field, '役のキーは空でない文字にする');
      else if (key.startsWith('@') ? !groupNames.has(key.slice(1)) : !characterKeys.has(key)) add(sheet, row, field, `役 ${key} が characters・groups にない`, castAllowed());
    }
  };
  const checkClocks = (sheet, row, item) => {
    for (const field of ['start', 'end']) if (!absent(item[field]) && !isClock(item[field])) add(sheet, row, field, `時刻 ${valueText(item[field])} は HH:MM（00:00〜23:59）にする`);
    if (isClock(item.start) && isClock(item.end) && item.end <= item.start) add(sheet, row, 'end', `終わり ${item.end} が始まり ${item.start} より前か同じ`, `始まり ${item.start} より後の時刻`);
  };
  const checkSceneNos = (sheet, row, s) => {
    if (!Array.isArray(s) || !s.length) { add(sheet, row, 's', 'S# を1つ以上の配列にする'); return []; }
    if (s.some((no) => !isText(no))) { add(sheet, row, 's', 'S# は空でない文字にする'); return []; }
    return s;
  };

  if (!Array.isArray(source.sheets) || !source.sheets.length) { add(null, null, 'sheets', 'sheets（日々スケ）を1枚以上にする'); return problems; }
  const files = new Map(), versions = new Map();
  source.sheets.forEach((sheet, index) => {
    cursor.sheet = index;
    const name = isObject(sheet) && isText(sheet.file) ? sheet.file : `${index + 1}枚目`;
    if (!isObject(sheet)) { add(name, null, null, 'オブジェクトにする'); return; }
    if (!isText(sheet.file)) add(name, null, 'file', '原本の PDF のファイル名を入れる');
    else if (!/\.pdf$/i.test(sheet.file)) add(name, null, 'file', 'ファイル名は .pdf で終える');
    else if (files.has(sheet.file)) add(name, null, 'file', `ファイル名が ${files.get(sheet.file)} 枚目と同じ`, 'ほかの枚と重ならないファイル名');
    else files.set(sheet.file, index + 1);
    if (!absent(sheet.originPath) && typeof sheet.originPath !== 'string') add(name, null, 'originPath', '文字にする');
    if (!isText(sheet.stamp)) add(name, null, 'stamp', '版の印（仮・決など）を入れる');
    if (!isText(sheet.crew)) add(name, null, 'crew', '班を入れる');
    if (!isRealDate(sheet.date)) add(name, null, 'date', `日付 ${valueText(sheet.date)} は実在する YYYY-MM-DD にする`, '暦に実在する日の YYYY-MM-DD（例 "2026-11-02"）');
    else {
      if (sheet.weekday !== weekdayOf(sheet.date)) add(name, null, 'weekday', `曜日 ${valueText(sheet.weekday)} が ${sheet.date}（${weekdayOf(sheet.date)}）と合わない`, valueText(weekdayOf(sheet.date)));
      if (isText(sheet.stamp)) {
        const version = `${sheet.date}\u0000${sheet.stamp}`;
        if (versions.has(version)) add(name, null, 'stamp', `${sheet.date} の「${sheet.stamp}」が ${versions.get(version)} と2つある`, `${sheet.date} のほかの枚と重ならない版の印`);
        else versions.set(version, name);
      }
    }
    for (const field of ['sunrise', 'sunset']) if (!absent(sheet[field]) && !isClock(sheet[field])) add(name, null, field, `時刻 ${valueText(sheet[field])} は HH:MM（00:00〜23:59）にする`);
    if (absent(sheet.sunrise) !== absent(sheet.sunset)) add(name, null, 'sunset', '日の出と日の入りはそろえて入れる', '日の出と日の入りを両方書くか、両方とも書かない');
    for (const field of ['weather', 'departure', 'state']) if (!absent(sheet[field]) && typeof sheet[field] !== 'string') add(name, null, field, '文字にする');
    if (!absent(sheet.notes) && (!Array.isArray(sheet.notes) || sheet.notes.some((n) => typeof n !== 'string'))) add(name, null, 'notes', '文字の配列にする');

    if (!Array.isArray(sheet.rows)) add(name, null, 'rows', '行の配列にする');
    else {
      const seen = new Map();
      sheet.rows.forEach((row, rowIndex) => {
        cursor.list = 'rows'; cursor.item = rowIndex;
        const at = `${rowIndex + 1}行目`;
        if (!isObject(row)) { add(name, at, null, 'オブジェクトにする'); return; }
        const isSlot = !absent(row.slot), isAgain = !absent(row.again), hasScenes = !absent(row.s);
        if (isSlot && (isAgain || hasScenes)) { add(name, at, null, 'シーンの行・帯（slot）・2回目（again）のどれか1つにする', ROW_KINDS); return; }
        if (!isSlot && !isAgain && !hasScenes) { add(name, at, null, 'シーンの行（s）・帯（slot）・2回目（again）のどれでもない', ROW_KINDS); return; }
        checkClocks(name, at, row);
        if (isSlot) {
          if (!SLOT_KINDS.includes(row.slot)) add(name, at, 'slot', `帯の種類 ${valueText(row.slot)} は ${SLOT_KINDS.join('・')} のどれかにする`);
          if (!isText(row.label)) add(name, at, 'label', '帯の名前を入れる');
          return;
        }
        const sceneNos = checkSceneNos(name, at, row.s);
        if (!absent(row.cast)) checkKeys(name, at, 'cast', row.cast);
        if (isAgain) {
          if (row.again !== true) add(name, at, 'again', 'true にする');
          if (!isText(row.label)) add(name, at, 'label', '2回目の帯の名前を入れる');
          return;
        }
        if (!absent(row.pages) && (typeof row.pages !== 'number' || !Number.isFinite(row.pages) || row.pages < 0)) add(name, at, 'pages', '頁数は 0 以上の数か null にする');
        for (const field of ['dn', 'dnLabel', 'head', 'synopsis', 'team', 'note']) if (!absent(row[field]) && typeof row[field] !== 'string') add(name, at, field, '文字か null にする');
        if (!absent(row.continuous) && typeof row.continuous !== 'boolean') add(name, at, 'continuous', 'true か false にする（分からなければ書かない）', 'true・false・null');
        if (!absent(row.prep)) {
          checkKeys(name, at, 'prep', row.prep);
          // 準備が要る役は、この行に出る役だけ（@グループは役へ広げて比べる）
          const expand = (keys) => (Array.isArray(keys) ? keys : []).flatMap((k) => (typeof k === 'string' && k.startsWith('@') ? source.groups?.[k.slice(1)] ?? [] : [k]));
          const castSet = new Set(expand(row.cast));
          const outside = [...new Set(expand(row.prep))].filter((k) => typeof k === 'string' && characterKeys.has(k) && !castSet.has(k));
          if (outside.length) add(name, at, 'prep', `準備が要る役 ${outside.join('・')} がこの行の cast にいない`, keyList('この行の cast の役', [...castSet]));
        }
        if (!absent(row.loc) && !locationKeys.has(row.loc)) add(name, at, 'loc', `ロケ地 ${nameText(row.loc)} が locations にない`, keyList('locations の key', [...locationKeys]));
        for (const no of sceneNos) {
          if (seen.has(no)) add(name, at, 's', `S#${no} が ${seen.get(no)} と重なる（同じ日に同じシーンは1回。2回目は again にする）`, '同じ日に1回だけの S#。2回目は again: true の行にする');
          else seen.set(no, at);
        }
      });
    }

    // 入り時間は1日に1役1件（取り込みの表は撮影日×役で一意。2件目は取り込みが「入り時間が重複しています」で止める）。@グループは役へ広げて比べる
    const calledAt = new Map();
    if (!Array.isArray(sheet.calls)) add(name, null, 'calls', '入り時間の配列にする（無ければ []）');
    else sheet.calls.forEach((entry, callIndex) => {
      cursor.list = 'calls'; cursor.item = callIndex;
      const at = `入り${callIndex + 1}`;
      if (!isObject(entry)) { add(name, at, null, 'オブジェクトにする'); return; }
      if (!Array.isArray(entry.who) || !entry.who.length) add(name, at, 'who', '役を1つ以上の配列にする');
      else {
        checkKeys(name, at, 'who', entry.who);
        const roles = [...new Set(entry.who.flatMap((k) => (typeof k === 'string' && k.startsWith('@') ? source.groups?.[k.slice(1)] ?? [] : [k])))];
        const twice = roles.filter((k) => typeof k === 'string' && characterKeys.has(k) && calledAt.has(k));
        if (twice.length) add(name, at, 'who', `役 ${twice.join('・')} の入りが ${calledAt.get(twice[0])} と重なる（1日に1役1件）`, '1日に1役1件。2つ目の時刻は1件目の note に書く');
        for (const k of roles) if (!calledAt.has(k)) calledAt.set(k, at);
      }
      if (!absent(entry.time) && !isClock(entry.time)) add(name, at, 'time', `時刻 ${valueText(entry.time)} は HH:MM（00:00〜23:59）にする`);
      if (!absent(entry.ready) && typeof entry.ready !== 'boolean') add(name, at, 'ready', 'true か false にする');
      if (!absent(entry.place) && !locationKeys.has(entry.place)) add(name, at, 'place', `ロケ地 ${nameText(entry.place)} が locations にない`, keyList('locations の key', [...locationKeys]));
      for (const field of ['label', 'placeNote', 'note']) if (!absent(entry[field]) && typeof entry[field] !== 'string') add(name, at, field, '文字か null にする');
    });
  });
  return problems;
}

// 問題があれば投げる（一覧を全部メッセージに入れる）。取り込みの先頭で呼び、何も書かずに止める
export function assertCallSheetJson(source) {
  const problems = checkCallSheetJson(source);
  if (problems.length) {
    const error = new Error(`日々スケの JSON に ${problems.length} 件の問題があるので取り込まない:\n${problems.map((p) => `- ${formatProblem(p)}`).join('\n')}`);
    error.problems = problems;
    throw error;
  }
}
