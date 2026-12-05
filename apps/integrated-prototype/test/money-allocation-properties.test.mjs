// お金の配分を、決まった例ではなく性質で確かめる。種を固定した乱数で多くの入力を作り、どの入力でも成り立つべきことを当てる。
// 決まりの正本は docs/rules/money.md（内訳の和＝元の額、端数を捨てない、符号に対して対称、安全な整数を超えたら止める）。
// いま破れている性質は test/money-allocation-debt.json に反例つきで載せる。載っていない性質が破れたら落ち、
// 載っている性質が直ったら（借りの消し忘れとして）落ちる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {splitByAllocation, factorRateAmount, divideHalfUp} from '../src/money-allocation.mjs';
import {splitByWeights} from '../src/reports/pl-bs-model.mjs';
import {largestRemainder} from '../src/acquisition/acq-mg-recoup.mjs';
import {allocateSigned} from '../src/committee-finance.mjs';
import {allocateRemaining} from '../src/revenue/scenario/scenario-model.mjs';
import {splitAcrossMonths} from '../src/revenue/yojitsu/yojitsu-model.mjs';
import {autoAllocate, parseAmount, MAX_ALLOCATIONS} from '../src/billing/receipt-model.mjs';
import {buildWorkIncome} from '../src/accounting/work-income/work-income-model.mjs';
import {allocateRemainderYen, splitOverYen} from '../src/expenses/project-money/money-remainder.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const debt = JSON.parse(readFileSync(join(here, 'money-allocation-debt.json'), 'utf8')).broken;
const RUNS = 2000;
const MAX = Number.MAX_SAFE_INTEGER;

// 種を固定した乱数（mulberry32）。落ちたときに同じ反例を出し直せる
function rng(seed) {
  let s = seed | 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return {next, int, pick: (list) => list[int(0, list.length - 1)]};
}

// 元の額: 0・±1・端数の出やすい小さい額・大きい額・安全な整数のすぐ内側を混ぜる
function amount(r) {
  const sign = r.pick([1, -1]);
  return r.pick([
    () => 0, () => sign, () => r.int(-999, 999), () => r.int(-1e9, 1e9), () => r.int(-1e13, 1e13),
    () => sign * (MAX - r.int(0, 1000)),
  ])();
}

// 和が 10000 bp になる配賦（作品 ID は重ならない）
function shares(r) {
  const n = r.int(1, 6);
  const raw = Array.from({length: n}, () => r.int(0, 100));
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  const bps = raw.map((x) => Math.floor((x * 10000) / sum));
  bps[r.int(0, n - 1)] += 10000 - bps.reduce((a, b) => a + b, 0);
  return bps.map((b, i) => ({work_id: (i + 1) * 7, allocation_bps: b}));
}

const weights = (r, min = 0) => Array.from({length: r.int(1, 6)}, () => r.pick([0, r.int(min, 1000), r.int(min, 1e6)]));
const total = (list) => list.reduce((a, b) => a + b, 0);
const bigTotal = (list) => list.reduce((a, b) => a + BigInt(b), 0n);
const abs = (x) => (x < 0n ? -x : x);
// ちょうど符号違い（−0 は別の性質 noNegativeZero で見るので、ここでは 0 と同じに扱う）
const opposite = (a, b) => a === -b;
const negativeZero = (list) => list.some((x) => Object.is(x, -0));

// 安全な整数を超えるときに止める決まり（money.md）。その誤りだけは反例にしない。ほかの例外は反例として返す
const RANGE_ERROR = /安全な整数|整数範囲外|範囲を超え|整数範囲/;
function attempt(fn) {
  try { return {value: fn()}; } catch (error) {
    if (RANGE_ERROR.test(error.message)) return {range: true};
    return {threw: error.message};
  }
}

// 性質を RUNS 回当て、最初の反例を返す（無ければ null）。例外も反例として返す
function search(seed, check) {
  const r = rng(seed);
  for (let i = 0; i < RUNS; i++) {
    let found;
    try { found = check(r); } catch (error) { found = {threw: error.message}; }
    if (found) return found;
  }
  return null;
}

// 性質の名前（借りの一覧の property）と、テスト名に出す文
const TITLES = {
  sum: 'どの入力でも内訳の和が元の額と一致する',
  sign: '元の額の符号を変えると内訳もちょうど符号違いになる（返品は売上の符号違い）',
  noNegativeZero: '内訳に −0 を返さない（表示や厳密な比較で −0 と出ない）',
  within1: '各内訳と比例の額の差が決まった幅（1円未満）に収まる',
  deterministic: '配分先の並びを変えても同じ結果になる',
  range: '結果が決まった範囲に収まる',
};

const registered = new Set();
// 借りの一覧に照らして判定する
function property(fn, name, seed, check) {
  registered.add(`${fn}:${name}`);
  test(`${fn} は${TITLES[name]}`, () => {
    const listed = debt.some((d) => d.function === fn && d.property === name);
    const counter = search(seed, check);
    if (listed) {
      assert.notEqual(counter, null, `${fn} の ${name} は直っている。test/money-allocation-debt.json から消す`);
    } else {
      assert.equal(counter, null, `${fn} の ${name} が破れた。反例: ${JSON.stringify(counter)}`);
    }
  });
}

test('借りの一覧の行は、このファイルで当てている関数と性質の組を指す', () => {
  for (const d of debt) {
    assert.ok(registered.has(`${d.function}:${d.property}`), `当てていない組: ${d.function} の ${d.property}`);
    for (const key of ['function', 'file', 'what', 'example', 'impact']) assert.equal(typeof d[key], 'string', `${d.function} の ${key} が無い`);
    for (const key of ['function', 'file', 'what', 'example', 'impact']) assert.notEqual(d[key].trim(), '', `${d.function} の ${key} が空`);
  }
});

// ---------- splitByAllocation（売上・MG の報告で使う共通の最大剰余法） ----------

property('splitByAllocation', 'sum', 101, (r) => {
  const v = amount(r), s = shares(r);
  return total([...splitByAllocation(v, s).values()]) === v ? null : {v, s};
});

property('splitByAllocation', 'sign', 102, (r) => {
  const v = amount(r), s = shares(r);
  const a = splitByAllocation(v, s), b = splitByAllocation(-v, s);
  return s.every((x) => opposite(a.get(x.work_id), b.get(x.work_id))) ? null : {v, s};
});

property('splitByAllocation', 'noNegativeZero', 103, (r) => {
  const v = amount(r), s = shares(r);
  return negativeZero([...splitByAllocation(v, s).values()]) ? {v, s} : null;
});

property('splitByAllocation', 'within1', 104, (r) => {
  const v = amount(r), s = shares(r);
  const parts = splitByAllocation(v, s);
  // |内訳×10000 − 元の額×bp| < 10000（比例の額との差が1円未満）を整数で確かめる
  return s.every((x) => abs(BigInt(parts.get(x.work_id)) * 10000n - BigInt(v) * BigInt(x.allocation_bps)) < 10000n) ? null : {v, s};
});

property('splitByAllocation', 'deterministic', 105, (r) => {
  const v = amount(r), s = shares(r);
  const a = splitByAllocation(v, s), b = splitByAllocation(v, [...s].reverse());
  return s.every((x) => a.get(x.work_id) === b.get(x.work_id)) ? null : {v, s};
});

test('splitByAllocation は和が 10000 bp でない配賦・空の配分先・安全な整数の外の額を誤りにする', () => {
  const message = /金額または作品配賦を確認してください/;
  assert.throws(() => splitByAllocation(100, [{work_id: 1, allocation_bps: 9999}]), message);
  assert.throws(() => splitByAllocation(100, []), message);
  assert.throws(() => splitByAllocation(1.5, [{work_id: 1, allocation_bps: 10000}]), message);
  assert.throws(() => splitByAllocation(MAX + 1, [{work_id: 1, allocation_bps: 10000}]), message);
  assert.deepEqual([...splitByAllocation(MAX, [{work_id: 1, allocation_bps: 10000}])], [[1, MAX]]);
});

// ---------- largestRemainder（MG の回収。控除を媒体へ、超過の分配を作品へ配る） ----------

property('largestRemainder', 'sum', 201, (r) => {
  const v = amount(r) % 1e13, w = weights(r);
  if (total(w) <= 0) return null; // 重みが無いときは全部0を返す（下の別のテスト）
  const parts = largestRemainder(v, w);
  return total(parts) === v ? null : {v, w, parts};
});

property('largestRemainder', 'sign', 202, (r) => {
  const v = amount(r) % 1e13, w = weights(r);
  const a = largestRemainder(v, w), b = largestRemainder(-v, w);
  return a.every((x, i) => opposite(x, b[i])) ? null : {v, w, a, b};
});

property('largestRemainder', 'noNegativeZero', 203, (r) => {
  const v = amount(r) % 1e13, w = weights(r);
  return negativeZero(largestRemainder(v, w)) ? {v, w} : null;
});

property('largestRemainder', 'within1', 204, (r) => {
  const v = r.int(0, 1e13), w = weights(r); // 負の額は sum の借りで外れるので、0以上の額で確かめる
  const sum = total(w);
  if (sum <= 0) return null;
  const parts = largestRemainder(v, w);
  return parts.every((p, i) => abs(BigInt(p) * BigInt(sum) - BigInt(v) * BigInt(w[i])) < BigInt(sum)) ? null : {v, w, parts};
});

// 重みの和が0のとき内訳は全部0で、元の額は内訳に残らない。回収の計算（computeRecoup）の検査 work_shares_sum が、この食い違いを拾う前提
test('largestRemainder は重みの和が0なら全部0を返す（computeRecoup の検査 work_shares_sum が拾う前提）', () => {
  assert.deepEqual(largestRemainder(1000, [0, 0]), [0, 0]);
  assert.deepEqual(largestRemainder(1000, []), []);
});

// ---------- allocateSigned（製作委員会の経緯表。端数は報告順の先頭へ寄せる） ----------

// 重みは報告ごとの純額（報告額 − プラットフォーム料）なので、返品の報告があると負が混ざる
property('allocateSigned', 'sum', 301, (r) => {
  const v = amount(r), w = weights(r, -1e6);
  const out = attempt(() => allocateSigned(v, w));
  if (out.range) return null;
  // 内訳が元の額を超えうる（符号の混ざった重み）ので、和は BigInt で正確に足す
  return out.value && bigTotal(out.value) === BigInt(v) ? null : {v, w, out};
});

property('allocateSigned', 'sign', 302, (r) => {
  const v = amount(r), w = weights(r, -1e6);
  const a = attempt(() => allocateSigned(v, w)), b = attempt(() => allocateSigned(-v, w));
  if (a.range && b.range) return null;
  return a.value && b.value && a.value.every((x, i) => opposite(x, b.value[i])) ? null : {v, w, a, b};
});

property('allocateSigned', 'noNegativeZero', 303, (r) => {
  const v = amount(r), w = weights(r, -1e6);
  const out = attempt(() => allocateSigned(v, w));
  if (out.range) return null;
  return out.value && !negativeZero(out.value) ? null : {v, w, out};
});

// 端数を先頭へ寄せる決まりなので、先頭以外は比例の額との差が1円未満、先頭は内訳の数の円未満（重みが0以上のとき）
property('allocateSigned', 'within1', 304, (r) => {
  const v = amount(r), w = weights(r);
  const sum = total(w);
  if (sum <= 0) return null;
  const out = attempt(() => allocateSigned(v, w));
  if (out.range) return null;
  if (!out.value) return {v, w, out};
  return out.value.every((p, i) => abs(BigInt(p) * BigInt(sum) - BigInt(v) * BigInt(w[i])) < BigInt(sum) * BigInt(i === 0 ? w.length : 1)) ? null : {v, w, parts: out.value};
});

// 符号の混ざった重みでは、元の額を超える内訳とそれを打ち消す内訳が並ぶ。代表が意図どおりと決めた（FR-SETL-COMM-028）
test('FR-SETL-COMM-028 allocateSigned は符号の混ざった重みでも和を元の額に合わせ、元の額を超える内訳と打ち消す内訳を並べる（意図どおり）', () => {
  const parts = allocateSigned(1000, [1000000, -999999]);
  assert.deepEqual(parts, [1000000000, -999999000]);
  assert.equal(total(parts), 1000);
  const mixed = allocateSigned(376407704, [948788, -140906, 0, -258150]);
  assert.deepEqual(mixed, [649645850, -96479928, 0, -176758218]);
  assert.equal(total(mixed), 376407704);
});

test('allocateSigned は重みの和が0なら全額を先頭へ置き、配分先が空なら空を返す', () => {
  assert.deepEqual(allocateSigned(500, [0, 0, 0]), [500, 0, 0]);
  assert.deepEqual(allocateSigned(500, []), []);
});

// ---------- splitByWeights（PL/BS でロイヤリティの支払を作品へ重みで配る） ----------

// 重みが0の行を混ぜる（実装は0の行を落とし、結果にその作品の鍵を持たない。呼び出し側は鍵ごとに足すので、無い鍵は0円と同じ）
const keyed = (r) => Array.from({length: r.int(1, 6)}, (_, i) => ({key: i + 1, weight: r.pick([0, r.int(1, 1000), r.int(1, 1e6)])}));
const positive = (w) => w.filter((x) => x.weight > 0);

property('splitByWeights', 'sum', 701, (r) => {
  const v = amount(r), w = keyed(r);
  const out = attempt(() => splitByWeights(v, w));
  if (out.range) return null;
  if (!positive(w).length) return out.value === null ? null : {v, w, out};
  return out.value && total([...out.value.values()]) === v ? null : {v, w, out};
});

property('splitByWeights', 'sign', 702, (r) => {
  const v = amount(r), w = keyed(r);
  if (!positive(w).length) return null;
  const a = splitByWeights(v, w), b = splitByWeights(-v, w);
  return positive(w).every((x) => opposite(a.get(x.key), b.get(x.key))) ? null : {v, w};
});

property('splitByWeights', 'noNegativeZero', 703, (r) => {
  const v = amount(r), w = keyed(r);
  if (!positive(w).length) return null;
  return negativeZero([...splitByWeights(v, w).values()]) ? {v, w} : null;
});

property('splitByWeights', 'within1', 704, (r) => {
  const v = amount(r), w = keyed(r);
  if (!positive(w).length) return null;
  const sum = BigInt(total(w.map((x) => x.weight)));
  const parts = splitByWeights(v, w);
  return positive(w).every((x) => abs(BigInt(parts.get(x.key)) * sum - BigInt(v) * BigInt(x.weight)) < sum) ? null : {v, w};
});

property('splitByWeights', 'range', 705, (r) => {
  // 結果の鍵は、重みが正の作品とちょうど同じ
  const v = amount(r), w = keyed(r);
  if (!positive(w).length) return null;
  const keys = [...splitByWeights(v, w).keys()].sort((a, b) => a - b);
  return JSON.stringify(keys) === JSON.stringify(positive(w).map((x) => x.key)) ? null : {v, w, keys};
});

// ---------- splitAcrossMonths（予実の期間の合計を12か月に分ける。端数は最後の月） ----------

property('splitAcrossMonths', 'sum', 801, (r) => {
  const v = Math.abs(amount(r));
  const months = splitAcrossMonths(v);
  return months.length === 12 && Number.isSafeInteger(total(months)) && total(months) === v ? null : {v, months};
});

property('splitAcrossMonths', 'range', 802, (r) => {
  // 11か月は同じ額（12で割った商）、最後の月はそれに余り（0〜11円）を足した額
  const v = Math.abs(amount(r));
  const months = splitAcrossMonths(v);
  const base = Number(BigInt(v) / 12n);
  const last = months[11] - base;
  return months.slice(0, 11).every((m) => m === base) && last >= 0 && last <= 11 ? null : {v, months};
});

test('splitAcrossMonths は負の額と安全な整数の外の額を誤りにし、安全な整数の最大までは分ける', () => {
  const message = /期間の合計は0以上の整数で渡してください/;
  assert.throws(() => splitAcrossMonths(-1), message);
  assert.throws(() => splitAcrossMonths(MAX + 1), message);
  assert.equal(bigTotal(splitAcrossMonths(MAX)), BigInt(MAX));
});

// ---------- autoAllocate（入金を、期日の古い順に消し込める請求へ充てる） ----------

property('autoAllocate', 'range', 901, (r) => {
  const received = r.pick([r.int(1, 1000), r.int(1, 1e9)]);
  const candidates = Array.from({length: r.int(0, 14)}, (_, i) => ({invoiceId: i + 1, eligible: r.next() < 0.8, open: r.pick([0, r.int(1, 1000), r.int(1, 1e9)])}));
  const state = autoAllocate({amountText: String(received), lines: {}}, candidates);
  const entries = Object.entries(state.lines).map(([id, line]) => ({invoice: candidates.find((c) => c.invoiceId === Number(id)), value: parseAmount(line.text)}));
  const sum = total(entries.map((e) => e.value));
  const ok = entries.length <= MAX_ALLOCATIONS
    && entries.every((e) => e.invoice && e.invoice.eligible && Number.isSafeInteger(e.value) && e.value > 0 && e.value <= e.invoice.open)
    && sum <= received;
  return ok ? null : {received, candidates, lines: state.lines};
});

// ---------- factorRateAmount・divideHalfUp（料率の額と四捨五入） ----------

function factorInput(r) {
  return {
    amount: amount(r) % 1e13, minusYen: r.pick([0, r.int(0, 999), r.int(-1e9, 1e9)]),
    grossFactorBps: r.pick([10000, r.int(0, 10000)]), rateBps: r.int(0, 10000), afterFactorBps: r.pick([10000, r.int(0, 10000)]),
  };
}
const factorExact = (x) => (BigInt(x.amount) * BigInt(x.grossFactorBps) - BigInt(x.minusYen) * 10000n) * BigInt(x.rateBps) * BigInt(x.afterFactorBps);

property('factorRateAmount', 'sign', 401, (r) => {
  const x = factorInput(r);
  const plus = attempt(() => factorRateAmount(x)), minus = attempt(() => factorRateAmount({...x, amount: -x.amount, minusYen: -x.minusYen}));
  if (plus.range && minus.range) return null;
  return 'value' in plus && 'value' in minus && opposite(plus.value, minus.value) ? null : {x, plus, minus};
});

property('factorRateAmount', 'noNegativeZero', 402, (r) => {
  const x = factorInput(r);
  const out = attempt(() => factorRateAmount(x));
  if (out.range) return null;
  return 'value' in out && !Object.is(out.value, -0) ? null : {x, out};
});

property('factorRateAmount', 'range', 403, (r) => {
  // truncate（0に向かって切り捨て）なので、|結果×10^12| は丸める前の値の絶対値以下で、差は 10^12 未満
  const x = factorInput(r);
  const out = attempt(() => factorRateAmount(x));
  if (out.range) return null;
  if (!('value' in out)) return {x, out};
  const scale = 1000000000000n, exact = factorExact(x), got = BigInt(out.value) * scale;
  return abs(got) <= abs(exact) && abs(exact) - abs(got) < scale && (got === 0n || (got < 0n) === (exact < 0n)) ? null : {x, out};
});

test('factorRateAmount は結果が安全な整数を超えたら止める', () => {
  assert.throws(() => factorRateAmount({amount: MAX, rateBps: 10000, grossFactorBps: 10000, minusYen: -MAX}), /計算した額が安全な整数を超えました/);
});

property('divideHalfUp', 'sign', 404, (r) => {
  const n = amount(r), d = r.int(1, 1e6);
  return opposite(divideHalfUp(n, d), divideHalfUp(-n, d)) ? null : {n, d};
});

property('divideHalfUp', 'noNegativeZero', 405, (r) => {
  const n = amount(r), d = r.int(1, 1e6);
  return Object.is(divideHalfUp(n, d), -0) ? {n, d} : null;
});

property('divideHalfUp', 'within1', 406, (r) => {
  const n = amount(r), d = r.int(1, 1e6);
  const q = divideHalfUp(n, d);
  return 2n * abs(BigInt(q) * BigInt(d) - BigInt(n)) <= BigInt(d) ? null : {n, d, q};
});

// ---------- buildWorkIncome（作品の月別収支。売上明細を作品へ配る） ----------

const PRODUCT_SHARES = {
  10: [{work_id: 1, allocation_bps: 5000}, {work_id: 2, allocation_bps: 3000}, {work_id: 3, allocation_bps: 2000}],
  20: [{work_id: 2, allocation_bps: 3333}, {work_id: 4, allocation_bps: 6667}],
};

property('buildWorkIncome', 'sum', 501, (r) => {
  const works = [1, 2, 3, 4].map((id) => ({id, project_id: 1}));
  const mappings = Object.entries(PRODUCT_SHARES).flatMap(([productId, list]) => list.map((m) => ({...m, product_id: Number(productId)})));
  const sales = Array.from({length: r.int(1, 8)}, (_, i) => ({
    id: i + 1, work_id: r.int(1, 4), product_id: r.pick([null, 10, 20]), accounting_month: `2026-0${r.int(1, 9)}`,
    amount_ex_tax: r.int(-1e7, 1e7), tax_amount: r.int(-1e6, 1e6),
  }));
  const out = buildWorkIncome({projectIds: [1], works, sales, mappings, expenses: []});
  const ex = total(sales.map((s) => s.amount_ex_tax)), tax = total(sales.map((s) => s.tax_amount));
  if (!(out.sales.exTax === ex && out.sales.tax === tax && out.sales.incTax === ex + tax && total(out.monthly.map((m) => m.revenue)) === ex)) return {sales, got: out.sales};
  // 作品ごとの税抜: 商品のある明細は商品の配賦で、無い明細は明細の作品へ全額（共通の最大剰余法の結果と同じ作品へ行く）
  for (const workId of [1, 2, 3, 4]) {
    const expected = total(sales.map((s) => (s.product_id ? splitByAllocation(s.amount_ex_tax, PRODUCT_SHARES[s.product_id]).get(workId) ?? 0 : s.work_id === workId ? s.amount_ex_tax : 0)));
    const got = buildWorkIncome({projectIds: [1], works, sales, mappings, expenses: [], workFilter: workId}).sales.exTax;
    if (got !== expected) return {workId, expected, got, sales};
  }
  return null;
});

// ---------- allocateRemaining（商談の残りの額。売上を早い月から商談へ充てる） ----------

property('allocateRemaining', 'range', 601, (r) => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04'];
  const opportunities = Array.from({length: r.int(1, 5)}, (_, i) => ({
    id: i + 1, workId: r.int(1, 2), partnerId: 1, stage: r.pick(['open', 'won', 'lost']),
    expectedYen: r.pick([null, r.int(0, 1e6)]), closeDate: r.pick([null, `${r.pick(months)}-15`]),
  }));
  const sales = Array.from({length: r.int(0, 8)}, () => ({workId: r.int(1, 2), partnerId: 1, month: r.pick(months), amountYen: r.int(-5e5, 1e6)}));
  const remaining = allocateRemaining(opportunities, sales);
  // 充てる相手になる商談だけが結果にあり、残りは0以上・見込額以下の整数
  for (const o of opportunities) {
    const eligible = o.stage !== 'lost' && o.expectedYen !== null && o.closeDate !== null;
    if (remaining.has(o.id) !== eligible) return {o, has: remaining.has(o.id)};
    if (!eligible) continue;
    const left = remaining.get(o.id);
    if (!Number.isSafeInteger(left) || left < 0 || left > o.expectedYen) return {o, left};
  }
  // 充てた額の和は、正の月の売上の和を超えない
  for (const workId of [1, 2]) {
    const used = opportunities.filter((o) => o.workId === workId && remaining.has(o.id)).reduce((n, o) => n + o.expectedYen - remaining.get(o.id), 0);
    const byMonth = new Map();
    for (const s of sales.filter((x) => x.workId === workId)) byMonth.set(s.month, (byMonth.get(s.month) || 0) + s.amountYen);
    const positiveSales = [...byMonth.values()].reduce((n, v) => n + Math.max(0, v), 0);
    if (used > positiveSales) return {workId, used, positiveSales, opportunities, sales};
  }
  return null;
});

// ---------- allocateRemainderYen（案件の残金を取り分の行き先へ分ける。FR-EXP-REMAIN-023・024・029） ----------

// 残金は0以上（超過には割合を当てない）。0・1・端数の出やすい小さい額・大きい額・安全な整数のすぐ内側を混ぜる
const remainderAmount = (r) => r.pick([() => 0, () => 1, () => r.int(0, 999), () => r.int(0, 1e9), () => r.int(0, 1e13), () => MAX - r.int(0, 1000)])();
// 行き先の行。割合だけで和が 10000 の行（最大剰余法）か、割合と額の混ざった行（truncate と残り）
function destinationRows(r) {
  const n = r.int(1, 6);
  if (r.next() < 0.6) {
    const s = shares(r).filter((x) => x.allocation_bps > 0);
    return s.map((x, i) => ({seq: (i + 1) * 3, shareBps: x.allocation_bps}));
  }
  return Array.from({length: n}, (_, i) => (r.next() < 0.5 ? {seq: (i + 1) * 3, shareBps: r.int(1, 10000)} : {seq: (i + 1) * 3, amountYen: r.int(1, 1e9)}));
}
const allShares = (rows) => rows.every((x) => x.shareBps !== undefined) && rows.reduce((t, x) => t + x.shareBps, 0) === 10000;

property('allocateRemainderYen', 'sum', 1001, (r) => {
  const v = remainderAmount(r), rows = destinationRows(r);
  const out = attempt(() => allocateRemainderYen(v, rows));
  if (out.range) return null;
  if (!out.value) return {v, rows, out};
  const parts = out.value.amounts.map((x) => x.yen);
  // 割合だけで和が 10000 なら内訳の和＝残金で残りは0。ほかは、内訳の和＋残り＝残金（差をどの行にも寄せない）
  if (allShares(rows)) return bigTotal(parts) === BigInt(v) && out.value.leftYen === 0 ? null : {v, rows, parts};
  return bigTotal(parts) + BigInt(out.value.leftYen) === BigInt(v) ? null : {v, rows, parts, left: out.value.leftYen};
});

property('allocateRemainderYen', 'noNegativeZero', 1002, (r) => {
  const v = remainderAmount(r), rows = destinationRows(r);
  const out = attempt(() => allocateRemainderYen(v, rows));
  if (out.range) return null;
  return out.value && !negativeZero([...out.value.amounts.map((x) => x.yen), out.value.leftYen, out.value.allocatedYen]) ? null : {v, rows, out};
});

property('allocateRemainderYen', 'within1', 1003, (r) => {
  // 割合の行は比例の額との差が1円未満。割合だけで和が 10000 なら最大剰余法で上下に1円未満、ほかは truncate で下に1円未満
  const v = remainderAmount(r), rows = destinationRows(r);
  const out = attempt(() => allocateRemainderYen(v, rows));
  if (out.range) return null;
  if (!out.value) return {v, rows, out};
  const yen = new Map(out.value.amounts.map((x) => [x.seq, x.yen]));
  const ok = rows.every((x) => {
    if (x.shareBps === undefined) return yen.get(x.seq) === x.amountYen;
    const diff = BigInt(v) * BigInt(x.shareBps) - BigInt(yen.get(x.seq)) * 10000n;
    return allShares(rows) ? abs(diff) < 10000n : diff >= 0n && diff < 10000n;
  });
  return ok ? null : {v, rows, amounts: out.value.amounts};
});

property('allocateRemainderYen', 'deterministic', 1004, (r) => {
  // 渡す並びを変えても連番ごとの額は同じ（余りが同じ行は連番の小さい順に1円。要件の要確認6 の仮置き）
  const v = remainderAmount(r), rows = destinationRows(r);
  const a = attempt(() => allocateRemainderYen(v, rows)), b = attempt(() => allocateRemainderYen(v, [...rows].reverse()));
  if (a.range && b.range) return null;
  return a.value && b.value && JSON.stringify(a.value) === JSON.stringify(b.value) ? null : {v, rows, a, b};
});

test('FR-EXP-REMAIN-023 FR-EXP-REMAIN-029 allocateRemainderYen は余りが同じ行に連番の小さい順で1円を足し、負の残金・小数・重なる連番・割合と額の両方・安全な整数を超える和を誤りにする', () => {
  assert.deepEqual(allocateRemainderYen(1000001, [{seq: 2, shareBps: 5000}, {seq: 1, shareBps: 5000}]).amounts, [{seq: 1, yen: 500001}, {seq: 2, yen: 500000}]);
  assert.deepEqual(allocateRemainderYen(1000001, [{seq: 1, shareBps: 6000}, {seq: 2, shareBps: 4000}]).amounts, [{seq: 1, yen: 600001}, {seq: 2, yen: 400000}]);
  // 割合の和が 10000 でなければ最大剰余法を使わず、残りを返す
  assert.deepEqual(allocateRemainderYen(1000001, [{seq: 1, shareBps: 5000}, {seq: 2, shareBps: 3000}]),
    {method: 'truncate', amounts: [{seq: 1, yen: 500000}, {seq: 2, yen: 300000}], allocatedYen: 800000, leftYen: 200001});
  assert.throws(() => allocateRemainderYen(-1, [{seq: 1, shareBps: 10000}]), /0以上の整数の円/);
  assert.throws(() => allocateRemainderYen(1.5, [{seq: 1, shareBps: 10000}]), /0以上の整数の円/);
  assert.throws(() => allocateRemainderYen(MAX + 1, [{seq: 1, shareBps: 10000}]), /0以上の整数の円/);
  assert.throws(() => allocateRemainderYen(10, [{seq: 1, shareBps: 5000}, {seq: 1, shareBps: 5000}]), /連番/);
  assert.throws(() => allocateRemainderYen(10, [{seq: 1, shareBps: 5000, amountYen: 5}]), /どちらか一方/);
  assert.throws(() => allocateRemainderYen(10, [{seq: 1, shareBps: 0}]), /1〜10000/);
  assert.throws(() => allocateRemainderYen(10, [{seq: 1, amountYen: 0.5}]), /1円以上の整数/);
  assert.throws(() => allocateRemainderYen(0, [{seq: 1, amountYen: MAX}, {seq: 2, amountYen: 1}]), /安全な整数を超えました/);
  assert.deepEqual(allocateRemainderYen(MAX, [{seq: 1, shareBps: 10000}]).amounts, [{seq: 1, yen: MAX}]);
  assert.deepEqual(allocateRemainderYen(0, [{seq: 1, amountYen: MAX}]).leftYen, -MAX);
});

// ---------- splitOverYen（超過の額を負担の割合で分ける。FR-EXP-REMAIN-027・029） ----------

property('splitOverYen', 'sum', 1101, (r) => {
  const v = Math.max(1, remainderAmount(r)), s = shares(r).map((x) => ({seq: x.work_id, bps: x.allocation_bps}));
  const out = attempt(() => splitOverYen(v, s));
  if (out.range) return null;
  return out.value && bigTotal(out.value.map((x) => x.yen)) === BigInt(v) ? null : {v, s, out};
});

property('splitOverYen', 'deterministic', 1102, (r) => {
  const v = Math.max(1, remainderAmount(r)), s = shares(r).map((x) => ({seq: x.work_id, bps: x.allocation_bps}));
  return JSON.stringify(splitOverYen(v, s)) === JSON.stringify(splitOverYen(v, [...s].reverse())) ? null : {v, s};
});

test('FR-EXP-REMAIN-027 splitOverYen は超過の額が1円未満・安全な整数の外・割合の和が 10000 でない負担を誤りにする', () => {
  assert.throws(() => splitOverYen(0, [{seq: 1, bps: 10000}]), /1円以上の整数の円/);
  assert.throws(() => splitOverYen(MAX + 1, [{seq: 1, bps: 10000}]), /1円以上の整数の円/);
  assert.throws(() => splitOverYen(10, [{seq: 1, bps: 9999}]), /金額または作品配賦を確認してください/);
  assert.deepEqual(splitOverYen(900000, [{seq: 2, bps: 3000}, {seq: 1, bps: 7000}]), [{seq: 1, yen: 630000}, {seq: 2, yen: 270000}]);
});
