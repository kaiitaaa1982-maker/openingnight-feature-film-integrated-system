// デモで試せない機能を出さない検査（会社ルートの plans/2026-11-30-demo-real-parity.md の手順3。代表 2026-11-30「デモ版が実際に動いてテストできるかどうかは非常に重要」）。
// test/demo-coverage.json は、verify の機能の地図（core の .claude/skills/verify/features/*.md）ごとに、デモの組織で試せる架空データを入れる seed の節を書く。
// ・地図のどの機能も表に1行ある（機能を足す PR が、デモのデータの有無を決めずに入らない）。表に地図に無い機能があれば落ちる
// ・seed の節は scripts/seed-all-demo.mjs の DEMO_SEED_STEPS にある。対象外は理由を書く
// ・未整備（まだデモで試せない）は下の借りの一覧から増やさない。架空データを足して seed にしたら、一覧からも消す（消し忘れも落ちる）
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DEMO_SEED_STEPS} from '../scripts/seed-all-demo.mjs';

const coverage = JSON.parse(readFileSync(new URL('./demo-coverage.json', import.meta.url), 'utf8')).features;
const features = readdirSync(new URL('../../../.claude/skills/verify/features/', import.meta.url)).filter((name) => name.endsWith('.md') && name !== 'README.md').map((name) => name.slice(0, -3)).sort();

// 2026-11-30 の借り（デモの組織でまだ試せないか、試せるかを確かめていない機能）。減らすだけで増やさない
const DEBT = Object.freeze([
  'budget-read-definitions',
  'chotatsu',
  'committee-ledger',
  'compensation',
  'kikaku-budget-draft',
  'kikaku-document-link',
  'kikaku-document-open',
  'kikaku-outline',
  'kikaku-trial-book',
  'location-layout',
  'location-parkings',
  'location-scouts',
  'room-assignment',
  'royalty-term-drafts',
  'sales-manual',
  'shoot-records',
  'source-viewer',
  'source-viewer-docx',
  'source-viewer-pptx',
  'source-viewer-xlsx',
  'tax-rules',
  'transitions',
  'trial-compare',
  'work-roles',
  'work-templates-checkbox',
  'work-templates-paste',
  'yojitsu-folder',
]);

test('verify の機能の地図のどの機能にも、デモの架空データの行がある（地図に無い行も無い）', () => {
  assert.deepEqual(features.filter((name) => !Object.hasOwn(coverage, name)), [], '機能を足したら test/demo-coverage.json に1行足す');
  assert.deepEqual(Object.keys(coverage).filter((name) => !features.includes(name)), [], '地図から消えた機能の行は消す');
});

test('seed の節は seed-all-demo の流す節にあり、対象外には理由がある', () => {
  const keys = new Set(DEMO_SEED_STEPS.map((step) => step.key));
  const wrong = Object.entries(coverage).filter(([, row]) => {
    if (Object.hasOwn(row, 'seed')) return !keys.has(row.seed) || Object.keys(row).length !== 1;
    if (row.state === '対象外') return typeof row.reason !== 'string' || row.reason.trim().length < 10;
    return row.state !== '未整備';
  }).map(([name]) => name);
  assert.deepEqual(wrong, []);
});

test('未整備（デモで試せない機能）は借りの一覧から増えず、架空データを足した機能は一覧から消す', () => {
  const unprepared = Object.entries(coverage).filter(([, row]) => row.state === '未整備').map(([name]) => name).sort();
  assert.deepEqual(unprepared.filter((name) => !DEBT.includes(name)), [], '新しい機能はデモの架空データを足して seed にする（未整備で入れない）');
  assert.deepEqual(DEBT.filter((name) => !unprepared.includes(name)), [], '未整備でなくなった機能は DEBT から消す');
});
