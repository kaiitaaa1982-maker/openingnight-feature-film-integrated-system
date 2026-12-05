import {readMoneyAccess} from './project-money-routes.mjs';
import {latestLineLedger,appendLineLedger} from '../expenses-store.mjs';
import {summarizeLedger,jstToday} from './line-ledger-model.mjs';
import {ledgerWriteScope,claimsEditProblem} from './line-ledger-access-model.mjs';
import {isAiIdentity} from '../../auth/ai-allowlist-model.mjs';
import {dbErrorKind,isUniqueViolation} from '../../data-platform/db-errors.mjs';

import {registerInvoiceDocuments,invoiceOriginalStored} from './invoice-document-routes.mjs';
import {ledgerSaveInputErrors,unknownFieldMessage} from './line-ledger-fields.mjs';

export function registerLineLedger(app,{db,bad,body,permittedProjects,invoiceStorage,businessData,extractDocument}) {
  const path = '/api/expenses/projects/:projectId/line-ledger';
  const access = c => readMoneyAccess({db,identity:c.get('identity'),raw:c.req.param('projectId'),permittedProjects});
  registerInvoiceDocuments(app,{db,access,bad,body,invoiceStorage,businessData,extractDocument});
  app.get(path,async c => {
    const gate = await access(c);
    if (gate.error) return bad(c,gate.error,gate.status);
    const identity = c.get('identity');
    const row = await latestLineLedger(db,identity.org_id,gate.projectId);
    // today はサーバーの日本時間の今日。画面は自分の時計ではなくこの日で照合し、時計の遅れた PC で保存済みの今日の出金が開けなくならないようにする
    // editScope は書ける範囲（all・claims・null）。editable は何かを直せるか（画面の古い読み方のため残す）
    const editScope = ledgerWriteScope({role:identity.role,ai:isAiIdentity(identity)});
    return c.json({version:Number(row?.version_no ?? 0),ledger:row ? JSON.parse(row.ledger_json) : null,
      editable:editScope !== null,editScope,today:jstToday()});
  });
  app.post(path,async c => {
    const gate = await access(c);
    if (gate.error) return bad(c,gate.error,gate.status);
    const identity = c.get('identity');
    const scope = ledgerWriteScope({role:identity.role,ai:isAiIdentity(identity)});
    if (!scope) return bad(c,'財務を更新できる管理者か、案件の財務の権限を持つ編集担当が登録してください',403);
    const sent = await body(c);
    const unknown = ledgerSaveInputErrors(sent);
    if (unknown.length) return bad(c,unknownFieldMessage(unknown),400,{errors:unknown});
    const ledger = sent?.ledger;
    // 台帳の本文は app.mjs の本文の上限（512000 バイト）で先に断られる。ここは版として保存する JSON の大きさをその内側で止める
    if (!Number.isSafeInteger(sent?.previousVersion) || sent.previousVersion < 0 || new TextEncoder().encode(JSON.stringify(ledger ?? {})).length > 500000) return bad(c,'版または入力サイズを確認してください',400);
    try { summarizeLedger(ledger,gate.project.code,jstToday()); }
    catch (error) { return bad(c,error.message,400); }
    const row = await latestLineLedger(db,identity.org_id,gate.projectId);
    const version = Number(row?.version_no ?? 0);
    if (JSON.stringify(ledger) === row?.ledger_json) return c.json({version});
    if (version !== sent.previousVersion) return bad(c,'別の版が登録されています。読み直してください',409);
    if (scope === 'claims') {
      const problem = claimsEditProblem(row ? JSON.parse(row.ledger_json) : null,ledger);
      if (problem) return bad(c,problem,403);
    }
    const previousDocs=JSON.parse(row?.ledger_json ?? '{}').invoiceDocuments ?? [];
    for (const doc of ledger.invoiceDocuments ?? []) {
      if (!doc.hash || previousDocs.some(prev=>prev.hash===doc.hash)) continue;
      if (!await invoiceOriginalStored({db,store:invoiceStorage,businessData,identity,projectId:gate.projectId,hash:doc.hash})) return bad(c,'この案件に保管した原本を選んでください',400);
    }
    try { await appendLineLedger(db,identity.org_id,gate.projectId,version+1,ledger,identity.user_id); }
    // 同時に同じ版を足した側は、主キーの重複か、版の番号の連番のトリガー（stale line ledger）の拒否で断られる。どちらも読み直しの案内にする
    catch (error) { if (isUniqueViolation(error,'line_ledger_versions') || dbErrorKind(error) === 'raise') return bad(c,'別の版が登録されています。読み直してください',409); throw error; }
    return c.json({version:version+1},201);
  });
}
