import {createServer} from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {apply,empty} from './public/core.mjs';

const host=process.env.HOST || '127.0.0.1';
const key=process.env.LOJA_TOKEN;
if(host!=='127.0.0.1' && !key) throw new Error('Defina LOJA_TOKEN para acesso pela rede.');
const pool=process.env.DATABASE_URL ? new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:15000}) : null;
const memory=process.env.LOJA_MEMORY==='1';
if(!pool && !memory)await mkdir(new URL('./data/',import.meta.url),{recursive:true});
const db=pool || new PGlite(memory?undefined:fileURLToPath(new URL('./data/staging',import.meta.url)));
const prefix=pool?'loja_pdv.':'';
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
await transaction(async tx=>{
  if(pool)await tx.query('CREATE SCHEMA IF NOT EXISTS loja_pdv');
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}store (id integer PRIMARY KEY, device text, state jsonb NOT NULL, updated timestamptz)`);
  await tx.query(`CREATE TABLE IF NOT EXISTS ${prefix}operation (id uuid PRIMARY KEY, payload jsonb NOT NULL)`);
  await tx.query(`INSERT INTO ${prefix}store(id,state) VALUES(1,$1) ON CONFLICT DO NOTHING`,[JSON.stringify(empty())]);
});
const files={
  '/pdv':['index.html','text/html'],
  '/':['index.html','text/html'], '/app.mjs':['app.mjs','text/javascript'],
  '/core.mjs':['core.mjs','text/javascript'], '/style.css':['style.css','text/css'],
  '/sw.js':['sw.js','text/javascript'], '/manifest.json':['manifest.json','application/manifest+json'],
  '/icon.svg':['icon.svg','image/svg+xml']
};
const json=(res,code,data)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
const snapshot=async (sql=db)=>{
  const {rows:[row]}=await sql.query(`SELECT device,state,updated FROM ${prefix}store WHERE id=1`);
  return row;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const port=Number(process.env.PORT || 4120);
createServer(async (req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  try {
    if(path==='/api/state' || path==='/api/sync') {
      if(key){
        const supplied=Buffer.from(req.headers.authorization||'');
        const expected=Buffer.from('Bearer '+key);
        if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return json(res,401,{error:'Informe a chave de acesso.'});
      }
      if(path==='/api/state' && req.method==='GET') return json(res,200,await snapshot());
      if(path!=='/api/sync' || req.method!=='POST') return json(res,405,{error:'Método inválido.'});
      const chunks=[];
      let length=0;
      for await(const chunk of req){length+=chunk.length;if(length>2_000_000) throw fail(413,'Envie um lote menor.');chunks.push(chunk);}
      const {device,operation,release}=JSON.parse(Buffer.concat(chunks).toString());
      if(!uuid.test(device)) throw fail(400,'Aparelho inválido.');
      const result=await transaction(async tx=>{
        const {rows:[row]}=await tx.query(`SELECT device,state,updated FROM ${prefix}store WHERE id=1 FOR UPDATE`);
        if(row.device && row.device!==device) throw fail(409,'Outro aparelho está ativo neste caixa.');
        if(release){
          if(row.device!==device) throw fail(409,'Aparelho inativo.');
          await tx.query(`UPDATE ${prefix}store SET device=NULL WHERE id=1`);
          return {...row,device:null};
        }
        if(!operation) {
          await tx.query(`UPDATE ${prefix}store SET device=$1 WHERE id=1`,[device]);
          return {...row,device};
        }
        if(!uuid.test(operation.id)) throw fail(400,'Operação inválida.');
        const duplicate=await tx.query(`SELECT id FROM ${prefix}operation WHERE id=$1`,[operation.id]);
        if(duplicate.rows.length) return row;
        let state;
        try {state=apply(row.state,operation);} catch(error){throw fail(422,error.message);}
        await tx.query(`INSERT INTO ${prefix}operation(id,payload) VALUES($1,$2)`,[operation.id,JSON.stringify(operation)]);
        await tx.query(`UPDATE ${prefix}store SET device=$1,state=$2,updated=now() WHERE id=1`,[device,JSON.stringify(state)]);
        return snapshot(tx);
      });
      return json(res,200,result);
    }
    if(path==='/scanner.js') {
      const body=await readFile(new URL('./node_modules/@zxing/browser/umd/zxing-browser.min.js',import.meta.url));
      return res.writeHead(200,{'Content-Type':'text/javascript'}).end(body);
    }
    if(Object.hasOwn(files,path)){
      const [file,mime]=files[path];
      const body=await readFile(new URL('./public/'+file,import.meta.url));
      return res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}).end(body);
    }
    json(res,404,{error:'Página não encontrada.'});
  } catch(error){if(!error.status) console.error(error);json(res,error.status || 500,{error:error.status?error.message:'Erro no servidor.'});}
}).listen(port,host,()=>console.log('Loja de testes: http://'+host+':'+port));
