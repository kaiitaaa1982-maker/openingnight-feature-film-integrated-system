// 言語 call-sheet/1 の評価セットの、言語ごとの部品。scripts/eval-language.mjs が使う。
// - paperOf: 正解の JSON と問題の付け足し（紙面にだけある行）から、日々スケの紙面の文字（PDF を読んだ結果に近いテキスト）を作る。
//   紙面は JSON の欄名を使わず、日々スケらしい日本語の見出しで書く（AI が欄名を写すだけにならないように）
// - factsOf・compareFacts: 答えの事実を正解と比べる。役・ロケ地の key は AI が自由に付けるので、名前でつないで比べる
// データは架空だけ（cases.json）。

export const promptTitle = '# 依頼: 日々スケの紙面を、言語 call-sheet/1 の JSON に起こす';

const KIND_WORDS = Object.freeze({move: '移動', meal: '食事', wrap: '撤収', prep: '準備', other: 'その他'});
const WEEKDAY_TEXT = (date, weekday) => `${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日（${weekday}）`;
// 紙面の時刻は先頭の0を落とす（9:00）。JSON は2桁（09:00）で書く決まりなので、写すときに直すことを試す
const clockText = (clock) => (clock ? clock.replace(/^0(\d)/, '$1') : '');
const span = (start, end) => (start || end ? `${clockText(start)}〜${clockText(end)}` : '');
const cell = (value) => (value === null || value === undefined ? '' : String(value));
const pagesText = (pages) => (pages === null || pages === undefined ? '' : `${pages}頁`);

function namesOf(answer, keys) {
  const byKey = new Map(answer.characters.map((c) => [c.key, c.name]));
  return (keys || []).map((key) => (key.startsWith('@') ? `${key.slice(1)}全員` : byKey.get(key) ?? key)).join('、');
}

function extra(lines, section) {
  return (lines || []).filter((line) => line.section === section).map((line) => line.text);
}

function sheetPaper(answer, sheet, index, extras, {hideNotes = false} = {}) {
  const own = (section) => extra(extras, section).concat(extra(extras, `${section}:${index}`));
  const out = [
    `━━━━ 日々スケジュール【${sheet.stamp}】 ━━━━`,
    `原本のファイル名: ${sheet.file}`,
    `作品: ${answer.work.workTitle}（作品コード ${answer.work.workCode}）　案件: ${answer.work.projectTitle}（案件コード ${answer.work.projectCode}）`,
    `撮影班: ${answer.work.unit}　この紙の班: ${sheet.crew}`,
    `撮影日: ${WEEKDAY_TEXT(sheet.date, sheet.weekday)}`,
  ];
  const weather = [sheet.weather && `天気 ${sheet.weather}`, sheet.sunrise && `日の出 ${clockText(sheet.sunrise)}`, sheet.sunset && `日の入り ${clockText(sheet.sunset)}`].filter(Boolean);
  if (weather.length) out.push(weather.join('　'));
  if (sheet.departure) out.push(`出発: ${sheet.departure}`);
  out.push(...own('header'), '', '■ 香盤', '| 時間 | シーン | 昼夜 | 尺 | 場所 | 内容 | 出演 | 撮影班 | 備考 |', '|---|---|---|---|---|---|---|---|---|');
  for (const row of sheet.rows) {
    if (row.slot) out.push(`| ${span(row.start, row.end)} | 〈${KIND_WORDS[row.slot]}〉${row.label} | | | | | | | |`);
    else if (row.again) out.push(`| ${span(row.start, row.end)} | S#${row.s.join('・')}（同日2回目）${row.label} | | | | | ${namesOf(answer, row.cast)} | ${cell(row.team)} | |`);
    else {
      const dn = [row.dn, row.dnLabel && `（${row.dnLabel}）`].filter(Boolean).join('');
      out.push(`| ${span(row.start, row.end)} | S#${row.s.join('・')} | ${dn} | ${pagesText(row.pages)} | ${cell(row.head)} | ${cell(row.synopsis)} | ${namesOf(answer, row.cast)} | ${cell(row.team)} | ${cell(row.note)} |`);
    }
  }
  out.push(...own('schedule'));
  out.push('', '■ 入り時間', '| 入り | 誰 | 場所 | 備考 |', '|---|---|---|---|');
  const placeName = new Map(answer.locations.map((l) => [l.key, l.name]));
  for (const call of sheet.calls) {
    const who = call.label ? `${call.label}（${namesOf(answer, call.who)}）` : namesOf(answer, call.who);
    const time = call.time ? clockText(call.time) : '（時間未定）';
    const place = [placeName.get(call.place), call.placeNote].filter(Boolean).join(' ');
    const note = [call.ready ? '支度済みで入り' : null, call.note].filter(Boolean).join('・');
    out.push(`| ${time} | ${who} | ${place} | ${note} |`);
  }
  out.push(...own('calls'));
  // hideNotes: 正解の連絡事項を紙面に出さない問題（紙面では別の所に書いてあり、AI が連絡事項へ移すかを試す）
  const notes = [...(hideNotes ? [] : sheet.notes || []), ...own('notes')];
  if (notes.length) out.push('', '■ 連絡事項', ...notes.map((note) => `・${note}`));
  return out.join('\n');
}

// 紙面の全体（枚の順。最後に出演とロケ地の一覧）
export function paperOf(testCase) {
  const {answer, paper = {}} = testCase;
  const extras = paper.extraLines || [];
  const sheets = answer.sheets.map((sheet, index) => sheetPaper(answer, sheet, index, extras, {hideNotes: paper.hideNotes === true}));
  const cast = answer.characters.map((c) => `・${c.name}${c.short && c.short !== c.name ? `（略 ${c.short}）` : ''}　${c.actor ? `演: ${c.actor}` : '演: （未定）'}${c.group ? `　${c.group}` : ''}${c.extra ? '　エキストラ' : ''}`);
  const groups = Object.entries(answer.groups || {}).map(([name, keys]) => `・${name}: ${namesOf(answer, keys)}`);
  const places = answer.locations.map((l) => `・${l.name}${l.address ? `　住所 ${l.address}` : ''}${l.green_room ? `　控え ${l.green_room}` : ''}${l.parking ? `　駐車場 ${l.parking}` : ''}${l.note ? `　${l.note}` : ''}`);
  return [
    ...sheets.flatMap((text) => [text, '']),
    '■ 出演者一覧', ...cast, ...extra(extras, 'cast'),
    ...(groups.length ? ['', '■ グループ', ...groups] : []),
    '', '■ ロケ地一覧', ...places, ...extra(extras, 'places'),
    '',
  ].join('\n');
}

// ---- 事実の比べ方 ----

const sorted = (list) => [...list].sort();
const orNull = (value) => (value === undefined ? null : value);

function nameMaps(doc) {
  const characters = Array.isArray(doc?.characters) ? doc.characters.filter((c) => c && typeof c === 'object') : [];
  const byKey = new Map(characters.map((c) => [c.key, c.name]));
  const groups = doc?.groups && typeof doc.groups === 'object' ? doc.groups : {};
  const names = (keys) => sorted((Array.isArray(keys) ? keys : []).flatMap((key) => (typeof key === 'string' && key.startsWith('@')
    ? (Array.isArray(groups[key.slice(1)]) ? groups[key.slice(1)] : [key]).map((k) => byKey.get(k) ?? `?${k}`)
    : [byKey.get(key) ?? `?${key}`])));
  const places = new Map((Array.isArray(doc?.locations) ? doc.locations : []).filter((l) => l && typeof l === 'object').map((l) => [l.key, l.name]));
  return {characters, names, places};
}

function rowFact(row, names) {
  if (row?.slot) return {kind: 'slot', slot: row.slot, start: orNull(row.start), end: orNull(row.end)};
  if (row?.again) return {kind: 'again', s: row.s ?? null, start: orNull(row.start), end: orNull(row.end), cast: names(row.cast)};
  return {kind: 'scene', s: row?.s ?? null, start: orNull(row?.start), end: orNull(row?.end), pages: orNull(row?.pages), cast: names(row?.cast)};
}

// 比べる事実（key に依らない形）
export function factsOf(doc) {
  const {characters, names, places} = nameMaps(doc);
  const sheets = Array.isArray(doc?.sheets) ? doc.sheets : [];
  return {
    work: {projectCode: doc?.work?.projectCode ?? null, workCode: doc?.work?.workCode ?? null, unit: doc?.work?.unit ?? null},
    characters: Object.fromEntries(sorted(characters.map((c) => c.name)).map((name) => [name, orNull(characters.find((c) => c.name === name)?.actor)])),
    locations: sorted([...places.values()]),
    sheets: sheets.map((sheet) => ({
      file: sheet?.file ?? null, stamp: sheet?.stamp ?? null, date: sheet?.date ?? null, weekday: sheet?.weekday ?? null, crew: sheet?.crew ?? null,
      sunrise: orNull(sheet?.sunrise), sunset: orNull(sheet?.sunset),
      rows: (Array.isArray(sheet?.rows) ? sheet.rows : []).map((row) => rowFact(row, names)),
      calls: sorted((Array.isArray(sheet?.calls) ? sheet.calls : []).map((call) => JSON.stringify({who: names(call?.who), time: orNull(call?.time), place: places.get(call?.place) ?? null, ready: call?.ready === true}))),
    })),
  };
}

// 正解と答えの事実の違い（[] なら合っている）。forbidden は答えに写してはいけない文字（お金・車両など、言語に入れないもの）
export function compareFacts(answer, expected, {forbidden = []} = {}) {
  const got = factsOf(answer), want = factsOf(expected);
  const out = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const key of Object.keys(want.work)) if (got.work[key] !== want.work[key]) out.push(`work.${key}`);
  if (!same(Object.keys(got.characters), Object.keys(want.characters))) out.push('役の名前');
  for (const [name, actor] of Object.entries(want.characters)) {
    if (Object.hasOwn(got.characters, name) && got.characters[name] !== actor) out.push(actor === null ? `役「${name}」の演じる人（無いのに埋めた）` : `役「${name}」の演じる人`);
  }
  if (!same(got.locations, want.locations)) out.push('ロケ地の名前');
  if (got.sheets.length !== want.sheets.length) out.push(`枚数（${got.sheets.length}／${want.sheets.length}）`);
  want.sheets.forEach((sheet, index) => {
    const mine = got.sheets[index];
    if (!mine) return;
    for (const key of ['file', 'stamp', 'date', 'weekday', 'crew', 'sunrise', 'sunset']) if (mine[key] !== sheet[key]) out.push(`${index + 1}枚目の ${key}`);
    if (mine.rows.length !== sheet.rows.length) out.push(`${index + 1}枚目の行数（${mine.rows.length}／${sheet.rows.length}）`);
    sheet.rows.forEach((row, rowIndex) => { if (mine.rows[rowIndex] && !same(mine.rows[rowIndex], row)) out.push(`${index + 1}枚目 ${rowIndex + 1}行目（${row.kind}）`); });
    if (!same(mine.calls, sheet.calls)) out.push(`${index + 1}枚目の入り時間`);
  });
  const text = JSON.stringify(answer ?? null);
  for (const token of forbidden) if (text.includes(token)) out.push(`写してはいけないもの「${token}」`);
  return out;
}
