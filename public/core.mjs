export const methods = ['Dinheiro','Pix','Crédito','Débito','Fiado'];
export const day = (date = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(date);
export const empty = () => ({products:{}, sales:{}, ledger:[], rates:{}, recurring:{}, till:null, closings:[]});
export function apply(previous, op) {
  const s = structuredClone(previous);
  const {type, id, date, data:d} = op;
  const require = (condition, message) => {if (!condition) throw new Error(message);};
  const amount = (n, min=0) => {require(Number.isSafeInteger(n) && n>=min && n<=1e10,'Valor ou quantidade inválida.'); return n;};
  const label = (x) => {require(typeof x==='string' && x.trim() && x.length<=500,'Preencha os campos obrigatórios.'); return x.trim();};
  const method = (x, allowed=methods) => {require(allowed.includes(x),'Forma de pagamento inválida.'); return x;};
  const product = (key) => {const p=Object.hasOwn(s.products,key) && s.products[key]; require(p,'Produto não encontrado.'); return p;};
  const sale = (key) => {const v=Object.hasOwn(s.sales,key) && s.sales[key]; require(v && !v.cancelled,'Venda indisponível.'); return v;};
  const row = (kind, fields) => s.ledger.push({id,date,kind,...fields});
  const cash = (value) => {require(s.till,'Abra o caixa para movimentar a gaveta.'); s.till.expected += value;};
  const addStock = (p,q,c) => {p.cost = Math.round((p.stock*p.cost+q*c)/(p.stock+q)); p.stock += q;};
  const card = ['Crédito','Débito'];
  require(/^\d{4}-\d{2}-\d{2}$/.test(date),'Data inválida.');
  switch(type) {
    case 'newEntry': {
      const registered=apply(previous,{...op,type:'product',data:{...d,key:undefined}});
      return apply(registered,{...op,type:'in',data:{...d,key:id}});
    }
    case 'product': {
      const key=d.key || id;
      const p=d.key ? product(key) : {stock:0};
      const barcode=String(d.barcode || '').trim();
      require(!barcode || !Object.entries(s.products).some(([k,v])=>k!==key && v.barcode===barcode),'Código de barras já cadastrado.');
      s.products[key]={...p,name:label(d.name),code:d.code || key.slice(0,8),barcode,description:d.description || '',image:d.image || '',cost:p.stock ? p.cost : amount(d.cost),price:amount(d.price,1),markup:amount(d.markup)};
      break;
    }
    case 'in': {
      const p=product(d.key), q=amount(d.qty,1), cost=amount(d.cost);
      if(d.drawer) cash(-q*cost);
      addStock(p,q,cost);
      p.lastCost=cost;
      row('Compra',{key:d.key,name:p.name,qty:q,unitCost:cost,value:q*cost,paid:d.paid || d.drawer,method:d.drawer?'Dinheiro':d.method});
      break;
    }
    case 'out': {
      const p=product(d.key), q=amount(d.qty,1);
      require(p.stock>=q,'Estoque insuficiente.');
      p.stock-=q;
      row('Saída',{key:d.key,name:p.name,qty:q,value:q*p.cost,reason:label(d.reason)});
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
      require(s.till,'Abra o caixa antes de vender.');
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
      for(const item of v.items) addStock(product(item.key),item.qty,item.cost);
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
    case 'recurring':
      s.recurring[id]={name:label(d.name),value:amount(d.value,1),category:label(d.category)};
      break;
    case 'expense': {
      const value=amount(d.value,1);
      const month=date.slice(0,7);
      if(d.recurring) require(Object.hasOwn(s.recurring,d.recurring) && !s.ledger.some(r=>r.recurring===d.recurring && r.month===month),'Despesa recorrente já lançada neste mês ou inválida.');
      const paid=Boolean(d.paid || d.drawer);
      if(d.drawer) cash(-value);
      row('Despesa',{name:label(d.name),category:label(d.category),value,paid,drawer:Boolean(d.drawer),method:d.drawer?'Dinheiro':method(d.method,methods.slice(0,4)),recurring:d.recurring,month});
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
