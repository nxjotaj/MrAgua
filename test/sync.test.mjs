import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';

test('sincronização HTTP é idempotente e respeita o aparelho ativo',async t=>{
  const port=4128;
  const server=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',LOJA_MEMORY:'1',LOJA_TOKEN:'test',DATABASE_URL:''}});
  t.after(()=>server.kill());
  const [ready]=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([code])=>{throw new Error('Servidor encerrou: '+code);})]);
  assert.match(ready.toString(),/Loja de testes/);
  const url='http://127.0.0.1:'+port;
  const device=randomUUID(), second=randomUUID();
  const post=(body)=>fetch(url+'/api/sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test'},body:JSON.stringify(body)});
  assert.equal((await fetch(url+'/api/state')).status,401);
  for(const asset of ['/','/pdv','/sw.js','/manifest.json','/scanner.js','/app.mjs','/core.mjs','/style.css','/icon.svg']) assert.equal((await fetch(url+asset)).status,200,asset);
  assert.equal((await post({device})).status,200);
  assert.equal((await post({device:second})).status,409);
  const operation={id:randomUUID(),date:'2026-11-17',type:'product',data:{name:'Produto manual',cost:5000,price:7500,markup:5000}};
  assert.equal((await post({device,operation})).status,200);
  const entry={id:randomUUID(),date:operation.date,type:'in',data:{key:operation.id,qty:10,cost:5000}};
  assert.equal((await post({device,operation:entry})).status,200);
  const replay=await post({device,operation:entry});
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).state.products[operation.id].stock,10);
  assert.equal((await post({device,release:true})).status,200);
  assert.equal((await post({device:second})).status,200);
});
