import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:2200,deviceScaleFactor:1});
await p.goto('http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/history.html?lang=de',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,900));
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
// jump to the 1718 section (three-paragraph German, the longest) + Today
const y=await p.evaluate(()=>{const el=document.getElementById('y1718');return el?el.getBoundingClientRect().top+window.scrollY-40:0;});
await p.evaluate(_y=>window.scrollTo(0,_y),y);
await new Promise(r=>setTimeout(r,500));
await p.screenshot({path:'/private/tmp/claude-501/-Users-ralphlengler-OskarOS/6a59620f-6abe-4a92-8c02-5dd16bb749d2/scratchpad/hist-de-1718.png'});
await b.close();
console.log('shot saved');
