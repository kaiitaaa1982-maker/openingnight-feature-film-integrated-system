// 企画の骨子の DB の読み書き（移行 20261127T0001_planning_outlines。会社ルートの plans/2026-11-23-kikaku-outline.md）。
// 版の行と子の行を1回の batch で書き、子の行は（案件・節・版の番号）から版の ID を引く（版の ID を先に読まない）。
// 版の番号の取り合いは DB のトリガーが断る（受け口が 409 にする）。変更の記録 audit_log に1行残す（行の本文は残さない）
const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';

const LATEST = 'v.revision=(SELECT MAX(x.revision) FROM planning_outline_versions x WHERE x.org_id=v.org_id AND x.project_id=v.project_id AND x.section=v.section)';

// 各節の最新の版と、その版の行
export async function readOutlineRows(db, orgId, projectId) {
  const p = [orgId, projectId];
  const [versions, lines] = await Promise.all([
    db.all(`SELECT v.id,v.section,v.revision,v.kind,v.created_at FROM planning_outline_versions v WHERE v.org_id=? AND v.project_id=? AND ${LATEST}`, p),
    db.all(`SELECT l.version_id,l.position,l.body,l.state,l.done FROM planning_outline_lines l
      JOIN planning_outline_versions v ON v.org_id=l.org_id AND v.id=l.version_id
      WHERE l.org_id=? AND v.project_id=? AND ${LATEST} ORDER BY l.version_id,l.position`, p),
  ]);
  return {versions, lines};
}

// 1つの節の最新の版と行（済みの付け外しで、読んだ版の上の行を写すため）
export async function readOutlineSection(db, orgId, projectId, section) {
  const version = await db.get(`SELECT v.id,v.revision FROM planning_outline_versions v WHERE v.org_id=? AND v.project_id=? AND v.section=? AND ${LATEST}`, [orgId, projectId, section]);
  if (!version) return {revision: 0, lines: []};
  const lines = await db.all('SELECT position,body,state,done FROM planning_outline_lines WHERE org_id=? AND version_id=? ORDER BY position', [orgId, version.id]);
  return {revision: Number(version.revision), lines: lines.map((l) => ({position: Number(l.position), body: l.body, state: l.state, done: Number(l.done) === 1}))};
}

// 節の版を1つ足す。lines は {position, body, state, done}。kind は edit（行を足す・直す・消す）か done（済みの付け外し）
export async function addOutlineVersion(db, identity, projectId, {section, revision, kind, lines}) {
  const orgId = identity.org_id;
  const version = '(SELECT x.id FROM planning_outline_versions x WHERE x.org_id=? AND x.project_id=? AND x.section=? AND x.revision=?)';
  const ref = [orgId, projectId, section, revision];
  await db.batch([
    {sql: 'INSERT INTO planning_outline_versions(org_id,project_id,section,revision,kind,created_by) VALUES(?,?,?,?,?,?)',
      params: [orgId, projectId, section, revision, kind, identity.user_id]},
    ...lines.map((l) => ({sql: `INSERT INTO planning_outline_lines(org_id,version_id,section,position,body,state,done) VALUES(?,${version},?,?,?,?,?)`,
      params: [orgId, ...ref, section, l.position, l.body, l.state, l.done ? 1 : 0]})),
    {sql: AUDIT_INSERT, params: [orgId, identity.user_id, `kikaku.outline.${kind}`, 'planning_outline_versions', String(projectId),
      JSON.stringify({section, revision, lines: lines.length, via: identity.via ?? null})]},
  ]);
}
