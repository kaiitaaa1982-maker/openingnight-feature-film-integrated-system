// キャストの見える範囲と直せる人を、呼んだ人ごとに決める（キャスト一覧と NG 日の受け口が使う）。
// 判定そのものは cast-model の純関数、読み取りは cast-store。ここは2つを呼ぶ順番だけを持つ。
import {activeLinks, canSeeCast, canSeeContacts, CONTACT_ROLE_CODES} from './cast-model.mjs';
import {readLinkRows, readRoleWorkIds, readWorkRows} from './cast-store.mjs';

export function createCastAccess({db, permittedProjects}) {
  // 呼んだ人が見てよい作品と、制作部・助監督の役目を持つ作品
  async function scopeOf(identity) {
    const projects = new Set((await permittedProjects(db, identity, false)).map((row) => Number(row.id)));
    const works = await readWorkRows(db, identity.org_id);
    const visibleWorkIds = works.filter((w) => projects.has(Number(w.project_id))).map((w) => Number(w.id));
    const contactWorkIds = (await readRoleWorkIds(db, identity.org_id, identity.user_id, CONTACT_ROLE_CODES)).filter((id) => visibleWorkIds.includes(id));
    return {works, visibleWorkIds, contactWorkIds};
  }

  // その作品の役にキャストを結べるか（管理者は見てよい作品、ほかの人は制作部・助監督の役目を持つ作品）
  const canManageWork = (identity, scope, workId) => identity.role === 'admin' ? scope.visibleWorkIds.includes(workId) : scope.contactWorkIds.includes(workId);

  // そのキャストが見えるか（visible）と、連絡先・NG 日を直せるか（contacts）
  async function castScope(identity, scope, castId) {
    const links = activeLinks(await readLinkRows(db, identity.org_id));
    const castWorkIds = [...new Set(links.filter((l) => l.castId === castId).map((l) => l.workId))];
    return {
      links,
      visible: canSeeCast({role: identity.role, castWorkIds, visibleWorkIds: scope.visibleWorkIds}),
      contacts: canSeeContacts({role: identity.role, castWorkIds, contactWorkIds: scope.contactWorkIds}),
    };
  }

  return {scopeOf, canManageWork, castScope};
}
