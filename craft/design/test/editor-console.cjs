// Opens a canvas page in headless Chrome as update-check.cjs does and prints the browser's console and the page's status line.
//   node craft/design/test/editor-console.cjs 'http://localhost:3000/canvas/canvas-e2e/vibe-1-qahwa-landing.html?control&webgl' 60
const path=require('path'), ROOT=path.resolve(__dirname,'../../..')
const puppeteer=require(path.join(ROOT,'node_modules/puppeteer'))
const [,, url, secs='60']=process.argv
;(async()=>{
  const executablePath=[process.env.CHROMIUM_BIN,'/Applications/Chromium.app/Contents/MacOS/Chromium','/opt/homebrew/bin/chromium'].find(p=>p&&require('fs').existsSync(p))
  const b=await puppeteer.launch({headless:true,executablePath,defaultViewport:null,args:['--no-sandbox','--use-angle=swiftshader','--enable-webgl','--enable-unsafe-webgpu','--window-size=2100,1200','--screen-info={2560x1440}']})
  const p=await b.newPage(); const t0=Date.now(); const T=()=>((Date.now()-t0)/1000).toFixed(1)
  p.on('console',m=>{const t=m.text(); if(!/tiny_skia|Download the React DevTools|\[HMR\]|Fast Refresh/.test(t)) console.log(T(),'console.'+m.type(),t.slice(0,400))})
  p.on('pageerror',e=>console.log(T(),'PAGEERROR',String(e).slice(0,600)))
  p.on('requestfailed',r=>console.log(T(),'REQFAILED',r.url().slice(0,150),r.failure()?.errorText))
  p.on('response',r=>{ if(r.status()>=400) console.log(T(),'HTTP',r.status(),r.url().slice(0,150)) })
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:60000})
  let last=''
  for(let i=0;i<+secs;i++){
    const ready=await p.evaluate(()=>!!window.figcraft&&!document.getElementById('canvas-status')).catch(()=>false)
    const said=await p.evaluate(()=>document.getElementById('canvas-status')?.innerText||'').catch(()=>'')
    const s=said.replace(/\s+/g,' ').replace(/· .*$/,'').slice(0,100)
    if(s!==last){console.log(T(),'status:',s,'| figcraft:',await p.evaluate(()=>typeof window.figcraft).catch(()=>'?')); last=s}
    if(ready){console.log(T(),'READY'); break}
    await new Promise(r=>setTimeout(r,1000))
  }
  await b.close()
})().catch(e=>{console.log('script error',String(e).slice(0,300)); process.exit(1)})
