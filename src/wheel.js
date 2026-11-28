// The native radios in the expanded grid hold the one committed category ID.
export function mountWheel(host,{glyph,info,escape,expanded,onExpand,onInput}){
  const grid=host.querySelector('fieldset'), radios=[...grid.querySelectorAll('input')];
  if(!radios.length)return;
  if(!radios.some(r=>r.checked))radios[0].checked=true;
  const selected=()=>radios.findIndex(r=>r.checked);
  const count=radios.length, copies=count===1?1:5, middle=Math.floor(copies/2)*count;
  const bar=document.createElement('div');bar.className='wheel-heading';
  bar.innerHTML='<span>Категория</span><button type="button" aria-expanded="'+expanded+'">'+(expanded?'Свернуть ⌃':'Все категории ⌄')+'</button>';
  host.prepend(bar);grid.hidden=!expanded;grid.querySelector('legend').classList.add('sr-only');
  bar.querySelector('button').onclick=()=>onExpand(!expanded);
  grid.onclick=event=>{if(event.target.matches('input[type=radio]')){onInput();onExpand(false)}};
  if(expanded)return;
  const shell=document.createElement('div');shell.className='wheel-shell';
  const strip=document.createElement('div');strip.className='wheel';strip.tabIndex=0;
  strip.setAttribute('role','listbox');strip.setAttribute('aria-label','Категория');
  const cells=[];
  for(let i=0;i<count*copies;i++){
    const index=i%count, cat=info(radios[index].value),cell=document.createElement('div');
    cell.className='wheel-item';cell.innerHTML=glyph(cat.icon)+'<span>'+escape(cat.name)+'</span>';
    if(i>=middle&&i<middle+count){cell.id='wheel-option-'+index;cell.setAttribute('role','option')}
    else cell.setAttribute('aria-hidden','true');
    strip.append(cell);cells.push(cell);
  }
  shell.append(strip);host.append(shell);
  let timer, active=selected(),busy=false,tapped=null;
  const target=i=>cells[i].offsetLeft+(cells[i].offsetWidth-strip.clientWidth)/2;
  function paint(index){
    const cat=info(radios[index].value);shell.style.setProperty('--base',cat.color);
    shell.style.setProperty('--selected','var(--accent-'+cat.color.slice(1)+')');strip.setAttribute('aria-activedescendant','wheel-option-'+index);
    cells.forEach((el,i)=>{el.classList.toggle('chosen',i%count===index);if(el.id)el.setAttribute('aria-selected',String(i%count===index))});
  }
  function nearest(){
    if(!strip.clientWidth)return selected();
    const step=cells[1]?cells[1].offsetLeft-cells[0].offsetLeft:1;
    return Math.max(0,Math.min(cells.length-1,Math.round((strip.scrollLeft-target(0))/(step||1))));
  }
  function center(){if(strip.clientWidth)strip.scrollLeft=target(middle+selected());paint(selected())}
  function settle(){
    clearTimeout(timer);if(!strip.clientWidth)return;
    const i=nearest(),index=i%count;
    if(index!==selected()){radios[index].checked=true;onInput()}
    active=index;busy=false;tapped=null;center();
  }
  strip.onscroll=()=>{busy=true;active=nearest()%count;paint(active);clearTimeout(timer);timer=setTimeout(settle,130)};
  const move=i=>{if(!strip.clientWidth)return;tapped=i;busy=true;strip.scrollTo({left:target(i),behavior:window.matchMedia?.('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'})};
  strip.onpointerdown=()=>{tapped=null};
  cells.forEach((cell,i)=>cell.onclick=()=>move(i));
  strip.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();
    const index=e.key==='Home'?0:e.key==='End'?count-1:(active+(e.key==='ArrowLeft'?-1:1)+count)%count;
    radios[index].checked=true;active=index;center();onInput()};
  center();const observer=typeof ResizeObserver==='function'?new ResizeObserver(center):null;observer?.observe(strip);
  return {commit(){if(tapped!==null){const index=tapped%count;radios[index].checked=true;active=index;tapped=null;busy=false;center();onInput();return}if(busy||strip.clientWidth&&nearest()%count!==selected())settle()},dispose(){observer?.disconnect();clearTimeout(timer)}};
}
