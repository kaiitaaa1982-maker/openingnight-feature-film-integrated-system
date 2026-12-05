import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudExtractors,createCloudRoadUseRenderer} from '../src/cloud-extractor-client.mjs';

test('cloud extractor sends only authenticated private container requests',async()=>{let seen;const stub={fetch:async request=>{seen=request;return Response.json({sourceHash:'abc',sheets:[]})}},getContainer=(namespace,name)=>{assert.equal(namespace,'binding');assert.equal(name,'one');return stub},extractors=createCloudExtractors({namespace:'binding',getContainer,sharedToken:'secret',containerName:'one'}),result=await extractors.extractWorkbenchFile({name:'book.xlsx',base64:Buffer.from('x').toString('base64')});assert.equal(result.sourceHash,'abc');assert.equal(seen.headers.get('x-openingnight-container-token'),'secret');assert.equal(new URL(seen.url).hostname,'container.internal')});
test('cloud extractor rejects unsupported files, oversize inputs and container errors',async()=>{const extractors=createCloudExtractors({namespace:{},getContainer:()=>({fetch:async()=>Response.json({error:'bad document'},{status:422})}),sharedToken:'secret'});await assert.rejects(()=>extractors.extractDocument({name:'x.exe',base64:'eA=='}),/CSV/);await assert.rejects(()=>extractors.extractDocument({name:'x.pdf',base64:'x'.repeat(7*1024*1024+1)}),/5MB/);await assert.rejects(()=>extractors.extractDocument({name:'x.pdf',base64:'eA=='}),/bad document/)});

test('FR-PROD-SCOUT-009 道路使用の書類は Container の /road-use/documents へ共有トークンつきで送り、Container の誤りの文と大きすぎる中身は止める', async () => {
  let seen;
  const render = createCloudRoadUseRenderer({namespace: 'binding', getContainer: () => ({fetch: async (request) => { seen = request; return Response.json({application: 'QQ==', sketch: 'Qg=='}); }}), sharedToken: 'secret'});
  assert.deepEqual(await render({fields: {}, drawing: {}}), {application: 'QQ==', sketch: 'Qg=='});
  assert.deepEqual([new URL(seen.url).pathname, seen.method, seen.headers.get('x-openingnight-container-token')], ['/road-use/documents', 'POST', 'secret']);
  const failing = createCloudRoadUseRenderer({namespace: 'binding', getContainer: () => ({fetch: async () => Response.json({error: '[road-use] 文字が多すぎて様式の枠に収まりません'}, {status: 422})}), sharedToken: 'secret'});
  await assert.rejects(() => failing({fields: {}, drawing: {}}), /^Error: \[road-use\] 文字が多すぎて/);
  await assert.rejects(() => render({fields: {big: 'x'.repeat(8 * 1024 * 1024)}, drawing: {}}), /大きすぎます/);
  assert.throws(() => createCloudRoadUseRenderer({namespace: 'binding', getContainer: () => null, sharedToken: ''}), /incomplete/);
});

