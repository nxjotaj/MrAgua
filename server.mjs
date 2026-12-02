import {createServer} from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {apply,day,empty,materializeRecurring} from './public/core.mjs';
import {statePatch} from './public/state-patch.mjs';
import {createAuth} from './auth.mjs';
import {monthlySummary,monthlyPdf} from './monthly.mjs';

const host=process.env.HOST || '127.0.0.1';
const key=process.env.LOJA_TOKEN;
const hosted=process.env.VERCEL==='1';
const admin=process.env.APP_MODE==='admin';
if((hosted || host!=='127.0.0.1') && !key) throw new Error('Defina LOJA_TOKEN para acesso pela rede.');
if(hosted && !process.env.DATABASE_URL)throw new Error('Defina DATABASE_URL na hospedagem.');
const connection=process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const ca=process.env.DATABASE_CA;
if(ca && connection){
  connection.searchParams.delete('sslmode');
  connection.searchParams.delete('sslrootcert');
}
const pool=connection ? new pg.Pool({
  connectionString:connection.href,connectionTimeoutMillis:15000,
  ...(hosted?{max:2,idleTimeoutMillis:30000}:{}),
  ...(ca?{ssl:{ca,rejectUnauthorized:true}}:{})
}) : null;
const memory=process.env.LOJA_MEMORY==='1';
if(!pool && !memory)await mkdir(new URL('./data/',import.meta.url),{recursive:true});
const db=pool || new PGlite(memory?undefined:fileURLToPath(new URL('./data/staging',import.meta.url)));
const prefix=pool?'loja_pdv.':'';
const fail=(status,message)=>Object.assign(new Error(message),{status});
async function transaction(run) {
  if(!pool) return db.transaction(run);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const result=await run(client);
    await client.query('COMMIT');
    return result;
  } catch(error) {await client.query('ROLLBACK');throw error;}
  finally {client.release();}
}
const auth=createAuth(db,prefix,transaction,hosted,fail);
async function savePhoto(tx,image){
  if(!image?.startsWith('data:'))return image;
  const match=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
  if(!match)throw fail(422,'Formato da foto inválido.');
  const hash=createHash('sha256').update(image).digest('hex');
  await tx.query(`INSERT INTO ${prefix}product_photo(id,mime,content) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
    [hash,'image/'+match[1],Buffer.from(match[2],'base64')]);
  return '/api/photo?id='+hash;
}
await transaction(async tx=>{
  if(pool)await tx.query('CREATE SCHEMA IF NOT EXISTS loja_pdv');
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}store (id integer PRIMARY KEY, device text, state jsonb NOT NULL, updated timestamptz)`);
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}operation (id uuid PRIMARY KEY, payload jsonb NOT NULL)`);
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}device_presence (
    id uuid PRIMARY KEY, name text NOT NULL DEFAULT '', last_seen timestamptz
  )`);
  await tx.query(`INSERT INTO ${prefix}store(id,state,updated) VALUES(1,$1,now()) ON CONFLICT DO NOTHING`,[JSON.stringify(empty())]);
  await tx.query(`UPDATE ${prefix}store SET updated=now() WHERE id=1 AND updated IS NULL`);
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}product_photo(id text PRIMARY KEY,mime text NOT NULL,content bytea NOT NULL)`);
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}state_delta(version timestamptz PRIMARY KEY,base timestamptz,patch jsonb NOT NULL)`);
  if(admin){
    await auth.initialize(tx);
    await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}monthly_close (
      month text PRIMARY KEY, closed date NOT NULL, closed_by uuid NOT NULL, summary jsonb NOT NULL, pdf bytea NOT NULL
    )`);
  }
});
export const createOwner=(email,password)=>{
  if(hosted || !admin)throw new Error('Cadastro inicial disponível só pelo ambiente administrativo local.');
  return auth.add(email,password,'owner');
};
export async function migrateProductPhotos(){
  if(hosted)throw new Error('Execute a migração pelo terminal.');
  return transaction(async tx=>{
    const {rows:[row]}=await tx.query(`SELECT state FROM ${prefix}store WHERE id=1 FOR UPDATE`);
    const state=row.state;
    let products=0;
    for(const product of Object.values(state.products)){
      if(typeof product.image!=='string' || !product.image.startsWith('data:'))continue;
      product.image=await savePhoto(tx,product.image);
      products++;
    }
    const {rows:history}=await tx.query(`SELECT id,payload #>> '{data,image}' AS image
      FROM ${prefix}operation WHERE payload #>> '{data,image}' LIKE 'data:image/%'`);
    for(const entry of history){
      const reference=await savePhoto(tx,entry.image);
      await tx.query(`UPDATE ${prefix}operation SET payload=jsonb_set(payload,'{data,image}',to_jsonb($2::text))
        WHERE id=$1`,[entry.id,reference]);
    }
    if(products){
      await tx.query(`UPDATE ${prefix}store SET state=$1,updated=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated+interval '1 millisecond') WHERE id=1`,
        [JSON.stringify(state)]);
      await tx.query(`DELETE FROM ${prefix}state_delta`);
    }
    return {products,operations:history.length,bytes:Buffer.byteLength(JSON.stringify(state))};
  });
}
const files={
  '/pdv':['index.html','text/html'],
  '/':['index.html','text/html'], '/app.mjs':['app.mjs','text/javascript'],
  '/core.mjs':['core.mjs','text/javascript'], '/style.css':['style.css','text/css'],
  '/state-patch.mjs':['state-patch.mjs','text/javascript'],
  '/products-excel.mjs':['products-excel.mjs','text/javascript'],
  '/sw.js':['sw.js','text/javascript'], '/manifest.json':['manifest.json','application/manifest+json'],
  '/icon.svg':['icon.svg','image/svg+xml']
};
const json=(res,code,data)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
const snapshot=async (sql=db)=>{
  const {rows:[row]}=await sql.query(`SELECT device,state,updated FROM ${prefix}store WHERE id=1`);
  return row;
};
async function currentSnapshot(){
  const data=await snapshot();
  const today=day();
  if(materializeRecurring(data.state,today)===data.state) return data;
  return transaction(async tx=>{
    const {rows:[row]}=await tx.query(`SELECT device,state,updated FROM ${prefix}store WHERE id=1 FOR UPDATE`);
    const state=materializeRecurring(row.state,today);
    if(state===row.state) return row;
    await tx.query(`UPDATE ${prefix}store SET state=$1,updated=now() WHERE id=1`,[JSON.stringify(state)]);
    return snapshot(tx);
  });
}
async function deviceList(activeDevice){
  const {rows}=await db.query(`SELECT id, name, last_seen FROM ${prefix}device_presence ORDER BY last_seen DESC NULLS LAST, id`);
  if(activeDevice && !rows.some(row=>row.id===activeDevice))rows.push({id:activeDevice,name:'',last_seen:null});
  const cutoff=Date.now()-35_000;
  return rows.map(row=>({...row,active:true,online:Boolean(row.last_seen && new Date(row.last_seen).getTime()>=cutoff)}));
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const port=Number(process.env.PORT || 4120);
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
async function body(req){
  const chunks=[];
  let length=0;
  for await(const chunk of req){length+=chunk.length;if(length>2_000_000)throw fail(413,'Envie um lote menor.');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw fail(400,'Solicitação inválida.');}
}
export async function handleRequest(req,res){
  const url=new URL(req.url,'http://localhost');
  const path=url.pathname;
  try {
    let actor;
    if(admin && path.startsWith('/api/')){
      if(req.method==='POST' && req.headers.origin!==(hosted?'https://':'http://')+req.headers.host)
        throw fail(403,'Abra o painel para registrar a operação.');
      if(path==='/api/auth' && req.method==='POST'){
        const data=await body(req);
        if(data.action==='login')return json(res,200,await auth.login(req,res,data));
        if(data.action==='logout'){await auth.logout(req,res);return json(res,200,{});}
        throw fail(400,'Ação inválida.');
      }
      actor=await auth.session(req);
      if(!actor)throw fail(401,'Entre com seu e-mail e senha.');
      if(path==='/api/reset' && req.method==='POST'){
        if((await body(req)).confirmation!=='ZERAR SISTEMA')throw fail(400,'Digite ZERAR SISTEMA para confirmar.');
        const result=await transaction(async tx=>{
          await tx.query(`SELECT id FROM ${prefix}store WHERE id=1 FOR UPDATE`);
          await tx.query(`DELETE FROM ${prefix}operation`);
          await tx.query(`DELETE FROM ${prefix}monthly_close`);
          await tx.query(`UPDATE ${prefix}store SET state=$1,device=NULL,updated=now() WHERE id=1`,[JSON.stringify({...empty(),resetVersion:randomUUID()})]);
          return snapshot(tx);
        });
        return json(res,200,result);
      }
      if(path==='/api/users' && req.method==='POST')return json(res,200,await auth.manage(req,res,actor,await body(req)));
      if(path==='/api/monthly'){
        if(req.method==='GET'){
          const month=url.searchParams.get('month');
          if(!month){
            const {rows}=await db.query(`SELECT month,closed,summary FROM ${prefix}monthly_close ORDER BY month DESC`);
            return json(res,200,rows);
          }
          const {rows:[record]}=await db.query(`SELECT pdf FROM ${prefix}monthly_close WHERE month=$1`,[month]);
          if(!record)throw fail(404,'Fechamento indisponível.');
          return res.writeHead(200,{'Content-Type':'application/pdf','Cache-Control':'no-store',
            'Content-Disposition':`inline; filename="MR-Agua-DRE-${month}.pdf"`}).end(record.pdf);
        }
        if(req.method==='POST'){
          const {month}=await body(req);
          const today=day();
          if(typeof month!=='string' || !monthPattern.test(month) || month<'1900-01' || month>today.slice(0,7))
            throw fail(400,'Informe um mês válido.');
          const closed=await transaction(async tx=>{
            const {rows:[store]}=await tx.query(`SELECT state FROM ${prefix}store WHERE id=1 FOR UPDATE`);
            const {rows:[existing]}=await tx.query(`SELECT month,closed,summary FROM ${prefix}monthly_close WHERE month=$1`,[month]);
            if(existing)return existing;
            const summary=monthlySummary(materializeRecurring(store.state,today),month);
            if(summary.end>today)throw fail(422,'O fechamento fica disponível no último dia do mês.');
            const pdf=await monthlyPdf(summary,month,today);
            const {rows:[record]}=await tx.query(`INSERT INTO ${prefix}monthly_close(month,closed,closed_by,summary,pdf)
              VALUES($1,$2,$3,$4,$5) RETURNING month,closed,summary`,[month,today,actor.id,JSON.stringify(summary),pdf]);
            return record;
          });
          return json(res,200,closed);
        }
      }
    }
    if(path==='/api/state' || path==='/api/sync') {
      if(key && !admin){
        const supplied=Buffer.from(req.headers.authorization||'');
        const expected=Buffer.from('Bearer '+key);
        if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return json(res,401,{error:'Informe a chave de acesso.'});
      }
      if(path==='/api/state' && req.method==='GET'){
        const device=req.headers['x-pdv-device'];
        if(!admin && typeof device==='string' && uuid.test(device)){
          await db.query(`INSERT INTO ${prefix}device_presence AS presence(id,last_seen) VALUES($1,now())
            ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen
            WHERE presence.last_seen IS NULL OR presence.last_seen<=now()-interval '15 seconds'`,[device]);
        }
        const since=url.searchParams.get('day')===day()?url.searchParams.get('since'):null;
        const metadata=(await db.query(`SELECT updated,device FROM ${prefix}store WHERE id=1`)).rows[0];
        const identity=admin?{user:actor,devices:await deviceList(metadata.device)}:{device:device||null,active:true};
        if(since && since===metadata.updated?.toISOString())return json(res,200,{...metadata,...identity});
        if(since && metadata.updated && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(since) && Number.isFinite(Date.parse(since))){
          const {rows:deltas}=await db.query(`SELECT version,base,patch FROM ${prefix}state_delta
            WHERE version>$1 AND version<=$2 ORDER BY version LIMIT 51`,[new Date(since),metadata.updated]);
          let version=since;
          for(const delta of deltas){
            if(delta.base?.toISOString()!==version)break;
            version=delta.version.toISOString();
          }
          if(deltas.length && deltas.length<=50 && version===metadata.updated.toISOString()){
            return json(res,200,{...metadata,...identity,...(deltas.length===1?{patch:deltas[0].patch}:{patches:deltas.map(d=>d.patch)})});
          }
        }
        const data=admin || !hosted?await currentSnapshot():await snapshot();
        return json(res,200,admin?{...data,user:actor,devices:await deviceList(data.device)}:{...data,device:typeof device==='string' && uuid.test(device)?device:null,active:true});
      }
      if(path!=='/api/sync' || req.method!=='POST') return json(res,405,{error:'Método inválido.'});
      const {device,operation,release,renameDevice,resetVersion}=await body(req);
      if(admin && renameDevice){
        const {id,name}=renameDevice;
        if(typeof id!=='string' || !uuid.test(id) || typeof name!=='string' || !name.trim() || name.trim().length>60)throw fail(400,'Informe um nome de até 60 caracteres.');
        const result=await db.query(`INSERT INTO ${prefix}device_presence(id,name)
          SELECT $1::uuid,$2 WHERE EXISTS(SELECT 1 FROM ${prefix}device_presence WHERE id=$1::uuid)
          OR EXISTS(SELECT 1 FROM ${prefix}store WHERE id=1 AND device=$1::text)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name`,[id,name.trim()]);
        if(!result.rowCount)throw fail(404,'Aparelho não encontrado.');
        const {rows:[metadata]}=await db.query(`SELECT device FROM ${prefix}store WHERE id=1`);
        return json(res,200,{devices:await deviceList(metadata.device)});
      }
      if(admin && (!operation || release))throw fail(400,'Use o PDV para gerenciar o aparelho.');
      if(['deletePaidExpense','deleteExpense','deletePayment','deletePurchase','deleteSale','deleteRecurring','convertInitialPurchases'].includes(operation?.type) && !admin)
        throw fail(403,'Acesso exclusivo do administrador geral.');
      if(!admin && (['inventory','stockAdjust','initialStock','importProducts'].includes(operation?.type) || (hosted && ['archiveProduct','restoreProduct'].includes(operation?.type))))
        throw fail(403,'Use o painel para gerenciar o estoque.');
      if(!admin && !uuid.test(device)) throw fail(400,'Aparelho inválido.');
      const result=await transaction(async tx=>{
        const {rows:[row]}=await tx.query(`SELECT device,state,updated FROM ${prefix}store WHERE id=1 FOR UPDATE`);
        if(operation && (row.state.resetVersion||null)!==(resetVersion||null))throw fail(410,'Os dados de teste foram apagados. Atualize o sistema antes de operar.');
        if(!admin)await tx.query(`INSERT INTO ${prefix}device_presence(id,last_seen) VALUES($1,now())
          ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen`,[device]);
        if(release || !operation)return row;
        if(!uuid.test(operation.id)) throw fail(400,'Operação inválida.');
        const duplicate=await tx.query(`SELECT id FROM ${prefix}operation WHERE id=$1`,[operation.id]);
        if(duplicate.rows.length) return row;
        let state;
        try {
          const recurringChange=operation.type==='recurring';
          const today=recurringChange?day():null;
          const base=recurringChange?materializeRecurring(row.state,today):row.state;
          if(['product','newEntry'].includes(operation.type) && operation.data?.image?.startsWith('data:')){
            operation.data.image=await savePhoto(tx,operation.data.image);
          }
          state=apply(base,operation);
          if(recurringChange) state=materializeRecurring(state,today);
        } catch(error){throw fail(422,error.message);}
        await tx.query(`INSERT INTO ${prefix}operation(id,payload) VALUES($1,$2)`,[operation.id,JSON.stringify(operation)]);
        const {rows:[saved]}=await tx.query(
          `UPDATE ${prefix}store SET device=$1,state=$2,updated=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated+interval '1 millisecond') WHERE id=1 RETURNING device,state,updated`,
          [admin?row.device:device,JSON.stringify(state)]
        );
        const patch=statePatch(row.state,state);
        await tx.query(`INSERT INTO ${prefix}state_delta(version,base,patch) VALUES($1,$2,$3) ON CONFLICT(version) DO UPDATE SET base=NULL`,
          [saved.updated,row.updated,JSON.stringify(patch)]);
        await tx.query(`DELETE FROM ${prefix}state_delta WHERE version <
          (SELECT version FROM ${prefix}state_delta ORDER BY version DESC OFFSET 49 LIMIT 1)`);
        if(url.searchParams.get('delta')==='1' && row.updated?.toISOString()===operation.baseVersion)
          return {device:saved.device,updated:saved.updated,patch};
        return saved;
      });
      return json(res,200,admin?result:{...result,device,active:true});
    }
    if(path==='/api/photo' && admin && req.method==='GET'){
      const id=url.searchParams.get('id');
      if(!/^[a-f0-9]{64}$/.test(id||''))throw fail(404,'Foto indisponível.');
      const {rows:[photo]}=await db.query(`SELECT mime,content FROM ${prefix}product_photo WHERE id=$1`,[id]);
      if(!photo)throw fail(404,'Foto indisponível.');
      return res.writeHead(200,{'Content-Type':photo.mime,'Cache-Control':'private, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'}).end(photo.content);
    }
    if(path==='/excel.js'){
      const script=await readFile(new URL('./node_modules/exceljs/dist/exceljs.min.js',import.meta.url));
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(script);
    }
    if(path==='/scanner.js') {
      const body=await readFile(new URL('./node_modules/@zxing/browser/umd/zxing-browser.min.js',import.meta.url));
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(body);
    }
    if(Object.hasOwn(files,path)){
      const [file,mime]=files[path];
      const content=await readFile(new URL('./public/'+file,import.meta.url),'utf8');
      const page=admin && file==='index.html'?content.replace('<body>','<body data-mode="admin">'):content;
      return res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}).end(page);
    }
    json(res,404,{error:'Página não encontrada.'});
  } catch(error){if(!error.status) console.error(error);json(res,error.status || 500,{error:error.status?error.message:'Erro no servidor.'});}
}
if(!hosted && process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1])
  createServer(handleRequest).listen(port,host,()=>console.log('MR. Água: http://'+host+':'+port));
