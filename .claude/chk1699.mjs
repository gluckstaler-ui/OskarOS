import puppeteer from 'puppeteer';
const BASE='http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/history.html';
const b=await puppeteer.launch({headless:'new'});
for(const lang of ['en','de','hr','it']){
  const p=await b.newPage();
  await p.goto(BASE+(lang==='en'?'':'?lang='+lang),{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,600));
  const t=await p.evaluate(()=>{const el=document.querySelector('[data-i18n="s1699.h"]');return {txt:el.textContent.trim(), hasEm:!!el.querySelector('em')};});
  console.log(lang.toUpperCase().padEnd(3), '| em:'+(t.hasEm?'✓':'✗'), '|', t.txt);
  await p.close();
}
await b.close();
