// Disposable WebKit, served entirely from loopback. Run on CI before deployment.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {webkit} from 'playwright';
const bundle=await build({entryPoints:['src/main.js'],bundle:true,format:'iife',write:false,
  loader:{'.css':'empty'},define:{'import.meta.env':'{}'}});
const css=await readFile('src/style.css','utf8');
const server=createServer((req,res)=>{
  if(req.url==='/ui.js'){res.setHeader('content-type','application/javascript');res.end(bundle.outputFiles[0].text)}
  else if(req.url==='/ui.css'){res.setHeader('content-type','text/css');res.end(css)}
  else res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/ui.css"><main id="app"></main><script src="/ui.js"></script>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try {
  browser=await webkit.launch();
  for(const width of [320,375,390,393,414,430]) {
    const page=await browser.newPage({viewport:{width,height:760},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(5000);page.on('dialog',d=>d.accept());
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    const check=async screen=>{
      const failures=await page.evaluate(()=>{
        const issues=[];
        if(document.documentElement.scrollWidth>innerWidth+1)issues.push('horizontal scroll');
        for(const el of document.querySelectorAll('nav button,#indicator,input:not([type=radio]),select,.tile,.new-tile,.cat-row button')){
          const r=el.getBoundingClientRect();if(!r.height||el.closest('[inert]')||el.type==='file')continue;
          if(r.x< -1||r.right>innerWidth+1||r.width<43.5||r.height<43.5)issues.push(el.id||el.className||el.textContent);
          if(['INPUT','SELECT'].includes(el.tagName)&&parseFloat(getComputedStyle(el).fontSize)<16)issues.push('input font');
        }
        return issues;
      });
      assert.deepEqual(failures,[],width+'px '+screen);
    };
    await page.click('#indicator');await page.waitForTimeout(230);
    assert.ok(await page.locator('#sync-panel').evaluate(p=>p.getBoundingClientRect().bottom<=document.querySelector('#summary').getBoundingClientRect().top));
    await page.click('#indicator');await check('add');
    await page.click('[data-new-category]');await page.fill('#category-name','Длинное название '.repeat(5).trim());
    await page.locator('.swatches label').nth(3).click();await check('editor');
    await page.locator('.category-editor .primary').click();
    await page.fill('#amount','181,25');await page.fill('#note','Layout fixture');
    await page.setViewportSize({width,height:360});await check('compact viewport with focused field');
    await page.setViewportSize({width,height:760});await page.locator('#expense-form .primary').click();
    await page.waitForFunction(()=>document.querySelector('#amount')?.value==='');
    for(const theme of ['light','dark']){
      await page.click('[data-tab=more]');await page.click('[data-theme-option='+theme+']');
      await page.click('#categories');await check('settings '+theme);
      for(const tab of ['history','stats','add']){
        await page.click('[data-tab='+tab+']');
        if(tab==='history'){
          await page.click('summary');await check('filters '+theme);
          assert.ok(await page.locator('#from').evaluate(el=>{const a=el.getBoundingClientRect(),b=document.querySelector('#to').getBoundingClientRect();return a.right<=b.left+1||a.bottom<=b.top+1}));
        }
        if(tab==='stats'){
          await page.click('[data-length="12"]');
          const starts=await page.locator('.bar-track').evaluateAll(nodes=>nodes.map(n=>Math.round(n.getBoundingClientRect().left)));assert.equal(new Set(starts).size,1);
        }
        await check(tab+' '+theme);
      }
    }
    await page.locator('html').evaluate(el=>el.style.fontSize='125%');await check('large text');
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log('WebKit: 6 mobile widths, 2 themes, native controls, compact viewport, charts, large text passed.');
} finally {
  await browser?.close();await new Promise(resolve=>server.close(resolve));
}
