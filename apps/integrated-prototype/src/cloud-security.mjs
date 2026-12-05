import { createRemoteJWKSet, jwtVerify } from 'jose';

// 画面に埋め込む地図（Google Maps JavaScript API。ロケ地の地点。会社ルートの plans/2026-11-23-location-scout.md の S2・代表 2026-11-24）が使う先。
// 地図の部品（maps.googleapis.com）と、その画像・印（maps.gstatic.com）だけを、読み込み・画像・通信に足す。書体（fonts.*）は足さない（既定の書体で描く）
export const GOOGLE_MAPS_HOSTS = Object.freeze(['https://maps.googleapis.com', 'https://maps.gstatic.com']);
const MAPS = GOOGLE_MAPS_HOSTS.join(' ');
// ロケハン香盤の地点の間の車の移動の時間（Routes API の computeRoutes。会社ルートの plans/2026-11-23-location-scout.md の判断4）。画面が fetch で呼ぶので、通信だけに足す
export const GOOGLE_ROUTES_HOST = 'https://routes.googleapis.com';
// 画面の安全の見出し（本番の Worker と手元のサーバーが同じ値を使う）
export const CONTENT_SECURITY_POLICY = `default-src 'self'; script-src 'self' ${MAPS}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${MAPS}; connect-src 'self' https://maps.googleapis.com ${GOOGLE_ROUTES_HOST}; frame-src https://player.vimeo.com; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'`;
// 別のサイトへ送る参照元は、サイトの名前（オリジン）だけにする（道と問い合わせは送らない）。地図の鍵は使える画面の名前で絞るので、名前は送る
export const REFERRER_POLICY = 'strict-origin';

// 正本の DB の種類（PG 計画 段2。代表の決定 2026-10-04 の論点1）。var の DATABASE_ENGINE が無いか d1 なら D1（本番の道）、postgres なら Hyperdrive。
// それ以外の値は設定の誤り（null）。本番（top-level）は var を持たないか d1 にする（core の scripts/ops/check-cloud-db-config.mjs が CI で守る）
export function databaseEngine(env) {
  const value=env?.DATABASE_ENGINE;
  if(value===undefined||value===null||value==='d1')return 'd1';
  return value==='postgres'?'postgres':null;
}

// エンジンごとに必須の DB の束ね。d1 は env.DB、postgres は env.HYPERDRIVE（接続文字列を持つもの。中身は読まずに有無だけを見る）
export function hasDatabaseBinding(env,engine) {
  if(engine==='d1')return Boolean(env?.DB);
  if(engine==='postgres')return typeof env?.HYPERDRIVE?.connectionString==='string'&&env.HYPERDRIVE.connectionString.length>0;
  return false;
}

export function cloudConfig(env) {
  if(env.DEPLOYMENT_ENABLED!=='true')return null;
  const domain=env.ACCESS_TEAM_DOMAIN||'',aud=env.ACCESS_AUD||'',publicOrigin=env.PUBLIC_ORIGIN||'',engine=databaseEngine(env);
  if(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)||!aud.trim()||!engine||!hasDatabaseBinding(env,engine)||!env.ASSETS||!env.PRIVATE_ARTIFACTS||!env.WORKBENCH_CONTAINER||!env.CONTAINER_SHARED_TOKEN||!env.CLOUD_ANALYTICS_REGISTRATION_ID||!env.CLOUD_ANALYTICS_DEFINITION_VERSION)return null;
  try { if(new URL(publicOrigin).origin!==publicOrigin||new URL(publicOrigin).protocol!=='https:')return null } catch { return null }
  return {domain,aud,publicOrigin,engine};
}

export function isSafeCloudRequest(request,cfg){const url=new URL(request.url);if(url.origin!==cfg.publicOrigin)return false;if(!['POST','PUT','PATCH','DELETE'].includes(request.method))return true;const site=request.headers.get('Sec-Fetch-Site');return request.headers.get('Origin')===cfg.publicOrigin&&(!site||site==='same-origin')}

// Cloudflare Access の JWT（Cf-Access-Jwt-Assertion）を確かめる。チームの公開鍵・発行者・AUD・RS256・exp を見る。
// requireEmail が true（既定。業務の API）ならメールの主張も必須。false はヘルス専用の経路だけ（サービストークンの JWT はメールを持たない）。
// 確かめられなければ null、確かめられれば payload。keys は試験で差し替える（既定はチームの certs の鍵の束。チームごとに1つ持つ）
const keysets=new Map();
const teamKeys=domain=>{if(!keysets.has(domain))keysets.set(domain,createRemoteJWKSet(new URL(`https://${domain}/cdn-cgi/access/certs`)));return keysets.get(domain)};
// サービストークン（メールの無い JWT）を、決めたメンバーのメールに読み替える表（env の ACCESS_SERVICE_TOKENS）。
// 形は {"<トークンの ID>.access": "<メンバーのメール>"} の JSON。表に無いトークン・壊れた表は読み替えない（業務の API は通さない）。
// 秘密の値（Client Secret）は表に入れない。読み替えた先も、ふつうの利用者と同じく所属（memberships）と役割で絞る
// （会社ルートの plans/2026-11-06-r2-ingest.md の B。代表 2026-11-06）
export function serviceTokenEmail(payload,mapText){
  if(!payload||typeof payload.email==='string'||typeof payload.common_name!=='string'||!mapText)return null;
  let map;try{map=JSON.parse(mapText)}catch{return null}
  if(!map||typeof map!=='object'||Array.isArray(map)||!Object.hasOwn(map,payload.common_name))return null;
  const email=map[payload.common_name];
  return typeof email==='string'&&/^[^\s@]+@[^\s@]+$/.test(email.trim())?email.trim().toLowerCase():null;
}
// 呼び出しの経路の印（identity.via）。メールのある JWT（人が Access でログインした）は 'access'、メールの無い JWT を
// serviceTokenEmail で読み替えたものは 'service_token'。権限の判定（所属と役割）は変えず、AI の呼び出しと人の操作を名乗りでなく経路で
// 見分けたい受け口だけが読む（制作の実費の行。brain の D-047 の7。要件 FR-CORE-DATA-066・FR-EXP-PCOST-047）
export function accessVia(payload){
  return typeof payload?.email==='string'?'access':'service_token';
}
// 要求がどちらで入ったか: 空でないメールの主張がある JWT は人のログイン（person）、それ以外（メールの無い・空のメールの JWT）は
// サービストークン（service_token）。受け口は identity.auth_kind が 'person' のときだけ人の判定を受ける（予算書の読み取りの定義の承認。FR-PLAN-BUDGET-048）。
// 空のメールの JWT は cloud-worker.mjs の authenticateAccess が利用者を引かずに断るので、ここで person にならないことと食い違わない
export function accessAuthKind(payload){return payload&&typeof payload.email==='string'&&payload.email.trim()?'person':'service_token'}
export async function verifyAccessToken(request,cfg,{requireEmail=true,keys}={}) {
  const token=request.headers.get('Cf-Access-Jwt-Assertion');if(!token)return null;
  try {
    const {payload}=await jwtVerify(token,keys||teamKeys(cfg.domain),{issuer:`https://${cfg.domain}`,audience:cfg.aud,algorithms:['RS256'],requiredClaims:requireEmail?['exp','email']:['exp']});
    if(requireEmail&&typeof payload.email!=='string')return null;
    return payload;
  } catch { return null; }
}
