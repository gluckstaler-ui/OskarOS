import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:1000});
await p.goto('http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/index.html',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,900));
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
const rows=await p.evaluate(()=>{
  const out=[];
  // every paragraph-ish body element in the page
  document.querySelectorAll('p, .ws-sub, .fam-bio, .u-body, .craft-lead, .translit').forEach(el=>{
    const t=el.textContent.trim(); if(t.length<25) return;              // skip labels/chips
    const cs=getComputedStyle(el);
    if(parseFloat(cs.fontSize) > 21) return;                            // only show <=21px (the suspects)
    const sec=el.closest('section'); const id=sec?sec.id:'';
    out.push(cs.fontSize.padStart(7)+'  '+(el.className||'(none)').slice(0,20).padEnd(20)+' ['+id.padEnd(10)+'] "'+t.slice(0,30)+'"');
  });
  return [...new Set(out)];
});
console.log('index.html — body paragraphs at <=21px (the shrunk ones):\n');
rows.forEach(r=>console.log('  '+r));
await b.close();
