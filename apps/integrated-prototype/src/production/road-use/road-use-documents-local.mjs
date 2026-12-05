// 手元の試作のサーバー（src/server.mjs）と試験で、道路使用の申請書と略図の PDF を作る口（brain の D-070）。
// 本番は Container の Python（cloud-extractor-client.mjs の createCloudRoadUseRenderer）、手元は同じ python/road_use_documents.py を子のプロセスで動かす
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script = fileURLToPath(new URL('../../../python/road_use_documents.py', import.meta.url));
const MAX_OUTPUT = 16 * 1024 * 1024;

// request は {fields, drawing}（road-use-application-model.mjs が作る）。→ {application, sketch, font}（PDF は base64）
export function renderRoadUseDocumentsLocally(request, {pythonPath = process.env.ON_PYTHON, timeoutMs = 30_000} = {}) {
  if (!pythonPath) return Promise.reject(new Error('書類を作る Python が設定されていません（ON_PYTHON）'));
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, ['-I', script], {stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true,
      env: {...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1'}});
    let stdout = '', stderr = '', done = false;
    const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); if (error) reject(error); else resolve(value); };
    const timer = setTimeout(() => { child.kill(); finish(new Error('書類を作るのに時間がかかりすぎました')); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; if (stdout.length > MAX_OUTPUT) { child.kill(); finish(new Error('書類が大きすぎます')); } });
    child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk; });
    child.on('error', finish);
    child.stdin.on('error', finish);
    child.on('close', (code) => {
      if (done) return;
      let parsed;
      try { parsed = JSON.parse(stdout); } catch { finish(new Error(stderr.trim().split('\n').at(-1) || '書類を作る Python の応答を確かめられません')); return; }
      if (code !== 0 || parsed.error) finish(new Error(parsed.error || '書類を作れませんでした'));
      else finish(null, parsed);
    });
    child.stdin.end(JSON.stringify(request));
  });
}
