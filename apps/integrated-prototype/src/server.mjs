import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import {createHash} from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { LocalDatabase } from './db.mjs';
import { createApp } from './app.mjs';
import { extractDocument } from './local-extractor.mjs';
import {extractWorkbenchFile} from './workbench-extractor-local.mjs';
import {registerLocalWorkbenchAnalytics} from './workbench-analytics-local.mjs';
import {localBusinessDataPorts} from './source-documents/business-data-local.mjs';
import {keepsCopyCsp} from './source-documents/derived-copy-model.mjs';
import { CONTENT_SECURITY_POLICY, REFERRER_POLICY } from './cloud-security.mjs';
import { createLineMapImagePort } from './production/road-use/line-map-image.mjs';
import { createMapLinkResolver } from './production/map-link-resolve.mjs';
import { renderRoadUseDocumentsLocally } from './production/road-use/road-use-documents-local.mjs';
import { roadUseAiFrom } from './production/road-use/road-use-ai-texts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dbFile = process.env.ON_DB_FILE || resolve(root, 'data/integrated.sqlite');
const db = new LocalDatabase(dbFile);
const bundledPython=resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
const pythonPath=process.env.ON_PYTHON||(existsSync(bundledPython)?bundledPython:null);
// 業務データの置き場の代わり（架空のファイルを置くフォルダ）。渡したときだけ、原本を開く・画面から足すが手元で動く
const app = createApp({ invoiceStorage:localBusinessDataPorts(dbFile+'.invoice-files'), db, mode: 'local', ...localBusinessDataPorts(process.env.ON_BUSINESS_DATA_DIR), mapsBrowserKey: process.env.GOOGLE_MAPS_BROWSER_KEY ?? null, lineMapImage: createLineMapImagePort(process.env.GOOGLE_MAPS_SERVER_KEY), resolveMapLink: createMapLinkResolver(), roadUseAi: roadUseAiFrom(process.env.ANTHROPIC_API_KEY, process.env.ROAD_USE_AI_DAILY_LIMIT), renderRoadUseDocuments: (request) => renderRoadUseDocumentsLocally(request, {pythonPath: pythonPath || (process.platform === 'win32' ? 'python' : 'python3')}), extractDocument:pythonPath?input=>extractDocument({...input,pythonPath}):undefined,extractInvoice:input=>extractDocument({...input,pythonPath:pythonPath || (process.platform==='win32'?'python':'python3')}),extractWorkbenchFile:pythonPath?input=>extractWorkbenchFile({...input,pythonPath}):undefined });
const analyticsRoot=resolve(root,'../../analytics-poc');
const sourceKey=createHash('sha256').update(resolve(dbFile).toLowerCase()).digest('hex').slice(0,16);
registerLocalWorkbenchAnalytics(app,{db,database:dbFile,root:process.env.ON_ANALYTICS_ROOT||resolve(analyticsRoot,'.runtime/workbench-sources',sourceKey),python:resolve(analyticsRoot,'.runtime/venv/Scripts/python.exe'),node:process.execPath,script:resolve(analyticsRoot,'run_workbench_snapshot.py')});

app.use('/*', serveStatic({ root: resolve(root, 'dist') }));
app.get('*', c => c.html(readFileSync(resolve(root, 'dist/index.html'), 'utf8')));

const port = Number(process.env.PORT || 9041);
const fetch = async request => {
  const url = new URL(request.url);
  if (!['127.0.0.1','localhost'].includes(url.hostname)) return new Response('ローカルホストだけを受け付けます。', { status: 403 });
  const response = await app.fetch(request);
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options','nosniff'); headers.set('X-Frame-Options','DENY'); headers.set('Referrer-Policy',REFERRER_POLICY);
  if (!keepsCopyCsp(url.pathname,response.status,response.headers.get('Content-Security-Policy'))) headers.set('Content-Security-Policy',CONTENT_SECURITY_POLICY);
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
};
const server = serve({ fetch, hostname: '127.0.0.1', port }, info => {
  console.log(`OpeningNight 統合試作: http://${info.address}:${info.port}`);
});

for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => {
  server.close(() => { db.close(); process.exit(0); });
});
