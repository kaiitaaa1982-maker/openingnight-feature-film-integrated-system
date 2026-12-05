// 道の番号（受け口の :id と ?workId=）が安全な正の整数でないときは、DB に渡さずに 400 か 404 で断る。
// PostgreSQL の bigint の外の数を渡すと DB が誤りを返し、受け口が 500 と DB の文言を返していた。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';

const ADMIN = 'admin@openingnight.invalid';
const TOO_BIG = '99999999999999999999';

async function callAsAdmin(t) {
  const db = await openTestDb({t});
  const identity = await identityForEmail(db, ADMIN, '', Date.now());
  const app = createApp({db, mode: 'worker', authenticate: async () => ({...identity, via: 'access', auth_kind: 'person'})});
  return async (path) => {
    const response = await app.request(path);
    return {status: response.status, body: await response.json()};
  };
}

test('予算書の型の番号が bigint の外なら、DB に渡さずに 404「その型はありません」', async (t) => {
  const call = await callAsAdmin(t);
  for (const path of [`/api/planning/budget-templates/${TOO_BIG}`, `/api/planning/budget-templates/${TOO_BIG}/xlsx`, '/api/planning/budget-templates/0']) {
    const result = await call(path);
    assert.equal(result.status, 404, path);
    assert.equal(result.body.error, 'その型はありません', path);
  }
});

test('入出金の口座の番号が bigint の外か 0 なら、DB に渡さずに 400「口座の番号を確かめてください」', async (t) => {
  const call = await callAsAdmin(t);
  for (const path of [`/api/cashbook/accounts/${TOO_BIG}`, '/api/cashbook/accounts/0', '/api/cashbook/accounts/abc']) {
    const result = await call(path);
    assert.equal(result.status, 400, path);
    assert.equal(result.body.error, '口座の番号を確かめてください', path);
  }
});

test('取込テンプレートの見本は、作品の番号が無い・数でない・bigint の外なら 400「作品の番号を確かめてください」で、500 にしない', async (t) => {
  const call = await callAsAdmin(t);
  for (const path of ['/api/downloads/theatrical', '/api/downloads/abc', '/api/downloads/theatrical?workId=abc', `/api/downloads/theatrical?workId=${TOO_BIG}`, '/api/downloads/publicity?workId=0']) {
    const result = await call(path);
    assert.equal(result.status, 400, path);
    assert.equal(result.body.error, '作品の番号を確かめてください', path);
  }
});
