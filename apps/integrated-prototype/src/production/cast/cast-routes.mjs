// キャスト一覧の受け口（要件 docs/requirements/production/cast-list.md。会社ルートの plans/2026-11-11-cast-list.md の PR-B）。
// - GET  /api/production/cast                         見えるキャストの一覧（管理者はすべて、ほかの人は見てよい作品の役に結んだキャスト）。
//                                                     連絡先の側の項目は、管理者と、結んだ作品で制作部か助監督の役目を持つ人にだけ返す（FR-PROD-CAST-029）
// - POST /api/production/cast                         {…キャスト, link?: {workId, characterKey}}  作る（管理者か、link の作品で制作部・助監督の役目を持つ人。役目の人は link が要る）
// - PUT  /api/production/cast/:castId                 {version, …キャスト}  直す（連絡先を見られる人だけ。版が違えば 409）
// - POST /api/production/works/:workId/cast-links     {characterKey, castId}  役に結ぶ（管理者か、その作品で制作部・助監督の役目を持つ人。1役1人）
// - POST /api/production/cast-links/:linkId/unlink    外す（同じ権限。元の結び付きの行を指す外しの行を足す）
import {activeLinks, canSeeCast, canSeeContacts, castInputErrors, castView, changedFields, linkInputErrors, readCastInput, unlinkInputErrors} from './cast-model.mjs';
import {createCastAccess} from './cast-access.mjs';
import {addLinkRow, createCast, readCastRow, readCastRows, readCharacter, readCharacterRows, readCmConflictRows, readLinkRow, readLinkRows,
  readManagerRows, readPartner, readPartnerRows, updateCast} from './cast-store.mjs';
import {dbErrorKind, isDbConflict, isGuardViolation} from '../../data-platform/db-errors.mjs';

const unknownMessage = (errors) => `${errors.map((e) => e.field).join('・')}: ${errors[0].message}`;

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const groupBy = (rows, key) => rows.reduce((map, row) => map.set(Number(row[key]), [...(map.get(Number(row[key])) || []), row]), new Map());

export function registerCastRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('cast routes require app, db, bad, body and permittedProjects');
  }

  const {scopeOf, canManageWork, castScope} = createCastAccess({db, permittedProjects});

  async function partnerOk(identity, input) {
    return input.agencyPartnerId === null || Boolean(await readPartner(db, identity.org_id, input.agencyPartnerId));
  }

  app.get('/api/production/cast', async (c) => {
    const identity = c.get('identity');
    const scope = await scopeOf(identity);
    const [rows, managers, conflicts, linkRows, characters, partners] = await Promise.all([
      readCastRows(db, identity.org_id), readManagerRows(db, identity.org_id), readCmConflictRows(db, identity.org_id),
      readLinkRows(db, identity.org_id), readCharacterRows(db, identity.org_id), readPartnerRows(db, identity.org_id)]);
    const links = activeLinks(linkRows);
    const workTitle = new Map(scope.works.map((w) => [Number(w.id), w.title]));
    const characterName = new Map(characters.map((ch) => [`${ch.work_id}\u0001${ch.key}`, ch.name]));
    const managersBy = groupBy(managers, 'cast_id');
    const conflictsBy = groupBy(conflicts, 'cast_id');
    const linksBy = links.reduce((map, l) => map.set(l.castId, [...(map.get(l.castId) || []), l]), new Map());
    const cast = rows.flatMap((row) => {
      const castLinks = linksBy.get(Number(row.id)) || [];
      const castWorkIds = [...new Set(castLinks.map((l) => l.workId))];
      if (!canSeeCast({role: identity.role, castWorkIds, visibleWorkIds: scope.visibleWorkIds})) return [];
      const showContacts = canSeeContacts({role: identity.role, castWorkIds, contactWorkIds: scope.contactWorkIds});
      // 結んだ役は、見てよい作品のものだけを出す
      const roles = castLinks.filter((l) => identity.role === 'admin' || scope.visibleWorkIds.includes(l.workId)).map((l) => ({
        linkId: l.id, workId: l.workId, workTitle: workTitle.get(l.workId) || null, characterKey: l.characterKey,
        characterName: characterName.get(`${l.workId}\u0001${l.characterKey}`) ?? null, canUnlink: canManageWork(identity, scope, l.workId)}));
      return [castView(row, {managers: managersBy.get(Number(row.id)) || [], cmConflicts: conflictsBy.get(Number(row.id)) || [], roles,
        agencyName: row.agency_name ?? null, showContacts})];
    });
    // 結べる役: 自分が結べる作品の役で、まだ誰も結んでいない役
    const linkedKeys = new Set(links.map((l) => `${l.workId}\u0001${l.characterKey}`));
    const manageable = scope.works.filter((w) => canManageWork(identity, scope, Number(w.id)));
    const openRoles = characters.filter((ch) => manageable.some((w) => Number(w.id) === Number(ch.work_id)) && !linkedKeys.has(`${ch.work_id}\u0001${ch.key}`))
      .map((ch) => ({workId: Number(ch.work_id), workTitle: workTitle.get(Number(ch.work_id)) || null, characterKey: ch.key, characterName: ch.name}));
    const canCreate = identity.role === 'admin' || scope.contactWorkIds.length > 0;
    return c.json({ok: true, cast, openRoles, canCreate, isAdmin: identity.role === 'admin', partners: canCreate ? partners.map((p) => ({id: Number(p.id), name: p.name, kind: p.kind})) : []});
  });

  app.post('/api/production/cast', async (c) => {
    const identity = c.get('identity');
    const scope = await scopeOf(identity);
    const raw = await body(c);
    const unknownCreate = castInputErrors(raw, 'create');
    if (unknownCreate.length) return bad(c, unknownMessage(unknownCreate), 400);
    let input;
    try { input = readCastInput(raw); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    let link = null;
    if (raw?.link != null) {
      const workId = positiveId(raw.link.workId);
      const characterKey = typeof raw.link.characterKey === 'string' ? raw.link.characterKey : '';
      if (!workId || !characterKey) return bad(c, '結ぶ役を選んでください', 400);
      if (!canManageWork(identity, scope, workId)) return bad(c, 'この作品の役にキャストを結べるのは、管理者か制作部・助監督の役目を持つ人です', 403);
      if (!await readCharacter(db, identity.org_id, workId, characterKey)) return bad(c, 'その役が作品にありません。制作の画面で役を確かめてください', 409);
      link = {workId, characterKey};
    }
    if (identity.role !== 'admin' && !link) return bad(c, 'キャストを作るときは、結ぶ役を選んでください（どの作品にも出ないキャストは管理者が作ります）', 403);
    if (!await partnerOk(identity, input)) return bad(c, '事務所は取引先から選んでください', 409);
    try {
      const created = await createCast(db, {orgId: identity.org_id, actorId: identity.user_id, input, link});
      return c.json({ok: true, ...created}, 201);
    } catch (err) {
      if (dbErrorKind(err) === 'raise' || isDbConflict(err)) return bad(c, 'その役にはほかのキャストがもう結ばれています。外してから結び直してください', 409, undefined, err);
      throw err;
    }
  });

  app.put('/api/production/cast/:castId', async (c) => {
    const identity = c.get('identity');
    const castId = positiveId(c.req.param('castId'));
    if (!castId) return bad(c, 'キャストの番号を確かめてください', 400);
    const scope = await scopeOf(identity);
    const before = await readCastRow(db, identity.org_id, castId);
    const access = before ? await castScope(identity, scope, castId) : null;
    if (!before || !access.visible) return bad(c, 'キャストへの権限がありません', 403);
    if (!access.contacts) return bad(c, 'このキャストを直せるのは、管理者か、出る作品で制作部・助監督の役目を持つ人です', 403);
    const raw = await body(c);
    const unknownUpdate = castInputErrors(raw, 'update');
    if (unknownUpdate.length) return bad(c, unknownMessage(unknownUpdate), 400);
    const expected = positiveId(raw?.version);
    if (!expected) return bad(c, '版の番号が要ります。読み直してください', 428);
    let input;
    try { input = readCastInput(raw); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    if (!await partnerOk(identity, input)) return bad(c, '事務所は取引先から選んでください', 409);
    const [managers, conflicts] = await Promise.all([readManagerRows(db, identity.org_id), readCmConflictRows(db, identity.org_id)]);
    const fields = changedFields({
      name: before.name, nameKana: before.name_kana ?? null, phone: before.phone ?? null, email: before.email ?? null,
      agencyPartnerId: before.agency_partner_id == null ? null : Number(before.agency_partner_id), favoriteFood: before.favorite_food ?? null,
      smokes: before.smokes == null ? null : Number(before.smokes), canSmokeOnScreen: before.can_smoke_on_screen == null ? null : Number(before.can_smoke_on_screen),
      notes: before.notes ?? null,
      managers: managers.filter((m) => Number(m.cast_id) === castId),
      cmConflicts: conflicts.filter((cm) => Number(cm.cast_id) === castId).map((cm) => ({industry: cm.industry, company: cm.company, startsOn: cm.starts_on, endsOn: cm.ends_on, note: cm.note})),
    }, input);
    try {
      await updateCast(db, {orgId: identity.org_id, actorId: identity.user_id, castId, expectedVersion: expected, input, fields});
      return c.json({ok: true, id: castId, version: expected + 1, fields});
    } catch (err) {
      if (isGuardViolation(err)) return bad(c, 'ほかの画面でこのキャストが直されました。読み直してください', 409, undefined, err);
      throw err;
    }
  });

  app.post('/api/production/works/:workId/cast-links', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品の番号を確かめてください', 400);
    const scope = await scopeOf(identity);
    if (!scope.visibleWorkIds.includes(workId)) return bad(c, '作品への権限がありません', 403);
    if (!canManageWork(identity, scope, workId)) return bad(c, 'この作品の役にキャストを結べるのは、管理者か制作部・助監督の役目を持つ人です', 403);
    const raw = await body(c);
    const unknownLink = linkInputErrors(raw);
    if (unknownLink.length) return bad(c, unknownMessage(unknownLink), 400);
    const castId = positiveId(raw?.castId);
    const characterKey = typeof raw?.characterKey === 'string' ? raw.characterKey : '';
    if (!castId || !characterKey) return bad(c, '役とキャストを選んでください', 400);
    const cast = await readCastRow(db, identity.org_id, castId);
    if (!cast || !(await castScope(identity, scope, castId)).visible) return bad(c, 'キャストへの権限がありません', 403);
    if (!await readCharacter(db, identity.org_id, workId, characterKey)) return bad(c, 'その役が作品にありません。制作の画面で役を確かめてください', 409);
    try {
      const id = await addLinkRow(db, {orgId: identity.org_id, actorId: identity.user_id, link: {workId, characterKey, castId, kind: 'link'}});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (dbErrorKind(err) === 'raise' || isDbConflict(err)) return bad(c, 'その役にはほかのキャストがもう結ばれています。外してから結び直してください', 409, undefined, err);
      throw err;
    }
  });

  app.post('/api/production/cast-links/:linkId/unlink', async (c) => {
    const identity = c.get('identity');
    const linkId = positiveId(c.req.param('linkId'));
    if (!linkId) return bad(c, '結び付きの番号を確かめてください', 400);
    const scope = await scopeOf(identity);
    const link = await readLinkRow(db, identity.org_id, linkId);
    if (!link || link.kind !== 'link' || !scope.visibleWorkIds.includes(Number(link.work_id))) return bad(c, '結び付きへの権限がありません', 403);
    if (!canManageWork(identity, scope, Number(link.work_id))) return bad(c, '外せるのは、管理者か、その作品で制作部・助監督の役目を持つ人です', 403);
    if (link.ended_by != null) return bad(c, 'この結び付きはもう外れています', 409);
    // 外す本文は空でもよい（送るなら {}）
    let unlinkBody = {};
    const unlinkText = await c.req.text();
    if (unlinkText.trim()) { try { unlinkBody = JSON.parse(unlinkText); } catch { return bad(c, 'JSON本文を確認できません', 400); } }
    const unknownUnlink = unlinkInputErrors(unlinkBody);
    if (unknownUnlink.length) return bad(c, unknownMessage(unknownUnlink), 400);
    try {
      const id = await addLinkRow(db, {orgId: identity.org_id, actorId: identity.user_id,
        link: {workId: Number(link.work_id), characterKey: link.character_key, castId: Number(link.cast_id), kind: 'unlink', endsLinkId: linkId}});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で、この結び付きはもう外れています', 409, undefined, err);
      throw err;
    }
  });
}
