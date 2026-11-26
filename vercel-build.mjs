import {cp,readFile,writeFile} from 'node:fs/promises';

const mode=process.env.APP_MODE;
const peer=process.env.PEER_URL || '';
if(!['pdv','admin'].includes(mode))throw new Error('APP_MODE deve ser pdv ou admin.');
if(peer && !/^https:\/\/[a-z0-9.-]+$/.test(peer))throw new Error('PEER_URL inválida.');

await cp('public','dist',{recursive:true});
await cp('node_modules/@zxing/browser/umd/zxing-browser.min.js','dist/scanner.js');
if(mode==='admin')await cp('node_modules/exceljs/dist/exceljs.min.js','dist/excel.js');
const html=await readFile('public/index.html','utf8');
const branded=html.replace('<body>',`<body data-mode="${mode}" data-peer="${peer}">`);
await writeFile('dist/index.html',mode==='admin'?branded.replace('<link rel="manifest" href="/manifest.json">',''):branded);
