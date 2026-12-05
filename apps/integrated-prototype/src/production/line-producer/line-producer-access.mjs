// ロケ香盤と予算の見通しの、見える範囲と書ける人を呼んだ人ごとに決める（稿・見通し・進言の受け口が使う）。
// 作品の見える範囲は制作の受け口と同じ（permittedProjects）。稿を登録できるのは、管理者と、その作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人だけ。
// 見通しと進言を読めるのは、予算書を読める人（制作担当は読めない。権限の無い案件は有無を見せず 403）。AI のサービストークンは書けない（許可の一覧に載せない）。
import {readRoleWorkIds, readWorkRows} from '../cast/cast-store.mjs';

export const REGISTRAR_ROLE_CODES = Object.freeze(['line_producer', 'production_dept', 'producer']);

export function createLineProducerAccess({db, permittedProjects}) {
  // 作品を見られるか（visible）、稿を登録できるか（registrar）、予算書を読めるか（budget）
  async function accessFor(identity, workId) {
    const works = await readWorkRows(db, identity.org_id);
    const work = works.find((w) => Number(w.id) === workId);
    if (!work) return {work: null, visible: false, registrar: false, budget: false};
    const visible = (await permittedProjects(db, identity, false)).some((p) => Number(p.id) === Number(work.project_id));
    if (!visible) return {work, visible: false, registrar: false, budget: false};
    const registrar = identity.role === 'admin' || (await readRoleWorkIds(db, identity.org_id, identity.user_id, REGISTRAR_ROLE_CODES)).includes(workId);
    const budget = identity.role !== 'production' && (await permittedProjects(db, identity, true)).some((p) => Number(p.id) === Number(work.project_id));
    return {work, visible, registrar, budget};
  }
  return {accessFor};
}
