import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {businessAnalysis} from './public/core.mjs';

const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export function monthlySummary(state,month){
  const start=month+'-01';
  const next=new Date(start);
  next.setUTCMonth(next.getUTCMonth()+1,0);
  const end=next.toISOString().slice(0,10);
  const report=businessAnalysis(state,start,end);
  const lines=[
    ['Vendas brutas',report.gross],['Estornos',-report.refunds],['Receita líquida',report.sold],
    ['Custo dos produtos vendidos',-report.cost],['Taxas de venda',-report.fee],
    ['Lucro antes das despesas',report.contribution],['Despesas fixas',-report.fixed],
    ['Despesas avulsas',-report.variable],['Perdas e consumo próprio',-report.loss],
    ['Diferença em repasses',report.payoutVariance],['Resultado gerencial',report.result]
  ];
  const cash=[['Entradas',report.cashIn],['Compras de estoque pagas',-report.paidPurchases],
    ['Despesas pagas',-report.paidExpenses],['Reembolsos',-report.cashRefunds],['Movimento líquido',report.cashNet]];
  return {start,end,result:report.result,lines,cash};
}

export async function monthlyPdf(summary,month,closed){
  const pdf=await PDFDocument.create();
  pdf.setTitle('MR. Água - DRE '+month);
  const page=pdf.addPage([595,842]);
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const blue=rgb(.09,.21,.36), muted=rgb(.31,.39,.49);
  const date=value=>value.split('-').reverse().join('/');
  const write=(text,x,y,size=11,face=font,color=blue)=>page.drawText(text,{x,y,size,font:face,color});
  write('MR. Água',46,782,24,bold);
  write('DRE gerencial | Fechamento mensal',46,748,17,bold);
  write(date(summary.start)+' a '+date(summary.end)+'  |  Fechado em '+date(closed),46,726,10,font,muted);
  function table(lines,y){
    for(const [index,[name,value]] of lines.entries()){
      const total=index===lines.length-1;
      const face=total?bold:font;
      if(total)page.drawRectangle({x:40,y:y-8,width:515,height:23,color:rgb(.92,.95,.98)});
      const formatted=money.format(value/100).replace(/\u00a0/g,' ');
      write(name,46,y,11,face);
      write(formatted,549-face.widthOfTextAtSize(formatted,11),y,11,face);
      y-=25;
    }
  }
  table(summary.lines,684);
  write('Movimento de caixa',46,386,14,bold);
  table(summary.cash,358);
  return Buffer.from(await pdf.save());
}
