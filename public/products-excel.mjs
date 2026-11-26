const columns=['Nome','Código interno','Código de barras','Descrição','Custo (R$)','Preço (R$)','Saldo inicial','Validade (AAAA-MM)'];
let library;
async function workbook(){
  if(!library)library=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/excel.js';
    script.onload=resolve;
    script.onerror=()=>{library=null;script.remove();reject(new Error('Não foi possível carregar o Excel.'));};
    document.head.append(script);
  });
  await library;
  return new globalThis.ExcelJS.Workbook();
}
export async function downloadProducts(items,example=false){
  const book=await workbook();
  const sheet=book.addWorksheet('Produtos');
  sheet.columns=columns.map((header,i)=>({header,width:i===0?32:23}));
  for(const i of [2,3,8])sheet.getColumn(i).numFmt='@';
  sheet.getRow(1).font={bold:true};
  sheet.addRows(example?[['Produto de exemplo','EX-001','','',4.50,7,0,'']]:items.map(p=>[
    p.name,p.code,p.barcode,p.description,p.cost/100,p.price/100,p.stock,p.expiry||''
  ]));
  const url=URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const link=document.createElement('a');
  link.href=url;link.download=example?'modelo-produtos.xlsx':'produtos.xlsx';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function readProducts(file){
  if(!file?.size || file.size>2_000_000)throw new Error('Selecione uma planilha .xlsx de até 2 MB.');
  const book=await workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet=book.getWorksheet('Produtos');
  if(!sheet || !columns.every((name,i)=>sheet.getRow(1).getCell(i+1).text.trim()===name))
    throw new Error('Use a aba Produtos e os cabeçalhos do modelo.');
  const rows=[];
  sheet.eachRow((row,index)=>{
    if(index===1)return;
    const [name,code,barcode,description,costText,priceText,stockText,expiry]=columns.map((_,i)=>row.getCell(i+1).text.trim());
    if(!name && !code && !costText && !priceText && !stockText && !barcode && !description && !expiry)return;
    const cents=value=>/^\d+(?:[.,]\d{1,2})?$/.test(value)?Math.round(Number(value.replace(',','.'))*100):NaN;
    const cost=cents(costText),price=cents(priceText);
    if(!name || !code || !Number.isFinite(cost) || !(price>0) || (stockText && !/^\d+$/.test(stockText)))
      throw new Error('Linha '+index+': revise nome, código, custo, preço e saldo.');
    rows.push({name,code,barcode,description,cost,price,stock:Number(stockText||0),expiry,markup:cost?Math.max(0,Math.round((price/cost-1)*10000)):0});
  });
  return rows;
}
