// 企画書・売上試算のファイル名の決まり（純関数。DB・ファイル・現在時刻に触れない）。
// 決まりの正本は会社ルートの ORG/システム開発/検討/フォルダ設計/README.md「企画書・売上試算の版」と brain の決定 D-073（番号は仮）。計画は会社ルートの plans/2026-12-04-kikaku-version-rule.md。
//   <案件コード>_<題名>_<企画書|売上試算>_v<版2桁>_<YYYYMMDD>[_<宛先>].<拡張子>
//   例 ORG-K9-SAMPLE_題名A(仮)_企画書_v13_20261204_宛先A.pptx
// 案件コードは基幹システムの projects.code。題名は人が読むためのもので、システムは使わない（題名が変わっても版の並びが切れない）。
// 映画の基幹システム（企画の画面）と、ドライブの inbox を片付ける道具（core の scripts/ops/kikaku-inbox.mjs）が同じこの関数を使う。

export const PLANNING_KINDS = Object.freeze({deck: '企画書', trial: '売上試算'});
// 種類ごとの置き場（F01 企画の作品のフォルダの子）
export const PLANNING_FOLDERS = Object.freeze({deck: 'F01-01_企画書', trial: 'F01-02_売上試算'});
export const PAST_FOLDER = 'past';
export const KIKAKU_ROOT = 'F01_企画';

const CODE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
const VERSION = /^v(\d{2,3})$/;
const DATE = /^(\d{4})(\d{2})(\d{2})$/;
// 置き場の名前に使わない文字（フォルダ設計の README「最上位」）と制御文字
const FORBIDDEN = /[#?%/\\:*"<>|\u0000-\u001f\u007f]/gu;
const KIND_BY_LABEL = new Map(Object.entries(PLANNING_KINDS).map(([kind, label]) => [label, kind]));

export const isPlanningCode = (code) => typeof code === 'string' && CODE.test(code);

function realDate(text) {
  const m = DATE.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

// 決まりの形の名前を読む。読めなければ null。題名・宛先に _ が入っていても、種類・版・日付の並びから位置を決める
export function parsePlanningFileName(name) {
  if (typeof name !== 'string') return null;
  const nfc = name.normalize('NFC');
  const dot = nfc.lastIndexOf('.');
  if (dot <= 0 || dot === nfc.length - 1) return null;
  const ext = nfc.slice(dot + 1).toLowerCase();
  const parts = nfc.slice(0, dot).split('_');
  if (parts.length < 5 || !isPlanningCode(parts[0])) return null;
  // 種類の語の位置。後ろに v<版> と <日付> が続くもののうち、いちばん右（題名に「企画書」が入っても読める）
  for (let i = parts.length - 3; i >= 2; i -= 1) {
    const kind = KIND_BY_LABEL.get(parts[i]);
    const v = VERSION.exec(parts[i + 1]);
    const date = realDate(parts[i + 2]);
    if (!kind || !v || !date) continue;
    const title = parts.slice(1, i).join('_');
    const to = parts.slice(i + 3).join('_');
    if (!title.trim() || (parts.length > i + 3 && !to.trim())) return null;
    const version = Number(v[1]);
    if (version < 1) return null;
    return {code: parts[0], title, kind, version, date, to: to || null, ext};
  }
  return null;
}

// 名前の部品を、置き場に使えない文字を除いて整える
export function cleanNamePart(text) {
  return String(text ?? '').normalize('NFC').replace(FORBIDDEN, '').replace(/\s+/gu, ' ').trim();
}

// 決まりの形の名前を作る。部品が足りなければ Error
export function planningFileName({code, title, kind, version, date, to = null, ext}) {
  if (!isPlanningCode(code)) throw new Error('案件コードは基幹システムの形（例 ORG-K1-ABC）で入れてください');
  const label = PLANNING_KINDS[kind];
  if (!label) throw new Error('種類は deck（企画書）か trial（売上試算）です');
  if (!Number.isSafeInteger(version) || version < 1 || version > 999) throw new Error('版は1〜999です');
  const day = typeof date === 'string' ? date.replaceAll('-', '') : '';
  if (!realDate(day)) throw new Error('日付は YYYY-MM-DD か YYYYMMDD の実在する日です');
  const t = cleanNamePart(title);
  if (!t) throw new Error('題名を入れてください');
  const e = cleanNamePart(ext).replace(/^\./, '').toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(e)) throw new Error('拡張子を確かめてください');
  const dest = to == null ? '' : cleanNamePart(to).replaceAll('_', ' ');
  const v = `v${String(version).padStart(2, '0')}`;
  return `${[code, t, label, v, day, ...(dest ? [dest] : [])].join('_')}.${e}`;
}

// 置き場のキー（R2 の current/ からの場所、またはドライブのパス）から、企画書・売上試算の置き場かを返す。旧版の past/ も含む。どちらでもなければ null
export function planningKindForLocation(location) {
  if (typeof location !== 'string') return null;
  const folders = location.normalize('NFC').split(/[\\/]/u).slice(0, -1);
  for (const [kind, folder] of Object.entries(PLANNING_FOLDERS)) {
    const at = folders.lastIndexOf(folder);
    if (at === -1) continue;
    const rest = folders.slice(at + 1);
    // 企画の置き場（…/F01_企画/<企画のフォルダ>/F01-01_企画書/）の中だけ。ほかの場所の同じ名前のフォルダは見ない
    if (folders[at - 2] !== KIKAKU_ROOT) continue;
    if (rest.length === 0 || (rest.length === 1 && rest[0] === PAST_FOLDER)) return kind;
  }
  return null;
}

// 置き場にある原本のうち、この案件の決まりの名前のものを選び、名前から読んだ値を付ける。
// documents は {documentId, fileName, externalLocation, ...}。名前はいまの場所の最後の部品で読み、読めなければ受け取ったときの名前で読む
// （ドライブで名前を変えた原本は、原本の表では場所の移動になり、受け取ったときの名前は古いまま）。
// 種類は名前と置き場の両方が合うものだけ（企画書のフォルダに置いた試算は数えない）
export function namedPlanningDocuments(documents = [], code) {
  if (!isPlanningCode(code)) return [];
  const out = [];
  for (const d of documents) {
    const base = typeof d.externalLocation === 'string' ? d.externalLocation.split('/').at(-1) : null;
    const parsed = parsePlanningFileName(base) ?? parsePlanningFileName(d.fileName);
    if (!parsed || parsed.code !== code) continue;
    if (planningKindForLocation(d.externalLocation) !== parsed.kind) continue;
    out.push({...d, kind: parsed.kind, named: parsed});
  }
  return out;
}

// 名前で結んだ原本の版の印。版は名前の番号そのもの。種類ごとに最大の番号の原本（pptx と pdf のように同じ版が2つあれば両方）を最新にする
export function namedRevisions(named = []) {
  const max = new Map();
  for (const d of named) max.set(d.kind, Math.max(max.get(d.kind) ?? 0, d.named.version));
  return [...named]
    .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || b.named.version - a.named.version || Number(a.documentId) - Number(b.documentId))
    .map((d) => ({...d, revision: d.named.version, revisionCount: max.get(d.kind), latest: d.named.version === max.get(d.kind)}));
}

// 同じフォルダにある名前から、次の版の番号を出す（読めない名前と、ほかの案件・種類は数えない）
export function nextPlanningVersion(names = [], code, kind) {
  let max = 0;
  for (const name of names) {
    const p = parsePlanningFileName(name);
    if (p && p.code === code && p.kind === kind && p.version > max) max = p.version;
  }
  return max + 1;
}
