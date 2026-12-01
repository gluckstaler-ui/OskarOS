import puppeteer from 'puppeteer';
import fs from 'fs';
const OUT='/Users/ralphlengler/OskarOS/oskar-prototype/logs/site-eval/paradiso-variants';
fs.mkdirSync(OUT,{recursive:true});
const base='file:///Users/ralphlengler/OskarOS/oskar-prototype/public/2026-07-06-bureau-paradiso/FINAL/';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:1});
for(const [f,name] of [['index.html','index'],['Pentagram.html','pentagram'],['Locomotive.html','locomotive']]){
  await p.goto(base+encodeURIComponent(f).replace(/%2F/g,'/'),{waitUntil:'networkidle2',timeout:30000});
  await p.evaluate(()=>{const s=document.createElement('style');s.textContent='*{scroll-behavior:auto!important}';document.head.appendChild(s);});
  await new Promise(r=>setTimeout(r,1200));
  const H=await p.evaluate(()=>document.body.scrollHeight);
  for(let y=0;y<H;y+=700){await p.evaluate(_y=>window.scrollTo({top:_y,behavior:'instant'}),y);await new Promise(r=>setTimeout(r,60));}
  await p.evaluate(()=>document.querySelectorAll('.reveal,[data-reveal]').forEach(e=>e.classList.add('in','visible','revealed')));
  const positions=[0, Math.round(H*0.25), Math.round(H*0.5), Math.round(H*0.72), H-900];
  let i=0;
  for(const y of positions){
    await p.evaluate(_y=>window.scrollTo({top:_y,behavior:'instant'}),y);
    await new Promise(r=>setTimeout(r,420));
    await p.screenshot({path:`${OUT}/${name}-${i}.png`});
    i++;
  }
  fs.writeFileSync(`${OUT}/${name}.txt`,await p.evaluate(()=>document.body.innerText));
  console.log(name,'H='+H);
}
await b.close();
