import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {positivePathId} from '../src/core/path-id.mjs';

// URL の番号の形が違う（文字の id・小数・BIGINT に入らない桁・0・負・16進）とき、受け口は DB に問い合わせずに
// 「見つからない」と同じ応答を返す。PostgreSQL の BIGINT の欄へ NaN などを渡すと 22P02・22003 になり、500 と DB の文言が出ていた
const BAD_IDS = ['fict-canary-079', 'abc', 'NaN', '1.5', '1e3', '0x1', '0', '-1', '99999999999999999999', '9007199254740993'];

test('URL の番号は、数字だけで安全な正の整数のときだけ数になり、ほかは null になる', () => {
  assert.equal(positivePathId('1'), 1);
  assert.equal(positivePathId('42'), 42);
  assert.equal(positivePathId('9007199254740991'), 9007199254740991, '安全な整数の上限ちょうど');
  for (const raw of [...BAD_IDS, '9007199254740992', '', ' 1', '1 ', '+1', undefined, null]) assert.equal(positivePathId(raw), null, String(raw));
});

async function adminApp(t) {
  const db = await openTestDb({t});
  const identity = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const app = createApp({db, mode: 'worker', authenticate: async () => ({...identity, via: 'access', auth_kind: 'person'})});
  const call = async (method, path) => {
    const response = await app.request(path, {method, headers: {'content-type': 'application/json'}, body: method === 'POST' ? '{}' : undefined});
    return {status: response.status, body: await response.json()};
  };
  return {db, call};
}

// 受け口ごとに、無い番号（架空の 999999）と同じ状態・文言で断る
const ROUTES = [
  ['GET', (id) => `/api/partners/${id}/profile`, 404, '取引先が見つかりません'],
  ['POST', (id) => `/api/partners/${id}/profile-versions`, 404, '取引先が見つかりません'],
  ['POST', (id) => `/api/progress/rules/${id}/close`, 404, '届くはずの報告が見つかりません'],
  ['POST', (id) => `/api/planning/kikaku/1/facts/${id}/confirm`, 404, '事実が見つかりません'],
  ['GET', (id) => `/api/expense-imports/${id}`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-imports/${id}/cancel`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-imports/${id}/preview`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-imports/${id}/commit`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-pending/${id}/resolve`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-imports/rows/${id}/resolve`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-imports/rows/${id}/versions`, 400, '組織内の参照先を選んでください'],
  ['POST', (id) => `/api/expense-invoices/${id}/pay`, 400, '組織内の参照先を選んでください'],
];

test('形の違う URL の番号を受けた受け口は、無い番号と同じ 404 か 400 と文言を返し、DB のエラーを出さない', async (t) => {
  const {call} = await adminApp(t);
  for (const [method, path, status, error] of ROUTES) {
    const missing = await call(method, path(999999));
    assert.deepEqual({status: missing.status, error: missing.body.error}, {status, error}, `無い番号 ${method} ${path(999999)}`);
    for (const id of BAD_IDS) {
      const result = await call(method, path(encodeURIComponent(id)));
      assert.deepEqual({status: result.status, body: result.body}, {status, body: {ok: false, error}}, `${method} ${path(id)}`);
    }
  }
});

test('取引先の請求・連絡先は、ある番号なら今までどおり読める', async (t) => {
  const {db, call} = await adminApp(t);
  const partner = await db.get('SELECT id, code FROM partners WHERE org_id=1 ORDER BY id LIMIT 1');
  const result = await call('GET', `/api/partners/${partner.id}/profile`);
  assert.equal(result.status, 200);
  assert.deepEqual({id: Number(result.body.partner.id), code: result.body.partner.code}, {id: Number(partner.id), code: partner.code});
});
