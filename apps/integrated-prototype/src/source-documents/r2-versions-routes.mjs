// 置き場（R2）の前の版の目録を取り込み、前の版を原本として登録し（元のキーにある行は前の版の場所へ移し）、版の結びを足す受け口。R2 には接続しない。
// 会社ルートの plans/2026-11-30-business-data-versions.md の手順4。要件 FR-CORE-DATA-082〜084。
// AI（サービストークン。代表の PC の1時間ごとの同期）にも許す。移すのは「元のキーにいまある同じ中身の原本を、そのキーから決まる前の版の場所へ」だけで、
// 目録の行の元のキーと前の版のキーの食い違いは読み取り（r2-versions-model.mjs）が断る。businessDataRefusal（デモの組織）があれば何も読まず 403（FR-CORE-DATA-068）。
// 目録は送る側が作れるので、登録・移動の前に、前の版のキーが置き場に実際にあり、大きさが目録と（移すなら原本の記録とも）同じことを
// 置き場の読む口（get の先頭1バイト）で確かめる。置き場につながっていない手元の試作では、人の経路だけ確かめずに通し、AI の経路は断る（FR-CORE-DATA-084）
import {parseVersionsManifest, versionDocumentInput, versionGroups, versionLinks, versionRowAction} from './r2-versions-model.mjs';
import {findSourceDocumentsAtLocations, findSourceDocumentsBySha256, linkSourceDocumentRevision, readSourceDocumentRevisions,
  recordSourceDocumentMove, registerSourceDocument} from './source-documents-store.mjs';
import {unknownFieldErrors} from '../core/request-fields.mjs';
import {D1_MAX_STATEMENTS} from '../d1-limits.mjs';

// 1行で多くて3文（登録と競合の再照会、か移動。それに結び1つ）。照会と認証に100文を残す
export const MAX_R2_VERSION_ROWS = Math.floor((D1_MAX_STATEMENTS - 100) / 3 / 10) * 10;
// 1行は キー（500字まで）・元のキー（500字まで）・大きさ・SHA-256・日時2つで約1,100字。余裕を見て1行1,280字
export const MAX_R2_VERSION_CHARS = MAX_R2_VERSION_ROWS * 1280;
export const REJECTED_SHOWN = 50;
const FIELDS = ['manifest', 'dryRun'];

const release = (object) => { try { object?.body?.cancel?.()?.catch?.(() => {}); } catch { /* 流れを閉じられなくても判定は変わらない */ } };

// 前の版のキーが置き場にあり、大きさが合うか。'ok' か断る理由（'missing'・'size'・'sha'・'unverified'）
async function bucketCheck(row, {readBusinessObject, ai}) {
  if (!readBusinessObject) return ai ? 'unverified' : 'ok';
  const object = await readBusinessObject(row.key, {range: {offset: 0, length: 1}});
  if (!object) return 'missing';
  release(object);
  if (Number(object.size) !== row.byteLength) return 'size';
  const sha = object.checksums?.sha256;
  if (sha) {
    const hex = typeof sha === 'string' ? sha : [...new Uint8Array(sha)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hex !== row.sha256) return 'sha';
  }
  return 'ok';
}

export function registerR2VersionsRoutes(app, {db, bad, readBusinessObject = null, businessDataRefusal = null}) {
  app.post('/api/source-documents/import-r2-versions', async (c) => {
    const identity = c.get('identity');
    if (identity.role !== 'admin') return bad(c, 'R2 の前の版の目録は管理者だけが取り込めます', 403);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    let input;
    try { input = await c.req.json(); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return bad(c, 'JSON本文を確認してください', 400);
    }
    const unknown = unknownFieldErrors(input, FIELDS);
    if (unknown.length) return bad(c, `知らない欄があります: ${unknown.map((e) => e.field).join('・')}`, 400, {errors: unknown});
    if (!input || typeof input.manifest !== 'string' || typeof input.dryRun !== 'boolean') {
      return bad(c, 'manifest に TSV の文字列、dryRun に真偽値を入れてください', 400);
    }
    if (input.manifest.length > MAX_R2_VERSION_CHARS) return bad(c, `前の版の目録は${MAX_R2_VERSION_CHARS.toLocaleString('en-US')}字ずつに分けて送ってください`, 413, {maxChars: MAX_R2_VERSION_CHARS});
    const rows = parseVersionsManifest(input.manifest);
    if (rows.length > MAX_R2_VERSION_ROWS) {
      return bad(c, `有効行は${MAX_R2_VERSION_ROWS}行ずつに分けて送ってください`, 413, {maxRows: MAX_R2_VERSION_ROWS, validRows: rows.length});
    }
    const orgId = identity.org_id;
    const counts = {new: 0, moved: 0, duplicate: 0, elsewhere: 0, notInBucket: 0, linked: 0, alreadyLinked: 0, unlinked: 0, rejected: rows.rejected.length};
    const ai = Boolean(c.get('aiCaller'));
    const bySha = new Map((await findSourceDocumentsBySha256(db, orgId, rows.map((row) => row.sha256))).map((doc) => [doc.sha256, doc]));
    const idOfRow = new Map();
    // 置き換えた日時の古い順に登録する（新しく登録した前の版の id が、版の結びの古い順と同じ向きになる。DB の CHECK document_id>previous_id）
    for (const row of versionGroups(rows).flatMap((group) => group.rows)) {
      const doc = bySha.get(row.sha256) ?? null;
      const action = versionRowAction(row, doc);
      if (action === 'elsewhere') { counts.elsewhere += 1; continue; }
      if (action === 'duplicate') { counts.duplicate += 1; idOfRow.set(row, doc.id); continue; }
      // 登録・移動の前に、前の版が置き場にあることを確かめる。移すときは原本の記録の大きさとも合わせる
      if ((action === 'move' && doc.byte_length != null && Number(doc.byte_length) !== row.byteLength)
        || await bucketCheck(row, {readBusinessObject, ai}) !== 'ok') { counts.notInBucket += 1; continue; }
      if (action === 'move') {
        if (!input.dryRun) await recordSourceDocumentMove(db, {orgId, userId: identity.user_id, documentId: doc.id, toLocation: row.key, reason: 'ドライブで上書きした前の版'});
        doc.external_location = row.key; // 同じ要求のあとの行（同じ中身）を二重に移さない
        counts.moved += 1;
        idOfRow.set(row, doc.id);
        continue;
      }
      if (input.dryRun) {
        bySha.set(row.sha256, {id: null, sha256: row.sha256, storage: 'external', external_location: row.key});
        counts.new += 1;
        continue;
      }
      const registered = await registerSourceDocument(db, {orgId, userId: identity.user_id, ...versionDocumentInput(row),
        external: {location: row.key, byteLength: row.byteLength, sha256: row.sha256}}, {skipDuplicateLookup: true});
      bySha.set(row.sha256, {id: registered.id, sha256: row.sha256, storage: 'external', external_location: row.key});
      counts[registered.duplicate ? 'duplicate' : 'new'] += 1;
      idOfRow.set(row, registered.id);
    }
    // 予行は書かないので、版の結びは数えない（登録していない行に id が無い）
    if (!input.dryRun && rows.length) {
      const groups = versionGroups(rows);
      const inChains = new Set(idOfRow.values());
      // 元のキーにいまある原本（前の版として移したものを除いた、いちばん新しい行）を鎖の最後に置く
      const latest = new Map();
      for (const doc of await findSourceDocumentsAtLocations(db, orgId, groups.map((group) => group.sourceKey))) {
        if (inChains.has(doc.id)) continue;
        if (!latest.has(doc.external_location) || latest.get(doc.external_location) < doc.id) latest.set(doc.external_location, doc.id);
      }
      const chains = groups.map((group) => [...group.rows.map((row) => idOfRow.get(row) ?? null), latest.get(group.sourceKey) ?? null]);
      const {links, existing, skipped} = versionLinks(chains, await readSourceDocumentRevisions(db, orgId));
      counts.alreadyLinked = existing;
      counts.unlinked = skipped;
      for (const link of links) {
        if (await linkSourceDocumentRevision(db, {orgId, userId: identity.user_id, ...link})) counts.linked += 1;
        else counts.alreadyLinked += 1;
      }
    }
    return c.json({ok: true, counts, rejected: rows.rejected.slice(0, REJECTED_SHOWN)});
  });
}
