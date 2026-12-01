import puppeteer from 'puppeteer';
import fs from 'fs';
const OUT='/Users/ralphlengler/.claude/jobs/b96e7f74/tmp/ai14';
const b=await puppeteer.launch({headless:'new'});
const p=await b.newPage();
for(const [u,f] of [['https://webkoala.ch','webkoala'],['https://www.plantrixx.com','plantrixx3']]){
  try{await p.goto(u,{waitUntil:'networkidle2',timeout:45000});}catch(e){}
  await new Promise(r=>setTimeout(r,1500));
  const t=await p.evaluate(()=>document.body.innerText);
  fs.writeFileSync(`${OUT}/${f}.txt`,t.slice(0,14000));
  console.log(f,t.length);
}
await b.close();
