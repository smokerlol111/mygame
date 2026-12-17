/* A separate, explicitly opened camera tab. No quiz identity is sent to VDO.Ninja. */
(() => {
  const args=new URLSearchParams(location.hash.slice(1)),code=args.get('room')||'',ticket=args.get('ticket')||'';
  const socket=io(),start=document.getElementById('startCamera'),stop=document.getElementById('stopCamera'),status=document.getElementById('status');
  let frame=null,pending=false,startVersion=0;
  const origin='https://vdo.ninja';
  const embedded=window.parent!==window&&new URLSearchParams(location.search).get('embedded')==='1';
  if(embedded)document.body.classList.add('cameraPublisherEmbedded');
  function publishStatus(message,phase='status') {
    status.textContent=message;
    if(embedded)window.parent.postMessage({type:'quiz-camera-publisher',code,active:!!frame,phase,message},location.origin);
  }
  function stopLocal(message) {
    startVersion++;pending=false;
    if(frame){frame.contentWindow?.postMessage({close:'estop'},origin);frame.remove();frame=null;}
    stop.disabled=true;start.disabled=!socket.connected||!code||!ticket;publishStatus(message,'stopped');
  }
  start.onclick=()=>{
    if(pending||frame)return;
    pending=true;start.disabled=true;
    const version=++startVersion;
    socket.timeout(5000).emit('cameraPublisherConnect',{code,ticket},(error,result)=>{
      if(version!==startVersion)return;
      pending=false;
      if(error||!result?.ok||!result.pushURL){stopLocal(result?.error||'Камера недоступна. Поверніться у HOST чи PLAYER й перепідключіть камеру.');return;}
      const url=new URL(result.pushURL);
      if(url.origin!==origin||url.pathname!=='/'||!url.searchParams.has('push')||url.searchParams.get('audiodevice')!=='0'){stopLocal('Некоректне посилання камери.');return;}
      frame=document.createElement('iframe');frame.title='Власна камера VDO.Ninja';frame.referrerPolicy='no-referrer';
      frame.allow='camera https://vdo.ninja; autoplay https://vdo.ninja; fullscreen';
      frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups');
      frame.style.cssText='border:0;width:100%;height:100%';frame.src=url.href;document.getElementById('publisher').append(frame);
      stop.disabled=false;publishStatus('Виберіть камеру та надайте дозвіл у VDO.Ninja. Мікрофон вимкнений.');
    });
  };
  stop.onclick=()=>{stopLocal('Захоплення камери припинено.');socket.emit('cameraStop',{code},()=>{});};
  socket.on('cameraPublisherStop',p=>stopLocal(p.reason||'Камеру вимкнено.'));
  socket.on('disconnect',()=>{pending=false;stopLocal('Зв’язок втрачено. Камеру зупинено; після відновлення натисніть «Підключити камеру».');});
  socket.on('connect',()=>{start.disabled=!code||!ticket;});
  window.addEventListener('message',event=>{
    if(embedded&&event.origin===location.origin&&event.source===window.parent&&event.data?.type==='quiz-camera-command'){
      if(event.data.action==='compact')document.body.classList.toggle('cameraPublisherCompact',event.data.value===true);
      if(event.data.action==='stop'){stopLocal('Захоплення камери припинено.');socket.emit('cameraStop',{code},()=>{});}
      return;
    }
    if(event.origin!==origin||!frame||event.source!==frame.contentWindow||!event.data||typeof event.data!=='object')return;
    if(event.data.action==='push-connection'&&typeof event.data.value==='boolean')publishStatus(event.data.value?'Потік передається приймачу.':'Немає підключеного приймача. Камеру можна вимкнути кнопкою вище.',event.data.value?'connected':'waiting');
  });
  window.addEventListener('pagehide',()=>{stopLocal('Камеру вимкнено.');socket.disconnect();},{once:true});
  if(!code||!ticket){start.disabled=true;status.textContent='Відкрийте персональне запрошення з PLAYER або від ведучого.';}
})();
