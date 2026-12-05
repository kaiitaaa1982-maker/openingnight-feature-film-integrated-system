// 日々スケの取り込みのあとの照合（call-sheet-verify.mjs の結果）を、画面で「何を何と照らし、どこがずれたか」が分かる形にする純関数（FR-PROD-SCHED-134）。
// 1. 4段の図（PDF → JSON → システム → 読み戻し）と、それぞれの段が確かめ済みか
// 2. 欄の種類のまとまりごと・欄ごとの「比べた数・一致・ずれ」
// 3. ずれた欄の行（場所・欄の名前・JSON の値・システムの値・その日の原本）
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順7 の続き（代表 2026-12-05「どういうことかを、システムに可視化してもらいたい」「A で」）。

export const VERIFY_STAGES = [
  {no: 1, label: '日々スケの PDF'},
  {no: 2, label: 'AI が起こした JSON', step: 'AI が PDF を読む'},
  {no: 3, label: 'システムの中のデータ', step: 'システムに取り込む'},
  {no: 4, label: '読み戻したデータ', step: 'システムから読み戻す'},
];

const AREAS = [
  ['scene', 'シーン'],
  ['day', '撮る順と時刻'],
  ['slot', '帯（食事・移動など）'],
  ['call', '役者の入り'],
  ['mark', '切り替えの印'],
];

const FIELD_LABELS = {
  'scene.scene_no': 'シーンがあるか',
  'scene.day_night': '昼夜',
  'scene.location': '場所（柱）',
  'scene.synopsis': 'あらすじ',
  'scene.page_eighths': '頁',
  'scene.loc': 'ロケ地',
  'scene.cast': '出演者',
  'day.shoot_date': '撮影日があるか',
  'day.assignments': '撮るシーンの数',
  'day.scene': '撮る順のシーン',
  'day.planned_start': '予定の始まり',
  'day.planned_end': '予定の終わり',
  'slot.kind': '帯の種類',
  'slot.label': '帯の名前',
  'slot.after_scene_order': '帯の位置',
  'slot.planned_start': '帯の始まり',
  'slot.planned_end': '帯の終わり',
  'call.call_time': '入り時間',
  'call.ready_time': '準備済みの時刻',
  'mark.continuous': '連続の印',
  'mark.prep': '準備が要る役',
};

export const fieldLabel = (area, field) => FIELD_LABELS[`${area}.${field}`] || `${area}.${field}`;

// 値を画面の文字にする。時刻は「HH:MM」、頁は「n/8頁」、並びは「・」でつなぐ。無い値は「（空）」
export function formatValue(field, value) {
  if (value === undefined) return '（無い）';
  if (value === null || value === '') return '（空）';
  if (Array.isArray(value)) return value.length ? value.join('・') : '（なし）';
  if (typeof value === 'boolean') return value ? 'あり' : 'なし';
  if (field === 'page_eighths' && typeof value === 'number') return `${value}/8頁`;
  const clock = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/u.exec(String(value));
  if (clock) return clock[1];
  return String(value);
}

const dateOf = (where) => /^(\d{4}-\d{2}-\d{2})/u.exec(where)?.[1] ?? null;

// documents は作品の保管庫の一覧（GET /preprod/works/:id/documents の documents）。sheets は JSON の日々スケ。
// その日の最後の版のファイル名と日付が合う原本を、ずれた行の「原本」にする
export function buildVerifyView(verify, {sheets = [], documents = []} = {}) {
  const lastFile = new Map(sheets.map((sheet) => [sheet.date, sheet.file]));
  const docOf = (date) => {
    if (!date) return null;
    const doc = documents.find((d) => d.dated_on === date && d.file_name === lastFile.get(date));
    return doc ? {id: doc.document_id, name: doc.file_name} : null;
  };
  const fields = verify.fields || [];
  const groups = AREAS.map(([area, label]) => {
    const rows = fields.filter((f) => f.area === area).map((f) => ({
      field: f.field, label: fieldLabel(area, f.field), checked: f.checked, matched: f.checked - f.problems, problems: f.problems,
    }));
    const checked = rows.reduce((sum, r) => sum + r.checked, 0), problems = rows.reduce((sum, r) => sum + r.problems, 0);
    return {area, label, checked, matched: checked - problems, problems, rows};
  }).filter((g) => g.checked > 0);
  const rows = (verify.problems || []).map((p) => ({
    where: p.where,
    area: AREAS.find(([area]) => area === p.area)?.[1] ?? p.area,
    label: fieldLabel(p.area, p.field),
    kind: p.kind === 'missing' ? '欠け' : '不一致',
    expected: 'expected' in p ? formatValue(p.field, p.expected) : null,
    actual: 'actual' in p ? formatValue(p.field, p.kind === 'missing' ? undefined : p.actual) : null,
    document: docOf(dateOf(p.where)),
  }));
  // 段の確かめ: 2→3→4 の保存は照合で確かめた（ずれが0なら「確かめ済み」）。1→2 の読み取りは人の正解が要るので「まだ」
  const stages = VERIFY_STAGES.map((stage) => ({...stage,
    state: stage.no === 2 ? 'unchecked' : stage.no === 1 ? null : verify.ok ? 'ok' : 'ng'}));
  return {stages, groups, rows, ok: verify.ok, checked: verify.checked, matched: verify.matched, mismatched: verify.mismatched, missing: verify.missing};
}
