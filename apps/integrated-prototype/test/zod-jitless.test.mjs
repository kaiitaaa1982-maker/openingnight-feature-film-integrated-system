import test from 'node:test';
import assert from 'node:assert/strict';

// zod の入口（src/languages/zod.mjs）から読んだ zod は、形を確かめても new Function を作らない。
// 作ると、画面では CSP（script-src に 'unsafe-eval' が無い）の違反が数えられる
test('zod の入口から読んだ zod は、物の形を確かめても new Function を作らない（CSP の eval の違反を出さない）', async () => {
  const Original = globalThis.Function;
  let made = 0;
  globalThis.Function = new Proxy(Original, {
    construct(target, args) { made += 1; return Reflect.construct(target, args); },
    apply(target, self, args) { made += 1; return Reflect.apply(target, self, args); },
  });
  try {
    const {z} = await import('../src/languages/zod.mjs');
    assert.equal(z.config().jitless, true);
    const shape = z.object({name: z.string(), count: z.number().int(), items: z.array(z.object({id: z.string()}))});
    for (let i = 0; i < 3; i += 1) assert.equal(shape.safeParse({name: '架空', count: i, items: [{id: 'a'}]}).success, true);
    assert.equal(shape.safeParse({name: 1}).success, false);
    assert.equal(made, 0);
  } finally {
    globalThis.Function = Original;
  }
});

test('zod を使う言語の読みは、どれも zod の入口から読む', async () => {
  const {readFile} = await import('node:fs/promises');
  for (const file of ['languages/language-problems-model.mjs', 'production/call-sheet-language.mjs', 'royalty/royalty-deal-language.mjs']) {
    const text = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /from ['"]zod['"]/, file);
    assert.match(text, /from ['"](\.\/|\.\.\/languages\/)zod\.mjs['"]/, file);
  }
});
