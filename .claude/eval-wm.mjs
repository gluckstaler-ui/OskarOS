import puppeteer from 'puppeteer';
import fs from 'fs';
const LOG='/Users/ralphlengler/OskarOS/oskar-prototype/logs/site-eval/website-monkey';
fs.mkdirSync(LOG,{recursive:true});
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:1});
async function cap(url,prefix){
  try{ await p.goto(url,{waitUntil:'networkidle2',timeout:60000}); }catch(e){ console.log(prefix,'nav-timeout, continuing'); }
  await new Promise(r=>setTimeout(r,1000));
  await p.evaluate(()=>{const s=document.createElement('style');s.textContent='*{scroll-behavior:auto!important}';document.head.appendChild(s);});
  const H0=await p.evaluate(()=>document.body.scrollHeight);
  for(let y=0;y<H0;y+=700){await p.evaluate(_y=>window.scrollTo({top:_y,behavior:'instant'}),y);await new Promise(r=>setTimeout(r,70));}
  await new Promise(r=>setTimeout(r,500));
  const H=await p.evaluate(()=>document.body.scrollHeight);
  let i=0;
  for(let y=0;y<H;y+=880){
    await p.evaluate(_y=>window.scrollTo({top:_y,behavior:'instant'}),y);
    await new Promise(r=>setTimeout(r,350));
    await p.screenshot({path:`${LOG}/${prefix}-${String(i).padStart(2,'0')}.png`});
    i++;
    if(y+900>=H&&y>0)break;
  }
  fs.writeFileSync(`${LOG}/${prefix}.txt`,await p.evaluate(()=>document.body.innerText));
  const links=await p.evaluate(()=>[...new Set([...document.querySelectorAll('a[href]')].map(a=>a.getAttribute('href')).filter(h=>h&&h.startsWith('/')&&!h.startsWith('//')))]);
  console.log(`${prefix}: height=${H} crops=${i} links=${JSON.stringify(links.slice(0,20))}`);
}
await cap('https://www.website-monkey.ch','home');
await b.close();
console.log('DONE');
