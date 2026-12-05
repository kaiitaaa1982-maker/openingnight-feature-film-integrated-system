// ロケ香盤・予算の見通し・進言の受け口の登録（制作 › ロケ香盤。要件 docs/requirements/production/line-producer-outlook.md）
import {registerAdviceRoutes} from './advice-routes.mjs';
import {registerOutlookRoutes} from './outlook-routes.mjs';
import {registerRevisionRoutes} from './revision-routes.mjs';

export function registerLineProducerRoutes(app, deps) {
  registerRevisionRoutes(app, deps);
  registerOutlookRoutes(app, deps);
  registerAdviceRoutes(app, deps);
}
