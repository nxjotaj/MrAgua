import {apply,empty,day,methods,report,businessAnalysis,recurringOccurrences} from './core.mjs';
import {applyPatch} from './state-patch.mjs';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currencyFormatter=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const percentFormatter=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
const money=n=>currencyFormatter.format((n||0)/100);
const resultLabel=value=>value===0?'Resultado gerencial':value>0?'Lucro gerencial':'Prejuízo gerencial';
const resultClass=value=>value===0?'':value>0?'result-profit':'result-loss';
const decimal=n=>((n||0)/100).toFixed(2);
const cents=n=>Math.round(Number(n)*100);
const today=day();
const dateOffset=(date,days)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
const displayDate=date=>date?date.split('-').reverse().join('/'):'—';
function expensePeriod(preset,date=day()){
  if(preset==='Próximo mês'){
    const month=new Date(date.slice(0,7)+'-01');
    month.setUTCMonth(month.getUTCMonth()+1);
    const start=month.toISOString().slice(0,10);
    month.setUTCMonth(month.getUTCMonth()+1,0);
    return [start,month.toISOString().slice(0,10)];
  }
  const weekday=new Date(date).getUTCDay()||7;
  const start=preset==='Próxima semana'?dateOffset(date,8-weekday):date;
  return [start,dateOffset(start,6)];
}
const expensePresets=['Próximos 7 dias','Próxima semana','Próximo mês'];
let [forecastStart,forecastEnd]=expensePeriod(expensePresets[0]);
const ranges={Hoje:[today,today],'Este mês':[today.slice(0,7)+'-01',today],'Este ano':[today.slice(0,4)+'-01-01',today]};
let [start,end]=ranges['Este mês'];
let dashboardPreset='Este mês';
let movementPage=1;
let [analysisStart,analysisEnd]=ranges['Este mês'];
let planning={balance:'',reserve:'',collect:'100'};
let sortProducts='Maior contribuição';
let search='', selected='', barcode='', running=false, busy=false;
let state=empty(), local;
const native=window.ReactNativeWebView;
const mode=document.body.dataset.mode;
const admin=mode==='admin';
let adminReady=false;
let account=null, needsLogin=false, savedMonths=[], users=[];
let devices=[];
const peer=document.body.dataset.peer;
const pdv=Boolean(native || mode==='pdv' || (!mode && location.pathname==='/pdv'));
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
const db=native || admin?null:await new Promise((resolve,reject)=>{
  const req=indexedDB.open('loja-em-dia',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('pdv');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
const read=()=>admin?local:native?bridge('read'):new Promise((resolve,reject)=>{
  const req=db.transaction('pdv').objectStore('pdv').get('active');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
let writes=Promise.resolve();
function update(change){
  if(admin){
    local=change(local);
    state=local.base;
    return local;
  }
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
local=admin?null:await read();
if(!local) await update(()=>({device:admin?null:crypto.randomUUID(),base:empty(),queue:[],active:false,updated:null}));
state=local.queue.reduce(apply,local.base);
const routes={
  painel:['M3 10l9-7 9 7v10H3z M9 20v-6h6v6','Visão geral'],
  analise:['M4 4v16h16 M8 16v-4 M12 16V8 M16 16V5','Análise do negócio'],
  venda:['M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h8','Histórico de vendas'],
  produtos:['M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4 M12 11v10','Produtos'],
  estoque:['M3 9h17l-4-4 M21 15H4l4 4','Estoque'],
  caixa:['M3 6h18v12H3z M3 10h18 M7 14h4','Caixa'],
  receber:['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2','A receber'],
  despesas:['M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h7','Despesas'],
  taxas:['M5 19L19 5 M9 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z','Taxas'],
  ...(admin?{configuracoes:['M4 7h16 M4 17h16 M8 4v6 M16 14v6','Configurações']}:{})
};
const route=()=>Object.hasOwn(routes,location.hash.slice(1))?location.hash.slice(1):'painel';
const input=(name,label,type='text',value='',extra='required')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const currency=(name,label,value='')=>input(name,label,'number',value,'required min="0" step="0.01"');
const options=(values,value)=>values.map(x=>`<option ${x===value?'selected':''}>${esc(x)}</option>`).join('');
const select=(name,label,values,value)=>`<label>${label}<select name="${name}">${options(values,value)}</select></label>`;
const payment=(values=methods)=>select('method','Forma de pagamento',values);
const check=(name,label)=>`<label class="check"><input type="checkbox" name="${name}"> ${label}</label>`;
const submit=label=>`<button class="primary" type="submit">${label}<span class="cta-arrow" aria-hidden="true">↗</span></button>`;
const button=(label,action,value='')=>`<button type="button" data-action="${action}" data-value="${esc(value)}">${label}</button>`;
const form=(type,body,label,attrs='')=>`<form data-type="${type}" ${attrs}>${body}<div class="actions">${submit(label)}</div></form>`;
const table=(heads,rows)=>`<div class="scroll"><table><thead><tr>${heads.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.length?rows.map(row=>'<tr>'+row.map((v,i)=>'<td data-column="'+esc(heads[i]||'')+'">'+v+'</td>').join('')+'</tr>').join(''):`<tr><td colspan="${heads.length}" class="muted">Nenhum lançamento.</td></tr>`}</tbody></table></div>`;
const card=(title,content)=>`<article><h2>${title}</h2>${content}</article>`;
function notice(message='',error=false){
  const box=$('notice');
  box.className=message?(error?'notice error':'notice'):'';
  box.innerHTML=message?`<span class="notice-symbol" aria-hidden="true">${error?'!':'✓'}</span><span>${esc(message)}</span>
    <button type="button" data-action="dismissNotice" aria-label="Fechar aviso">×</button>`:'';
}
function pending(button,label){
  if(!button)return ()=>{};
  const original=button.innerHTML;
  button.disabled=true;
  button.setAttribute('aria-busy','true');
  button.innerHTML=loadingContent(label);
  return ()=>{
    button.innerHTML=original;
    button.removeAttribute('aria-busy');
    button.disabled=false;
  };
}
function loadingContent(label){
  return $('loading-indicator').innerHTML+`<span>${esc(label)}</span>`;
}
function status(){
  $('sync').innerHTML=`<span class="dot ${navigator.onLine?'':'offline'}"></span> ${navigator.onLine?'Online':'Offline'} · ${local.queue.length} pendente(s)<small>${local.updated?'Sincronizado '+new Date(local.updated).toLocaleString('pt-BR'):'Sem sincronização registrada'}</small>`;
}
async function api(path,body,token=admin?null:localStorage.getItem('loja-access')){
  const isState=path.split('?')[0]==='state';
  const device=pdv && isState?local.device:null;
  if(native)return bridge('api',{path,body,token,device});
  const res=await fetch('/api/'+path,{method:body?'POST':'GET',signal:isState?AbortSignal.timeout(12000):undefined,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(device?{'X-PDV-Device':device}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>null);
  if(!res.ok || !data) throw Object.assign(new Error(data?.error||'Resposta indisponível.'),{status:res.status});
  return data;
}
const baseAfter=(base,result)=>result.state??(result.patches??(result.patch?[result.patch]:[])).reduce(applyPatch,base);
let lastSyncDay='';
async function sync(){
  if(running || (!native && !navigator.onLine))return;
  running=true;
  try{
    const wasReady=adminReady;
    let devicesChanged=false;
    const latest=await read();
    if(latest.queue.length){
      while(true){
        const current=await read(), operation=current.queue[0];
        if(!operation)break;
        const result=await api('sync?delta=1',{device:current.device,operation:{...operation,baseVersion:current.updated},resetVersion:current.base.resetVersion||null});
        await update(v=>({...v,base:baseAfter(current.base,result),updated:result.updated,queue:v.queue.filter(o=>o.id!==operation.id)}));
      }
    }else{
      const today=day();
      const data=await api(latest.updated && lastSyncDay===today?'state?'+new URLSearchParams({since:latest.updated,day:today}):'state');
      if(admin && local!==latest)return;
      if(admin){
        account=data.user;
        needsLogin=false;
        devicesChanged=JSON.stringify(devices)!==JSON.stringify(data.devices||[]);
        devices=data.devices||[];
      }
      await update(v=>v.queue.length || v.updated!==latest.updated?v:{...v,base:baseAfter(latest.base,data),updated:data.updated,active:admin?Boolean(data.device):data.device===v.device});
      lastSyncDay=today;
    }
    if(admin)adminReady=true;
    if(admin && !wasReady){notice();void loadAdminPage();}
    const changed=latest.updated!==local.updated || latest.queue.length!==local.queue.length || latest.active!==local.active;
    if((changed || (admin && !wasReady) || (devicesChanged && route()==='configuracoes')) && (pdv?!flow:admin || ['painel','analise'].includes(route())) && !busy && !$('dialog').open && !document.activeElement?.closest('form')) render();
  }catch(error){
    if(error.status===410){
      const data=await api('state');
      await update(v=>({...v,base:data.state,updated:data.updated,queue:[]}));
      flow='';productKey='';savedMonths=[];render();
      notice('Os dados de teste foram apagados. A fila antiga deste aparelho foi descartada.');
    }
    else if(error.status===401 && admin){if(!needsLogin)showLogin();}
    else if(error.status===401) notice('Use Chave de acesso para conectar ao ambiente.',true);
    else if(admin) notice('Não foi possível atualizar o painel. Vamos tentar novamente.',true);
    else if(error.status) notice('Sincronização: '+error.message,true);
  }finally{running=false;status();}
}
function showLogin(){
  adminReady=false;
  needsLogin=true;
  account=null;
  users=[];
  savedMonths=[];
  state=empty();
  local={...local,base:state,updated:null};
  if($('dialog').open)$('dialog').close();
  notice();
  render();
}
async function loadAdminPage(){
  if(!admin || !account)return;
  const page=route(), currentAccount=account.id;
  try{
    if(page==='analise')savedMonths=await api('monthly');
    else if(page==='configuracoes')users=await api('users',{action:'list'});
    else return;
    if(route()===page && account?.id===currentAccount && !$('dialog').open && !document.activeElement?.closest('form'))render();
  }catch(error){if(error.status===401)showLogin();else notice(error.message,true);}
}
async function commit(type,data,date=today){
  const operation={id:crypto.randomUUID(),type,date,data};
  if(admin){
    const base=local;
    const result=await api('sync?delta=1',{operation:{...operation,baseVersion:base.updated},resetVersion:base.base.resetVersion||null});
    await update(v=>v.updated===base.updated || result.updated>v.updated?{...v,base:baseAfter(base.base,result),updated:result.updated}:v);
    return;
  }
  await update(v=>{
    if(!v.active)throw new Error('Ative este aparelho em Caixa.');
    apply(v.queue.reduce(apply,v.base),operation);
    return {...v,queue:[...v.queue,operation]};
  });
  status();void sync();
}
function dashboard(){
  const r=report(state,start,end);
  const metrics=[
    ['Vendas líquidas',r.sold,'Venda'],['Recebido',r.received,'Recebimentos'],
    ['A receber',r.pending,'Pendências'],[resultLabel(r.result),r.result,'Resultado']
  ];
  const periods=Object.keys(ranges).map(label=>
    `<button type="button" data-action="range" data-value="${label}" aria-pressed="${label===dashboardPreset}">${label}</button>`).join('');
  const channelSales=methods.map(method=>[method,Math.max(0,r.totals[method].sold)]);
  const channelTotal=channelSales.reduce((total,[,value])=>total+value,0);
  const channelMix=channelSales.map(([method,value],index)=>value>0?
    `<span class="channel-${index}" style="flex:${value}" title="${method}: ${money(value)}"></span>`:'').join('');
  const channelLabel=channelSales.filter(([,value])=>value>0).map(([method,value])=>method+': '+money(value)).join(', ');
  const settled=r.received>0?Math.min(100,Math.round(100*r.received/(r.received+r.pending))):0;
  return `<div class="store-dashboard">
    <div class="toolbar dashboard-period"><div class="segmented" role="group" aria-label="Período">${periods}</div><form data-type="range">${input('start','De','date',start)}${input('end','Até','date',end)}${submit('Aplicar')}</form></div>
    <div class="metrics dashboard-metrics">${metrics.map(([label,value,key])=>`
      <button class="metric" data-action="detail" data-value="${key}">
        <span>${label}</span><strong class="${key==='Resultado'?resultClass(value):''}">${money(value)}</strong>
        ${key==='Venda' && channelTotal?`<span class="channel-mix" aria-label="${esc(channelLabel)}">${channelMix}</span>`:''}<small>Ver lançamentos →</small>
      </button>`).join('')}</div>
    <div class="dashboard-overview">
      ${card('Evolução das vendas',trend(r.rows))}
      ${card('Recebimentos',`<strong class="dashboard-receipt-value">${money(r.received)}</strong><p class="muted">${settled}% recebido · ${money(r.pending)} a receber</p>
        <progress value="${settled}" max="100" aria-label="Percentual recebido"></progress>`+
        '<h3>Composição do resultado</h3>'+
        table(['Indicador','Valor'],[['Custo dos itens',money(r.cost)],['Despesas',money(r.expense)],['Taxas',money(r.fee)],['Saídas de estoque',money(r.loss)],['Pagamentos de compras e despesas',money(r.paid)],['Fluxo líquido registrado',money(r.received-r.paid)]]))}
    </div>
    ${card('Movimentações no período',movementLedger(r.rows))}
    ${card('Formas de pagamento',table(['Forma','Vendido','Taxas','Recebido','A receber'],methods.map(m=>[m,...['sold','fee','received','pending'].map(k=>money(r.totals[m][k]))])))}
  </div>`;
}

function analysisChart(points,series){
  if(!points.some(point=>series.some(([key])=>point[key]!==0)))return '<p class="muted analysis-empty">Sem movimentações para este gráfico no período.</p>';
  const values=points.flatMap(point=>series.map(([key])=>point[key]));
  const low=Math.min(0,...values), high=Math.max(0,...values), span=Math.max(1,high-low);
  const x=i=>points.length===1?260:25+i*470/(points.length-1);
  const y=value=>151-(value-low)*125/span;
  return `<div class="analysis-chart"><svg viewBox="0 0 520 170" role="img" aria-label="${series.map(([,name])=>name).join(' e ')}">
    ${[26,67,109,151].map(n=>`<path class="chart-grid" d="M25 ${n}H495"/>`).join('')}
    <path class="analysis-zero" d="M25 ${y(0)}H495"/>
    ${series.map(([key,name,color])=>`<g class="${color}"><polyline pathLength="1" points="${points.map((p,i)=>`${x(i)},${y(p[key])}`).join(' ')}"/>
      ${points.map((p,i)=>`<circle tabindex="0" cx="${x(i)}" cy="${y(p[key])}" r="4" aria-label="${esc(p.key)} · ${name} · ${money(p[key])}"><title>${esc(p.key)} · ${name}: ${money(p[key])}</title></circle>`).join('')}</g>`).join('')}
    </svg><div class="analysis-scale"><span>${esc(points[0].key)}</span><span>${esc(points.at(-1).key)}</span></div>
    <div class="analysis-legend">${series.map(([,name,color])=>`<span class="${color}">${name}</span>`).join('')}</div>
    <p class="muted">Faixa de ${money(low)} a ${money(high)}. Passe sobre um ponto para ver o valor.</p></div>`;
}
const percent=n=>n===null?'—':percentFormatter.format(n);
function businessView(){
  const a=businessAnalysis(state,analysisStart,analysisEnd);
  const balance=planning.balance===''?null:cents(planning.balance);
  const reserve=cents(planning.reserve||0);
  const receipts=Math.round(a.receivable*Number(planning.collect)/100);
  const projected=balance===null?null:balance+receipts-a.payableTotal;
  const currentDay=day();
  const upcoming=recurringOccurrences(state,currentDay,forecastEnd);
  const forecastRows=[
    ...a.payable.filter(row=>row.due>=forecastStart && row.due<=forecastEnd),
    ...recurringOccurrences(state,forecastStart,forecastEnd)
  ].sort((a,b)=>a.due.localeCompare(b.due));
  const forecastTotal=forecastRows.reduce((total,row)=>total+row.value,0);
  const scheduled=new Map();
  let outsideSchedule=0;
  for(const [rows,direction] of [[a.receivables,1],[[...a.payable,...upcoming],-1]]){
    for(const row of rows){
      if(!row.due || row.due<currentDay){outsideSchedule++;continue;}
      if(row.due>forecastEnd)continue;
      const amount=direction===1?Math.round(row.value*Number(planning.collect)/100):row.value;
      scheduled.set(row.due,(scheduled.get(row.due)||0)+direction*amount);
    }
  }
  let runningBalance=balance;
  const forecast=balance===null || !scheduled.size?[]:[{key:'Saldo atual',balance,reserve},...[...scheduled].sort().map(([key,delta])=>{
    runningBalance+=delta;
    return {key,balance:runningBalance,reserve};
  })];
  const tightDay=forecast.slice(1).find(point=>point.balance<reserve);
  const productSort={
    'Maior contribuição':(x,y)=>y.contribution-x.contribution,
    'Mais vendidos':(x,y)=>y.units-x.units,
    'Maior valor em estoque':(x,y)=>y.stockValue-x.stockValue,
    'Menor contribuição':(x,y)=>x.contribution-y.contribution
  };
  const ordered=a.products.slice().sort(productSort[sortProducts]);
  const top=a.products.find(product=>product.contribution>0 && product.units>0 && !product.archived);
  const negative=a.products.filter(product=>product.units>0 && product.contribution<0 && !product.archived);
  const idle=a.products.filter(product=>product.units<=0 && product.stock>0 && !product.archived);
  const idleValue=idle.reduce((n,p)=>n+p.stockValue,0);
  const guidance=[
    ...(tightDay?[`<li><strong>Atenção ao caixa em ${esc(tightDay.key)}.</strong> O saldo previsto para essa data fica ${money(reserve-tightDay.balance)} abaixo da reserva.</li>`]:[]),
    ...(projected!==null && projected<reserve?[`<li><strong>Segurar compras novas.</strong> No cenário informado, faltam ${money(reserve-projected)} para a reserva desejada. Confira os pagamentos pendentes e as cobranças antes de assumir novas despesas.</li>`]:[]),
    ...(top?[`<li><strong>${top.coverage<=14?'Avaliar reposição de':'Acompanhar o giro de'} ${esc(top.name)}.</strong> Liderou a contribuição no período com ${money(top.contribution)}, ${top.units} un. vendidas e ${top.stock} em estoque. Cobertura estimada de ${Math.round(top.coverage)} dias no ritmo observado.</li>`]:[]),
    ...(negative.length?[`<li><strong>Revisar preço, custo ou taxas.</strong> ${negative.length} produto(s) vendido(s) tiveram contribuição negativa: ${negative.slice(0,3).map(p=>esc(p.name)).join(', ')}.</li>`]:[]),
    ...(idle.length?[`<li><strong>Rever compras de itens sem giro.</strong> ${idle.length} produto(s) com saldo e sem vendas líquidas no período representam ${money(idleValue)} em estoque.</li>`]:[])
  ];
  const dre=[
    ['Vendas brutas',a.gross],['Estornos',-a.refunds],['Receita líquida',a.sold],['Custo dos produtos vendidos',-a.cost],
    ['Taxas de venda',-a.fee],['Lucro antes das despesas',a.contribution],['Despesas fixas lançadas',-a.fixed],
    ['Despesas avulsas lançadas',-a.variable],['Perdas e consumo próprio',-a.loss],['Diferença de repasses',a.payoutVariance],
    [resultLabel(a.result),a.result]
  ];
  const cash=[
    ['Entradas efetivas',a.cashIn],['Compras pagas',-a.paidPurchases],['Despesas pagas',-a.paidExpenses],
    ['Reembolsos',-a.cashRefunds],['Movimento líquido de caixa',a.cashNet],['Compras registradas no período',a.purchases],
    ['Total a receber em aberto',a.receivable],['Total a pagar em aberto',a.payableTotal]
  ];
  const period=form('analysisRange',input('start','De','date',analysisStart)+input('end','Até','date',analysisEnd),'Aplicar');
  const expenseFilter=form('expenseForecast',input('start','De','date',forecastStart)+input('end','Até','date',forecastEnd),'Consultar');
  const scenario=form('cashPlan',
    input('balance','Saldo disponível hoje (R$)','number',planning.balance,'required step="0.01"')+
    currency('reserve','Reserva desejada (R$)',planning.reserve||'0')+
    input('collect','Parte do valor a receber esperada (%)','number',planning.collect,'required min="0" max="100" step="1"'),'Simular');
  const badges=[
    ['Vendas líquidas',money(a.sold),`${a.salesCount} venda(s) registradas`],
    [resultLabel(a.result),money(a.result),`% da venda após custos e taxas: ${percent(a.margin)}`,resultClass(a.result)],
    ['Movimento líquido de caixa',money(a.cashNet),`${money(a.cashIn)} entrou · ${money(a.cashOut)} saiu · ${money(a.paidPurchases)} em compras de estoque`],
    ['A pagar em aberto',money(a.payableTotal),`${money(a.receivable)} a receber`]
  ];
  return `<div class="analysis-page">
  <div class="analysis-intro"><div><p class="eyebrow">MR. ÁGUA · GESTÃO</p><h2>Resultado, caixa e produtos</h2></div><div class="toolbar analysis-filters">${Object.keys(ranges).map(x=>button(x,'analysisPreset',x)).join('')}${period}</div></div>
  <div class="metrics analysis-metrics">${badges.map(([name,value,note,tone=''])=>`<article class="metric"><span>${name}</span><strong class="${tone}">${value}</strong><small>${note}</small></article>`).join('')}</div>
  <div class="analysis-grid">
    ${card('O que merece atenção',guidance.length?`<ul class="analysis-guidance">${guidance.join('')}</ul>`:'<p class="muted">Ainda não há movimento suficiente para indicar se vale repor produtos ou ajustar preços neste período.</p>')}
    ${card('Resultado por período',analysisChart(a.history,[['sales','Vendas líquidas','series-blue'],['result','Lucro ou prejuízo','series-orange']]))}
    ${card('DRE gerencial','<div class="dre-table">'+table(['Conta','Valor'],dre.map(([name,value])=>[name,money(value)]))+'</div>'+
      (admin?button('Fechar mês','monthlyClose'):'')+
      `<p class="muted">Vendas líquidas no período anterior de mesma duração: ${money(a.prior.sold)}. Ponto de equilíbrio estimado pelo mix do período: ${a.breakEven===null?'sem margem positiva para estimar':money(a.breakEven)}.</p>
      <p class="muted">Compras entram no caixa quando pagas. O custo dos itens só reduz o resultado conforme a venda ou a baixa. Fixas são despesas vinculadas aos custos mensais cadastrados. As demais são avulsas.</p>`)}
    ${card('Fluxo de caixa realizado',analysisChart(a.history,[['in','Entradas','series-blue'],['out','Saídas','series-orange']])+table(['Movimento','Valor'],cash.map(([name,value])=>[name,money(value)]))+ `<p class="muted">Entradas e saídas registradas no sistema. Valores em aberto consideram o saldo atual, independentemente do filtro.</p>`)}
    ${card('Caixa previsto e reserva',`<div class="analysis-plan">${scenario}</div>`+
      (projected===null?'<p class="muted">Informe o saldo disponível nas contas e na loja para simular o caixa.</p>':
      table(['Cenário para os compromissos em aberto','Valor'],[['Saldo informado',money(balance)],['Recebimentos estimados',money(receipts)],['Pagamentos pendentes',money(-a.payableTotal)],['Saldo previsto',money(projected)],['Reserva desejada',money(reserve)],[projected>=reserve?'Disponível acima da reserva':'Falta para a reserva',money(Math.abs(projected-reserve))]]))+
      `<p class="muted">O cenário da tabela usa os compromissos já lançados. O gráfico inclui também as recorrências previstas de hoje até ${displayDate(forecastEnd)}. Custos fixos cadastrados somam ${money(a.monthlyFixed)} por mês.</p>`+
      (forecast.length?analysisChart(forecast,[['balance','Saldo por data','series-blue'],['reserve','Reserva desejada','series-orange']]):'<p class="muted">Informe o saldo e adicione datas previstas aos compromissos para ver a projeção por dia.</p>')+
      (outsideSchedule?`<p class="muted">${outsideSchedule} compromisso(s) vencido(s) ou sem data ficaram fora do gráfico por data.</p>`:'') )}
    ${card('Despesas por categoria',table(['Categoria','Valor lançado'],a.categories.map(([name,value])=>[esc(name),money(value)]))+
      `<p><a class="analysis-link" href="#despesas">Ver contas a pagar e pagamentos →</a></p><p><a class="analysis-link" href="#receber">Ver fiado e repasses a receber →</a></p>`)}
    ${card('Previsão de despesas',`<div class="toolbar analysis-filters">${expensePresets.map(preset=>button(preset,'expensePreset',preset)).join('')}${expenseFilter}</div>
      <p class="amount">${money(forecastTotal)} previsto</p>`+
      table(['Vencimento','Descrição','Origem','Valor'],forecastRows.map(row=>[
        displayDate(row.due),esc(row.name),state.ledger.some(item=>item.id===row.id)?'Conta em aberto':'Recorrência prevista',money(row.value)
      ]))+`<p class="muted">Inclui contas em aberto com vencimento no período e custos mensais previstos. Valores pagos ficam no histórico.</p>`)}
    ${card('Contas a pagar em aberto',table(['Lançamento','Descrição','Valor','Data prevista',''],a.payable.map(row=>[esc(row.date),esc(row.name),money(row.value),esc(row.due||'—'),button('Definir data','cashDueOut',row.id)])))}
    ${card('Valores a receber em aberto',table(['Venda','Cliente ou forma','Valor previsto','Data prevista',''],a.receivables.map(row=>[esc(row.date),esc(row.name),money(row.value),esc(row.due||'—'),button('Definir data','cashDueIn',row.id)])))}
  </div>
  ${admin?card('Fechamentos mensais',table(['Mês','Fechado em','Resultado','PDF'],savedMonths.map(row=>[
    esc(row.month.split('-').reverse().join('/')),displayDate(String(row.closed).slice(0,10)),money(row.summary.result),
    `<a class="analysis-link" href="/api/monthly?month=${encodeURIComponent(row.month)}" target="_blank" rel="noopener">Abrir PDF ↗</a>`
  ]))):''}
  ${card('Desempenho por produto',`<div class="toolbar analysis-product-sort">${form('analysisSort',select('sort','Ordenar por',Object.keys(productSort),sortProducts),'Ordenar')}</div>`+
    table(['Produto','Un. líquidas','Receita','Custos','Taxas','Contribuição','Margem','Saldo atual','Estoque a custo','Cobertura'],ordered.map(p=>[
      esc(p.name)+(p.archived?' · Excluído':''),p.units,money(p.revenue),money(p.cost),money(p.fee),money(p.contribution),percent(p.margin),p.stock,money(p.stockValue),p.coverage===null?'—':Math.round(p.coverage)+' dias'
    ]))+`<p class="muted">Contribuição = receita menos custo e taxas. Cobertura usa o ritmo do período selecionado. Despesas da loja são descontadas na DRE.</p>`)}
  ${card('Lançamentos do período',ledger(a.rows.slice().reverse()))}
  </div>`;
}
function trend(rows){
  const monthly=(Date.parse(end)-Date.parse(start))/86400000>42;
  const buckets=new Map();
  for(const r of rows){
    if(!['Venda','Estorno'].includes(r.kind))continue;
    const key=monthly?r.date.slice(0,7):r.date;
    buckets.set(key,(buckets.get(key)||0)+r.value);
  }
  const values=[...buckets].sort();
  if(!values.length)return '<p class="muted">Sem vendas no período.</p>';
  const scale=Math.max(1,...values.map(([,value])=>Math.abs(value)));
  const points=values.map(([key,value],index)=>({key,value,x:values.length===1?240:20+index*440/(values.length-1),y:82-value/scale*62}));
  const line=points.map(p=>p.x+','+p.y).join(' ');
  const area=`${points[0].x},82 ${line} ${points.at(-1).x},82`;
  return `<div class="v35-trend" aria-label="Vendas por ${monthly?'mês':'dia'}">
    <svg viewBox="0 0 480 160" role="img" aria-label="Evolução das vendas" preserveAspectRatio="none">
    ${[20,51,82,113,144].map(y=>`<path class="chart-grid" d="M20 ${y}H460"/>`).join('')}
    ${points.length>1?`<polygon class="chart-area" points="${area}"/><polyline class="chart-line" points="${line}"/>`:''}
    ${points.map(({key,value,x,y})=>`<circle tabindex="0" cx="${x}" cy="${y}" r="5" data-chart-date="${esc(key)}" data-chart-value="${esc(money(value))}" aria-label="${esc(key)} · ${money(value)}"></circle>`).join('')}
    </svg>
    <div class="chart-tooltip" hidden aria-hidden="true"></div>
    <div class="v35-chart-caption"><span>${esc(values[0][0])}</span>${values.length>1?`<span>${esc(values.at(-1)[0])}</span>`:''}</div></div>`;
}
function movementLedger(rows){
  const perPage=10;
  const pages=Math.max(1,Math.ceil(rows.length/perPage));
  const current=Math.min(movementPage,pages);
  const recent=rows.slice().reverse().slice((current-1)*perPage,current*perPage);
  const control=(label,page,disabled)=>`<button type="button" data-action="movementPage" data-value="${page}" ${disabled?'disabled':''}>${label}</button>`;
  return ledger(recent)+(pages>1?`<nav class="pagination" aria-label="Páginas das movimentações">
    ${control('← Anterior',current-1,current===1)}<span aria-current="page" tabindex="-1">${current} de ${pages}</span>
    ${control('Próxima →',current+1,current===pages)}</nav>`:'');
}
function showChartPoint(event){
  const point=event.target.closest('[data-chart-date]');
  if(!point)return;
  const chart=point.closest('.v35-trend');
  const tooltip=chart.querySelector('.chart-tooltip');
  tooltip.innerHTML=`<strong>${esc(point.dataset.chartDate)}</strong>
    <p><span>Vendas líquidas</span><b>${esc(point.dataset.chartValue)}</b></p>`;
  tooltip.hidden=false;
  const bounds=chart.getBoundingClientRect();
  const marker=point.getBoundingClientRect();
  const left=marker.left+marker.width/2-bounds.left-tooltip.offsetWidth/2;
  tooltip.style.left=Math.max(0,Math.min(left,bounds.width-tooltip.offsetWidth))+'px';
  tooltip.style.top=Math.max(0,marker.top-bounds.top-tooltip.offsetHeight-10)+'px';
}
function hideChartPoint(event){
  const chart=event.target.closest('[data-chart-date]')?.closest('.v35-trend');
  if(chart)chart.querySelector('.chart-tooltip').hidden=true;
}
document.addEventListener('pointerover',showChartPoint);
document.addEventListener('pointerout',hideChartPoint);
document.addEventListener('focusin',showChartPoint);
document.addEventListener('focusout',hideChartPoint);
function ledger(rows,action){
  return table(['Data','Movimento','Detalhe','Forma','Valor',...(action?['Ações']:[])],rows.map(r=>[esc(r.date),esc(r.kind),esc(r.name||r.client||r.items?.map(i=>i.qty+' × '+i.name).join(', ')||'')+(r.reason?' · '+esc(r.reason):'')+(r.unitCost===undefined?'':' · '+r.qty+' un. × '+money(r.unitCost)),esc(r.method||'—'),money(r.value),...(action?[action(r)]:[])]));
}
const searchText=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const matchesProduct=(p,query)=>[p.name,p.code,p.barcode].some(value=>searchText(value).includes(searchText(query).trim()));
const products=(query=search)=>Object.entries(state.products).filter(([,p])=>!p.archivedAt && matchesProduct(p,query))
  .sort(([,a],[,b])=>a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base',numeric:true}) || a.code.localeCompare(b.code));
const lookup=()=>`<div class="toolbar"><label class="search">Buscar produto<input id="search" value="${esc(search)}" placeholder="Nome, código interno ou código de barras"></label></div>`;
function saleView(){
  return card('Vendas registradas',table(['Data','Forma','Bruto','Taxa','Líquido',''],Object.entries(state.sales).reverse().map(([id,v])=>[esc(v.date),v.method,money(v.value),money(v.fee),money(v.value-v.fee),(v.cancelled?'Cancelada':button('Cancelar','cancel',id))+deleteButton('deleteSale',id)])));
}
async function prepareProductImage(file){
  const url=URL.createObjectURL(file);
  const image=new Image();
  try{
    image.src=url;
    try{await image.decode();}
    catch{throw new Error('Não conseguimos abrir esta foto. Escolha uma imagem JPEG, PNG ou WebP.');}
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('2d',{alpha:false});
    const longestSide=Math.max(image.naturalWidth,image.naturalHeight);
    if(!longestSide || !context)throw new Error('Não conseguimos preparar esta foto.');
    for(const size of [1200,900,640,480]){
      const ratio=Math.min(1,size/longestSide);
      canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
      context.fillStyle='#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);
      for(const quality of [0.84,0.72,0.60]){
        const result=canvas.toDataURL('image/jpeg',quality);
        if(result.startsWith('data:image/jpeg;base64,') && result.length<=420_000)return result;
      }
    }
    throw new Error('Não conseguimos preparar esta foto. Tente selecionar outra imagem.');
  }finally{
    URL.revokeObjectURL(url);
  }
}
function productForm(id='',code=''){
  const p=state.products[id]||{};
  return form('product',input('name','Nome','text',p.name)+input('code','Código interno','text',p.code,'')+input('barcode','Código de barras','text',p.barcode||code,'')+input('description','Descrição','text',p.description,'')+input('category','Categoria','text',p.category||'','')+input('expiry','Vencimento (mês e ano)','month',p.expiry||'','')+input('image','Imagem','file','','accept="image/png,image/jpeg,image/webp"')+currency('cost','Custo unitário',decimal(p.cost))+currency('markup','Markup (%)',decimal(p.markup))+currency('price','Preço de venda',p.price?decimal(p.price):'')+'<output id="margin"></output>','Salvar produto',`data-key="${esc(id)}"`);
}
const catalogFilters={};
const catalogFields={category:'Categoria',code:'Código interno',barcode:'Código de barras',description:'Descrição',stock:'Saldo exato',expiry:'Vencimento',cost:'Custo médio (R$)',price:'Preço (R$)',markup:'Markup efetivo (%)',sold:'Vendido no período'};
function catalogFilterForm(){
  return '<details class="catalog-filters"><summary>Filtros do catálogo</summary><div class="columns">'+
    Object.entries(catalogFields).map(([field,label])=>`<label>${label}<input data-catalog-filter="${field}" type="${field==='expiry'?'month':'text'}" value="${esc(catalogFilters[field]||'')}"></label>`).join('')+
    '</div>'+button('Limpar filtros','clearCatalogFilters')+'</details>';
}
function catalogMatch(id,p,quantities){
  const values={...p,cost:decimal(p.cost),price:decimal(p.price),markup:p.cost?((p.price/p.cost-1)*100).toFixed(2):'',sold:quantities[id]||0};
  return Object.entries(catalogFilters).every(([field,query])=>{
    if(!query)return true;
    if(['stock','cost','price','markup','sold'].includes(field))return values[field]!=='' && Number(String(values[field]).replace(',','.'))===Number(query.trim().replace(',','.'));
    return searchText(values[field]).includes(searchText(query.trim()));
  });
}
function productRows(){
  const r=report(state,start,end);
  return table(['Produto','Código','Categoria','Vencimento','Saldo','Custo médio','Preço','Markup efetivo','Vendido',''],products().filter(([id,p])=>catalogMatch(id,p,r.quantities)).map(([id,p])=>[
    (p.image&&(/^[\/]api\/photo\?id=[a-f0-9]{64}$/.test(p.image)||/^data:image\/(png|jpeg|webp);base64,/.test(p.image))?`<img loading="lazy" class="thumb" src="${esc(p.image)}" alt=""> `:'')+esc(p.name),esc(p.barcode||p.code),esc(p.category||'—'),p.expiry?esc(p.expiry.split('-').reverse().join('/')):'—',p.stock,money(p.cost),money(p.price),p.cost?((p.price/p.cost-1)*100).toFixed(2)+'%':'—',r.quantities[id]||0,button('Editar','edit',id)+button('Histórico','productHistory',id)+button('Excluir','archiveProduct',id)]));
}
function archivedProducts(){
  const excluded=Object.entries(state.products).filter(([,p])=>p.archivedAt);
  if(!excluded.length)return '';
  return card('Produtos excluídos',table(['Produto','Código','Saldo preservado',''],excluded.map(([id,p])=>[
    esc(p.name),esc(p.barcode||p.code),p.stock,button('Restaurar','restoreProduct',id)+button('Histórico','productHistory',id)
  ])));
}
const stockPages={stockBalances:{page:1,size:20},stockMovements:{page:1,size:20},stockLosses:{page:1,size:20}};
function paginateStock(id,rows,label,renderRows){
  const settings=stockPages[id];
  const pages=Math.max(1,Math.ceil(rows.length/settings.size));
  settings.page=Math.min(settings.page,pages);
  const offset=(settings.page-1)*settings.size;
  const options=[20,30,50].map(size=>`<option ${size===settings.size?'selected':''}>${size}</option>`).join('');
  const arrow=(text,delta,disabled)=>`<button type="button" data-action="stockPage" data-value="${id}" data-delta="${delta}" ${disabled?'disabled':''}>${text}</button>`;
  const controls=`<div class="stock-pagination"><span>${rows.length?offset+1:0}–${Math.min(offset+settings.size,rows.length)} de ${rows.length} · Página ${settings.page} de ${pages}</span><div>${arrow('Anterior',-1,settings.page===1)}${arrow('Próxima',1,settings.page===pages)}</div></div>`;
  return `<label class="stock-page-size">${label} por página <select data-stock-size="${id}">${options}</select></label>`+
    renderRows(rows.slice(offset,offset+settings.size))+controls;
}
function stockBalances(){
  return paginateStock('stockBalances',products(),'Produtos',rows=>table(['Produto','Código','Saldo','Custo unitário','Valor em estoque','Ações'],rows.map(([id,p])=>[
    esc(p.name),esc(p.code||p.barcode||'—'),p.stock,money(p.cost),money(p.stock*p.cost),
    button('Ações','stockActions',id)
  ])));
}
function stockMovements(){
  const rows=state.ledger.filter(r=>['Compra','Saída','Ajuste de entrada','Venda','Estorno','Saldo inicial'].includes(r.kind)).slice().reverse();
  return paginateStock('stockMovements',rows,'Movimentações',page=>ledger(page,deleteEntry));
}
function stockLosses(){
  const losses=state.ledger.filter(r=>r.kind==='Saída').slice().reverse();
  const total=losses.reduce((sum,r)=>sum+r.value,0);
  return `<p class="muted">${losses.length} baixas · Prejuízo total a custo: ${money(total)}</p>`+
    paginateStock('stockLosses',losses,'Baixas',rows=>table(['Data','Produto','Motivo','Quantidade','Prejuízo'],
      rows.map(r=>[displayDate(r.date),esc(r.name),esc(r.reason),r.qty,money(r.value)])));
}
const stockListView={stockBalances,stockMovements,stockLosses};
function stockView(){
  const active=Object.values(state.products).filter(item=>!item.archivedAt);
  const history=Object.entries(state.inventories||{}).sort(([a],[b])=>b.localeCompare(a));
  const month=day().slice(0,7);
  return card('Posição de estoque',`<p class="muted">${active.length} produtos · ${active.reduce((sum,item)=>sum+item.stock,0)} unidades · ${money(active.reduce((sum,item)=>sum+item.stock*item.cost,0))} a custo</p>`+
    '<div class="actions">'+button('Exportar Excel','exportProducts')+button('Importar Excel','importProducts')+'</div>'+
    lookup()+`<div id="stockBalances">${stockBalances()}</div>`)+
    card('Inventário mensal',(state.inventories?.[month]?'<p class="muted">A contagem deste mês foi fechada.</p>':button('Contar estoque do mês','inventory'))+
      table(['Mês','Data da contagem','Produtos contados',''],history.map(([key,entry])=>[
        esc(key.split('-').reverse().join('/')),displayDate(entry.date),entry.entries.length,button('Ver contagem','inventoryHistory',key)
      ])))+
    card('Movimentações do estoque',`<div id="stockMovements">${stockMovements()}</div>`)+
    card('Perdas e consumo próprio',`<div id="stockLosses">${stockLosses()}</div>`);
}
function cashView(){
  if(pdv)return card('Aparelho do PDV',`<p>${local.active?'Este aparelho está ativo.':'Ative este aparelho online para começar a operar.'}</p>`+
    button('Sincronizar','sync')+button('Chave de acesso','token'));
  const a=businessAnalysis(state,start,end);
  return card('Movimento financeiro',`<div class="toolbar">${Object.keys(ranges).map(key=>button(key,'range',key)).join('')}
    ${form('range',input('start','De','date',start)+input('end','Até','date',end),'Aplicar')}</div>`+
    table(['Entradas','Saídas','Movimento líquido'],[[money(a.cashIn),money(a.cashOut),money(a.cashNet)]])+
    '<p class="muted"><a class="analysis-link" href="#analise">Consultar DRE e fechamentos mensais ↗</a></p>');
}
function deviceSettings(){
  return card('Celulares',`<p class="muted">Todos os celulares conectados podem operar no mesmo caixa. Um aparelho aparece online quando o PDV aberto se comunica com o servidor. O status muda para offline após 35 segundos sem contato.</p>
    ${devices.length?table(['Aparelho','Status','Última conexão','Caixa',''],devices.map(device=>[
      esc(device.name||'Celular '+device.id.slice(0,8)),
      `<span class="device-presence ${device.online?'is-online':''}">${device.online?'Online':'Offline'}</span>`,
      device.last_seen?esc(new Date(device.last_seen).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})):'Sem registro',
      device.active?'Aparelho ativo':'—',
      button('Renomear','renameDevice',device.id)
    ])):'<p>Nenhum celular registrado. Abra o PDV no celular e conecte-se para ele aparecer aqui.</p>'}`);
}
function settingsView(){
  const management=account?card('Usuários',
    form('userCreate',input('email','E-mail','email')+input('password','Senha inicial','password','','required minlength="8" maxlength="128" autocomplete="new-password"'),'Cadastrar usuário')+
    table(['E-mail','Ações'],users.map(user=>[
      esc(user.email),
      button('Trocar senha','userPassword',user.id)+(user.id!==account.id?button('Excluir','userDelete',user.id):'')
    ]))):'';
  return card('Minha conta',`<p>${esc(account?.email)}</p><div class="actions">${button('Alterar minha senha','userPassword',account?.id)}${button('Sair','logout')}</div>`)+management+deviceSettings()+(account?card('Apagar dados de teste',`<p>Exclui definitivamente produtos, estoque, vendas, compras, despesas, taxas e fechamentos com seus PDFs. Mantém usuários, senhas e celulares cadastrados. Não gera estornos.</p><div class="actions">${button('Zerar sistema','resetSystem')}</div>`):'');
}
function loginView(){
  return `<div class="login-shell">
    <div class="login-art" aria-hidden="true">
      <div class="login-orbits">
        <i class="login-orbit"></i><i class="login-orbit"></i><i class="login-orbit"></i><i class="login-orbit"></i>
        <div class="login-phone">
          <div class="login-phone-screen">
            <strong>Bem-vindo<br>ao MR. Água</strong>
            <span>E-mail</span><div class="login-phone-field"></div>
            <span>Senha</span><div class="login-phone-field"></div>
            <div class="login-phone-submit">Entrar</div>
          </div>
        </div>
      </div>
    </div>
    <div class="login-card">
      <h2>Bem-vindo ao MR. Água</h2>
      <p class="login-caption">Entre com seu e-mail e senha.</p>
      ${form('login',
        input('email','E-mail','email','','required autocomplete="username" placeholder="Seu e-mail"')+
        `<div class="login-password">${input('password','Senha','password','','required autocomplete="current-password" maxlength="128" placeholder="Sua senha"')}
          <button type="button" data-action="toggleLoginPassword" aria-label="Mostrar senha"><span aria-hidden="true"></span></button>
        </div>`,'Entrar')}
    </div>
  </div>`;
}
function receivable(){
  const rows=Object.entries(state.sales).filter(([,v])=>!v.cancelled && (v.method==='Fiado'?v.value>v.received:['Crédito','Débito'].includes(v.method)&&!v.settled));
  return card('Valores a receber',table(['Venda','Cliente / forma','Saldo previsto',''],rows.map(([id,v])=>[esc(v.date),esc(v.client||v.method),money(v.method==='Fiado'?v.value-v.received:v.value-v.fee),button(v.method==='Fiado'?'Registrar recebimento':'Confirmar repasse','receive',id)])))+card('Recebimentos registrados',ledger(state.ledger.filter(r=>['Repasse','Recebimento fiado'].includes(r.kind)).slice().reverse()));
}
function recurringForm(key=''){
  const r=state.recurring[key]||{};
  const currentDay=day();
  return form('recurring',input('name','Descrição','text',r.name)+input('category','Categoria','text',r.category)+
    currency('value','Valor mensal',r.value?decimal(r.value):'')+
    input('firstDue','Primeiro vencimento','date',r.firstDue>=currentDay?r.firstDue:'',`required min="${currentDay}"`)+
    '<p class="muted">O dia se repete a cada mês. Nos meses mais curtos, vence no último dia.</p>',
    'Salvar custo fixo',`data-key="${esc(key)}"`);
}
function expenseForm(key=''){
  const r=state.recurring[key]||{};
  const currentDay=day();
  const due=key?recurringOccurrences({recurring:{[key]:r},ledger:state.ledger},currentDay,dateOffset(currentDay,366))[0]?.due:'';
  return form('expense',input('name','Descrição','text',r.name)+input('category','Categoria','text',r.category)+currency('value','Valor',r.value?decimal(r.value):'')+
    input('date','Data do lançamento','date',due||currentDay)+input('due','Data de vencimento','date',due||'','')+
    payment(methods.slice(0,4))+check('paid','Pago'),'Registrar despesa',`data-key="${esc(key)}"`);
}
const deleteLabels={deleteExpense:'despesa',deletePayment:'pagamento',deletePurchase:'compra',deleteSale:'venda',deleteRecurring:'custo mensal'};
const deleteButton=(type,id)=>account?button('Excluir '+deleteLabels[type],type,id):'';
const deleteEntry=r=>{
  const type={Despesa:'deleteExpense',Pagamento:'deletePayment',Compra:'deletePurchase',Venda:'deleteSale',Estorno:'deleteSale'}[r.kind];
  return type?deleteButton(type,r.sale||r.id):'';
};
function expenses(){
  const payments=new Set(state.ledger.filter(r=>r.kind==='Pagamento').map(r=>r.target));
  const outstanding=state.ledger.filter(r=>['Compra','Despesa'].includes(r.kind)&&!r.paid&&!payments.has(r.id));
  return `<div class="columns">${card('Despesa avulsa',expenseForm())}${card('Novo custo mensal',recurringForm())}</div>`+
    card('Custos mensais',table(['Descrição','Categoria','Valor mensal','Vencimento',''],Object.entries(state.recurring).map(([id,r])=>[
      esc(r.name),esc(r.category),money(r.value),r.firstDue?`Dia ${Number(r.firstDue.slice(-2))} · desde ${displayDate(r.firstDue)}`:'Definir vencimento',
      button('Editar','editRecurring',id)+button('Gerar lançamento','expense',id)+deleteButton('deleteRecurring',id)
    ]))+'<p><a class="analysis-link" href="#analise">Consultar previsão de despesas →</a></p>')+
    card('Compras e despesas a pagar',table(['Data','Vencimento','Tipo','Descrição','Valor',''],outstanding.map(r=>[displayDate(r.date),displayDate(r.due),r.kind,esc(r.name),money(r.value),button('Registrar pagamento','pay',r.id)+deleteEntry(r)])))+
    card('Histórico',ledger(state.ledger.filter(r=>['Despesa','Pagamento'].includes(r.kind)).slice().reverse(),
      deleteEntry));
}
function render(){
  if(pdv){renderPdv();return;}
  document.body.classList.toggle('login-page',admin && needsLogin);
  if(admin && needsLogin){
    if(!$('view').querySelector('.login-shell'))$('view').innerHTML=loginView();
    return;
  }
  if(peer)$('pdv-link').href=peer;
  const page=route();
  $('context').textContent='MR. Água · GESTÃO';
  $('title').textContent=routes[page][1];
  const nav=$('nav');
  if(!nav.children.length)nav.innerHTML=Object.entries(routes).map(([key,[path,label]])=>`
    <a href="#${key}" aria-label="${label}" title="${label}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>
      <span class="rail-label" aria-hidden="true">${esc(label)}</span>
    </a>`).join('');
  nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
  nav.querySelector(`[href="#${page}"]`).setAttribute('aria-current','page');
  if(admin && !adminReady){$('view').innerHTML=`<p class="loading-state">${loadingContent('Carregando dados da loja…')}</p>`;return;}
  $('view').innerHTML={
    configuracoes:settingsView,
    painel:dashboard,analise:businessView,venda:saleView,estoque:stockView,caixa:cashView,receber:receivable,despesas:expenses,
    produtos:()=>card('Catálogo',lookup()+catalogFilterForm()+'<div class="actions">'+button('Novo produto','edit')+button('Exportar Excel','exportProducts')+button('Importar Excel','importProducts')+'</div>'+`<p class="muted">Volumes de ${start} a ${end}</p><div id="productRows">${productRows()}</div>`)+archivedProducts(),
    taxas:()=>`<div class="columns">${['Crédito','Débito'].map(m=>card(m,form('rate',currency('bps','Taxa percentual',decimal(state.rates[m]?.bps))+currency('fixed','Taxa fixa por operação',decimal(state.rates[m]?.fixed)),'Salvar taxa',`data-key="${m}"`))).join('')}</div>`
  }[page]();
  status();
}
function renderPdv(){
  document.body.classList.add('pdv');
  $('context').textContent='MR. Água · PDV';
  $('title').textContent=flow || 'Ponto de venda';
  $('pdv-link').hidden=true;
  const sync=$('sync');
  if(sync.parentNode!==$('view').parentNode)$('view').after(sync);
  const product=state.products[productKey];
  const qty=input('qty','Quantidade','number',1,'required min="1" step="1"');
  if(!flow){
    $('view').innerHTML=`<div class="pdv-home">
      <div class="pdv-actions">
        ${button('<span aria-hidden="true">↗</span><div>Venda<small>Registrar saída de produtos</small></div>','pdvStart','Venda')}
        ${button('<span aria-hidden="true">＋</span><div>Entrada<small>Receber mercadoria</small></div>','pdvStart','Entrada')}
      </div>
      ${button('Total de Vendas','pdvSalesTotals')}
      <div class="pdv-device"><p>Aparelho ${local.active?'ativo':'inativo'}</p>${button('Configurar aparelho','pdvSetup')}</div>
      ${native?'':`<a class="pdv-admin-link" href="${esc(peer||'/')}">Painel de gestão ↗</a>`}
    </div>`;
  }else{
    const back=button('← Menu principal','pdvHome');
    let content;
    if(product){
      const summary=`<p class="pdv-product">${esc(product.name)}</p><p class="muted">${esc(product.description)} · Saldo: ${product.stock} un.</p>`;
      if(flow==='Entrada'){
        content=summary+form('in',qty+currency('cost','Valor de compra por unidade',decimal(product.lastCost??product.cost))+payment(methods.slice(0,4))+check('paid','Compra paga'),'Confirmar entrada',`data-key="${esc(productKey)}"`);
      }else{
        const operation=`<fieldset class="operation-options"><legend>Operação</legend>
          ${['Venda','Consumo próprio','Fiado'].map((value,index)=>
            `<label><input type="radio" name="operation" value="${value}" ${index===0?'checked':''}> ${value}</label>`).join('')}
        </fieldset>`;
        content=summary+form('pdvSale',qty+currency('price','Valor de venda por unidade',decimal(product.price))+operation+
          `<div id="pdv-payment">${payment(methods.slice(0,4))}</div><div id="pdv-client" hidden>${input('client','Cliente','text','','')}</div><p id="pdv-total" class="amount">Total ${money(product.price)}</p>`,'Confirmar e sair',`data-key="${esc(productKey)}"`);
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
    input('description','Descrição','text','','')+input('category','Categoria','text','','')+input('expiry','Vencimento (mês e ano)','month','','')+input('image','Imagem','file','','accept="image/png,image/jpeg,image/webp"')+
    currency('cost','Valor de compra por unidade')+currency('price','Valor de venda por unidade')+currency('markup','Markup (%)')+
    '<output></output>'+input('qty','Quantidade','number','','required min="1" step="1"')+payment(methods.slice(0,4))+check('paid','Compra paga');
  dialog('Novo produto',form('newEntry',body,'Cadastrar e confirmar entrada'));
}
function dialog(title,content){
  $('dialog').innerHTML=`<div class="dialoghead"><h2>${title}</h2>${button('Fechar','dismiss')}</div>${content}`;
  if(!$('dialog').open)$('dialog').showModal();
}
let scannerLoad;
let cameraStream, cameraExpiry;
function releaseCamera(){
  clearTimeout(cameraExpiry);
  cameraStream?.getTracks().forEach(track=>track.stop());
  cameraStream=undefined;
}
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)return;
  releaseCamera();
  if($('camera') && $('dialog').open)$('dialog').close();
});
window.addEventListener('pagehide',releaseCamera);

function loadScanner(){
  if(window.ZXingBrowser)return Promise.resolve();
  scannerLoad??=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/scanner.js';
    script.onload=resolve;
    script.onerror=()=>{script.remove();reject(new Error('Não foi possível carregar o leitor.'));};
    document.head.append(script);
  }).catch(error=>{scannerLoad=undefined;throw error;});
  return scannerLoad;
}
async function scan(){
  if(native){
    const code=await bridge('scan');
    if(code?.manual){manual=true;render();}else if(code)consumeBarcode(code);
    return;
  }
  dialog('Ler código de barras',`<video id="camera" muted playsinline></video><p id="camera-status" class="loading-state" role="status">${loadingContent('Abrindo câmera…')}</p>`+(pdv?button('Fazer manualmente','pdvManual'):''));
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('Câmera indisponível. Use a opção manual.');
  const video=$('camera');
  const modal=$('dialog');
  const isCurrent=()=>modal.open && $('camera')===video;
  clearTimeout(cameraExpiry);
  const reusable=cameraStream?.getVideoTracks().some(track=>track.readyState==='live');
  const stream=reusable?cameraStream:await navigator.mediaDevices.getUserMedia({
    audio:false,video:{facingMode:{ideal:'environment'}}
  });
  if(!isCurrent() || document.hidden){
    if(cameraStream===stream)releaseCamera();
    else stream.getTracks().forEach(track=>track.stop());
    return;
  }
  cameraStream=stream;
  stream.getVideoTracks().forEach(track=>{track.enabled=true;});
  video.srcObject=stream;
  let controls, finished=false;
  function stopReading(keepPermission=false){
    if(finished)return;
    finished=true;
    modal.removeEventListener('close',onClose);
    controls?.stop();
    video.pause();
    video.srcObject=null;
    if(cameraStream!==stream)return;
    if(keepPermission){
      stream.getVideoTracks().forEach(track=>{track.enabled=false;});
      cameraExpiry=setTimeout(releaseCamera,60000);
    }else releaseCamera();
  }
  const onClose=()=>stopReading();
  modal.addEventListener('close',onClose);
  try{
    await loadScanner();
    if(!isCurrent() || cameraStream!==stream){stopReading();return;}
    const reader=new ZXingBrowser.BrowserMultiFormatReader();
    controls=await reader.decodeFromVideoElement(video,(result,_,controller)=>{
      if(!result || finished || !isCurrent())return;
      controls=controller;
      stopReading(pdv);
      modal.close();
      consumeBarcode(result.getText());
    });
    if(finished || !isCurrent() || cameraStream!==stream){
      controls.stop();
      stopReading();
      return;
    }
    const status=$('camera-status');
    status.classList.remove('loading-state');
    status.textContent='Aponte para o código de barras.';
  }catch(error){
    stopReading();
    if(isCurrent())throw error;
  }
}
function consumeBarcode(code){
  const id=Object.keys(state.products).find(k=>!state.products[k].archivedAt && state.products[k].barcode===code);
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
  if(e.target.id==='inventory-search'){
    for(const field of e.target.form.querySelectorAll('[data-expected]')){
      const key=field.name.slice(6);
      field.closest('tr').hidden=!matchesProduct(state.products[key]||{},e.target.value);
    }
  }
  const el=e.target;
  if(el.dataset.catalogFilter){
    catalogFilters[el.dataset.catalogFilter]=el.value;
    $('productRows').innerHTML=productRows();
  }
  if(el.id==='search'){
    search=el.value;
    if($('pdv-results'))$('pdv-results').innerHTML=manualResults();
    if($('productRows'))$('productRows').innerHTML=productRows();
    if($('stockBalances')){
      stockPages.stockBalances.page=1;
      $('stockBalances').innerHTML=stockBalances();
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
  const stockList=e.target.dataset.stockSize;
  if(stockList && Object.hasOwn(stockPages,stockList)){
    stockPages[stockList]={page:1,size:Number(e.target.value)};
    $(stockList).innerHTML=stockListView[stockList]();
    $(stockList).querySelector('select').focus();
  }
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
  if(el.disabled || (busy && action==='dismiss'))return;
  const labels={activate:'Ativando…',release:'Liberando…',sync:'Sincronizando…',exportProducts:'Gerando Excel…',productTemplate:'Gerando modelo…'};
  const finish=labels[action]?pending(el,labels[action]):null;
  try{
    switch(action){
      case 'clearCatalogFilters':
        for(const field of Object.keys(catalogFilters))delete catalogFilters[field];
        for(const field of document.querySelectorAll('[data-catalog-filter]'))field.value='';
        $('productRows').innerHTML=productRows();
        break;
      case 'pdvSalesTotals': {
        const date=day();
        const monthStart=date.slice(0,7)+'-01';
        dialog('Total de Vendas',table(['Período','Vendas após estornos'],[
          ['Hoje · '+displayDate(date),money(report(state,date,date).sold)],
          ['Este mês · '+date.slice(0,7).split('-').reverse().join('/'),money(report(state,monthStart,date).sold)]
        ]));
        break;
      }

      case 'stockActions':
        dialog(esc(state.products[value].name),'<div class="stock-action-list">'+[
          ['Entrada','stockIn'],['Saída','stockOut'],['Ajustar saldo','stockAdjust'],
          ['Definir saldo inicial','initialStock'],['Histórico','productHistory']
        ].map(([name,type])=>button(name,type,value)).join('')+'</div>');
        break;
      case 'stockPage': {
        if(!Object.hasOwn(stockPages,value))break;
        stockPages[value].page=Math.max(1,stockPages[value].page+Number(el.dataset.delta));
        const list=$(value);
        list.innerHTML=stockListView[value]();
        list.querySelector('select').focus({preventScroll:true});
        list.scrollIntoView({block:'nearest'});
        break;
      }
      case 'exportProducts':
      case 'productTemplate': {
        const {downloadProducts}=await import('./products-excel.mjs');
        await downloadProducts(products('').map(([,item])=>item),action==='productTemplate');
        break;
      }
      case 'importProducts':
        dialog('Importar produtos do Excel',button('Baixar planilha de exemplo','productTemplate')+form('importProducts',
          '<p>Use um código interno novo para cada produto. O saldo inicial entra no estoque sem registrar compra.</p><label>Planilha preenchida<input type="file" name="workbook" accept=".xlsx" required></label>',
          'Importar planilha'));
        break;
      case 'toggleLoginPassword': {
        const password=el.form.elements.password;
        const show=password.type==='password';
        password.type=show?'text':'password';
        el.setAttribute('aria-label',show?'Ocultar senha':'Mostrar senha');
        break;
      }
      case 'resetSystem':
        dialog('Zerar sistema',form('resetSystem',`<p>Esta ação é definitiva. Filas antigas dos celulares serão descartadas ao reconectar. Usuários e acessos serão mantidos.</p>`+input('confirmation','Digite ZERAR SISTEMA','text','','required autocomplete="off"'),'Apagar todos os dados de teste'));
        break;
      case 'renameDevice': {
        const device=devices.find(item=>item.id===value);
        if(!device)return;
        dialog('Renomear celular',form('renameDevice',input('name','Nome do aparelho','text',device.name,'required maxlength="60"'),'Salvar nome',`data-key="${esc(device.id)}"`));
        break;
      }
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
      case 'monthlyClose': {
        const today=day();
        const current=today.slice(0,7);
        const limit=dateOffset(today,1).slice(0,7)!==current?current:dateOffset(current+'-01',-1).slice(0,7);
        const month=analysisEnd.slice(0,7)>limit?limit:analysisEnd.slice(0,7);
        dialog('Fechar mês',form('monthlyClose',input('month','Mês de referência','month',month,`required max="${limit}"`)+
          '<p class="muted">O fechamento usa o mês inteiro e guarda o resultado e o PDF. Lançamentos posteriores não alteram a cópia salva.</p>',
          'Confirmar fechamento'));
        break;
      }
      case 'stockIn':
      case 'stockOut':
      case 'initialStock': {
        const product=state.products[value];
        dialog('Definir saldo inicial',form('initialStock','<p>Define o saldo total disponível sem registrar compra, pagamento ou perda.</p>'+input('qty','Saldo total','number',product.stock,'required min="0" step="1"'),'Salvar saldo',`data-key="${esc(value)}" data-expected="${product.stock}"`));
        break;
      }
      case 'stockAdjust': {
        const product=state.products[value];
        const quantity=input('qty',action==='stockAdjust'?'Saldo contado':'Quantidade','number',action==='stockAdjust'?product.stock:1,
          action==='stockAdjust'?'required min="0" step="1"':'required min="1" step="1"');
        const description=`<p>${esc(product.name)} · Saldo atual ${product.stock} un.</p>`;
        const attrs=`data-key="${esc(value)}" data-expected="${product.stock}"`;
        if(action==='stockIn')dialog('Entrada de estoque',form('in',description+quantity+
          currency('cost','Custo de compra por unidade',decimal(product.lastCost??product.cost))+
          payment(methods.slice(0,4))+check('paid','Compra paga'),'Confirmar entrada',attrs));
        else dialog(action==='stockOut'?'Saída de estoque':'Ajustar saldo',
          form(action==='stockOut'?'out':'stockAdjust',description+quantity+(action==='stockOut'?select('reason','Motivo da baixa',['Vencimento','Dano / avaria','Extravio','Consumo próprio','Outra perda']):input('reason','Motivo')),'Confirmar',attrs));
        break;
      }
      case 'inventory': {
        const rows=products('');
        if(!rows.length)throw new Error('Cadastre um produto para iniciar o inventário.');
        dialog('Inventário de '+day().slice(0,7).split('-').reverse().join('/'),form('inventory',
          '<p class="muted">Informe a contagem de todos os produtos. Ao fechar, o sistema aplica as diferenças aos saldos.</p><label>Buscar no inventário<input id="inventory-search" type="search" placeholder="Nome, código interno ou código de barras"></label>'+
          table(['Produto','Saldo no sistema','Contagem física'],rows.map(([key,item])=>[
            esc(item.name),item.stock,`<input aria-label="Contagem de ${esc(item.name)}" name="count-${esc(key)}" data-expected="${item.stock}" type="number" min="0" step="1" required>`
          ])),'Fechar inventário'));
        break;
      }
      case 'inventoryHistory': {
        const saved=state.inventories?.[value];
        if(saved)dialog('Inventário '+esc(value),table(['Produto','Saldo anterior','Contagem','Diferença'],
          saved.entries.map(entry=>[esc(entry.name),entry.previous,entry.qty,entry.difference])));
        break;
      }
      case 'userPassword':
        dialog('Trocar senha',form('userPassword',input('password','Nova senha','password','','required minlength="8" maxlength="128" autocomplete="new-password"'),
          'Salvar senha',`data-key="${esc(value)}"`));break;
      case 'userDelete': {
        const user=users.find(item=>item.id===value);
        if(user)dialog('Excluir usuário',form('userDelete',`<p>Remover o acesso de <strong>${esc(user.email)}</strong>?</p>`,
          'Excluir usuário',`data-key="${esc(value)}"`));
        break;
      }
      case 'logout':
        await api('auth',{action:'logout'});showLogin();break;
      case 'scan': await scan();break;
      case 'dismiss': $('dialog').close();break;
      case 'edit': barcode='';dialog(value?'Editar produto':'Novo produto',productForm(value)+(value?button('Excluir produto','archiveProduct',value):''));break;
      case 'archiveProduct': {
        const product=state.products[value];
        if(!product || product.archivedAt)return;
        const stock=product.stock>0?` O saldo de ${product.stock} un. ficará registrado e voltará ao catálogo se você restaurar o produto.`:'';
        dialog('Excluir produto',form('archiveProduct',`<p><strong>${esc(product.name)}</strong> será retirado do catálogo e do PDV. O histórico será preservado.${stock}</p>`,'Confirmar exclusão',`data-key="${esc(value)}"`));
        break;
      }
      case 'restoreProduct':
        dialog('Restaurar produto',form('restoreProduct',`<p><strong>${esc(state.products[value].name)}</strong> voltará ao catálogo e ao PDV.</p>`,'Confirmar restauração',`data-key="${esc(value)}"`));
        break;
      case 'productHistory': dialog(esc(state.products[value].name),ledger(state.ledger.filter(r=>r.key===value||r.items?.some(i=>i.key===value))));break;
      case 'range': [start,end]=ranges[value];dashboardPreset=value;movementPage=1;render();break;
      case 'movementPage':
        movementPage=Number(value);
        render();
        document.querySelector('.pagination [aria-current]')?.focus();
        break;
      case 'dismissNotice': notice();break;
      case 'analysisPreset': [analysisStart,analysisEnd]=ranges[value];render();break;
      case 'expensePreset': [forecastStart,forecastEnd]=expensePeriod(value);render();break;
      case 'cashDueIn':
      case 'cashDueOut': {
        const incoming=action==='cashDueIn';
        const row=incoming?state.sales[value]:state.ledger.find(item=>item.id===value);
        if(!row)throw new Error('Compromisso não encontrado.');
        dialog(incoming?'Data prevista do recebimento':'Data prevista do pagamento',form('scheduleCash',
          input('due','Data prevista','date',row.due||'','')+'<p class="muted">Deixe em branco para retirar a data prevista.</p>',
          'Salvar data',`data-key="${esc(value)}" data-direction="${incoming?'in':'out'}"`));
        break;
      }
      case 'detail': {
        const r=report(state,start,end);
        if(value==='Pendências') location.hash='receber';
        else dialog(value,ledger(r.rows.filter(x=>value==='Venda'?['Venda','Estorno'].includes(x.kind):value==='Recebimentos'?['Repasse','Recebimento fiado','Reembolso'].includes(x.kind)||(x.kind==='Venda'&&['Pix','Dinheiro'].includes(x.method)):['Venda','Estorno','Saída','Despesa'].includes(x.kind))));
        break;
      }
      case 'expense': dialog('Lançar custo mensal',expenseForm(value));break;
      case 'deleteExpense':
      case 'deletePayment':
      case 'deletePurchase':
      case 'deleteSale':
      case 'deleteRecurring': {
        const label='Excluir '+deleteLabels[action];
        const details={deleteExpense:'Também remove o pagamento associado.',deletePayment:'A despesa ou compra voltará a ficar em aberto.',deletePurchase:'Remove a compra e seu pagamento e ajusta o estoque.',deleteSale:'Remove a venda e seus recebimentos e repõe o estoque, quando aplicável.',deleteRecurring:'Interrompe os lançamentos futuros. As despesas já lançadas podem ser excluídas individualmente.'};
        dialog(label,form(action,'<p>'+details[action]+'</p>','Confirmar exclusão','data-key="'+esc(value)+'"'));
        break;
      }
      case 'deletePaidExpense': {
        const expense=state.ledger.find(row=>row.kind==='Despesa' && row.id===value);
        if(!expense)break;
        const recurring=expense.recurring?' Os próximos meses do custo fixo continuam programados.':'';
        dialog('Excluir despesa paga',form('deletePaidExpense',
          `<p>Excluir <strong>${esc(expense.name)}</strong> de <strong>${money(expense.value)}</strong>?</p>
          <p class="muted">O lançamento e o pagamento serão removidos do caixa e do DRE em aberto. PDFs de fechamentos já salvos preservam os valores originais.${recurring}</p>`,
          'Confirmar exclusão',`data-key="${esc(value)}"`));
        break;
      }
      case 'editRecurring': dialog('Editar custo mensal',recurringForm(value));break;
      case 'pay': dialog('Registrar pagamento',form('pay',input('date','Data do pagamento','date',day())+payment(methods.slice(0,4)),'Confirmar pagamento',`data-key="${esc(value)}"`));break;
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
      case 'token': dialog('Chave de acesso',form('token',input('token','Chave','password','','required autocapitalize="none" autocorrect="off" spellcheck="false"'),'Conectar'));break;
    }
  }catch(error){
    if(pdv && ['scan','pdvStart'].includes(action)){
      if($('dialog').open)$('dialog').close();
      manual=true;render();
    }else if(action==='scan'&&$('dialog').open)$('dialog').close();
    notice(error.message,true);
  }finally{finish?.();}
});
const instantForms=new Set(['range','analysisRange','expenseForecast','cashPlan','analysisSort']);
$('dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
document.addEventListener('submit',async e=>{
  e.preventDefault();
  if(busy)return;
  busy=true;
  const f=e.target, d=Object.fromEntries(new FormData(f)), key=f.dataset.key, type=f.dataset.type;
  const control=e.submitter || f.querySelector('button[type="submit"]');
  const finish=instantForms.has(type)?null:pending(control,type==='token'||type==='login'?'Entrando…':'Salvando…');
  if(finish)f.setAttribute('aria-busy','true');
  try{
    if(type==='resetSystem'){
      const result=await api('reset',{confirmation:d.confirmation});
      await update(v=>({...v,base:result.state,updated:result.updated,queue:[]}));
      savedMonths=[];
      $('dialog').close();render();notice('Sistema zerado. Os usuários e acessos foram mantidos.');
      return;
    }
    if(type==='login'){
      await api('auth',{action:'login',email:d.email,password:d.password});
      needsLogin=false;
      render();
      await sync();
      render();
      return;
    }
    if(type==='monthlyClose'){
      const record=await api('monthly',{month:d.month});
      savedMonths=[record,...savedMonths.filter(item=>item.month!==record.month)].sort((a,b)=>b.month.localeCompare(a.month));
      $('dialog').close();
      render();
      notice('Fechamento salvo. O PDF está em Fechamentos mensais.');
      return;
    }
    if(['userCreate','userPassword','userDelete'].includes(type)){
      const actions={userCreate:'create',userPassword:'password',userDelete:'delete'};
      await api('users',{...d,id:key,action:actions[type]});
      if(account)users=await api('users',{action:'list'});
      if($('dialog').open)$('dialog').close();
      render();
      notice('Usuários atualizados.');
      return;
    }
    if(type==='renameDevice'){
      const result=await api('sync',{renameDevice:{id:key,name:d.name}});
      devices=result.devices;
      $('dialog').close();
      render();notice('Nome atualizado.');
      return;
    }
    if(type==='range'){
      dashboardPreset='';movementPage=1;
      if(d.start>d.end)throw new Error('A data final deve ser igual ou posterior à inicial.');
      start=d.start;end=d.end;render();return;
    }
    if(type==='analysisRange'){
      if(d.start>d.end)throw new Error('A data final deve ser igual ou posterior à inicial.');
      analysisStart=d.start;analysisEnd=d.end;render();return;
    }
    if(type==='expenseForecast'){
      if(d.start>d.end)throw new Error('A data final deve ser igual ou posterior à inicial.');
      forecastStart=d.start;forecastEnd=d.end;render();return;
    }
    if(type==='cashPlan'){planning={balance:d.balance,reserve:d.reserve,collect:d.collect};render();return;}
    if(type==='analysisSort'){sortProducts=d.sort;render();return;}
    if(type==='token'){
      const token=d.token.trim();
      if(!token)throw new Error('Digite a chave de acesso.');
      let snapshot;
      try{
        snapshot=await api('state',undefined,token);
      }catch(error){
        if(error.status===401)throw new Error('Chave incorreta. Confira a digitação e tente novamente.');
        throw new Error('Não foi possível conectar. Confira a internet e tente novamente.');
      }
      localStorage.setItem('loja-access',token);
      await update(v=>v.queue.length?v:{...v,base:snapshot.state,updated:snapshot.updated,active:snapshot.device===v.device});
      render();
      if(pdv){
        const message=local.active?'Conectado. Este aparelho já está ativo.':

          'Conectado. Este aparelho está pronto para operar.';
        dialog('Configurar caixa',`<p class="notice" role="status">${message}</p>`+cashView());
      }else{
        $('dialog').close();
        notice('Conectado. Os dados da loja estão disponíveis.');
      }
      return;
    }
    let data={...d,key};
    if(type==='importProducts'){
      const {readProducts}=await import('./products-excel.mjs');
      data={rows:await readProducts(d.workbook)};
    }
    if(type==='inventory')data={entries:[...f.querySelectorAll('[data-expected]')].map(field=>({
      key:field.name.slice(6),expected:Number(field.dataset.expected),qty:Number(field.value)
    }))};
    if(['stockAdjust','initialStock'].includes(type))data.expected=Number(f.dataset.expected);
    for(const name of ['cost','price','value','bps','fixed','markup'])if(name in d)data[name]=cents(d[name]);
    if('qty' in d)data.qty=Number(d.qty);
    if(type==='rate')data.method=key;
    if(type==='expense')data.recurring=key||undefined;
    if(type==='scheduleCash'){data.target=key;data.direction=f.dataset.direction;}
    if(type==='pay')data.target=key;
    if(['cancel','creditPayment','settle'].includes(type))data.sale=key;
    if(['product','newEntry'].includes(type)){
      delete data.image;
      if(d.image.size){
        control.innerHTML=loadingContent('Preparando foto…');
        try{data.image=await prepareProductImage(d.image);}
        finally{control.innerHTML=loadingContent('Salvando…');}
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
  }finally{finish?.();f.removeAttribute('aria-busy');busy=false;}
});
window.addEventListener('hashchange',()=>{
  search='';selected='';render();
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
    $('view').animate([{opacity:.55,transform:'translateY(9px)'},{opacity:1,transform:'translateY(0)'}],
      {duration:280,easing:'cubic-bezier(.2,.7,.2,1)'});
  }
  void loadAdminPage();
});
window.addEventListener('online',sync);
window.addEventListener('offline',status);
setInterval(()=>{if(!needsLogin)void sync();},10000);
render();void sync();
if(!native && mode!=='admin' && 'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(error=>notice('Preparação offline: '+error.message,true));
