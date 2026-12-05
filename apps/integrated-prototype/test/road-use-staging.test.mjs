// 道路使用の依頼を読み、下書きを入れる道具（scripts/road-use-staging.mjs）。--apply が無ければ送らないこと、状態を書いた下書きを断ること、
// 送ったときは受け口（サービストークンの管理者として動く Worker の形の app）が準備の申請と書類を入れることを、使い捨ての DB で確かめる。値と書類は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {main, parseArgs} from '../scripts/road-use-staging.mjs';

const ORIGIN = 'https://staging.example.invalid';
const ENV = {ON_STAGING_ACCESS_ID: 'id.access', ON_STAGING_ACCESS_SECRET: 'proxy-injected'};
const FILES = {
  'bad.json': Buffer.from(JSON.stringify({officeId: 1, place: 'x', startsOn: '2026-12-07', state: 'submitted'})),
  'byname.json': Buffer.from(JSON.stringify({officeName: '架空警察署', place: 'x', startsOn: '2026-12-07'})),
  '申請書_架空_v01.pdf': Buffer.from('%PDF-1.7\n架空'),
};
const readBytes = (path) => { if (!FILES[path]) throw new Error(`無いファイル ${path}`); return FILES[path]; };

async function setup(t) {
  const db = await openTestDb({t});
  const local = createApp({db, mode: 'local'});
  const login = await local.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'production@openingnight.invalid'})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = (path, method, body, headers = {}) => local.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json', ...headers}, body: JSON.stringify(body)});
  await call('/production/1', 'PUT', {characters: [], locations: [{key: 'here', name: '架空ロケ地', address: '架空県架空市架空町1-2-3', points: [{key: 'corner', name: '架空商店街の角', lat: 35, lng: 139}]}],
    sceneDetails: [], appearances: [], looks: [], sceneLooks: [], daySlots: [], calls: []}, {'If-Match': '0'});
  // 提出先は人（管理者）が入れる。下書きの JSON はその id を書く
  const adminLogin = await local.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const office = await (await local.request('/api/permit-offices', {method: 'POST', headers: {cookie: adminLogin.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json'},
    body: JSON.stringify({name: '架空警察署', leadBusinessDays: 1})})).json();
  FILES['draft.json'] = Buffer.from(JSON.stringify({officeId: office.id, place: '架空県架空市架空町1-2-3（架空商店街の角）', startsOn: '2026-12-07', note: '寸法は未確認'}));
  const created = await (await call('/production/1/road-use-requests', 'POST', {locationKey: 'here', pointKey: 'corner', lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}]], startsOn: '2026-12-07'})).json();
  const ai = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({url, method: init.method, headers: init.headers}); return ai.request(url, init); };
  return {db, key: created.key, fetchImpl, sent};
}

test('引数: draft には作品・依頼・読んだ版・本文が要り、--doc は種類=ファイルで形式は拡張子で決める。--apply は draft にだけ付く', () => {
  assert.throws(() => parseArgs(['draft', '--work', '1', '--request', 'k']), /--version/);
  assert.throws(() => parseArgs(['draft', '--work', '1', '--request', 'k', '--version', '1', '--body', 'd.json', '--doc', 'permit=a.pdf']), /--doc/);
  assert.throws(() => parseArgs(['draft', '--work', '1', '--request', 'k', '--version', '1', '--body', 'd.json', '--doc', 'sketch=a.key']), /形式/);
  assert.throws(() => parseArgs(['list', '--apply']), /draft にだけ/);
  assert.deepEqual(parseArgs(['draft', '--work', '1', '--request', 'k-1', '--version', '2', '--body', 'd.json', '--doc', 'sketch=a.pptx']).docs, [{role: 'sketch', path: 'a.pptx'}]);
});

test('依頼中の一覧を読み、--apply の無い下書きは送らずに中身（書類は名前と大きさ）を見せる。状態を書いた下書きは断る', async (t) => {
  const {key, fetchImpl, sent} = await setup(t);
  const out = [];
  assert.equal(await main(['list'], {env: ENV, fetchImpl, stdout: (s) => out.push(s), origin: ORIGIN}), 0);
  const listed = JSON.parse(out[0].slice(4));
  assert.deepEqual(listed.requests.map((r) => [r.key, r.state, r.unmeasured.length]), [[key, 'requested', 3]]);
  sent.length = 0; out.length = 0;
  const args = ['draft', '--work', '1', '--request', key, '--version', '1', '--body', 'draft.json', '--doc', 'application=申請書_架空_v01.pdf'];
  assert.equal(await main(args, {env: ENV, fetchImpl, stdout: (s) => out.push(s), readBytes, origin: ORIGIN}), 0);
  assert.equal(sent.length, 0, '予行は何も送らない');
  assert.match(out[0], /^予行（送っていない）: POST \/api\/production\/1\/road-use-requests\/.+\/draft {2}If-Match: 1/);
  const summary = JSON.parse(out[1]);
  assert.deepEqual(summary.documents, [{role: 'application', fileName: '申請書_架空_v01.pdf', mimeType: 'application/pdf', byteLength: FILES['申請書_架空_v01.pdf'].length}]);
  assert.equal('base64' in summary.documents[0], false);
  const err = [];
  assert.equal(await main(['draft', '--work', '1', '--request', key, '--version', '1', '--body', 'bad.json', '--apply'], {env: ENV, fetchImpl, stderr: (s) => err.push(s), readBytes, origin: ORIGIN}), 1);
  assert.match(err[0], /状態を書かない/);
  assert.equal(await main(['draft', '--work', '1', '--request', key, '--version', '1', '--body', 'byname.json', '--apply'], {env: ENV, fetchImpl, stderr: (s) => err.push(s), readBytes, origin: ORIGIN}), 1);
  assert.match(err[1], /officeId/, '提出先を名前で足さない');
  assert.throws(() => parseArgs(['draft', '--work', '1', '--request', key, '--version', '1', '--body', 'd.json', '--doc', 'map=line.svg']), /形式/, 'SVG は書類にしない');
  assert.equal(sent.length, 0);
});

test('--apply で送ると、準備の申請と書類が入り、依頼は下書き済みになる。古い版なら 409 で終了コード2', async (t) => {
  const {db, key, fetchImpl, sent} = await setup(t);
  const out = [];
  const args = ['draft', '--work', '1', '--request', key, '--version', '1', '--body', 'draft.json', '--doc', 'application=申請書_架空_v01.pdf', '--apply'];
  assert.equal(await main(args, {env: ENV, fetchImpl, stdout: (s) => out.push(s), readBytes, origin: ORIGIN}), 0, out.join('\n'));
  assert.deepEqual([sent[0].method, sent[0].headers['If-Match'], sent[0].headers.origin], ['POST', '1', ORIGIN]);
  assert.equal(out.join('').includes('proxy-injected'), false, 'トークンを出力しない');
  const versions = await db.all("SELECT v.state,v.place FROM permit_application_versions v JOIN permit_applications a ON a.org_id=v.org_id AND a.id=v.application_id WHERE a.org_id=1 AND a.kind='road'");
  assert.deepEqual(versions.map((v) => [v.state, v.place]), [['draft', '架空県架空市架空町1-2-3（架空商店街の角）']]);
  const [request] = await db.all('SELECT state,version FROM production_road_use_requests WHERE org_id=1');
  assert.deepEqual([request.state, Number(request.version)], ['drafted', 2]);
  assert.equal(await main(args, {env: ENV, fetchImpl, stdout: () => {}, readBytes, origin: ORIGIN}), 2, '古い版');
});

test('line: 線の図を保存し、航空写真の上か白い地か（と理由）を知らせる', async () => {
  const out = [], files = {};
  const answer = (map, reason) => async () => new Response('<svg/>', {status: 200, headers: {'content-type': 'image/svg+xml', 'x-line-map': map, ...(reason ? {'x-line-map-reason': reason} : {})}});
  const run = (fetchImpl) => main(['line', '--work', '1', '--request', 'abc', '--out', 'line.svg'], {env: ENV, fetchImpl, stdout: (s) => out.push(s), stderr: (s) => out.push(s), writeFile: (p, b) => { files[p] = b; }, origin: ORIGIN});
  assert.equal(await run(answer('aerial')), 0);
  assert.match(out.at(-1), /line\.svg に保存した（航空写真の上）/);
  assert.equal(await run(answer('plain', 'no_key')), 0);
  assert.match(out.at(-1), /（白い地。no_key）/);
  assert.equal(new TextDecoder().decode(files['line.svg']), '<svg/>');
});
