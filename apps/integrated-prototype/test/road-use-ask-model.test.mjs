// 道路使用の依頼を Claude に頼む文（代表 2026-11-30「AI に頼むボタンをつくって、申請中から手動で作業を依頼できませんか」）
import test from 'node:test';
import assert from 'node:assert/strict';
import {CLAUDE_URL, askClaudeText, canAskClaude} from '../src/production/road-use/road-use-ask-model.mjs';

const view = (patch = {}) => ({key: 'ru-k1', version: 3, state: 'requested', startsOn: '2026-12-07', endsOn: '2026-12-07', startTime: '09:00', endTime: '17:00', unmeasured: ['歩道の幅', '長さ'], ...patch});

test('FR-PROD-SCOUT-008 頼めるのは保存した依頼中の依頼だけ。下書き済み・取り下げ・保存前は頼めない', () => {
  assert.equal(canAskClaude(view()), true);
  assert.equal(canAskClaude(view({state: 'drafted'})), false);
  assert.equal(canAskClaude(view({state: 'withdrawn'})), false);
  assert.equal(canAskClaude(view({key: null})), false);
  assert.equal(canAskClaude(null), false);
  assert.equal(askClaudeText({workId: 7, view: view({state: 'drafted'})}), null);
});

test('FR-PROD-SCOUT-008 頼む文はスキルの名前・作品と依頼の番号と版・地点とロケ地・使う日と時刻・測っていない寸法を入れる', () => {
  const textOut = askClaudeText({workId: 7, workTitle: '架空作品', view: view(), point: {name: '架空の角'}, location: {name: '架空ロケ地'}});
  assert.equal(textOut, [
    '道路使用の依頼を、申請の下書きにしてください（会社ルートのスキル「道路使用許可申請」の「地点の依頼から作る」）。',
    '- staging の作品 7（架空作品）・依頼 ru-k1（版 3）',
    '- 地点: 架空の角（架空ロケ地）',
    '- 使う日: 12/7 09:00〜17:00',
    '- まだ測っていない寸法: 歩道の幅・長さ',
    '入れたら、提出先と申請の最終日・聞きたいことを教えてください。',
  ].join('\n'));
});

test('FR-PROD-SCOUT-008 何日かにまたがる日・時刻と地点の無い依頼・寸法を全部測った依頼も文になる', () => {
  const textOut = askClaudeText({workId: 7, view: view({endsOn: '2026-12-09', startTime: null, endTime: null, unmeasured: []})});
  assert.match(textOut, /- 使う日: 12\/7〜12\/9\n/);
  assert.match(textOut, /- 地点: —\n/);
  assert.match(textOut, /- まだ測っていない寸法: なし\n/);
  assert.match(textOut, /- staging の作品 7・依頼/);
});

test('Claude を開く先は claude.ai の Claude Code', () => {
  assert.equal(CLAUDE_URL, 'https://claude.ai/code');
});
