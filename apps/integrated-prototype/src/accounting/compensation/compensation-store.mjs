// 報酬の行（移行 20261126T2350_compensation_lines の compensation_lines。フェーズ1 #17）と、AI に入れさせる委任（移行 20261128T0622 の
// compensation_delegations）の DB の読み書き。この2表を名前で読むのはこのファイルだけ
// （データ一覧・一括出力・帳票の対象外。test/yojitsu-targets-plans.test.mjs が見る）。
// 本人の行は owner_user_id で絞って読み、会社の PL へは本人を含まない月×種類の行だけを渡す。どの読み書きも組織（org_id）で絞る。
// 変更の記録 audit_log には件数と月・種類だけを残し、額・根拠の文は残さない（額から本人の報酬が読めるため）
import {isUniqueViolation} from '../../data-platform/db-errors.mjs';

const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const COLUMNS = 'id,owner_user_id,month,kind,amount_yen,paid_on,basis,status,reverses_id,created_by,created_at';

// 本人の行（取消を含む）。期間（YYYY-MM）を渡すとその月だけ
export async function readOwnCompensationRows(db, orgId, ownerUserId, {from = null, to = null} = {}) {
  return db.all(`SELECT ${COLUMNS} FROM compensation_lines WHERE org_id=? AND owner_user_id=? AND month BETWEEN ? AND ? ORDER BY month,id`,
    [orgId, ownerUserId, from ?? '0000-01', to ?? '9999-12']);
}

// 本人の1行（取消の対象を確かめる）。本人以外の行は無いものとして返さない
export async function readOwnCompensationRow(db, orgId, ownerUserId, id) {
  return db.get(`SELECT ${COLUMNS} FROM compensation_lines WHERE org_id=? AND owner_user_id=? AND id=?`, [orgId, ownerUserId, id]);
}

// 会社の PL の材料（組織の全員の行。本人・根拠・支給日は読まない）
export async function readOrgCompensationForPl(db, orgId) {
  return db.all('SELECT id,month,kind,amount_yen,status,reverses_id FROM compensation_lines WHERE org_id=? ORDER BY id', [orgId]);
}

// 本人の期間ごとの12か月の合計の材料（本人の行の月・額・取消だけ）
export async function readOwnCompensationAmounts(db, orgId, ownerUserId) {
  return db.all('SELECT id,month,kind,amount_yen,status,reverses_id FROM compensation_lines WHERE org_id=? AND owner_user_id=? ORDER BY id', [orgId, ownerUserId]);
}

const auditDetail = (rows, via) => JSON.stringify({count: rows.length, months: [...new Set(rows.map((row) => row.month))].sort(), kinds: [...new Set(rows.map((row) => row.kind))].sort(),
  ...(via ? {via} : {})});

// 本人の行のいちばん大きい id（行が無ければ 0）。AI が足すとき、読んでから書くまでに本人の行が増えていないかの止めに使う
export async function readLastCompensationId(db, orgId, ownerUserId) {
  return Number((await db.get('SELECT COALESCE(MAX(id),0) AS id FROM compensation_lines WHERE org_id=? AND owner_user_id=?', [orgId, ownerUserId])).id);
}

// AI の書き込みの止め（同じ batch の先頭。破れたら transaction_guards が batch ごと断る。isGuardViolation で見分ける）:
// 委任の最新の行が allowed=1 でない、または読んだあとに本人の行が足された（同時の送信・再送で二重に入るのを止める）
const aiGuards = (orgId, ownerUserId, lastId) => [
  {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE COALESCE((SELECT d.allowed FROM compensation_delegations d WHERE d.org_id=? AND d.owner_user_id=?
    ORDER BY d.id DESC LIMIT 1),0)<>1`, params: [orgId, ownerUserId]},
  {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE COALESCE((SELECT MAX(id) FROM compensation_lines WHERE org_id=? AND owner_user_id=?),0)<>?', params: [orgId, ownerUserId, lastId]},
];

// 本人の行を足す（1回の batch。audit_log に1行）。AI が委任で足すときは createdBy が AI のメンバーで、監査に via: 'ai' を残し、
// aiLastId（読んだときの本人の行のいちばん大きい id）を渡すと、委任と行の増えを同じ batch で止める
export async function addCompensationRows(db, orgId, ownerUserId, rows, {createdBy, via = null, aiLastId = null}) {
  const statements = aiLastId === null ? [] : aiGuards(orgId, ownerUserId, aiLastId);
  statements.push(...rows.map((row) => ({sql: `INSERT INTO compensation_lines(org_id,owner_user_id,month,kind,amount_yen,paid_on,basis,status,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`, params: [orgId, ownerUserId, row.month, row.kind, row.amount, row.paidOn, row.basis, row.status, createdBy]})));
  statements.push({sql: AUDIT_INSERT, params: [orgId, createdBy, 'create', 'compensation_lines', `${rows.length}rows`, auditDetail(rows, via)]});
  await db.batch(statements);
  return rows.length;
}

// 同じ行を二度取り消そうとした（取消の一意索引に当たった）か
export const isDuplicateReversal = (error) => isUniqueViolation(error, 'compensation_lines');

// 本人の行の取消の行を足す（同じ月・種類で額の符号が逆。二重の取消・取消の取消は DB が断る）。replacement を渡すと、置き換えの行も同じ batch で足す
export async function reverseCompensationRow(db, orgId, ownerUserId, original, {reason, createdBy, replacement = null}) {
  const statements = [
    {sql: `INSERT INTO compensation_lines(org_id,owner_user_id,month,kind,amount_yen,paid_on,basis,status,reverses_id,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?)`, params: [orgId, ownerUserId, original.month, original.kind, -Number(original.amount_yen), original.paid_on ?? null, reason, original.status, Number(original.id), createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'reverse', 'compensation_lines', String(original.id), JSON.stringify({month: original.month, kind: original.kind, replaced: Boolean(replacement)})]},
  ];
  if (replacement) {
    statements.push({sql: `INSERT INTO compensation_lines(org_id,owner_user_id,month,kind,amount_yen,paid_on,basis,status,created_by)
      VALUES(?,?,?,?,?,?,?,?,?)`, params: [orgId, ownerUserId, replacement.month, replacement.kind, replacement.amount, replacement.paidOn, replacement.basis, replacement.status, createdBy]});
  }
  await db.batch(statements);
}

// 本人の委任の記録（id の順）。FR-ACCT-COMP-012
export async function readDelegationRows(db, orgId, ownerUserId) {
  return db.all('SELECT id,allowed,created_at FROM compensation_delegations WHERE org_id=? AND owner_user_id=? ORDER BY id', [orgId, ownerUserId]);
}

// 本人の委任を足す・取り下げる（追記だけ。audit_log に1行）
export async function addDelegation(db, orgId, ownerUserId, allowed) {
  await db.batch([
    {sql: 'INSERT INTO compensation_delegations(org_id,owner_user_id,allowed,created_by) VALUES(?,?,?,?)', params: [orgId, ownerUserId, allowed ? 1 : 0, ownerUserId]},
    {sql: AUDIT_INSERT, params: [orgId, ownerUserId, allowed ? 'grant' : 'revoke', 'compensation_delegations', String(ownerUserId), JSON.stringify({allowed})]},
  ]);
}

// 本人の所属（役割と期限）。委任が効くかを決める（制作担当・期限切れは効かない）
export async function readOwnerMembership(db, orgId, ownerUserId) {
  return db.get('SELECT role,expires_at FROM memberships WHERE org_id=? AND user_id=?', [orgId, ownerUserId]);
}

// いま AI に委任している本人の一覧（組織の中。名前は表示の名前だけ）。AI が誰の行として入れるかを選ぶ（FR-ACCT-COMP-014）
export async function readDelegatingOwners(db, orgId, now) {
  return db.all(`SELECT d.owner_user_id AS user_id, u.display_name FROM compensation_delegations d JOIN users u ON u.id=d.owner_user_id
    JOIN memberships m ON m.org_id=d.org_id AND m.user_id=d.owner_user_id AND m.role<>'production' AND (m.expires_at IS NULL OR m.expires_at>?)
    WHERE d.org_id=? AND d.allowed=1 AND d.id=(SELECT MAX(x.id) FROM compensation_delegations x WHERE x.org_id=d.org_id AND x.owner_user_id=d.owner_user_id)
    ORDER BY d.owner_user_id`, [now, orgId]);
}
