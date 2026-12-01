import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:1000});
const URL='http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER/index.html';
await p.goto(URL,{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,800));
await p.evaluate(()=>document.querySelectorAll('.reveal').forEach(e=>e.classList.add('in')));
const info=await p.evaluate(()=>{
  const sw = ('serviceWorker' in navigator) ? navigator.serviceWorker.controller : null;
  const rec = document.getElementById('record');
  const rows=[];
  if(rec){
    rec.querySelectorAll('.ws-sub, .u-body, .u-lead, .craft-lead').forEach(el=>{
      const cs=getComputedStyle(el);
      rows.push({cls:el.className, fs:cs.fontSize, txt:el.textContent.trim().slice(0,32)});
    });
  }
  // which stylesheet + rule sets .ws-sub font-size?
  let rule='?';
  for(const ss of document.styleSheets){
    try{ for(const r of ss.cssRules){ if(r.selectorText==='.ws-sub' && r.style.fontSize){ rule=(ss.href||'inline')+' => '+r.style.fontSize; } } }catch(e){}
  }
  return {swController: sw?String(sw.scriptURL):'none', wssubRule:rule, rows};
});
console.log('serviceWorker controller:', info.swController);
console.log('.ws-sub rule wins from   :', info.wssubRule);
console.log('#record body elements ('+info.rows.length+'):');
for(const r of info.rows) console.log('   '+r.fs.padEnd(6)+' '+r.cls.padEnd(28)+' "'+r.txt+'"');
await b.close();
