import puppeteer from 'puppeteer';
import fs from 'fs';
const OUT='/Users/ralphlengler/OskarOS/oskar-prototype/logs/site-eval/ref-check';
fs.mkdirSync(OUT,{recursive:true});
const targets=[
 ['https://expat-savvy.ch','loaded-expatsavvy'],
 ['https://immo-otti.ch','loaded-immootti'],
 ['https://offlist.ch','loaded-offlist'],
 ['https://killbill.ch','loaded-killbill'],
 ['https://abflachdach.ch','goswiss-abflachdach'],
 ['https://loesungs-impulse.ch','goswiss-pli'],
 ['https://bonvoyou.ch','webkoala-bonvoyou'],
 ['https://labottegadelcaffe.ch','webjungle-labottega'],
];
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:1});
for(const [u,f] of targets){
  try{await p.goto(u,{waitUntil:'networkidle2',timeout:40000});}catch(e){}
  await new Promise(r=>setTimeout(r,1200));
  await p.screenshot({path:`${OUT}/${f}-hero.png`});
  await p.evaluate(()=>window.scrollTo({top:1600,behavior:'instant'}));
  await new Promise(r=>setTimeout(r,600));
  await p.screenshot({path:`${OUT}/${f}-mid.png`});
  console.log(f,'ok');
}
await b.close();
