import {apply,empty,day,methods,report} from './core.mjs';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format((n||0)/100);
const decimal=n=>((n||0)/100).toFixed(2);
const cents=n=>Math.round(Number(n)*100);
const today=day();
const ranges={Hoje:[today,today],'Este mês':[today.slice(0,7)+'-01',today],'Este ano':[today.slice(0,4)+'-01-01',today]};
let [start,end]=ranges['Este mês'];
let search='', selected='', barcode='', running=false, busy=false;
let state=empty(), local;
const native=window.ReactNativeWebView;
const pdv=Boolean(native || location.pathname==='/pdv');
let flow='', productKey='', manual=false;
const calls=new Map();
window.lojaReply=({id,result,error,status})=>{
  const call=calls.get(id);
  if(!call)return;
  calls.delete(id);
  if(error)call.reject(Object.assign(new Error(error),{status}));
  else call.resolve(result);
};
function bridge(action,data){
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    calls.set(id,{resolve,reject});
    native.postMessage(JSON.stringify({id,action,data}));
  });
}
const db=native?null:await new Promise((resolve,reject)=>{
  const req=indexedDB.open('loja-em-dia',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('pdv');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
const read=()=>native?bridge('read'):new Promise((resolve,reject)=>{
  const req=db.transaction('pdv').objectStore('pdv').get('active');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
let writes=Promise.resolve();
function update(change){
  if(native){
    const task=writes.then(async()=>{
      const value=change(await read());
      await bridge('write',value);
      local=value;
      state=value.queue.reduce(apply,value.base);
      return value;
    });
    writes=task.catch(()=>{});
    return task;
  }
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('pdv','readwrite'), store=tx.objectStore('pdv'), req=store.get('active');
    let value, error;
    req.onsuccess=()=>{try {value=change(req.result);store.put(value,'active');} catch(e){error=e;tx.abort();}};
    tx.oncomplete=()=>{local=value;state=local.queue.reduce(apply,local.base);resolve(value);};
    tx.onabort=()=>reject(error||tx.error);
  });
}
local=await read();
if(!local) await update(()=>({device:crypto.randomUUID(),base:empty(),queue:[],active:false,updated:null}));
state=local.queue.reduce(apply,local.base);
const routes={painel:['◈','Visão geral'],venda:['≡','Histórico de vendas'],produtos:['▦','Produtos'],estoque:['⇄','Estoque'],caixa:['▣','Caixa'],receber:['◷','A receber'],despesas:['≡','Despesas'],taxas:['%','Taxas']};
const route=()=>Object.hasOwn(routes,location.hash.slice(1))?location.hash.slice(1):'painel';
const input=(name,label,type='text',value='',extra='required')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const currency=(name,label,value='')=>input(name,label,'number',value,'required min="0" step="0.01"');
const options=(values,value)=>values.map(x=>`<option ${x===value?'selected':''}>${esc(x)}</option>`).join('');
const select=(name,label,values,value)=>`<label>${label}<select name="${name}">${options(values,value)}</select></label>`;
const payment=(values=methods)=>select('method','Forma de pagamento',values);
const check=(name,label)=>`<label class="check"><input type="checkbox" name="${name}"> ${label}</label>`;
const submit=label=>`<button class="primary" type="submit">${label}</button>`;
const button=(label,action,value='')=>`<button type="button" data-action="${action}" data-value="${esc(value)}">${label}</button>`;
const form=(type,body,label,attrs='')=>`<form data-type="${type}" ${attrs}>${body}<div class="actions">${submit(label)}</div></form>`;
const table=(heads,rows)=>`<div class="scroll"><table><thead><tr>${heads.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.length?rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join(''):`<tr><td colspan="${heads.length}" class="muted">Nenhum lançamento.</td></tr>`}</tbody></table></div>`;
const card=(title,content)=>`<article><h2>${title}</h2>${content}</article>`;
function notice(message='',error=false){$('notice').textContent=message;$('notice').className=message?(error?'notice error':'notice'):'';}
function status(){
  $('sync').innerHTML=`<span class="dot ${navigator.onLine?'':'offline'}"></span> ${navigator.onLine?'Online':'Offline'} · ${local.queue.length} pendente(s)<small>${local.updated?'Sincronizado '+new Date(local.updated).toLocaleString('pt-BR'):'Sem sincronização registrada'}</small>`;
}
async function api(path,body){
  const token=localStorage.getItem('loja-access');
  if(native)return bridge('api',{path,body,token});
  const res=await fetch('/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json();
  if(!res.ok) throw Object.assign(new Error(data.error),{status:res.status});
  return data;
}
async function sync(){
  if(running || (!native && !navigator.onLine))return;
  running=true;
  try{
    const latest=await read();
    if(latest.queue.length){
      while(true){
        const current=await read(), operation=current.queue[0];
        if(!operation)break;
        const result=await api('sync',{device:current.device,operation});
        await update(v=>({...v,base:result.state,updated:result.updated,queue:v.queue.filter(o=>o.id!==operation.id)}));
      }
    }else{
      const data=await api('state');
      await update(v=>v.queue.length?v:{...v,base:data.state,updated:data.updated,active:data.device===v.device});
    }
    if(route()==='painel' && !document.activeElement?.closest('form')) render();
  }catch(error){
    if(error.status===401) notice('Use Chave de acesso para conectar ao ambiente.',true);
    else if(error.status) notice('Sincronização: '+error.message,true);
  }finally{running=false;status();}
}
async function commit(type,data,date=today){
  const operation={id:crypto.randomUUID(),type,date,data};
  await update(v=>{
    if(!v.active)throw new Error('Ative este aparelho em Caixa.');
    apply(v.queue.reduce(apply,v.base),operation);
    return {...v,queue:[...v.queue,operation]};
  });
  status();void sync();
}
function dashboard(){
  const r=report(state,start,end);
  const metrics=[['Vendas líquidas de estornos',r.sold,'Venda'],['Recebido no período',r.received,'Recebimentos'],['A receber agora',r.pending,'Pendências'],[r.result<0?'Prejuízo gerencial':'Lucro gerencial',r.result,'Resultado']];
  const periods=Object.keys(ranges).map(x=>button(x,'range',x)).join('');
  return `<div class="toolbar">${periods}<form data-type="range">${input('start','De','date',start)}${input('end','Até','date',end)}${submit('Aplicar')}</form></div>
  <div class="metrics">${metrics.map(([label,value,key])=>`<button class="metric" data-action="detail" data-value="${key}"><span>${label}</span><strong>${money(value)}</strong><small>Ver lançamentos →</small></button>`).join('')}</div>
  ${card('Evolução das vendas',trend(r.rows))}
  <div class="columns">${card('Formas de pagamento',table(['Forma','Vendido','Taxas','Recebido','A receber'],methods.map(m=>[m,...['sold','fee','received','pending'].map(k=>money(r.totals[m][k]))])))}
  ${card('Composição do resultado',table(['Indicador','Valor'],[['Custo dos itens vendidos',money(r.cost)],['Taxas das operações',money(r.fee)],['Despesas registradas',money(r.expense)],['Saídas de estoque',money(r.loss)],['Pagamentos de compras e despesas',money(r.paid)],['Fluxo líquido registrado',money(r.received-r.paid)]]))}</div>
  ${card('Movimentações no período',ledger(r.rows.slice().reverse()))}`;
}
function trend(rows){
  const monthly=(Date.parse(end)-Date.parse(start))/86400000>42;
  const buckets=new Map();
  for(const r of rows){
    if(!['Venda','Estorno'].includes(r.kind))continue;
    const key=monthly?r.date.slice(0,7):r.date;
    buckets.set(key,(buckets.get(key)||0)+r.value);
  }
  if(!buckets.size)return '<p class="muted">As vendas aparecem aqui depois do primeiro lançamento.</p>';
  const scale=Math.max(1,...[...buckets.values()].map(Math.abs));
  return '<div class="trend">'+[...buckets].sort().map(([key,value])=>{
    const label=key.split('-').reverse().join('/');
    return `<div class="trend-row"><span>${esc(label)}</span><span class="trend-track"><span class="${value<0?'negative':''}" style="width:${Math.abs(value)/scale*100}%"></span></span><strong>${money(value)}</strong></div>`;
  }).join('')+'</div>';
}
function ledger(rows){
  return table(['Data','Movimento','Detalhe','Forma','Valor'],rows.map(r=>[esc(r.date),esc(r.kind),esc(r.name||r.client||r.items?.map(i=>i.qty+' × '+i.name).join(', ')||'')+(r.reason?' · '+esc(r.reason):'')+(r.unitCost===undefined?'':' · '+r.qty+' un. × '+money(r.unitCost)),esc(r.method||'—'),money(r.value)]));
}
const products=()=>Object.entries(state.products).filter(([,p])=>[p.name,p.code,p.barcode].some(x=>x.toLowerCase().includes(search.toLowerCase())));
const lookup=()=>`<div class="toolbar"><label class="search">Buscar produto<input id="search" value="${esc(search)}" placeholder="Nome, código interno ou código de barras"></label>${button('Ler código pela câmera','scan')}</div>`;
function saleView(){
  return card('Vendas registradas',table(['Data','Forma','Bruto','Taxa','Líquido',''],Object.entries(state.sales).reverse().map(([id,v])=>[esc(v.date),v.method,money(v.value),money(v.fee),money(v.value-v.fee),v.cancelled?'Cancelada':button('Cancelar','cancel',id)])));
}
function productForm(id='',code=''){
  const p=state.products[id]||{};
  return form('product',input('name','Nome','text',p.name)+input('code','Código interno','text',p.code,'')+input('barcode','Código de barras','text',p.barcode||code,'')+input('description','Descrição','text',p.description,'')+input('image','Imagem','file','','accept="image/png,image/jpeg,image/webp"')+currency('cost','Custo unitário',decimal(p.cost))+currency('markup','Markup (%)',decimal(p.markup))+currency('price','Preço de venda',p.price?decimal(p.price):'')+'<output id="margin"></output>','Salvar produto',`data-key="${esc(id)}"`);
}
function productRows(){
  const r=report(state,start,end);
  return table(['Produto','Código','Saldo','Custo médio','Preço','Markup efetivo','Vendido',''],products().map(([id,p])=>[
    (p.image&&/^data:image\/(png|jpeg|webp);base64,/.test(p.image)?`<img class="thumb" src="${esc(p.image)}" alt=""> `:'')+esc(p.name),esc(p.barcode||p.code),p.stock,money(p.cost),money(p.price),p.cost?((p.price/p.cost-1)*100).toFixed(2)+'%':'—',r.quantities[id]||0,button('Editar','edit',id)+button('Histórico','productHistory',id)]));
}
function stockView(){
  const list=products();
  const picker=label=>`<label>${label}<select name="key" required><option value="">Selecione</option>${list.map(([id,p])=>`<option value="${esc(id)}" ${selected===id?'selected':''}>${esc(p.name)} · ${p.stock} un.</option>`).join('')}</select></label>`;
  return lookup()+`<div id="stockForms" class="columns">${card('Entrada de estoque',form('in',picker('Produto')+input('qty','Quantidade','number',1,'required min="1" step="1"')+currency('cost','Custo de compra por unidade',selected?decimal(state.products[selected]?.cost):'')+payment(methods.slice(0,4))+check('paid','Compra paga')+check('drawer','Pago pela gaveta'),'Confirmar entrada'))}
  ${card('Saída de estoque',form('out',picker('Produto')+input('qty','Quantidade','number',1,'required min="1" step="1"')+input('reason','Motivo'),'Confirmar saída'))}</div>${card('Movimentações do estoque',ledger(state.ledger.filter(r=>['Compra','Saída','Venda','Estorno'].includes(r.kind)).slice().reverse()))}`;
}
function cashView(){
  const t=state.till;
  return `<div class="columns">${card(t?'Caixa aberto':'Caixa fechado',t?`<p>Saldo inicial <strong>${money(t.initial)}</strong></p><p class="amount">Dinheiro esperado ${money(t.expected)}</p>`+form('close',currency('value','Dinheiro contado'),'Fechar caixa'):form('open',currency('value','Saldo inicial','0'),'Abrir caixa'))}
  ${card('Aparelho do caixa',`<p>${local.active?'Este aparelho está ativo.':'Ative este aparelho online para começar a operar.'}</p>`+button(local.active?'Liberar aparelho':'Ativar aparelho',local.active?'release':'activate')+button('Sincronizar','sync')+button('Chave de acesso','token'))}</div>
  ${card('Fechamentos',table(['Data','Inicial','Esperado','Contado','Diferença',...methods],state.closings.slice().reverse().map(c=>[esc(c.closed),...['initial','expected','counted','difference'].map(k=>money(c[k])),...methods.map(m=>money(c.totals[m]))])))}`;
}
function receivable(){
  const rows=Object.entries(state.sales).filter(([,v])=>!v.cancelled && (v.method==='Fiado'?v.value>v.received:['Crédito','Débito'].includes(v.method)&&!v.settled));
  return card('Valores a receber',table(['Venda','Cliente / forma','Saldo previsto',''],rows.map(([id,v])=>[esc(v.date),esc(v.client||v.method),money(v.method==='Fiado'?v.value-v.received:v.value-v.fee),button(v.method==='Fiado'?'Registrar recebimento':'Confirmar repasse','receive',id)])))+card('Recebimentos registrados',ledger(state.ledger.filter(r=>['Repasse','Recebimento fiado'].includes(r.kind)).slice().reverse()));
}
function expenseForm(key=''){
  const r=state.recurring[key]||{};
  return form('expense',input('name','Descrição','text',r.name)+input('category','Categoria','text',r.category)+currency('value','Valor',r.value?decimal(r.value):'')+input('date','Data','date',today)+payment(methods.slice(0,4))+check('paid','Pago')+check('drawer','Pago pela gaveta'),'Registrar despesa',`data-key="${esc(key)}"`);
}
function expenses(){
  const outstanding=state.ledger.filter(r=>['Compra','Despesa'].includes(r.kind)&&!r.paid&&!state.ledger.some(p=>p.kind==='Pagamento'&&p.target===r.id));
  return `<div class="columns">${card('Despesa avulsa',expenseForm())}${card('Novo custo mensal',form('recurring',input('name','Descrição')+input('category','Categoria')+currency('value','Valor mensal'),'Salvar custo fixo'))}</div>`+
    card('Custos mensais',table(['Descrição','Categoria','Valor mensal',''],Object.entries(state.recurring).map(([id,r])=>[esc(r.name),esc(r.category),money(r.value),button('Gerar lançamento','expense',id)])))+
    card('Compras e despesas a pagar',table(['Data','Tipo','Descrição','Valor',''],outstanding.map(r=>[esc(r.date),r.kind,esc(r.name),money(r.value),button('Registrar pagamento','pay',r.id)])))+
    card('Histórico',ledger(state.ledger.filter(r=>['Despesa','Pagamento'].includes(r.kind)).slice().reverse()));
}
function render(){
  if(pdv){renderPdv();return;}
  const page=route();
  $('context').textContent='LOJA EM DIA · GESTÃO';
  $('title').textContent=routes[page][1];
  $('nav').innerHTML=Object.entries(routes).map(([k,[icon,label]])=>`<a href="#${k}" ${k===page?'aria-current="page"':''}><span>${icon}</span> ${label}</a>`).join('');
  $('view').innerHTML={
    painel:dashboard,venda:saleView,estoque:stockView,caixa:cashView,receber:receivable,despesas:expenses,
    produtos:()=>card('Catálogo',lookup()+button('Novo produto','edit')+`<p class="muted">Volumes de ${start} a ${end}</p><div id="productRows">${productRows()}</div>`),
    taxas:()=>`<div class="columns">${['Crédito','Débito'].map(m=>card(m,form('rate',currency('bps','Taxa percentual',decimal(state.rates[m]?.bps))+currency('fixed','Taxa fixa por operação',decimal(state.rates[m]?.fixed)),'Salvar taxa',`data-key="${m}"`))).join('')}</div>`
  }[page]();
  status();
}
function renderPdv(){
  document.body.classList.add('pdv');
  $('context').textContent='LOJA EM DIA · PDV';
  $('title').textContent=flow || 'O que vamos fazer?';
  $('pdv-link').hidden=true;
  const sync=$('sync');
  if(sync.parentNode!==$('view').parentNode)$('view').after(sync);
  const product=state.products[productKey];
  const qty=input('qty','Quantidade','number',1,'required min="1" step="1"');
  if(!flow){
    $('view').innerHTML=`<div class="pdv-actions">${button('<span>↗</span> Venda','pdvStart','Venda')}${button('<span>＋</span> Entrada','pdvStart','Entrada')}</div>
      <div class="pdv-tools">${button('Configurar caixa','pdvSetup')}${native?'':'<a href="/">Painel de gestão</a>'}</div>`;
  }else{
    const back=button('← Menu principal','pdvHome');
    let content;
    if(product){
      const summary=`<p class="pdv-product">${esc(product.name)}</p><p class="muted">${esc(product.description)} · Saldo: ${product.stock} un.</p>`;
      if(flow==='Entrada'){
        content=summary+form('in',qty+currency('cost','Valor de compra por unidade',decimal(product.lastCost??product.cost))+payment(methods.slice(0,4))+check('paid','Compra paga'),'Confirmar entrada',`data-key="${esc(productKey)}"`);
      }else{
        const operation=select('operation','Operação',['Venda','Consumo próprio','Fiado']);
        content=summary+form('pdvSale',qty+currency('price','Valor de venda por unidade',decimal(product.price))+operation+
          `<div id="pdv-payment">${payment(methods.slice(0,4))}</div><div id="pdv-client" hidden>${input('client','Cliente','text','','')}</div><p id="pdv-total" class="amount">Total ${money(product.price)}</p>`,'Confirmar e sair',`data-key="${esc(productKey)}"`);
        if(!state.till)content+=button('Abrir caixa','pdvOpen');
      }
    }else if(manual){
      content=lookupPdv()+`<div id="pdv-results">${manualResults()}</div>`+(flow==='Entrada'?button('Cadastrar novo produto','pdvNew'):'');
    }else{
      content=button('Abrir câmera','scan')+button('Fazer manualmente','pdvManual');
    }
    $('view').innerHTML=back+card(flow==='Venda'?'Saída de produto':'Receber mercadoria',content);
  }
  status();
}
function lookupPdv(){
  return `<label>Buscar produto<input id="search" value="${esc(search)}" placeholder="Nome, código interno ou código de barras"></label>`;
}
function manualResults(){
  const list=products();
  return list.length?list.map(([id,p])=>button(esc(p.name)+' · '+p.stock+' un.','pdvProduct',id)).join(''):'<p class="muted">Nenhum produto encontrado.</p>';
}
function newPdvProduct(code=''){
  const body=input('name','Nome')+input('code','Código interno','text','','')+input('barcode','Código de barras','text',code,'')+
    input('description','Descrição','text','','')+input('image','Imagem','file','','accept="image/png,image/jpeg,image/webp"')+
    currency('cost','Valor de compra por unidade')+currency('price','Valor de venda por unidade')+currency('markup','Markup (%)')+
    '<output></output>'+input('qty','Quantidade','number','','required min="1" step="1"')+payment(methods.slice(0,4))+check('paid','Compra paga');
  dialog('Novo produto',form('newEntry',body,'Cadastrar e confirmar entrada'));
}
function dialog(title,content){
  $('dialog').innerHTML=`<div class="dialoghead"><h2>${title}</h2>${button('Fechar','dismiss')}</div>${content}`;
  if(!$('dialog').open)$('dialog').showModal();
}
async function scan(){
  if(native){
    const code=await bridge('scan');
    if(code?.manual){manual=true;render();}else if(code)consumeBarcode(code);
    return;
  }
  dialog('Ler código de barras','<video id="camera" muted playsinline></video><p>Aponte para o código de barras.</p>'+(pdv?button('Fazer manualmente','pdvManual'):''));
  if(!window.ZXingBrowser || !navigator.mediaDevices?.getUserMedia)throw new Error('Câmera indisponível. Use a opção manual.');
  const video=$('camera');
  const reader=new ZXingBrowser.BrowserMultiFormatReader();
  let found=false;
  const controls=await reader.decodeFromConstraints({audio:false,video:{facingMode:{ideal:'environment'}}},video,(result,_,controller)=>{
    if(!result || found || !$('dialog').open || $('camera')!==video)return;
    found=true;
    controller.stop();$('dialog').close();
    consumeBarcode(result.getText());
  });
  if(!$('dialog').open || found || $('camera')!==video)controls.stop();
  else $('dialog').addEventListener('close',()=>controls.stop(),{once:true});
}
function consumeBarcode(code){
  const id=Object.keys(state.products).find(k=>state.products[k].barcode===code);
  if(pdv){
    if(id){productKey=id;render();}
    else if(flow==='Entrada')newPdvProduct(code);
    else {manual=true;render();notice('Código '+code+' ainda não cadastrado. Busque o produto ou registre a entrada.',true);}
    return;
  }
  if(id){selected=id;search='';render();if(route()==='produtos')dialog('Editar produto',productForm(id));}
  else {barcode=code;dialog('Cadastro rápido',productForm('',code));}
}
document.addEventListener('input',e=>{
  const el=e.target;
  if(el.id==='search'){
    search=el.value;
    if($('pdv-results'))$('pdv-results').innerHTML=manualResults();
    if($('productRows'))$('productRows').innerHTML=productRows();
    if($('stockForms')){
      const source=document.createElement('div');source.innerHTML=stockView();
      const fresh=source.querySelectorAll('select[name="key"]');
      $('stockForms').querySelectorAll('select[name="key"]').forEach((select,i)=>{const key=select.value;select.innerHTML=fresh[i].innerHTML;select.value=key;});
    }
  }
  const sale=el.closest('form[data-type="pdvSale"]');
  if(sale && ['qty','price'].includes(el.name))$('pdv-total').textContent='Total '+money(cents(sale.elements.price.value)*Number(sale.elements.qty.value));
  const f=el.closest('form[data-type="product"],form[data-type="newEntry"]');
  if(f && ['cost','price','markup'].includes(el.name)){
    const cost=Number(f.elements.cost.value), markup=Number(f.elements.markup.value);
    if(el.name!=='price') f.elements.price.value=(cost*(1+markup/100)).toFixed(2);
    const price=Number(f.elements.price.value);
    if(el.name==='price' && cost>0 && price>=cost)f.elements.markup.value=((price/cost-1)*100).toFixed(2);
    f.querySelector('output').textContent=price?`Margem ${((price-cost)/price*100).toFixed(2)}% · Markup efetivo ${cost?((price/cost-1)*100).toFixed(2)+'%':'—'}`:'';
  }
});
document.addEventListener('change',e=>{
  if(e.target.name==='operation' && e.target.form?.dataset.type==='pdvSale'){
    const value=e.target.value;
    $('pdv-payment').hidden=value!=='Venda';
    $('pdv-client').hidden=value!=='Fiado';
    $('pdv-total').hidden=value==='Consumo próprio';
    const price=e.target.form.elements.price;
    price.closest('label').hidden=value==='Consumo próprio';
    price.disabled=value==='Consumo próprio';
  }
  if(e.target.name==='key' && e.target.form?.dataset.type==='in')e.target.form.elements.cost.value=decimal(state.products[e.target.value]?.cost);
});
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-action]');
  if(!el)return;
  const {action,value}=el.dataset;
  try{
    switch(action){
      case 'pdvStart':
        flow=value;manual=false;productKey='';search='';notice();render();await scan();break;
      case 'pdvHome':
        flow='';manual=false;productKey='';notice();render();break;
      case 'pdvManual':
        if($('dialog').open)$('dialog').close();
        manual=true;productKey='';search='';notice();render();$('search')?.focus();break;
      case 'pdvProduct': productKey=value;render();break;
      case 'pdvNew': newPdvProduct();break;
      case 'pdvSetup': dialog('Configurar caixa',cashView());break;
      case 'pdvOpen': dialog('Abrir caixa',form('open',currency('value','Saldo inicial','0'),'Abrir caixa'));break;
      case 'scan': await scan();break;
      case 'dismiss': $('dialog').close();break;
      case 'edit': barcode='';dialog(value?'Editar produto':'Novo produto',productForm(value));break;
      case 'productHistory': dialog(esc(state.products[value].name),ledger(state.ledger.filter(r=>r.key===value||r.items?.some(i=>i.key===value))));break;
      case 'range': [start,end]=ranges[value];render();break;
      case 'detail': {
        const r=report(state,start,end);
        if(value==='Pendências') location.hash='receber';
        else dialog(value,ledger(r.rows.filter(x=>value==='Venda'?['Venda','Estorno'].includes(x.kind):value==='Recebimentos'?['Repasse','Recebimento fiado','Reembolso'].includes(x.kind)||(x.kind==='Venda'&&['Pix','Dinheiro'].includes(x.method)):['Venda','Estorno','Saída','Despesa'].includes(x.kind))));
        break;
      }
      case 'expense': dialog('Lançar custo mensal',expenseForm(value));break;
      case 'pay': dialog('Registrar pagamento',form('pay',input('date','Data do pagamento','date',day())+payment(methods.slice(0,4))+check('drawer','Pago pela gaveta'),'Confirmar pagamento',`data-key="${esc(value)}"`));break;
      case 'cancel': dialog('Cancelar venda',form('cancel',input('reason','Motivo do cancelamento')+select('refundMethod','Reembolso de fiado',['Dinheiro','Pix']),'Confirmar estorno',`data-key="${value}"`));break;
      case 'receive': {
        const v=state.sales[value], credit=v.method==='Fiado';
        dialog(credit?'Receber fiado':'Confirmar repasse',form(credit?'creditPayment':'settle',currency('value','Valor recebido',decimal(credit?v.value-v.received:v.value-v.fee))+input('date','Data do recebimento','date',today)+(credit?payment(methods.slice(0,2)):''),'Confirmar recebimento',`data-key="${value}"`));
        break;
      }
      case 'activate':
      case 'release': {
        if(running)throw new Error('Aguarde a sincronização e tente novamente.');
        if(local.queue.length)throw new Error('Sincronize as operações pendentes primeiro.');
        const data=await api('sync',{device:local.device,release:action==='release'});
        await update(v=>({...v,base:data.state,updated:data.updated,active:data.device===v.device}));
        if($('dialog').open)$('dialog').close();
        render();notice(action==='release'?'Aparelho liberado.':'Aparelho ativado.');break;
      }
      case 'sync': await sync();render();break;
      case 'token': dialog('Chave de acesso',form('token',input('token','Chave','password'),'Conectar'));break;
    }
  }catch(error){
    if(pdv && ['scan','pdvStart'].includes(action)){
      if($('dialog').open)$('dialog').close();
      manual=true;render();
    }else if(action==='scan'&&$('dialog').open)$('dialog').close();
    notice(error.message,true);
  }
});
document.addEventListener('submit',async e=>{
  e.preventDefault();
  if(busy)return;
  busy=true;
  const f=e.target, d=Object.fromEntries(new FormData(f)), key=f.dataset.key, type=f.dataset.type;
  try{
    if(type==='range'){
      if(d.start>d.end)throw new Error('A data final deve ser igual ou posterior à inicial.');
      start=d.start;end=d.end;render();return;
    }
    if(type==='token'){localStorage.setItem('loja-access',d.token);$('dialog').close();await sync();return;}
    let data={...d,key};
    for(const name of ['cost','price','value','bps','fixed','markup'])if(name in d)data[name]=cents(d[name]);
    if('qty' in d)data.qty=Number(d.qty);
    if(type==='rate')data.method=key;
    if(type==='expense')data.recurring=key||undefined;
    if(type==='pay')data.target=key;
    if(['cancel','creditPayment','settle'].includes(type))data.sale=key;
    if(['product','newEntry'].includes(type)){
      data.image=state.products[key]?.image||'';
      if(d.image.size){
        if(d.image.size>1_000_000 || !['image/png','image/jpeg','image/webp'].includes(d.image.type))throw new Error('Escolha PNG, JPG ou WebP de até 1 MB.');
        data.image=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(d.image);});
      }
    }
    let operation=type;
    if(type==='pdvSale'){
      operation=d.operation==='Consumo próprio'?'out':'sale';
      data=operation==='out'?{key,qty:data.qty,reason:'Consumo próprio'}:
        {method:d.operation==='Fiado'?'Fiado':d.method,client:d.client,items:[{key,qty:data.qty,price:data.price}]};
    }
    await commit(operation,data,d.date||day());
    if(pdv && ['pdvSale','newEntry','in'].includes(type)){flow='';manual=false;productKey='';}
    if(type==='product' && barcode){selected=Object.keys(state.products).find(k=>state.products[k].barcode===barcode);barcode='';search='';}
    if($('dialog').open)$('dialog').close();
    render();notice('Operação registrada.');
  }catch(error){
    if($('dialog').open){
      let target=$('dialog').querySelector('[role="alert"]');
      if(!target){target=document.createElement('p');target.className='notice error';target.setAttribute('role','alert');$('dialog').append(target);}
      target.textContent=error.message;
    }else notice(error.message,true);
  }finally{busy=false;}
});
window.addEventListener('hashchange',()=>{search='';selected='';render();});
window.addEventListener('online',sync);
window.addEventListener('offline',status);
setInterval(sync,10000);
render();void sync();
if(!native && 'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(error=>notice('Preparação offline: '+error.message,true));
