import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:1050,deviceScaleFactor:1});
await p.goto('http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/index.html',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,700));
// trigger lazy loads: scroll through the page first
for(let y=0;y<12000;y+=600){ await p.evaluate(_y=>window.scrollTo(0,_y),y); await new Promise(r=>setTimeout(r,60)); }
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
await new Promise(r=>setTimeout(r,500));
await p.evaluate(()=>document.getElementById('staff').scrollIntoView());
await new Promise(r=>setTimeout(r,700));
await p.screenshot({path:'/private/tmp/claude-501/-Users-ralphlengler-OskarOS/6a59620f-6abe-4a92-8c02-5dd16bb749d2/scratchpad/staff2.png'});
await b.close(); console.log('ok');
