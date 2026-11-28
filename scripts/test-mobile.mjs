// Disposable WebKit, served entirely from loopback. Run on CI before deployment.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {webkit} from 'playwright';

// Serve the actual index.html and entry module with their normal browser MIME
// types. The layout fixture has its own storage and never opens a cloud session.
const server=await createServer({
  mode:'test',envDir:false,logLevel:'error',
  define:{'import.meta.env.VITE_SUPABASE_URL':'""','import.meta.env.VITE_SUPABASE_ANON_KEY':'""'},
  server:{host:'127.0.0.1',port:0,open:false,hmr:false},
});
await server.listen();
let browser;
try {
  browser=await webkit.launch();
  for(const width of [320,375,390,393,414,430]) {
    const page=await browser.newPage({viewport:{width,height:760},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(5000);page.on('dialog',d=>d.accept());
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const response=await page.goto(server.resolvedUrls.local[0]);
    assert.equal(response.status(),200);
    assert.match(response.headers()['content-type'],/text\/html/);
    await page.locator('#indicator').waitFor({state:'visible'}).catch(err=>{
      throw Error('Application startup at '+width+'px: '+(errors.join('; ')||err.message));
    });
    const check=async screen=>{
      const failures=await page.evaluate(()=>{
        const issues=[];
        if(document.documentElement.scrollWidth>innerWidth+1)issues.push('horizontal scroll');
        for(const el of document.querySelectorAll('nav button,#indicator,input:not([type=radio]),select,.tile,.new-tile,.cat-row button,.icon-grid button')){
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
    await page.click('#indicator');await page.waitForFunction(()=>document.querySelector('#sync-panel').getBoundingClientRect().height<1);await check('add');
    const navTop=await page.locator('nav').evaluate(n=>n.getBoundingClientRect().top);
    await page.fill('#note','unsaved draft');await page.click('[data-tab=history]');
    assert.ok(Math.abs(await page.locator('nav').evaluate(n=>n.getBoundingClientRect().top)-navTop)<1,'navigation shifted by at least one CSS pixel');
    await page.click('[data-tab=add]');assert.equal(await page.inputValue('#note'),'unsaved draft');
    const wheel=page.locator('.wheel');await wheel.focus();await wheel.press('ArrowRight');
    assert.ok(await wheel.evaluate(el=>{const c=el.querySelector('[aria-selected=true]').getBoundingClientRect(),r=el.getBoundingClientRect();return Math.abs(c.left+c.width/2-r.left-r.width/2)<=2}));
    await wheel.press('Home');await wheel.press('ArrowLeft');
    const last=await page.locator('[name=category]:checked').inputValue();
    await wheel.press('ArrowRight');assert.notEqual(await page.locator('[name=category]:checked').inputValue(),last);
    await page.click('.wheel-heading button');
    await page.locator('#category-choices .tile:has(:checked)').click();
    await wheel.waitFor({state:'visible'});assert.equal(await page.locator('#category-choices fieldset').isVisible(),false);
    await page.click('.wheel-heading button');await page.click('[data-new-category]');await page.fill('#category-name','Длинное название '.repeat(5).trim());
    await page.locator('.swatches label').nth(3).click();
    assert.equal(await page.locator('.icon-grid button').count(),32);await page.click('[data-icon=coffee]');
    assert.equal(await page.locator('[data-icon=coffee]').getAttribute('aria-pressed'),'true');await check('editor');
    await page.locator('.category-editor .primary').click();
    await page.fill('#amount','181,25');await page.fill('#note','Layout fixture');
    await page.setViewportSize({width,height:360});await check('compact viewport with focused field');
    await page.setViewportSize({width,height:760});await page.locator('#expense-form .primary').click();
    await page.waitForFunction(()=>document.querySelector('#amount')?.value==='');
    for(const theme of ['light','dark']){
      await page.click('[data-tab=more]');await page.locator('details[data-group="Оформление"]>summary').click();await page.click('[data-theme-option='+theme+']');
      await page.locator('details[data-group="Бюджет и категории"]>summary').click();await page.click('#categories');await check('settings '+theme);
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
    if(width===390){
      for(const theme of ['light','dark'])for(const [density,gap] of [['Компактная',10],['Стандартная',16],['Свободная',22]]){
        await page.click('[data-tab=more]');
        await page.locator('details[data-group="Оформление"]>summary').click();
        await page.click('[data-theme-option='+theme+']');
        await page.getByText('Плотность интерфейса',{exact:true}).click();
        await page.locator('[data-pref=density]').selectOption(density);
        // Local mode has no account. Mount the account control in the real settings layout.
        const logoutStyle=await page.evaluate(()=>{
          const settings=document.querySelector('.settings'),button=document.createElement('button');
          button.innerHTML=settings.querySelector('#updates svg').outerHTML+'Выйти из аккаунта';
          settings.append(button);
          const originalHeight=button.getBoundingClientRect().height;button.id='signout';
          const card=getComputedStyle(settings.querySelector('details')),control=getComputedStyle(button);
          const matched=['backgroundColor','borderRadius','borderTop','borderBottom','borderLeft','borderRight'].every(k=>card[k]===control[k]);
          const svg=getComputedStyle(button.querySelector('svg'));
          const result=matched&&originalHeight===button.getBoundingClientRect().height&&control.color===svg.stroke&&control.color!==card.color&&control.boxShadow==='none'&&control.textShadow==='none'&&svg.filter==='none';
          button.remove();return result;
        });
        assert.ok(logoutStyle,'logout appearance and original height: '+theme+' '+density);
        for(const tab of ['more','history','stats','add']){
          if(tab!=='more')await page.click('[data-tab='+tab+']');
          await check(tab+' '+theme+' '+density);
          const distance=await page.evaluate(()=>document.querySelector('.amount-card')?.getBoundingClientRect().top-document.querySelector('#summary .total')?.getBoundingClientRect().bottom);
          if(tab==='add')assert.equal(distance,gap);
          else assert.equal(await page.locator('#summary').isVisible(),false);
        }
      }
    }
    await page.emulateMedia({reducedMotion:'reduce',colorScheme:'dark'});
    await page.click('[data-tab=more]');await page.locator('details[data-group="Оформление"]>summary').click();await page.click('[data-theme-option=system]');
    await page.getByText('Типографика',{exact:true}).click();
    const font=page.locator('[data-pref=font]');
    for(const family of ['SF Pro','Helvetica Neue','Inter','Roboto','Manrope','Onest','IBM Plex Sans','Golos Text']){
      await font.selectOption(family);
      for(const weight of ['300','400','500']){
        await page.locator('[data-pref=weight]').selectOption(weight);
        const faces=await page.evaluate(async({family,weight})=>(await document.fonts.load(weight+' 16px "'+family+'"','Расходы EUR 0123456789 €')).map(f=>f.status),{family,weight});
        if(family!=='SF Pro'&&family!=='Helvetica Neue')assert.ok(faces.length&&faces.every(s=>s==='loaded'),family+' '+weight);
      }
    }
    await page.click('[data-tab=add]');await page.locator('html').evaluate(el=>el.style.fontSize='125%');await check('large text');
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log('WebKit: 6 mobile widths, 2 themes, native controls, compact viewport, charts, large text passed.');
} finally {
  await browser?.close();await server.close();
}
