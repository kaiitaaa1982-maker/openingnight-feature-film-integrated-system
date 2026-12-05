// 源泉を差し引いた支払と、その取り消しが同じ日にあるとき、精算の計算が額を合わせることを確かめる。
// 支払の id は乱数（newId）なので、取り消しの id が元の支払より小さいことがある。どちらの並びでも結果が同じであること。
// データはすべて架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {settlementProjection} from '../src/expense-accounting/settlement-model.mjs';

const roles={payable:1,withholding:2,input_tax:3,prepaid:5,refund_receivable:6,wip:7,card_payable:8};
const CASH=4,EXPENSE_CLASS=100,DAY='2026-10-15';

function data({paymentId,reversalId}){
  const expense={id:10,invoice_id:1,recorded_on:'2026-10-01',incurred_on:'2026-10-01',accounting_month:'2026-10',accounting_active:1,account_class_version_id:EXPENSE_CLASS,recognition_timing:null,tax_category_version_id:1,actual_inc_tax:110000,actual_ex_tax:100000,tax_amount:10000,original_expense_id:null,voided_on:null,work_id:1};
  const payment={id:paymentId,expense_id:10,paid_on:DAY,amount_yen:99790,withheld_yen:10210,method:'transfer',cash_account_class_version_id:CASH,reverses_id:null};
  const reversal={id:reversalId,expense_id:10,paid_on:DAY,amount_yen:-99790,withheld_yen:-10210,method:'transfer',cash_account_class_version_id:CASH,reverses_id:paymentId};
  return {expenses:[expense],payments:[payment,reversal],records:{},allocations:[],roles,releaseMonths:new Map()};
}

// 支払と取り消しが打ち消し合ったあとの姿: 未払は経費の全額、源泉の預りも現預金の動きも 0。
const expected={payable:110000,prepaid:0,refund_receivable:0,card_payable:0,withholding:0,cash_change:0,offset:0};

for(const [label,ids] of [['取り消しの id が支払より大きい',{paymentId:500,reversalId:900}],['取り消しの id が支払より小さい',{paymentId:900,reversalId:500}]]){
  test(`同じ日の源泉つき支払と取り消し（${label}）で額が合い、検査を通る`,()=>{
    const result=settlementProjection(data(ids),DAY,{validate:true});
    assert.deepEqual(result.totals,expected);
    assert.deepEqual(result.withholdingMonths,[{payment_month:'2026-10',amount_yen:0}]);
    // 支払が先、取り消しが後に仕訳される
    assert.deepEqual(result.journal.map(j=>[j.kind,j.payment_id]),[['accrual',null],['payment',ids.paymentId],['payment_reversal',ids.reversalId]]);
  });
}

test('同じ日の支払と取り消しは、id の大小にかかわらず同じ仕訳になる',()=>{
  const strip=r=>r.journal.map(j=>({kind:j.kind,lines:j.lines.map(l=>[l.role,l.side,l.amount_yen])}));
  const a=settlementProjection(data({paymentId:500,reversalId:900}),DAY,{validate:true});
  const b=settlementProjection(data({paymentId:900,reversalId:500}),DAY,{validate:true});
  assert.deepEqual(strip(a),strip(b));
});
