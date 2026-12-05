// 企画の骨子の受け口（会社ルートの plans/2026-11-23-kikaku-outline.md、要件 docs/requirements/planning/kikaku-outline.md）。
// 見る・書く権限は企画の項目（profile）と同じ（kikaku-routes.mjs の projectAccess。管理者と、案件の編集の権限を持つ編集担当。制作担当・別の組織は 403）。
// 版は節ごとに足すだけで、前の版は消さない。読んだ版より新しい版があれば 409。
// AI（サービストークン）は節の版を AI の下書きで足すことだけができる（src/auth/ai-allowlist-model.mjs）。済みの付け外しは人
import {isOutlineSection, normalizeDoneInput, normalizeOutlineInput, outlineView, toggledLines, OUTLINE_SECTIONS} from './kikaku-outline-model.mjs';
import {addOutlineVersion, readOutlineRows, readOutlineSection} from './kikaku-outline-store.mjs';
import {dbErrorKind, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const STALE = 'ほかの画面で先に骨子の版が足されました。読み直してください';
const lostRace = (error) => (dbErrorKind(error) === 'raise' && /stale planning outline/.test(error.message)) || isUniqueViolation(error);

export function registerKikakuOutlineRoutes(app, {db, bad, projectAccess, readBody}) {
  if (!app || !db || typeof bad !== 'function' || typeof projectAccess !== 'function' || typeof readBody !== 'function') {
    throw new Error('kikaku outline routes require app, db, bad, projectAccess and readBody');
  }
  const invalid = (c, errors) => c.json({ok: false, error: errors[0]?.message ?? '入力を確かめてください', errors}, 400);

  async function write(c, access, {section, revision, kind, lines}) {
    try {
      await addOutlineVersion(db, access.identity, access.projectId, {section, revision, kind, lines});
    } catch (e) {
      if (lostRace(e)) return bad(c, STALE, 409, undefined, e);
      throw e;
    }
    return c.json({ok: true, section, revision}, 201);
  }

  // 6節の骨子（各節の最新の版）と、「次」の済みでない行の数
  app.get('/api/planning/kikaku/:projectId/outline', async (c) => {
    const access = await projectAccess(c); if (access.error) return access.error;
    const rows = await readOutlineRows(db, access.identity.org_id, access.projectId);
    return c.json({ok: true, ...outlineView(rows.versions, rows.lines), canEdit: true});
  });

  // 済みの付け外し（「次」の節。読んだ版の行を写し、1行の済みだけを変えた版を足す）。
  // 「/outline/:section」より先に登録する（パスの型は区切りの数が違うので重ならないが、読む順を揃える）
  app.post('/api/planning/kikaku/:projectId/outline/next/done', async (c) => {
    const access = await projectAccess(c); if (access.error) return access.error;
    const {input, error} = await readBody(c); if (error) return error;
    const n = normalizeDoneInput(input);
    if (!n.ok) return invalid(c, n.errors);
    const now = await readOutlineSection(db, access.identity.org_id, access.projectId, 'next');
    if (now.revision !== n.value.expectedRevision) return bad(c, STALE, 409);
    const lines = toggledLines(now.lines, n.value.position, n.value.done);
    if (!lines) return bad(c, 'その行は「次」の節にありません', 404);
    return write(c, access, {section: 'next', revision: now.revision + 1, kind: 'done', lines});
  });

  // 節の版を足す（行を足す・直す・消す）。送った行が新しい版の行のすべて
  app.post('/api/planning/kikaku/:projectId/outline/:section', async (c) => {
    const section = c.req.param('section');
    if (!isOutlineSection(section)) return bad(c, `節は ${OUTLINE_SECTIONS.map((s) => s.label).join('・')} のどれかです`, 400);
    const access = await projectAccess(c); if (access.error) return access.error;
    const {input, error} = await readBody(c); if (error) return error;
    const n = normalizeOutlineInput(input, section);
    if (!n.ok) return invalid(c, n.errors);
    return write(c, access, {section, revision: n.value.expectedRevision + 1, kind: 'edit', lines: n.value.lines});
  });
}
