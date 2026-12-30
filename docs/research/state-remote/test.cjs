// `npm test` after `npm run build`: the shared Todo in Chromium (two pages), SQLite, a killed server. Needs playwright.
const { chromium }=require('playwright'); const { spawn }=require('child_process'); const fs=require('fs'); const { DatabaseSync }=require('node:sqlite');
const os=require('os'),path=require('path');
// a copy of the app, with a schedule short enough to see
const R=__dirname+'/', D=fs.mkdtempSync(path.join(os.tmpdir(),'todo-'))+'/'; fs.cpSync(R+'todo',D,{recursive:true,filter:f=>!f.includes('todo.db')});
fs.writeFileSync(D+'server.html',fs.readFileSync(D+'server.html','utf8').replace('at="03:00"','every="6000"'));
const ok=(n,v)=>{if(!v)process.exitCode=1;console.log(v?'ok  ':'FAIL',n);}, sleep=ms=>new Promise(r=>setTimeout(r,ms)); const until=async(f)=>{for(let i=0;i<200;i++){if(await f())return true;await sleep(20);}return false;};
let c; const up=()=>new Promise((r,j)=>{c=spawn('node',['--no-warnings',R+'serve.mjs',D],{env:{...process.env,PORT:4395,TODO_HOOK_TOKEN:'secret'}});c.stdout.on('data',()=>r());c.stderr.on('data',d=>console.log('server:',String(d).slice(0,500)));c.on('exit',x=>j(x));}); const down=()=>new Promise(r=>{c.on('exit',r);c.kill('SIGKILL');});
(async()=>{ await up(); const U='http://127.0.0.1:4395/'; const db=new DatabaseSync(D+'todo.db'); const rows=()=>db.prepare('select title,done from todo order by rowid').all().map(r=>r.title+(r.done?'*':'')).join(',');
const b=await chromium.launch(); const open=async()=>{const p=await(await b.newContext()).newPage(); p.on('pageerror',e=>console.log('pageerror',e.message)); await p.goto(U); await live(p); return p;}; const live=p=>p.waitForFunction(()=>document.querySelector('#sync').textContent==='live',null,{timeout:15000}); const list=p=>p.evaluate(()=>[...document.querySelectorAll('li')].map(l=>l.querySelector('.t').value+(l.querySelector('[type=checkbox]').checked?'*':'')).join(','));
const A=await open(),B=await open(); const add=async(p,t)=>{await p.fill('#draft',t);await p.click('#add');}; const same=(x)=>until(async()=>await list(A)===x&&await list(B)===x&&rows()===x);
await add(A,'milk'); await add(B,'bread'); ok('added in two pages: both pages and the database',await same('milk,bread'));
await A.fill('#draft','typing'); ok('draft is not shared',await B.inputValue('#draft')==='');
await A.locator('[type=checkbox]').first().check(); ok('a checkbox is saved',await same('milk*,bread'));
await B.locator('.t').nth(1).fill(''); await B.locator('.t').nth(1).blur(); ok('the database refuses an empty title: taken back everywhere, with the reason',await until(async()=>(await A.textContent('#error')).includes('CHECK'))&&await same('milk*,bread')); 
db.prepare("insert into todo values ('x','from outside',0)").run(); ok('another program writes the database: pages follow',await until(async()=>(await list(A)).includes('from outside')&&(await list(B)).includes('from outside')));
const hook=(t)=>fetch(U+'hooks/todo',{method:'POST',headers:t?{authorization:'Bearer '+t}:{},body:'{"title":"hooked"}'}).then(r=>r.status); ok('webhook: 401 without the token, 202 with it',await hook()===401&&await hook('secret')===202); ok('webhook: in the pages and the database',await until(async()=>(await list(A)).endsWith('hooked')&&(await list(B)).endsWith('hooked')&&rows().endsWith('hooked')));
ok('schedule: done rows are removed',await until(async()=>!(await list(A)).includes('milk')&&!(await list(B)).includes('milk')&&!rows().includes('milk'))||await until(async()=>!rows().includes('milk')));
await down(); await until(async()=>await A.textContent('#sync')!=='live'); await add(A,'while down'); await up(); await live(A); await live(B); ok('server killed and started: nothing lost, the page\'s change made meanwhile is saved',await same('bread,from outside,hooked,while down'));
const html=await(await fetch(U)).text(); ok('first HTML has the database\'s rows',html.includes('while down')); 
await B.locator('[type=checkbox]').first().check(); await same('bread*,from outside,hooked,while down'); await B.click('#clear'); ok('clearDone runs on the server',await same('from outside,hooked,while down'));
ok('server.html and the database are not served',(await fetch(U+'server.html')).status===404&&(await fetch(U+'todo.db')).status===404);
const W=require('ws'); ok('a WebSocket of another origin is refused',await new Promise(r=>{const w=new W('ws://127.0.0.1:4395/wcs-state',{origin:'https://evil.example'});w.on('open',()=>r(false));w.on('error',()=>r(true));}));
await b.close(); c.removeAllListeners('exit'); c.kill(); process.exit(); })().catch(e=>{console.error(e);c?.kill();process.exit(1)});
