// Count how the containers of a live page lay out their children, for the level-two question.
const { createRequire } = require('module');
const req = createRequire('/Users/ralphlengler/OskarOS/oskar-prototype/');
const puppeteer = req('puppeteer');
(async () => {
  const b = await puppeteer.launch({ headless: 'new' });
  const tot = {};
  for (const url of process.argv.slice(2)) {
    const p = await b.newPage();
    await p.setViewport({ width: 1440, height: 900 });
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    const r = await p.evaluate(() => {
      const c = { containers: 0, block: 0, flex: 0, grid: 0, other: 0, flexChildMargin: 0, flexAutoMargin: 0, flexGrowShrink: 0, gridAutoFit: 0, gridSpan: 0, gridAreas: 0, absChild: 0, stickyFixed: 0, blockVaryingGaps: 0, blockMaxWidthAuto: 0, negMargin: 0, percentWidth: 0 };
      const px = v => parseFloat(v) || 0;
      for (const el of document.body.querySelectorAll('*')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none') continue;
        if (cs.position === 'sticky' || cs.position === 'fixed') c.stickyFixed++;
        const kids = [...el.children].filter(k => getComputedStyle(k).display !== 'none' && !['SCRIPT', 'STYLE', 'BR'].includes(k.tagName));
        if (kids.length < 2) continue;
        c.containers++;
        const kcs = kids.map(k => getComputedStyle(k));
        if (kcs.some(k => k.position === 'absolute')) c.absChild++;
        if (kcs.some(k => px(k.marginTop) < 0 || px(k.marginLeft) < 0 || px(k.marginBottom) < 0 || px(k.marginRight) < 0)) c.negMargin++;
        const d = cs.display;
        if (d.includes('flex')) {
          c.flex++;
          if (kcs.some(k => px(k.marginTop) || px(k.marginBottom) || px(k.marginLeft) || px(k.marginRight))) c.flexChildMargin++;
          if (kids.some(k => /auto/.test(k.style.margin) ) ) c.flexAutoMargin++;
          if (kcs.some(k => k.flexGrow !== '0' || k.flexBasis !== 'auto')) c.flexGrowShrink++;
        } else if (d.includes('grid')) {
          c.grid++;
          if (kcs.some(k => /span/.test(k.gridColumnEnd + k.gridRowEnd + k.gridColumnStart + k.gridRowStart))) c.gridSpan++;
          if (cs.gridTemplateAreas && cs.gridTemplateAreas !== 'none') c.gridAreas++;
        } else if (d === 'block' || d === 'flow-root' || d === 'list-item') {
          c.block++;
          const flow = kids.filter((k, i) => kcs[i].position !== 'absolute' && kcs[i].position !== 'fixed' && kcs[i].float === 'none');
          const gaps = [];
          for (let i = 1; i < flow.length; i++) gaps.push(Math.round(flow[i].getBoundingClientRect().top - flow[i - 1].getBoundingClientRect().bottom));
          if (new Set(gaps).size > 1) c.blockVaryingGaps++;
        } else c.other++;
      }
      // rules as written: auto-fit grids, percentage widths, auto margins
      let autoFit = 0, pct = 0, autoM = 0, clamp = 0;
      for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; }
        const walk = rs => { for (const r of rs) { if (r.cssRules) walk(r.cssRules); if (!r.style) continue; const t = r.style.cssText;
          if (/auto-fit|auto-fill/.test(t)) autoFit++; if (/(^|[;\s])(max-)?width:\s*[\d.]+%/.test(t)) pct++; if (/margin[^;]*:\s*[^;]*auto/.test(t)) autoM++; if (/clamp\(/.test(t)) clamp++; } };
        walk(rules); }
      c.gridAutoFit = autoFit; c.percentWidth = pct; c.blockMaxWidthAuto = autoM; c.clampRules = clamp;
      return c;
    });
    console.log(url.split('/').slice(-2).join('/'), JSON.stringify(r));
    for (const k in r) tot[k] = (tot[k] || 0) + r[k];
    await p.close();
  }
  console.log('TOTAL', JSON.stringify(tot));
  await b.close();
})();
