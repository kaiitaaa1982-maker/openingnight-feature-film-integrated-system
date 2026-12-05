// 道路使用の依頼に、申請の下書き（許可申請の draft の版と書類）を結ぶ書き込み（移行 0060・20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6・裁定 S1）。
// 依頼の版の止め → 申請を作る（または最新が準備の申請に版を足す）→ 書類を結ぶ → 依頼を下書き済みにする、を1回の batch で行う。どれかが止まれば何も書かない。
// 書類の原本（source_documents）は受け口が先に受け取る（同じ中身は前の行を指すので、batch が止まっても二重にならない）
import {appendApplicationVersionStatement, createApplicationStatements, latestIsDraftGuard, linkDocumentByKeyStatement} from '../../preprod/permits/permit-store.mjs';
import {draftPointGuard, markDraftedStatements, requestGuard} from './road-use-store.mjs';

// existing は依頼が既に指している申請 {id, application_key, nextVersionNo}。無ければ newKey で申請を作る。row は許可申請の版の中身（state は draft）
// current は読んだ依頼の行（地点の確かめと監査の前後に使う）
// fromStates は書いてよい依頼の今の状態（既定は依頼中だけ。画面の「申請書を作り直す」は下書き済みも）
export async function draftApplication(db, {orgId, workId, userId, key, expected, current, existing = null, newKey = null, row, documents = [], via = null, fromStates = ['requested']}) {
  if (row.state !== 'draft') throw new Error('下書きは準備の状態だけです');
  const applicationKey = existing ? existing.application_key : newKey;
  const versionNo = existing ? existing.nextVersionNo : 1;
  const statements = [...draftPointGuard(orgId, workId, current), ...requestGuard(orgId, workId, key, expected, fromStates)];
  if (existing) statements.push(latestIsDraftGuard(orgId, existing.id), appendApplicationVersionStatement(orgId, userId, existing.id, versionNo, row));
  else statements.push(...createApplicationStatements(orgId, userId, {key: applicationKey, workId, kind: 'road'}, row));
  for (const document of documents) statements.push(linkDocumentByKeyStatement(orgId, userId, applicationKey, document.id, document.role));
  statements.push(...markDraftedStatements({orgId, workId, userId, key, expected, applicationKey, applicationVersionNo: versionNo, via, current}));
  await db.batch(statements);
  const application = await db.get('SELECT id FROM permit_applications WHERE org_id=? AND application_key=?', [orgId, applicationKey]);
  return {applicationId: Number(application.id), versionNo, requestVersion: expected + 1};
}
