import test from 'node:test';
import assert from 'node:assert/strict';
import {apply,empty,report,businessAnalysis,recurringOccurrences,materializeRecurring} from '../public/core.mjs';

test('custos mensais preservam o dia e não duplicam parcelas já lançadas',()=>{
  const state=apply(empty(),{id:'aluguel',type:'recurring',date:'2026-01-15',
    data:{name:'Aluguel',category:'Loja',value:30000,firstDue:'2026-01-31'}});
  assert.deepEqual(recurringOccurrences(state,'2026-01-01','2026-03-31').map(row=>row.due),
    ['2026-01-31','2026-02-28','2026-03-31']);
  assert.equal(businessAnalysis(state,'2026-01-01','2026-03-31').result,0);
  const withJanuary=materializeRecurring(state,'2026-01-31');
  assert.equal(withJanuary.ledger.length,1);
  assert.deepEqual(businessAnalysis(withJanuary,'2026-01-01','2026-01-31').payable.map(row=>row.due),['2026-01-31']);
  assert.equal(businessAnalysis(withJanuary,'2026-01-01','2026-01-31').cashNet,0);
  assert.equal(materializeRecurring(withJanuary,'2026-01-31'),withJanuary);
  const paidEarly=apply(withJanuary,{id:'fevereiro',type:'expense',date:'2026-01-31',
    data:{name:'Aluguel',category:'Loja',recurring:'aluguel',value:28000,method:'Pix',paid:true,due:'2026-02-28'}});
  assert.deepEqual(recurringOccurrences(paidEarly,'2026-02-01','2026-03-31').map(row=>row.due),['2026-03-31']);
  const edited=apply(paidEarly,{id:'edicao',type:'recurring',date:'2026-03-01',
    data:{key:'aluguel',name:'Aluguel',category:'Loja',value:32000,firstDue:'2026-03-15'}});
  assert.deepEqual(materializeRecurring(edited,'2026-03-15').ledger.map(row=>row.value),[30000,28000,32000]);
});

test('excluir despesa paga remove o pagamento e não recria a parcela recorrente',()=>{
  const date='2026-01-31';
  const run=(state,type,id,data)=>apply(state,{date,type,id,data});
  let state=run(empty(),'recurring','aluguel',{name:'Aluguel',category:'Loja',value:30000,firstDue:date});
  state=materializeRecurring(state,date);
  const key=state.ledger[0].id;
  assert.throws(()=>run(state,'deletePaidExpense','exclusao',{key}),/Despesa paga indisponível/);
  state=run(state,'pay','pagamento',{target:key,method:'Pix'});
  state=run(state,'expense','avulsa',{name:'Internet',category:'Loja',value:5000,paid:true,method:'Dinheiro'});
  state=run(state,'deletePaidExpense','exclusao',{key});
  assert.deepEqual(state.ledger.map(row=>row.id),['avulsa']);
  assert.deepEqual(materializeRecurring(state,'2026-02-28').ledger.map(row=>row.date),[date,'2026-02-28']);
  state=run(state,'deletePaidExpense','exclusao avulsa',{key:'avulsa'});
  const result=businessAnalysis(state,date,date);
  assert.equal(result.result,0);
  assert.equal(result.cashOut,0);
});

test('análise concilia DRE, estoque, repasse, caixa e compromissos por data',()=>{
  let state=empty(),sequence=0;
  const run=(type,data,date='2026-11-10')=>{
    const id=String(++sequence);
    state=apply(state,{id,type,data,date});
    return id;
  };
  const product=run('newEntry',{name:'Água',cost:400,price:1000,markup:15000,qty:10,paid:true,method:'Pix'});
  run('open',{value:0});
  run('rate',{method:'Crédito',bps:500,fixed:0});
  const card=run('sale',{method:'Crédito',items:[{key:product,qty:2}]});
  run('settle',{sale:card,value:1850},'2026-11-11');
  const credit=run('sale',{method:'Fiado',client:'Cliente',items:[{key:product,qty:1}]});
  run('creditPayment',{sale:credit,value:200,method:'Pix'},'2026-11-11');
  run('scheduleCash',{direction:'in',target:credit,due:'2026-11-20'});
  const fixed=run('recurring',{name:'Aluguel',category:'Loja',value:600});
  const bill=run('expense',{name:'Aluguel',category:'Loja',value:600,method:'Pix',recurring:fixed});
  run('scheduleCash',{direction:'out',target:bill,due:'2026-11-30'});
  const variable=run('expense',{name:'Entrega',category:'Entrega',value:100,method:'Pix'});
  run('pay',{target:variable,method:'Pix'},'2026-11-11');
  const pix=run('sale',{method:'Pix',items:[{key:product,qty:1}]});
  run('cancel',{sale:pix,reason:'Devolução'},'2026-11-11');
  const a=businessAnalysis(state,'2026-11-10','2026-11-11');
  assert.equal(a.sold,3000);
  assert.equal(a.contribution,1700);
  assert.equal(a.payoutVariance,-50);
  assert.equal(a.fixed,600);
  assert.equal(a.variable,100);
  assert.equal(a.result,950);
  assert.equal(a.cashIn,3050);
  assert.equal(a.cashOut,5100);
  assert.equal(a.cashNet,-2050);
  assert.equal(a.payableTotal,600);
  assert.equal(a.payable[0].due,'2026-11-30');
  assert.equal(a.receivable,800);
  assert.equal(a.receivables[0].due,'2026-11-20');
  assert.equal(a.products[0].contribution,1700);
  assert.equal(a.products[0].stock,7);
});

test('exclusão preserva estoque, histórico e estorno',()=>{
  const date='2026-11-17';
  let state=empty(), sequence=0;
  const run=(type,data)=>{const id=String(++sequence);state=apply(state,{id,type,data,date});return id;};
  const key=run('newEntry',{name:'Água',barcode:'789',cost:100,price:200,markup:10000,qty:3});
  run('open',{value:0});
  const sale=run('sale',{method:'Pix',items:[{key,qty:1}]});
  run('archiveProduct',{key});
  assert.equal(state.products[key].stock,2);
  assert.throws(()=>run('sale',{method:'Pix',items:[{key,qty:1}]}),/indisponível/);
  run('cancel',{sale,reason:'Teste'});
  assert.equal(state.products[key].stock,3);
  assert.ok(state.products[key].archivedAt);
  assert.ok(state.sales[sale].cancelled);
  run('restoreProduct',{key});
  assert.equal(state.products[key].archivedAt,undefined);
  assert.equal(state.products[key].stock,3);
});

test('PDV cadastra e dá entrada juntos, e registra o preço confirmado na saída',()=>{
  const date='2026-11-17';
  const entry={type:'newEntry',id:'p1',date,data:{name:'Fatia',cost:500,price:700,markup:4000,qty:4}};
  assert.throws(()=>apply(empty(),{...entry,data:{...entry.data,qty:0}}),/inválida/);
  let state=apply(empty(),entry);
  state=apply(state,{type:'open',id:'c1',date,data:{value:0}});
  state=apply(state,{type:'sale',id:'s1',date,data:{method:'Pix',items:[{key:'p1',qty:2,price:750}]}});
  state=apply(state,{type:'out',id:'o1',date,data:{key:'p1',qty:1,reason:'Consumo próprio'}});
  assert.equal(state.sales.s1.value,1500);
  assert.equal(state.products.p1.price,700);
  assert.equal(state.products.p1.stock,1);
  assert.equal(state.ledger.at(-1).reason,'Consumo próprio');
});

test('produto sem barras, custo médio, repasse, fiado, perda e despesas',()=>{
  let s=empty(), serial=0;
  const add=(type,data,date='2026-11-01',id=String(++serial))=>{s=apply(s,{type,data,date,id});return id;};
  const key=add('product',{name:'Caneca',cost:5000,price:7500,markup:5000});
  add('open',{value:10000});
  add('in',{key,qty:5,cost:4000,paid:true,method:'Pix'});
  add('in',{key,qty:5,cost:6000});
  assert.equal(s.products[key].cost,5000);
  add('rate',{method:'Crédito',bps:300,fixed:25});
  const card=add('sale',{method:'Crédito',items:[{key,qty:2}]});
  const credit=add('sale',{method:'Fiado',client:'Ana',items:[{key,qty:1}]});
  add('sale',{method:'Dinheiro',items:[{key,qty:1}]});
  add('sale',{method:'Pix',items:[{key,qty:1}]});
  add('rate',{method:'Crédito',bps:1000,fixed:0});
  add('out',{key,qty:1,reason:'Quebra'});
  assert.throws(()=>add('out',{key,qty:5,reason:'Erro'}),/Estoque insuficiente/);
  assert.equal(s.products[key].stock,4);
  const recurring=add('recurring',{name:'Aluguel',category:'Estrutura',value:30000});
  add('expense',{recurring,name:'Aluguel',category:'Estrutura',value:30000,method:'Pix',paid:true});
  assert.throws(()=>add('expense',{recurring,name:'Aluguel',category:'Estrutura',value:30000,method:'Pix'}),/já lançada/);
  add('close',{value:17510});
  assert.equal(s.closings[0].difference,10);
  add('settle',{sale:card,value:14525},'2026-11-02');
  add('creditPayment',{sale:credit,value:2000,method:'Pix'},'2026-11-02');
  assert.throws(()=>add('creditPayment',{sale:credit,value:6000,method:'Pix'}),/excede/);
  const first=report(s,'2026-11-01','2026-11-01');
  assert.equal(first.sold,37500);
  assert.equal(first.cost,25000);
  assert.equal(first.fee,475);
  assert.equal(first.paid,50000);
  assert.equal(first.result,-22975);
  const second=report(s,'2026-11-02','2026-11-02');
  assert.equal(second.received,16525);
  assert.equal(second.pending,5500);
  add('cancel',{sale:credit,reason:'Devolução',refundMethod:'Pix'},'2026-11-03');
  assert.equal(s.products[key].stock,5);
  assert.equal(report(s,'2026-01-01','2026-12-31').pending,0);
  const pending=s.ledger.find(r=>r.kind==='Compra' && !r.paid);
  add('pay',{target:pending.id,method:'Pix'},'2026-11-04');
  assert.throws(()=>add('pay',{target:pending.id,method:'Pix'},'2026-11-04'),/indisponível/);
  const payment=report(s,'2026-11-04','2026-11-04');
  assert.equal(payment.paid,30000);
  assert.equal(payment.result,0);
});
