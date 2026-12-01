import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
async function dump(url,label){
  const p=await b.newPage();
  await p.setViewport({width:1440,height:1000});
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,800));
  await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
  const rows=await p.evaluate(()=>{
    const rem=getComputedStyle(document.documentElement).fontSize;
    const bodyfs=getComputedStyle(document.body).fontSize;
    const out=[];
    document.querySelectorAll('.ws-sub,.hero .sub,.sub-cols,.translit,.u-body,.fam-bio,.craft-lead').forEach(el=>{
      const cs=getComputedStyle(el);
      out.push(cs.fontSize.padStart(7)+'  '+(el.className||'').slice(0,22).padEnd(22)+' "'+el.textContent.trim().slice(0,24)+'"');
    });
    return {rem,bodyfs,out:[...new Set(out)].slice(0,12)};
  });
  console.log('\n===== '+label+' =====   rem='+rows.rem+'  body='+rows.bodyfs);
  rows.out.forEach(r=>console.log('  '+r));
  await p.close();
}
const R='http://localhost:3000/2026-05-31-weingut-barbazza';
await dump(R+'/LOCOMOTIVExSAGMEISTER/The%20Winery%20System.html','LxS · The Winery System (Ralph is viewing)');
await dump(R+'/NEW/index.html','NEW · index.html (the ORIGINAL / target)');
await b.close();
