let registration, allowed, report, requested=false;
function offer() {
  if (!registration?.waiting || !navigator.serviceWorker.controller || document.querySelector('#upgrade')) return;
  const banner=document.createElement('aside');
  banner.id='upgrade';
  banner.innerHTML='Доступно обновление <button>Обновить</button>';
  document.body.prepend(banner);
  banner.querySelector('button').onclick=()=>{
    if (!allowed()) {alert('Сохраните ввод или закройте редактор перед обновлением.');return}
    if (!registration.waiting) {location.reload();return}
    requested=true;
    registration.waiting.postMessage({type:'ACTIVATE_UPDATE'});
  };
}
export async function setupUpdates(canActivate,notify) {
  allowed=canActivate; report=notify;
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try {
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if (requested && allowed()) location.reload();
    });
    registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
    offer();
    function watch() {
      const installing=registration.installing;
      installing?.addEventListener('statechange',()=>{if(installing.state==='installed')setTimeout(offer,0)});
    }
    watch();registration.addEventListener('updatefound',watch);
  } catch {notify('Не удалось подготовить офлайн-режим. Повторите при подключении к сети.')}
}
export async function checkUpdates(notify=report) {
  if (!registration) {notify('Обновления доступны в установленной версии по HTTPS.');return}
  try {await registration.update();offer();notify(registration.waiting||registration.installing?'Обновление найдено':'Установлена актуальная версия')}
  catch {notify('Не удалось проверить обновления. Проверьте соединение.')}
}
