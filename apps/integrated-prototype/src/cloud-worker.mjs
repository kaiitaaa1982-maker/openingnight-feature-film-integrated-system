import { getContainer } from '@cloudflare/containers';
import { createApp } from './app.mjs';
import { identityForEmail } from './session-org.mjs';
import { restartWorkbenchRuntime } from './cloud-runtime-restart.mjs';
import { WorkersAiAdapter } from './ai-adapter.mjs';
import { createCloudRuntime } from './cloud-runtime.mjs';
import { registerCloudAnalyticsRoutes } from './cloud-analytics.mjs';
import { respondToMediaRange } from './cloud-media.mjs';
import { cloudConfig as config, isSafeCloudRequest as isSafeRequest, verifyAccessToken, serviceTokenEmail, accessVia, accessAuthKind, CONTENT_SECURITY_POLICY, REFERRER_POLICY } from './cloud-security.mjs';
import { CloudDatabaseConfigError, CloudDatabaseUnavailableError, DATABASE_UNAVAILABLE_MESSAGE, releaseCloudDatabase, setCloudDatabaseSession } from './data-platform/cloud-db.mjs';
import { HEALTH_DB_PATH, respondDatabaseHealth } from './data-platform/cloud-health.mjs';
import { runScheduledPgExport } from './data-platform/cloud-pg-export.mjs';
import { businessDataPorts, businessDataPortsFor } from './source-documents/business-data-bucket.mjs';
import { aiWriteRefusal, aiStageOf } from './auth/ai-allowlist-model.mjs';
import { keepsThumbCache, keepsCopyCsp } from './source-documents/derived-copy-model.mjs';
import { createLineMapImagePort } from './production/road-use/line-map-image.mjs';
import { createMapLinkResolver } from './production/map-link-resolve.mjs';
import { roadUseAiFrom } from './production/road-use/road-use-ai-texts.mjs';
export { WorkbenchExtractContainer } from './cloud-container.mjs';

// pg は DATABASE_ENGINE が postgres の要求で、最初の問い合わせのときにだけ読み込む（d1 の道では評価しない）
const loadPgClient = () => import('pg').then(module => module.Client ?? module.default.Client);
const securityHeaders = {
  'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':REFERRER_POLICY,
  'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':CONTENT_SECURITY_POLICY
};

async function authenticateAccess(request, db, env, cfg) {
  // JWT（発行者・AUD・RS256・exp・メール）の検証は cloud-security.mjs の verifyAccessToken
  // サービストークンは ACCESS_SERVICE_TOKENS の表にあるものだけ、決めたメンバーとして扱う（cloud-security.mjs の serviceTokenEmail）
  const payload=await verifyAccessToken(request,cfg,{requireEmail:false});if(!payload)return null;
  const email=typeof payload.email==='string'?payload.email.trim().toLowerCase():serviceTokenEmail(payload,env.ACCESS_SERVICE_TOKENS);
  if(!email)return null;
  // 所属は Cookie on_org で本人が選んだ組織（所属を確かめ、無効なら org_id が最小の組織。
  // 既定へ戻したとき・画面の組織（X-On-Org）と食い違うときは、/api/session 系のほかは app.mjs が 409 にする）。
  // DB の失敗は前と同じく null にせず投げる（postgres で接続できなければ fetch が 503 にする）
  // postgres では行単位の権限（pg/rls.sql）に利用者を渡す。利用者の照会は確かめたメールだけで行い、引けたら利用者 ID に替えてから所属を読む
  // （FR-CORE-DATA-053。d1 では何もしない）
  setCloudDatabaseSession(db,{loginEmail:email});
  const identity=await identityForEmail(db,email,request.headers.get('cookie'),Date.now(),{onUser:user=>setCloudDatabaseSession(db,{userId:user.user_id})});
  // 呼び出しの経路の印（FR-CORE-DATA-066）。権限の判定には使わず、AI の呼び出しと人の操作を経路で見分けたい受け口だけが読む。
  // 人のログインの印（auth_kind）。人の判定だけを受ける操作（予算書の読み取りの定義の承認。FR-PLAN-BUDGET-048）は person のときだけ通す。
  // 2つの印は同じ payload から決める。空のメールの JWT だけが via='access'・auth_kind='service_token' に分かれうるが、上の !email で断るので identity にならない
  return identity?{...identity,via:accessVia(payload),auth_kind:accessAuthKind(payload)}:identity;
}

export default {
  async scheduled(_event, env, _ctx) {
    await runScheduledPgExport(env, {loadClient: loadPgClient});
  },
  async fetch(request, env, ctx) {
    const cfg=config(env);if(!cfg)return new Response('統合試作の配備は無効です。',{status:503,headers:securityHeaders});
    if(!isSafeRequest(request,cfg))return new Response('許可されたオリジンから操作してください。',{status:403,headers:securityHeaders});
    let runtime;
    try { runtime=createCloudRuntime(env,ctx,{loadClient:loadPgClient}); }
    catch (error) { if(error instanceof CloudDatabaseConfigError)return new Response('統合試作の配備は無効です。',{status:503,headers:securityHeaders}); throw error; }
    // postgres で開いた接続は、応答を作り終えたら ctx.waitUntil で閉じる（d1 では何もしない）。接続できなければ 503（中身を出さない）
    try { return await handle(request,env,cfg,runtime); }
    catch (error) { if(error instanceof CloudDatabaseUnavailableError)return new Response(DATABASE_UNAVAILABLE_MESSAGE,{status:503,headers:securityHeaders}); throw error; }
    finally { releaseCloudDatabase(runtime.db); }
  }
};

async function handle(request, env, cfg, {db,extractDocument,extractWorkbenchFile,containerBuild,renderRoadUseDocuments}) {
    // ヘルス専用の経路（GET /api/health/db）。サービストークン（メールなし）の JWT でも通り、DB の種類と SELECT 1 の成否だけを返す
    if(new URL(request.url).pathname===HEALTH_DB_PATH)return respondDatabaseHealth(request,{cfg,db,headers:securityHeaders});
    const aiAdapter=new WorkersAiAdapter({binding:env.AI,enabled:env.AI_ENABLED==='true',model:env.AI_MODEL,modelAllowlist:(env.AI_MODEL_ALLOWLIST||'').split(',').filter(Boolean),maxCalls:Number(env.AI_MAX_CALLS||0),maxTokens:Number(env.AI_MAX_TOKENS||0)});
    const identity=await authenticateAccess(request,db,env,cfg);
    if(!identity)return new Response('Cloudflare Accessと有効なチーム所属を確認できません。',{status:403,headers:securityHeaders});
    if(new URL(request.url).pathname==='/api/workbench/runtime/restart'&&request.method==='POST'){
      // アプリの外で受ける書き込みも、AI（サービストークン）の経路は許可の一覧で見る（FR-CORE-DATA-067。一覧に無いので断る）
      const refusal=aiWriteRefusal(identity,request.method,'/api/workbench/runtime/restart',{mode:'worker'});
      if(refusal)return Response.json({ok:false,error:refusal},{status:403,headers:securityHeaders});
      // 権限とロックは分析の組織（1）で確かめる（コンテナは全組織で共有。cloud-runtime-restart.mjs）
      const result=await restartWorkbenchRuntime({db,identity,request,destroy:()=>getContainer(env.WORKBENCH_CONTAINER,'workbench-extractor-v1').destroy()});
      return Response.json(result.body,{status:result.status,headers:securityHeaders});
    }
    // 業務データの置き場（BUSINESS_DATA）は、読む口と「無ければ置く」口だけを渡す。上書き・delete・list は渡さない（brain D-043 改め 2026-11-09。business-data-bucket.mjs）。
    // 渡すのは本番の組織（kind=real）として呼んだ要求だけ。デモの組織・印の無い identity には口を作らず、断る文を渡す（FR-CORE-DATA-068）
    const {readBusinessObject,addBusinessObject,businessDataRefusal}=businessDataPortsFor(identity,env.BUSINESS_DATA);
    const app=createApp({db,mode:'worker',invoiceStorage:businessDataPorts(env.PRIVATE_ARTIFACTS),authenticate:async()=>identity,extractDocument,extractWorkbenchFile,readBusinessObject,addBusinessObject,businessDataRefusal,mapsBrowserKey:env.GOOGLE_MAPS_BROWSER_KEY??null,lineMapImage:createLineMapImagePort(env.GOOGLE_MAPS_SERVER_KEY),resolveMapLink:createMapLinkResolver(),renderRoadUseDocuments,roadUseAi:roadUseAiFrom(env.ANTHROPIC_API_KEY,env.ROAD_USE_AI_DAILY_LIMIT),aiStage:aiStageOf(env.PUBLIC_ORIGIN),ai:aiAdapter,suggestMappings:aiAdapter.enabled?request=>aiAdapter.suggestMappings(request):undefined});
    // 分析の写しも入口（db）の読み取りの一括で読む。D1 の束ねを直接渡さない（FR-CORE-DATA-010。R2BackedD1Database の readBatch が D1 の素の batch を1回呼ぶ）
    registerCloudAnalyticsRoutes(app,{db,bucket:env.PRIVATE_ARTIFACTS,registrationId:env.CLOUD_ANALYTICS_REGISTRATION_ID,definitionVersion:env.CLOUD_ANALYTICS_DEFINITION_VERSION,containerBuild});
    const url=new URL(request.url);let response;
    const isDemoVideo=url.pathname==='/workflow-demo/human-workflow-demo.mp4';
    if(url.pathname.startsWith('/api/')) response=await app.fetch(request,env);
    else {const assetRequest=isDemoVideo&&request.method==='HEAD'?new Request(request,{method:'GET'}):request;response=await env.ASSETS.fetch(assetRequest);if(isDemoVideo)response=await respondToMediaRange(assetRequest,response)}
    // サムネイル（derived の thumb.webp）の 200 だけは、受け口が付けた private の期限つきの覚えさせ方を残す（FR-CORE-DATA-075。derived-copy-model.mjs の keepsThumbCache）
    // PowerPoint の PDF の写し（view-pdf）の 200 だけは、受け口が付けた sandbox の CSP を残す（FR-CORE-DATA-078。keepsCopyCsp）
    const keepCache=keepsThumbCache(url.pathname,response.status,response.headers.get('Cache-Control'));
    const keepCsp=keepsCopyCsp(url.pathname,response.status,response.headers.get('Content-Security-Policy'));
    const headers=new Headers(response.headers);for(const [key,value] of Object.entries(securityHeaders))if(!(keepCache&&key==='Cache-Control')&&!(keepCsp&&key==='Content-Security-Policy'))headers.set(key,value);
    const body=isDemoVideo?(request.method==='HEAD'?null:await response.arrayBuffer()):response.body;
    return new Response(body,{status:response.status,statusText:response.statusText,headers});
}

export { config, authenticateAccess, isSafeRequest };
