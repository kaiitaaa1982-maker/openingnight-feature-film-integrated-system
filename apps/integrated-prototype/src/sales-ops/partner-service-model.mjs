// 取引先→サービス（代理店→配信先→放送局）の並びの純関数。ブラウザ・Node・Worker で同じ結果を返す（node:* を使わない）。
// - サービスは取引先別の配信・販売リスト（partner_lists）の1件で持つ。取引先×サービスで1つのリストにし、サービス名は service_name、
//   流通ID は distribution_code、並び順は sort_order の列に持つ（移行 20261127T1230）
// - 列が空のリスト（列を足す前に作ったもの）は、名前の頭の「流通ID｜サービス名」を読み、並び順はそのようなリストを作った順（1から）にする
// - 販売方式は流通マスタの販売種別（無ければ取引の方式。調整など）から引く
// - 代理店: サービスを2つ以上持つ取引先。放送局: サービスの流通ID のうち最も多い頭の文字が B（放送）の取引先（同数はサービスの並び順の先のもの）
// - 提案資料の取引先の絞り込み: 取引先のサービスの流通ID を、ウィンドウの種別と流通ID の対応で種別に読み替え、基準のウィンドウをその種別だけにする

export const SERVICE_SHEET = '取引先とサービス';
export const SERVICE_CONDITION_SHEET = '_条件';
const NAME_PATTERN = /^([A-Z][0-9]{3})｜(.+)$/;

// 列を足す前の名前の形（流通ID｜サービス名）から流通ID とサービス名を読む。形が違えば null（人が作ったリスト）
export function parseServiceListName(name) {
  const match = NAME_PATTERN.exec(String(name ?? '').trim());
  return match ? {code: match[1], service: match[2].trim()} : null;
}

// リスト1件の流通ID・サービス名・並び順。列を先に使い、流通ID の列が空なら名前の頭を読む（legacy: true）
// list: {name, service_name, distribution_code, sort_order}
export function listServiceOf(list) {
  const column = list.distribution_code ? String(list.distribution_code) : null;
  const parsed = column ? null : parseServiceListName(list.name);
  const code = column ?? parsed?.code ?? null;
  const order = list.sort_order === null || list.sort_order === undefined ? null : Number(list.sort_order);
  return {code, service: list.service_name || parsed?.service || list.name, sortOrder: order, legacy: !column && Boolean(parsed)};
}

// リストを作るときのサービスの列（流通ID・並び順）。どちらも省ける。流通ID は流通マスタにあるもの、並び順は 1〜100000 の整数
// masterCodes: 流通マスタのコードの Set。誤りは Error（受け口が 400 で返す）
export function normalizeServiceColumns(input = {}, masterCodes = new Set()) {
  const raw = input.distributionCode;
  let distributionCode = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    if (typeof raw !== 'string') throw Error('流通ID は文字で入れてください');
    distributionCode = raw.trim().toUpperCase();
    if (!masterCodes.has(distributionCode)) throw Error(`流通ID ${distributionCode} は流通マスタにありません`);
  }
  const order = input.sortOrder;
  let sortOrder = null;
  if (order !== null && order !== undefined && order !== '') {
    const n = typeof order === 'string' && /^\d+$/.test(order.trim()) ? Number(order.trim()) : order;
    if (!Number.isSafeInteger(n) || n < 1 || n > 100000) throw Error('並び順は 1 から 100000 の整数で入れてください');
    sortOrder = n;
  }
  return {distributionCode, sortOrder};
}

// 流通ID → リストの種類。配信（D）・業務用VOD（V）は配信リスト、それ以外（放送 B・調整 F など）は販売リスト
export const listKindOfCode = (code) => (/^[DV]/.test(String(code ?? '')) ? 'distribution' : 'sales');

// 販売方式（流通マスタの販売種別。空なら取引の方式）
export function salesMethodOf(master) {
  if (!master) return null;
  return master.sales_type || master.transaction_method || null;
}

// サービスの一覧 [{partner, code, sortOrder}] → 取引先ごとの区分 Map(partner → ['agency'?, 'broadcaster'?])
export function serviceRoles(services) {
  const byPartner = new Map();
  for (const item of [...services].sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))) {
    if (!byPartner.has(item.partner)) byPartner.set(item.partner, []);
    byPartner.get(item.partner).push(item.code);
  }
  const out = new Map();
  for (const [partner, codes] of byPartner) {
    const roles = [];
    if (codes.length >= 2) roles.push('agency');
    if (mainFamilyLetter(codes) === 'B') roles.push('broadcaster');
    out.set(partner, roles);
  }
  return out;
}

// 流通ID の頭の文字のうち最も多いもの（同数は並びの先に出たもの）
export function mainFamilyLetter(codes) {
  const counts = new Map();
  for (const code of codes) { const letter = String(code ?? '')[0]; if (letter) counts.set(letter, (counts.get(letter) || 0) + 1); }
  let best = null;
  for (const [letter, n] of counts) if (best === null || n > counts.get(best)) best = letter;
  return best;
}

// リスト → 一覧の行。流通ID のあるリストを並び順（同じならリストを作った順）で前に、流通ID の無いリストを作った順で後ろに置く。
// 並び順は列の値。列が空で名前の頭から流通ID を読んだリストは、そのようなリストを作った順（1から）を並び順にする
// lists: [{id, partner_id, partner_code, partner_name, list_kind, kind_label, name, service_name, distribution_code, sort_order}]
// master: Map(code → {distribution_name, transaction_method, sales_type})、roles: Map(partner_id → ['agency', …])、roleLabels: {agency: '代理店', …}
export function partnerServiceRows(lists, {master = new Map(), roles = new Map(), roleLabels = {}} = {}) {
  const ordered = [...lists].sort((a, b) => Number(a.id) - Number(b.id));
  let n = 0;
  const rows = ordered.map((list) => {
    const item = listServiceOf(list);
    const info = item.code ? master.get(item.code) : null;
    const partnerRoles = roles.get(list.partner_id) || [];
    return {
      list_id: list.id, partner_id: list.partner_id, partner_code: list.partner_code, partner_name: list.partner_name,
      partner_roles: partnerRoles.map((role) => roleLabels[role] || role).join('・') || null,
      service: item.service,
      distribution_code: item.code, distribution_name: info?.distribution_name || null, sales_method: salesMethodOf(info),
      list_kind: list.list_kind, kind_label: list.kind_label || list.list_kind,
      sort_order: item.sortOrder ?? (item.legacy ? (n += 1) : null),
    };
  });
  const coded = rows.filter((r) => r.distribution_code)
    .sort((a, b) => (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity) || Number(a.list_id) - Number(b.list_id));
  return [...coded, ...rows.filter((r) => !r.distribution_code)];
}

// 一覧の集計（取引先の数・サービスの数・代理店の数・放送局の数・流通ID の無いリストの数）
export function partnerServiceCounts(rows, roles = new Map()) {
  const partners = new Set(rows.map((r) => r.partner_id));
  const has = (role) => [...partners].filter((id) => (roles.get(id) || []).includes(role)).length;
  return {partners: partners.size, services: rows.filter((r) => r.distribution_code).length, agencies: has('agency'), broadcasters: has('broadcaster'),
    withoutCode: rows.filter((r) => !r.distribution_code).length};
}

// 画面と Excel の列（この順）
export const SERVICE_COLUMNS = Object.freeze([
  {key: 'partner_code', label: '取引先コード', type: 'code'},
  {key: 'partner_name', label: '取引先', type: 'text'},
  {key: 'partner_roles', label: '取引先の区分', type: 'text'},
  {key: 'service', label: 'サービス', type: 'text'},
  {key: 'distribution_code', label: '流通ID', type: 'code'},
  {key: 'distribution_name', label: '流通名', type: 'text'},
  {key: 'sales_method', label: '販売方式', type: 'text'},
  {key: 'sort_order', label: '並び順', type: 'int'},
  {key: 'kind_label', label: 'リストの種類', type: 'text'},
]);

// ---- 提案資料の取引先の絞り込み ---------------------------------------------------------------
// typeDistributions: [{type_key, distribution_code}]（種別の最新の版）。codes の流通ID に対応する種別のキーの Set
export function windowTypeKeysForCodes(typeDistributions, codes) {
  const wanted = new Set(codes.filter(Boolean));
  return new Set(typeDistributions.filter((row) => wanted.has(row.distribution_code)).map((row) => row.type_key));
}

// 基準のウィンドウを、取引先の種別だけに狭めた基準（列のまとまりは変えない）。allowed が null なら元のまま
export function narrowBasis(basis, allowed) {
  if (!allowed) return basis;
  return {...basis, typeKeys: basis.typeKeys.filter((key) => allowed.has(key))};
}

// 列を取引先の種別だけに狭める（H-7）。ウィンドウの種別に結び付いた列（typeKey のある列）のうち、allowed に無い種別の列を隠す。
// 基準のウィンドウ・作品・権利・作品詳細・備考の列は残す。allowed が null なら元のまま。→ {columns, hidden}（hidden は隠した列）
export function narrowColumns(columns, allowed) {
  if (!allowed) return {columns, hidden: []};
  const shown = [], hidden = [];
  for (const column of columns) (column.typeKey && !allowed.has(column.typeKey) ? hidden : shown).push(column);
  return {columns: shown, hidden};
}

// 提案先の表示（取引先コード 名前・サービス名（流通ID））
export function proposalTargetText(partner, service = null) {
  if (!partner) return null;
  const head = `${partner.code} ${partner.name}`;
  return service ? `${head}・${service.service}${service.distribution_code ? `（${service.distribution_code}）` : ''}` : head;
}
