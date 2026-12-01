import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
async function m(url,sel,label){
  const p=await b.newPage();
  await p.setViewport({width:1440,height:1000});
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,700));
  await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
  const r=await p.evaluate((s)=>{const el=document.querySelector(s);return el?getComputedStyle(el).fontSize:'MISSING';},sel);
  console.log(label.padEnd(42), r);
  await p.close();
}
const H='http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/';
await m(H+'index.html','#record .wsb.bogen .ws-sub','index — Bogen .ws-sub');
await m(H+'index.html','#record .wsb.center .ws-sub','index — Stone-course (.wsb.center) .ws-sub');
await m(H+'history.html','.wsb.bogen .ws-sub','history — Bogen .ws-sub');
await m(H+'history.html','.wsb.center .ws-sub','history — Stone-course .ws-sub');
await m(H+'The Cellar.html','.wsb.wine .ws-sub','Cellar — wine .ws-sub (should stay 16.5)');
await b.close();
