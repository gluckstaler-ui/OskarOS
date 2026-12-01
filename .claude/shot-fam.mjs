import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:1});
await p.goto('http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/index.html',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,700));
for(let y=0;y<16000;y+=700){ await p.evaluate(_y=>window.scrollTo(0,_y),y); await new Promise(r=>setTimeout(r,50)); }
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
await new Promise(r=>setTimeout(r,600));
const el=await p.$('.family-grid');
await el.evaluate(e=>e.scrollIntoView({block:'center'}));
await new Promise(r=>setTimeout(r,700));
// measure fam-bio computed + em color
const info=await p.evaluate(()=>{
  const bio=document.querySelector('.fam-bio');
  const em=document.querySelector('.fam-bio em');
  return { bioFs:getComputedStyle(bio).fontSize, emColor: em?getComputedStyle(em).color:'no-em' };
});
console.log('fam-bio size:', info.bioFs, '| Dogtor bio em color:', info.emColor);
await p.screenshot({path:'/private/tmp/claude-501/-Users-ralphlengler-OskarOS/6a59620f-6abe-4a92-8c02-5dd16bb749d2/scratchpad/fam.png'});
await b.close();
