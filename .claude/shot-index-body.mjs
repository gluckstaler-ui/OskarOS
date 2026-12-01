import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:1200,deviceScaleFactor:1});
await p.goto('http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/index.html',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,900));
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
async function shot(id,name){
  const y=await p.evaluate((i)=>{const el=document.getElementById(i);return el?el.getBoundingClientRect().top+window.scrollY-30:0;},id);
  await p.evaluate(_y=>window.scrollTo(0,_y),y);
  await new Promise(r=>setTimeout(r,400));
  await p.screenshot({path:'/private/tmp/claude-501/-Users-ralphlengler-OskarOS/6a59620f-6abe-4a92-8c02-5dd16bb749d2/scratchpad/idx-'+name+'.png'});
}
await shot('art3-terraces','terraces');
await shot('wines','wines');
await shot('staff','staff');
await b.close();
console.log('shots saved');
