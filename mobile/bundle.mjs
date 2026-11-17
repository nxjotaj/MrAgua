import {readFile,writeFile} from 'node:fs/promises';
const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const [html,css,core,app]=await Promise.all(['index.html','style.css','core.mjs','app.mjs'].map(read));
const script=core.replace(/^export /gm,'')+'\n'+app.replace(/^import .*?;\r?\n/,'');
const shell=html
  .replace(/<link [^>]+>/g,'')
  .replace('</head>',()=>'<style>'+css+'</style></head>')
  .replace(/<script src="\/scanner\.js" defer><\/script><script type="module" src="\/app\.mjs"><\/script>/,()=>'<script>(async()=>{'+script.replace(/<\/script/gi,'<\\/script')+'})().catch(e=>document.getElementById("notice").textContent=e.message)</script>');
await writeFile(new URL('./web-bundle.js',import.meta.url),'export default '+JSON.stringify(shell)+';\n');
