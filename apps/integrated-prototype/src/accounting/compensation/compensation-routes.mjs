// 報酬の行の受け口（フェーズ1 #17「報酬と利益の並び」。要件 docs/requirements/accounting/compensation.md の FR-ACCT-COMP-001〜008）。
//   GET  /api/accounting/compensation?from&to      本人の報酬の行（取消を含む）・月×種類の表・年の列と、会社への利益額（K-16。計上）を同じ月の列に並べる
//   POST /api/accounting/compensation              本人の報酬の行を足す（1回50行まで。本文 {entries:[{month, kind, amountYen, paidOn, basis, status}]}）
//   POST /api/accounting/compensation/:id/reverse  本人の行の取消の行を足す（本文 {reason, replacement?}。置き換えの行は同じ batch で足す）
//   GET  /api/accounting/compensation/delegations   AI に委任している本人の一覧（AI が誰の行として入れるかを選ぶ）
//   POST /api/accounting/compensation/delegation    本人が AI への委任を足す・取り下げる（本文 {allowed}。人のログインだけ）
// AI への委任（会社ルートの plans/2026-11-28-ai-compensation-entry.md。FR-ACCT-COMP-012〜015）:
// - 委任した本人の行だけを、AI（サービストークン）が本文の ownerUserId で足せる。状態は未確認だけ（許可の一覧の本文の決まりでも断る）。
//   同じ月・種類・額・根拠のいまの行があれば 409。取消・置き換え・委任の変更は AI から断る
// - 委任中は、AI が ?owner=<id> で本人と同じ中身を読める。委任が無ければ 403
// - 読む・書くのはログインした本人（identity.user_id）の行だけ。本人以外の行は管理者にも返さず、取消もできない（404）
// - 制作担当は 403。AI（サービストークン）の書き込みは、許可の一覧（src/auth/ai-allowlist-model.mjs）にある行を足す受け口だけ
// - 利益額は会社全体を見てよい人（管理者か、組織の全案件に財務の権限がある人）にだけ並べ、ほかの人は null
// - 比（本人の倍率）は出さない。出すのは GET /api/revenue/metrics/self-multiplier（J-5 (a)）
// Worker でも動くよう node:* を import しない
import {readProfitSources} from '../accounting-store.mjs';
import {isConstraintViolation, isDbConflict, isGuardViolation} from '../../data-platform/db-errors.mjs';
import {buildCompanyProfit, profitRecordsFromSources} from '../profit/profit-model.mjs';
import {parseProfitPeriod} from '../profit/profit-routes.mjs';
import {addCompensationRows, addDelegation, isDuplicateReversal, readDelegatingOwners, readDelegationRows, readLastCompensationId, readOwnCompensationRow, readOwnCompensationRows,
  readOwnerMembership, reverseCompensationRow}
  from './compensation-store.mjs';
import {COMPENSATION_KINDS, STATUS_LABELS, compensationMonths, compensationView, delegationActive, duplicateEntryRows, liveCompensationRows, readCompensationEntries,
  readDelegationInput, reverseInputErrors} from './compensation-model.mjs';

const positiveId = (value) => (/^[1-9]\d{0,15}$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value)) ? Number(value) : null);

export function registerCompensationRoutes(app, {db, bad, body, permittedProjectScope}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjectScope !== 'function') {
    throw new Error('compensation routes require app, db, bad, body and permittedProjectScope');
  }
  const refuse = (c, identity) => (!identity || identity.role === 'production' ? bad(c, '報酬の行は本人の財務の画面です（制作担当は見られません）', 403) : null);
  const delegated = async (identity, ownerUserId) => delegationActive(await readDelegationRows(db, identity.org_id, ownerUserId),
    {membership: await readOwnerMembership(db, identity.org_id, ownerUserId), now: new Date().toISOString()});
  const NOT_DELEGATED = 'この人は報酬の行を AI に任せていません。本人が「報酬と利益」の画面で「AI に入れさせる」をオンにしてください';
  // 読む本人を決める。人はいつも自分。AI は ?owner= の本人（委任中だけ）で、無ければ AI のメンバー自身
  async function ownerFor(c, identity) {
    const raw = c.req.query('owner');
    if (raw === undefined || raw === '') return {ok: true, ownerUserId: identity.user_id, delegatedRead: false};
    const owner = positiveId(raw);
    if (!owner) return {ok: false, response: bad(c, 'owner は利用者の id で送ってください', 400, {field: 'owner'})};
    if (owner === Number(identity.user_id)) return {ok: true, ownerUserId: owner, delegatedRead: false};
    if (!c.get('aiCaller')) return {ok: false, response: bad(c, '本人以外の報酬の行は見られません', 403)};
    if (!(await delegated(identity, owner))) return {ok: false, response: bad(c, NOT_DELEGATED, 403)};
    return {ok: true, ownerUserId: owner, delegatedRead: true};
  }

  app.get('/api/accounting/compensation/delegations', async (c) => {
    const identity = c.get('identity');
    const refused = refuse(c, identity);
    if (refused) return refused;
    if (!c.get('aiCaller')) return bad(c, '委任している人の一覧は AI が使うものです。自分の状態は報酬の画面で見てください', 403);
    const owners = await readDelegatingOwners(db, identity.org_id, new Date().toISOString());
    return c.json({ok: true, owners: owners.map((row) => ({userId: Number(row.user_id), displayName: row.display_name ?? null}))});
  });

  app.post('/api/accounting/compensation/delegation', async (c) => {
    const identity = c.get('identity');
    const refused = refuse(c, identity);
    if (refused) return refused;
    if (c.get('aiCaller')) return bad(c, 'AI への委任は本人が画面で決めます（AI のトークンでは変えられません）', 403);
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const read = readDelegationInput(input);
    if (!read.ok) return bad(c, read.errors.map((e) => e.message).join(' ／ '), 400, {errors: read.errors});
    await addDelegation(db, identity.org_id, identity.user_id, read.allowed);
    return c.json({ok: true, allowed: read.allowed}, 201);
  });

  app.get('/api/accounting/compensation', async (c) => {
    const identity = c.get('identity');
    const refused = refuse(c, identity);
    if (refused) return refused;
    const period = parseProfitPeriod(c.req.query('from'), c.req.query('to'));
    if (!period.ok) return bad(c, period.error, 400, {field: period.field});
    const owner = await ownerFor(c, identity);
    if (!owner.ok) return owner.response;
    const rows = await readOwnCompensationRows(db, identity.org_id, owner.ownerUserId, period);
    let months;
    try {
      months = compensationMonths(liveCompensationRows(rows), period);
    } catch (error) {
      return bad(c, '期間が長すぎます。600か月以内の from・to を指定してください', 400, {field: 'from'}, error);
    }
    let profitByMonth = null;
    let profitNotes = [];
    if (months.length) {
      const sources = await readProfitSources(db, identity.org_id, {scope: permittedProjectScope(identity, true), from: months[0], to: months.at(-1)});
      const company = identity.role === 'admin' || (sources.projectCount > 0 && sources.projectRows.length === sources.projectCount);
      if (company) {
        const profit = buildCompanyProfit(profitRecordsFromSources(sources), {basis: 'accrual', from: months[0], to: months.at(-1), includeCompany: true});
        profitByMonth = new Map(profit.months.map((month, i) => [month, profit.settled.profitYen[i]]));
        profitNotes = profit.notes;
      }
    }
    const delegation = {allowed: owner.delegatedRead || await delegated(identity, owner.ownerUserId)};
    return c.json({ok: true, ...compensationView(rows, {...period, profitByMonth, profitNotes}), kindChoices: COMPENSATION_KINDS, statuses: STATUS_LABELS,
      ownerUserId: owner.ownerUserId, delegation});
  });

  app.post('/api/accounting/compensation', async (c) => {
    const identity = c.get('identity');
    const refused = refuse(c, identity);
    if (refused) return refused;
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const read = readCompensationEntries(input);
    if (!read.ok) return bad(c, read.errors.slice(0, 20).map((e) => e.message).join(' ／ '), read.errors[0]?.field === 'entries' && Array.isArray(input?.entries) && input.entries.length ? 413 : 400, {errors: read.errors});
    const ai = Boolean(c.get('aiCaller'));
    let ownerUserId = Number(identity.user_id);
    let aiLastId = null;
    if (ai) {
      if (read.ownerUserId === null) return bad(c, 'AI が足すときは、誰の行かを ownerUserId で送ってください（GET /api/accounting/compensation/delegations）', 400, {field: 'ownerUserId'});
      if (!(await delegated(identity, read.ownerUserId))) return bad(c, NOT_DELEGATED, 403);
      const reviewed = read.rows.findIndex((row) => row.status !== 'unverified');
      if (reviewed >= 0) return bad(c, `${reviewed + 1}行目: AI が入れる行は未確認だけです。確認済みは本人が画面で付けます`, 403);
      ownerUserId = read.ownerUserId;
      aiLastId = await readLastCompensationId(db, identity.org_id, ownerUserId);
      const duplicates = duplicateEntryRows(read.rows, await readOwnCompensationRows(db, identity.org_id, ownerUserId));
      if (duplicates.length) return bad(c, `${duplicates.join('・')}行目: 同じ月・種類・額・根拠の行がもうあります。二重に入れないため、1行も足していません`, 409, {rows: duplicates});
    } else if (read.ownerUserId !== null && read.ownerUserId !== ownerUserId) {
      return bad(c, '本人以外の行は足せません（ownerUserId は AI が委任で使う欄です）', 400, {field: 'ownerUserId'});
    }
    try {
      await addCompensationRows(db, identity.org_id, ownerUserId, read.rows, {createdBy: identity.user_id, via: ai ? 'ai' : null, aiLastId});
    } catch (error) {
      if (isGuardViolation(error)) return bad(c, '読んでいる間に委任が取り下げられたか、本人の行が足されました。読み直してから送ってください', 409, undefined, error);
      if (!isConstraintViolation(error)) throw error;
      return bad(c, '報酬の行を入れられませんでした。月・種類・額を確かめてください', 409, undefined, error);
    }
    return c.json({ok: true, added: read.rows.length}, 201);
  });

  app.post('/api/accounting/compensation/:id/reverse', async (c) => {
    const identity = c.get('identity');
    const refused = refuse(c, identity);
    if (refused) return refused;
    if (c.get('aiCaller')) return bad(c, '報酬の行の取消・直しは本人が画面で行います（AI のトークンでは取り消せません）', 403);
    const id = positiveId(c.req.param('id'));
    if (!id) return bad(c, '取り消す行を読み取れません');
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const unknown = reverseInputErrors(input);
    if (unknown.length) return bad(c, unknown.map((e) => e.message).join(' ／ '), 400, {errors: unknown});
    const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (!reason || reason.length > 500) return bad(c, '取り消す理由を500文字以内で入れてください');
    // 置き換えの行（任意。表で直したとき）は足す行と同じ決まりで読み、取消と同じ batch で足す
    let replacement = null;
    if (input?.replacement !== undefined && input?.replacement !== null) {
      const read = readCompensationEntries({entries: [input.replacement]});
      if (!read.ok) return bad(c, read.errors.map((e) => e.message.replace(/^1行目: /, '')).join(' ／ '), 400, {errors: read.errors});
      replacement = read.rows[0];
    }
    const original = await readOwnCompensationRow(db, identity.org_id, identity.user_id, id);
    if (!original) return bad(c, '取り消す行が見つかりません', 404);
    if (original.reverses_id != null) return bad(c, '取消の行は取り消せません。入れ直してください', 409);
    try {
      await reverseCompensationRow(db, identity.org_id, identity.user_id, original, {reason, createdBy: identity.user_id, replacement});
    } catch (error) {
      if (isDuplicateReversal(error)) return bad(c, 'この行はもう取り消されています', 409, undefined, error);
      if (isDbConflict(error)) return bad(c, '取り消せませんでした。元の行と月・種類・額が合いません', 409, undefined, error);
      throw error;
    }
    return c.json({ok: true}, 201);
  });
}
