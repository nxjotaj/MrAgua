export const methods = ['Dinheiro','Pix','Crédito','Débito','Fiado'];
export const day = (date = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(date);
export const empty = () => ({products:{}, sales:{}, ledger:[], rates:{}, recurring:{}, till:null, closings:[]});
const validDate = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;

export function recurringOccurrences(state,start,end){
  const launched=new Set(state.ledger.filter(row=>row.recurring).map(row=>row.recurring+':'+row.month));
  const occurrences=[];
  for(const [key,rule] of Object.entries(state.recurring)){
    if(!rule.firstDue || rule.firstDue>end) continue;
    const firstMonth=(start>rule.firstDue?start:rule.firstDue).slice(0,7);
    for(const month=new Date(firstMonth+'-01');month.toISOString().slice(0,7)<=end.slice(0,7);month.setUTCMonth(month.getUTCMonth()+1)){
      const period=month.toISOString().slice(0,7);
      const lastDay=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate();
      const due=period+'-'+String(Math.min(Number(rule.firstDue.slice(-2)),lastDay)).padStart(2,'0');
      const id=key+':'+period;
      if(due>=start && due<=end && !launched.has(id) && !state.deletedRecurringExpenses?.[id]){
        occurrences.push({id,date:due,due,kind:'Despesa',name:rule.name,category:rule.category,value:rule.value,
          paid:false,drawer:false,recurring:key,month:period});
      }
    }
  }
  return occurrences.sort((a,b)=>a.due.localeCompare(b.due));
}

export function materializeRecurring(state,through){
  const due=recurringOccurrences(state,'1900-01-01',through);
  return due.length?{...state,ledger:[...state.ledger,...due]}:state;
}

export function apply(previous, op) {
  const s = structuredClone(previous);
  const {type, id, date, data:d} = op;
  const require = (condition, message) => {if (!condition) throw new Error(message);};
  const amount = (n, min=0) => {require(Number.isSafeInteger(n) && n>=min && n<=1e10,'Valor ou quantidade inválida.'); return n;};
  const label = (x) => {require(typeof x==='string' && x.trim() && x.length<=500,'Preencha os campos obrigatórios.'); return x.trim();};
  const method = (x, allowed=methods) => {require(allowed.includes(x),'Forma de pagamento inválida.'); return x;};
  const product = (key,includeArchived=false) => {
    const p=Object.hasOwn(s.products,key) && s.products[key];
    require(p && (includeArchived || !p.archivedAt),'Produto indisponível no catálogo.');
    return p;
  };
  const availableBarcode=(key,barcode)=>!barcode || !Object.entries(s.products).some(([id,p])=>id!==key && !p.archivedAt && p.barcode===barcode);
  const sale = (key) => {const v=Object.hasOwn(s.sales,key) && s.sales[key]; require(v && !v.cancelled,'Venda indisponível.'); return v;};
  const row = (kind, fields) => s.ledger.push({id,date,kind,...fields});
  const cash = value => {if(s.till)s.till.expected += value;};
  const removeRows = predicate => {
    if(s.till){
      const before=s.till.from;
      s.till.from-=s.ledger.slice(0,before).filter(predicate).length;
      for(const entry of s.ledger.slice(before).filter(predicate)){
        if(entry.drawer)cash(entry.value);
        else if(entry.method==='Dinheiro' && ['Venda','Recebimento fiado','Reembolso'].includes(entry.kind))cash(-entry.value);
      }
    }
    s.ledger=s.ledger.filter(entry=>!predicate(entry));
  };
  const addStock = (p,q,c) => {p.cost = Math.round((p.stock*p.cost+q*c)/(p.stock+q)); p.stock += q;};
  const card = ['Crédito','Débito'];
  require(/^\d{4}-\d{2}-\d{2}$/.test(date),'Data inválida.');
  switch(type) {
    case 'importProducts': {
      require(Array.isArray(d.rows) && d.rows.length>0 && d.rows.length<=500,'Importe de 1 a 500 produtos por vez.');
      let imported=s;
      const codes=new Set(Object.values(s.products).map(p=>p.code.toLowerCase()));
      for(const [index,item] of d.rows.entries()){
        try{
          const code=label(item.code);
          require(!codes.has(code.toLowerCase()),'Código interno já cadastrado.');
          codes.add(code.toLowerCase());
          const key=id+'-'+index;
          imported=apply(imported,{id:key,type:'product',date,data:{...item,key:undefined,code}});
          imported.products[key].stock=amount(item.stock);
        }catch(error){throw new Error('Linha '+(index+2)+': '+error.message);}
      }
      return imported;
    }
    case 'initialStock': {
      const p=product(d.key);
      require(p.stock===d.expected,'O saldo mudou. Atualize o estoque antes de corrigir.');
      const stock=amount(d.qty);
      row('Saldo inicial',{key:d.key,name:p.name,qty:stock-p.stock,value:0});
      p.stock=stock;
      break;
    }
    case 'newEntry': {
      const registered=apply(previous,{...op,type:'product',data:{...d,key:undefined}});
      return apply(registered,{...op,type:'in',data:{...d,key:id}});
    }
    case 'product': {
      const key=d.key || id;
      const p=d.key ? product(key) : {stock:0};
      const barcode=String(d.barcode || '').trim();
      require(availableBarcode(key,barcode),'Código de barras já cadastrado.');
      require(!d.expiry || (typeof d.expiry==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(d.expiry)),'Validade inválida.');
      s.products[key]={...p,name:label(d.name),code:d.code || key.slice(0,8),barcode,description:d.description || '',image:d.image ?? p.image ?? '',cost:p.stock ? p.cost : amount(d.cost),price:amount(d.price,1),markup:amount(d.markup)};
      s.products[key].expiry=d.expiry??p.expiry??'';
      s.products[key].category=d.category?.trim()?label(d.category):d.category===''?'':p.category??'';
      break;
    }
    case 'archiveProduct':
      product(d.key).archivedAt=date;
      break;
    case 'restoreProduct': {
      const p=product(d.key,true);
      require(p.archivedAt,'O produto já está ativo.');
      require(availableBarcode(d.key,p.barcode),'Outro produto ativo já usa este código de barras.');
      delete p.archivedAt;
      break;
    }
    case 'in': {
      const p=product(d.key), q=amount(d.qty,1), cost=amount(d.cost);
      if(d.drawer) cash(-q*cost);
      addStock(p,q,cost);
      p.lastCost=cost;
      row('Compra',{key:d.key,name:p.name,qty:q,unitCost:cost,value:q*cost,paid:d.paid || d.drawer,drawer:Boolean(d.drawer),method:d.drawer?'Dinheiro':d.method});
      break;
    }
    case 'out': {
      const p=product(d.key), q=amount(d.qty,1);
      require(p.stock>=q,'Estoque insuficiente.');
      p.stock-=q;
      row('Saída',{key:d.key,name:p.name,qty:q,value:q*p.cost,reason:label(d.reason)});
      break;
    }
    case 'stockAdjust':
    case 'inventory': {
      const inventory=type==='inventory';
      const month=day(new Date()).slice(0,7);
      const entries=inventory?d.entries:[d];
      require(Array.isArray(entries) && entries.length>0,'Informe os produtos contados.');
      const active=Object.entries(s.products).filter(([,item])=>!item.archivedAt);
      const keys=new Set(entries.map(entry=>entry.key));
      if(inventory){
        require(date.slice(0,7)===month,'O inventário deve pertencer ao mês atual.');
        require(!s.inventories?.[month],'Já existe um inventário fechado para este mês.');
        require(keys.size===entries.length && keys.size===active.length && active.every(([key])=>keys.has(key)),
          'O catálogo mudou. Atualize a tela e revise a contagem.');
      }
      const counted=entries.map(entry=>{
        const item=product(entry.key), qty=amount(entry.qty), previous=item.stock;
        require(entry.expected===previous,'O estoque de '+item.name+' mudou. Atualize e revise a contagem.');
        const difference=qty-previous;
        item.stock=qty;
        if(difference)row(difference<0?'Saída':'Ajuste de entrada',{
          key:entry.key,name:item.name,qty:Math.abs(difference),value:Math.abs(difference)*item.cost,
          reason:inventory?'Inventário '+month:label(d.reason)
        });
        return {key:entry.key,name:item.name,previous,qty,difference};
      });
      if(inventory)(s.inventories??={})[month]={date,entries:counted};
      break;
    }
    case 'open':
      require(!s.till,'Já existe um caixa aberto.');
      s.till={id,date,initial:amount(d.value),expected:d.value,from:s.ledger.length};
      break;
    case 'close': {
      require(s.till,'Caixa fechado.');
      const totals=Object.fromEntries(methods.map(m=>[m,0]));
      for(const r of s.ledger.slice(s.till.from)) {
        if(['Venda','Estorno','Recebimento fiado'].includes(r.kind)) totals[r.method]+=r.value;
      }
      s.closings.push({...s.till,closed:date,counted:amount(d.value),difference:d.value-s.till.expected,totals});
      s.till=null;
      break;
    }
    case 'rate':
      require(card.includes(d.method),'Selecione crédito ou débito.');
      s.rates[d.method]={bps:amount(d.bps),fixed:amount(d.fixed)};
      require(d.bps<=10000,'A taxa percentual deve ser de até 100%.');
      break;
    case 'sale': {
      method(d.method);
      require(Array.isArray(d.items) && d.items.length>0,'Adicione produtos à venda.');
      const items=d.items.map(({key,qty,price})=>{
        const p=product(key), q=amount(qty,1);
        require(p.stock>=q,'Estoque insuficiente para '+p.name+'.');
        p.stock-=q;
        return {key,qty:q,name:p.name,price:price===undefined?p.price:amount(price,1),cost:p.cost};
      });
      const value=items.reduce((v,i)=>v+i.qty*i.price,0);
      const cost=items.reduce((v,i)=>v+i.qty*i.cost,0);
      const rate=s.rates[d.method];
      const fee=amount(rate ? Math.round(value*rate.bps/10000)+rate.fixed : 0);
      require(fee<=value,'Taxa superior ao valor da venda.');
      if(d.method==='Dinheiro') cash(value);
      const client=d.method==='Fiado'?label(d.client):'';
      const fields={items,value,cost,fee,method:d.method,client};
      s.sales[id]={...fields,date,received:0,settled:false,cancelled:false};
      row('Venda',{...fields,sale:id});
      break;
    }
    case 'creditPayment': {
      const v=sale(d.sale), value=amount(d.value,1);
      method(d.method,['Dinheiro','Pix']);
      require(v.method==='Fiado' && v.received+value<=v.value,'O valor excede a dívida em aberto.');
      if(d.method==='Dinheiro') cash(value);
      v.received+=value;
      row('Recebimento fiado',{sale:d.sale,name:v.client,method:d.method,value});
      break;
    }
    case 'settle': {
      const v=sale(d.sale);
      require(card.includes(v.method) && !v.settled,'Repasse indisponível.');
      v.settled=true;
      v.settledValue=amount(d.value);
      row('Repasse',{sale:d.sale,method:v.method,value:v.settledValue,expected:v.value-v.fee});
      break;
    }
    case 'cancel': {
      const v=sale(d.sale);
      const reason=label(d.reason);
      const refund=v.method==='Fiado' ? v.received : v.method==='Pix'||v.method==='Dinheiro' ? v.value : v.settledValue||0;
      if(v.method==='Dinheiro') cash(-refund);
      for(const item of v.items) addStock(product(item.key,true),item.qty,item.cost);
      v.cancelled=true;
      row('Estorno',{sale:d.sale,method:v.method,value:-v.value,cost:-v.cost,fee:-v.fee,items:v.items,reason});
      if(refund) {
        const method=v.method==='Fiado'?methods.slice(0,2).find(m=>m===d.refundMethod):v.method;
        require(method,'Informe a forma do reembolso do fiado.');
        if(v.method==='Fiado' && method==='Dinheiro') cash(-refund);
        row('Reembolso',{sale:d.sale,method,value:-refund});
      }
      break;
    }
    case 'recurring': {
      if(d.key) require(Object.hasOwn(s.recurring,d.key),'Custo mensal indisponível.');
      if(d.key || d.firstDue!==undefined){
        require(validDate(d.firstDue) && d.firstDue>=date,'Informe um primeiro vencimento igual ou posterior à data de hoje.');
      }
      s.recurring[d.key||id]={name:label(d.name),value:amount(d.value,1),category:label(d.category),firstDue:d.firstDue};
      break;
    }
    case 'expense': {
      const value=amount(d.value,1);
      if(d.due) require(validDate(d.due),'Vencimento inválido.');
      const month=(d.recurring && d.due || date).slice(0,7);
      if(d.recurring) require(Object.hasOwn(s.recurring,d.recurring) && !s.ledger.some(r=>r.recurring===d.recurring && r.month===month),'Despesa recorrente já lançada neste mês ou inválida.');
      const paid=Boolean(d.paid || d.drawer);
      if(d.drawer) cash(-value);
      row('Despesa',{name:label(d.name),category:label(d.category),value,paid,drawer:Boolean(d.drawer),method:d.drawer?'Dinheiro':method(d.method,methods.slice(0,4)),recurring:d.recurring,month,due:d.due||undefined});
      break;
    }
    case 'pay': {
      const target=s.ledger.find(r=>r.id===d.target && ['Despesa','Compra'].includes(r.kind));
      require(target && !target.paid && !s.ledger.some(r=>r.kind==='Pagamento' && r.target===d.target),'Pagamento indisponível.');
      const paymentMethod=d.drawer?'Dinheiro':method(d.method,methods.slice(0,4));
      if(d.drawer)cash(-target.value);
      row('Pagamento',{target:d.target,name:target.name,value:target.value,method:paymentMethod,drawer:Boolean(d.drawer)});
      break;
    }
    case 'deletePaidExpense': {
      const expense=s.ledger.find(r=>r.kind==='Despesa' && r.id===d.key);
      const isPayment=r=>r.kind==='Pagamento' && r.target===d.key;
      require(expense && (expense.paid || s.ledger.some(isPayment)),'Despesa paga indisponível.');
      const removed=r=>r===expense || isPayment(r);
      if(s.till){
        for(const [index,entry] of s.ledger.entries()){
          if(!removed(entry))continue;
          if(index<s.till.from)continue;
          if(entry.drawer)cash(entry.value);
        }
        s.till.from-=s.ledger.slice(0,s.till.from).filter(removed).length;
      }
      s.ledger=s.ledger.filter(entry=>!removed(entry));
      if(expense.recurring)(s.deletedRecurringExpenses??={})[expense.recurring+':'+expense.month]=true;
      break;
    }
    case 'convertInitialPurchases': {
      require(Array.isArray(d.ids) && d.ids.length>0,'Selecione as compras a corrigir.');
      const ids=new Set(d.ids);
      const entries=s.ledger.filter(r=>r.kind==='Compra' && ids.has(r.id));
      require(entries.length===ids.size,'A lista de compras mudou. Atualize antes de corrigir.');
      removeRows(r=>(r.kind==='Compra' && ids.has(r.id)) || (r.kind==='Pagamento' && ids.has(r.target)));
      for(const entry of entries)s.ledger.push({id:entry.id,date:entry.date,kind:'Saldo inicial',key:entry.key,name:entry.name,qty:entry.qty,value:0});
      break;
    }
    case 'deleteExpense':
    case 'deletePayment':
    case 'deletePurchase': {
      const kind={deleteExpense:'Despesa',deletePayment:'Pagamento',deletePurchase:'Compra'}[type];
      const index=s.ledger.findIndex(r=>r.id===d.key && r.kind===kind);
      require(index>=0,'Lançamento indisponível.');
      const entry=s.ledger[index];
      if(kind==='Compra'){
        const p=product(entry.key,true);
        require(p.stock>=entry.qty && !s.ledger.slice(index+1).some(r=>r.key===entry.key || r.items?.some(i=>i.key===entry.key)), 'Existem movimentações posteriores deste produto. Corrija essas movimentações primeiro.');
        const balance=p.stock-entry.qty;
        p.cost=balance?Math.max(0,Math.round((p.stock*p.cost-entry.value)/balance)):entry.unitCost;
        p.stock=balance;
        p.lastCost=s.ledger.slice(0,index).findLast(r=>r.kind==='Compra' && r.key===entry.key)?.unitCost;
      }
      if(kind==='Despesa' && entry.recurring)(s.deletedRecurringExpenses??={})[entry.recurring+':'+entry.month]=true;
      removeRows(r=>r===entry || (kind!=='Pagamento' && r.kind==='Pagamento' && r.target===d.key));
      break;
    }
    case 'deleteSale': {
      require(Object.hasOwn(s.sales,d.key),'Venda indisponível.');
      const v=s.sales[d.key];
      if(!v.cancelled)for(const item of v.items)addStock(product(item.key,true),item.qty,item.cost);
      removeRows(r=>r.sale===d.key);
      delete s.sales[d.key];
      break;
    }
    case 'deleteRecurring':
      require(Object.hasOwn(s.recurring,d.key),'Custo mensal indisponível.');
      delete s.recurring[d.key];
      break;
    case 'scheduleCash': {
      require(typeof d.due==='string' && (!d.due || (/^\d{4}-\d{2}-\d{2}$/.test(d.due) && Number.isFinite(Date.parse(d.due)) &&
        new Date(d.due).toISOString().slice(0,10)===d.due)),'Data prevista inválida.');
      if(d.direction==='in'){
        const v=sale(d.target);
        const pending=v.method==='Fiado'?v.value-v.received:card.includes(v.method) && !v.settled?v.value-v.fee:0;
        require(pending>0,'Recebimento indisponível.');
        v.due=d.due;
      }else{
        require(d.direction==='out','Tipo de compromisso inválido.');
        const target=s.ledger.find(r=>r.id===d.target && ['Despesa','Compra'].includes(r.kind));
        require(target && !target.paid && !s.ledger.some(r=>r.kind==='Pagamento' && r.target===d.target),'Pagamento indisponível.');
        target.due=d.due;
      }
      break;
    }
    default: throw new Error('Operação desconhecida.');
  }
  return s;
}

export function report(s, start, end) {
  const rows=s.ledger.filter(r=>r.date>=start && r.date<=end);
  const totals=Object.fromEntries(methods.map(m=>[m,{sold:0,received:0,pending:0,fee:0}]));
  const quantities={};
  let sold=0, cost=0, fee=0, expense=0, loss=0, paid=0;
  for(const r of rows) {
    if(r.kind==='Venda'||r.kind==='Estorno') {
      sold+=r.value; cost+=r.cost; fee+=r.fee;
      totals[r.method].sold+=r.value; totals[r.method].fee+=r.fee;
      for(const i of r.items) quantities[i.key]=(quantities[i.key]||0)+i.qty*(r.kind==='Venda'?1:-1);
      if(r.kind==='Venda' && ['Pix','Dinheiro'].includes(r.method)) totals[r.method].received+=r.value;
    }
    if(['Repasse','Recebimento fiado','Reembolso'].includes(r.kind)) totals[r.method].received+=r.value;
    if(r.kind==='Saída') loss+=r.value;
    if(r.kind==='Despesa') expense+=r.value;
    if(r.kind==='Pagamento' || (['Despesa','Compra'].includes(r.kind) && r.paid)) paid+=r.value;
  }
  for(const v of Object.values(s.sales)) {
    if(v.cancelled) continue;
    if(v.method==='Fiado') totals.Fiado.pending+=v.value-v.received;
    if(['Crédito','Débito'].includes(v.method) && !v.settled) totals[v.method].pending+=v.value-v.fee;
  }
  return {rows,totals,quantities,sold,cost,fee,expense,loss,paid,result:sold-cost-fee-expense-loss,received:Object.values(totals).reduce((n,t)=>n+t.received,0),pending:Object.values(totals).reduce((n,t)=>n+t.pending,0)};
}

export function businessAnalysis(state,start,end){
  const summary=report(state,start,end);
  const result={...summary,gross:0,refunds:0,fixed:0,variable:0,purchases:0,paidPurchases:0,
    paidExpenses:0,cashIn:0,cashRefunds:0,payoutVariance:0,salesCount:0};
  const series=new Map(), performance=new Map(), categories=new Map();
  const bills=state.ledger.filter(row=>['Compra','Despesa'].includes(row.kind));
  const billById=new Map(bills.map(row=>[row.id,row]));
  const paidIds=new Set(state.ledger.filter(row=>row.kind==='Pagamento').map(row=>row.target));
  const receivables=Object.entries(state.sales).flatMap(([id,sale])=>{
    if(sale.cancelled)return [];
    const value=sale.method==='Fiado'?sale.value-sale.received:
      ['Crédito','Débito'].includes(sale.method) && !sale.settled?sale.value-sale.fee:0;
    return value>0?[{id,date:sale.date,due:sale.due,name:sale.client||sale.method,value}]:[];
  });
  const payable=bills.filter(row=>!row.paid && !paidIds.has(row.id));
  const duration=Math.max(1,Math.round((Date.parse(end)-Date.parse(start))/86400000)+1);

  for(const row of summary.rows){
    const key=duration>62?row.date.slice(0,7):row.date;
    if(!series.has(key))series.set(key,{key,sales:0,result:0,in:0,out:0});
    const point=series.get(key);
    if(row.kind==='Venda' || row.kind==='Estorno'){
      const direction=row.kind==='Venda'?1:-1;
      if(direction===1){result.gross+=row.value;result.salesCount++;}
      else result.refunds-=row.value;
      point.sales+=row.value;
      point.result+=row.value-row.cost-row.fee;
      let subtotal=0, allocated=0;
      for(const item of row.items){
        const gross=item.price*item.qty;
        subtotal+=gross;
        const totalFee=row.value?Math.round(row.fee*subtotal/row.value):0;
        const fee=totalFee-allocated;
        allocated=totalFee;
        const p=performance.get(item.key)||{key:item.key,name:item.name,units:0,revenue:0,cost:0,fee:0};
        p.units+=direction*item.qty;
        p.revenue+=direction*gross;
        p.cost+=direction*item.cost*item.qty;
        p.fee+=fee;
        performance.set(item.key,p);
      }
      if(direction===1 && ['Pix','Dinheiro'].includes(row.method))point.in+=row.value;
    }
    if(['Repasse','Recebimento fiado'].includes(row.kind))point.in+=row.value;
    if(row.kind==='Repasse'){
      const difference=row.value-(row.expected??row.value);
      result.payoutVariance+=difference;
      point.result+=difference;
    }
    if(row.kind==='Reembolso'){point.out-=row.value;result.cashRefunds-=row.value;}
    if(row.kind==='Saída')point.result-=row.value;
    if(row.kind==='Despesa'){
      const category=row.category||'Sem categoria';
      categories.set(category,(categories.get(category)||0)+row.value);
      result[row.recurring?'fixed':'variable']+=row.value;
      point.result-=row.value;
    }
    if(row.kind==='Compra')result.purchases+=row.value;
    const paid=row.kind==='Pagamento'?billById.get(row.target):row.paid && ['Compra','Despesa'].includes(row.kind)?row:null;
    if(paid){
      point.out+=row.value;
      result[paid.kind==='Compra'?'paidPurchases':'paidExpenses']+=row.value;
    }
  }
  const products=Object.entries(state.products).flatMap(([key,item])=>{
    if(item.archivedAt && !performance.has(key))return [];
    const sales=performance.get(key)||{key,units:0,revenue:0,cost:0,fee:0};
    const contribution=sales.revenue-sales.cost-sales.fee;
    return [{...sales,name:item.name,stock:item.stock,stockValue:item.stock*item.cost,contribution,
      margin:sales.revenue>0?contribution/sales.revenue:null,coverage:sales.units>0?item.stock*duration/sales.units:null,archived:Boolean(item.archivedAt)}];
  }).sort((a,b)=>b.contribution-a.contribution || b.revenue-a.revenue);
  const history=[...series.values()].sort((a,b)=>a.key.localeCompare(b.key));
  const contribution=result.sold-result.cost-result.fee;
  const margin=result.sold>0?contribution/result.sold:null;
  const cashIn=history.reduce((sum,point)=>sum+point.in,0);
  const cashOut=history.reduce((sum,point)=>sum+point.out,0);
  const priorDate=offset=>new Date(Date.parse(start)+offset*86400000).toISOString().slice(0,10);
  const prior=report(state,priorDate(-duration),priorDate(-1));
  return {...result,products,history,categories:[...categories].sort((a,b)=>b[1]-a[1]),
    result:result.result+result.payoutVariance,contribution,margin,cashIn,cashOut,cashNet:cashIn-cashOut,
    receivables,receivable:receivables.reduce((total,row)=>total+row.value,0),
    payable,payableTotal:payable.reduce((total,row)=>total+row.value,0),duration,prior,
    monthlyFixed:Object.values(state.recurring).reduce((total,row)=>total+row.value,0),
    breakEven:margin>0?Math.ceil((result.expense+result.loss)/margin):null};
}
