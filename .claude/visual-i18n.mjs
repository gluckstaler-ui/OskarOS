import puppeteer from 'puppeteer';
const BASE='http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/history.html';
const b=await puppeteer.launch({headless:'new'});

const probes = ['s1530.eb','s1699.q','archive.k','today.eb','today.h','reck.kicker','s1718.b2','hero.lead2','s1864.b1','close.b1'];

async function grab(lang){
  const p=await b.newPage();
  await p.goto(BASE+(lang==='en'?'':'?lang='+lang),{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,700));
  const out=await p.evaluate((keys)=>{
    const r={docLang:document.documentElement.lang};
    for(const k of keys){
      const el=document.querySelector('[data-i18n="'+k+'"]');
      r[k]=el?el.textContent.replace(/\s+/g,' ').trim().slice(0,58):'MISSING';
    }
    return r;
  },probes);
  await p.close();
  return out;
}
for(const lang of ['en','de','hr','it']){
  console.log('\n===== '+lang.toUpperCase()+' =====');
  const g=await grab(lang);
  console.log(' documentElement.lang =', g.docLang);
  for(const k of probes) console.log('  '+k.padEnd(12)+' '+g[k]);
}
await b.close();
