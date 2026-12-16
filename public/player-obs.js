/* Same OBS renderer, isolated private context. No game commands from the screen. */
window.PlayerOBS=(()=>{
  const isPlayerScreen=new URLSearchParams(location.search).get('mode')==='player';
  const token=new URLSearchParams(location.hash.slice(1)).get('playerObs')||'';
  const groups={music:'Музика',media:'Медіапитання',gong:'Гонг',buzz:'BUZZ',effects:'Звукові ефекти',awards:'Музика нагородження'};
  const privacy={showCameras:'Автоматично показувати всі камери в моєму OBS',shareDraft:'Показувати мою відповідь під час введення',shareBets:'Показувати мої ставки',shareTyping:'Показувати статус введення',highlightSelf:'Виділяти мою рамку',shareSubmitted:'Показувати мою надіслану відповідь до загального розкриття'};
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,fn)=>{const b=node('button',text,'btn secondary');b.type='button';b.onclick=fn;return b;};
  let identity='',privateState=null,screen=null,statusBox=null,authorized=false,blockTimer=null,blockDeadline=0;
  let sound={music:1,media:1,gong:1,buzz:1,effects:1,awards:1,muted:false};
  const media=new Map();
  function applyAudio(){for(const [el,{group,base}]of media){const gain=sound.muted?0:Math.max(0,Math.min(1,base*(sound[group]??1)));if(el.volume!==gain)el.volume=gain;if(el instanceof HTMLMediaElement&&el.isConnected)el.removeAttribute('controls');}}
  function registerMedia(el,group,base=1){if(!isPlayerScreen)return;media.set(el,{group,base});applyAudio();}
  function render(state=screen?.getState()) {
    if(!isPlayerScreen||!authorized||!identity||!privateState||!state)return;
    if(!statusBox){statusBox=node('aside','','panel playerObsStatus');statusBox.id='playerObsStatus';statusBox.setAttribute('aria-live','polite');statusBox.append(node('b','','playerObsMessage'),node('p','','playerObsDraftValue'),node('p','','playerObsAccepted'),node('p','','playerObsBet'));document.body.append(statusBox);}
    const statusParent=state.uiTheme==='halloween'?document.querySelector('#halloweenBroadcast [data-obs-slot="chat"] .broadcast-window')||document.body:document.body;
    if(statusBox.parentElement!==statusParent)statusParent.append(statusBox);
    const blocked=Math.max(0,blockDeadline-performance.now());
    statusBox.querySelector('.playerObsMessage').textContent=blocked>0?`Фальстарт: ще ${(blocked/1000).toFixed(1)} с`:privateState.status==='Фальстарт — зачекай'?'Час блокування минув; чекай сигналу гри.':privateState.status||'Ти в грі';
    const draft=privateState.draftValue;
    statusBox.querySelector('.playerObsDraftValue').textContent=draft!==null?`Чернетка ${privateState.draftType?.endsWith('Bet')?'ставки':'відповіді'}: ${draft}`:privateState.typing?'Вводиш відповідь…':'';
    statusBox.querySelector('.playerObsAccepted').textContent=privateState.submitted?`${privateState.acceptedType?.endsWith('Bet')?'Ставку прийнято.':'Відповідь надіслано.'}${privateState.acceptedValue!==null?' Твоє значення: '+privateState.acceptedValue:''}`:'';
    statusBox.querySelector('.playerObsBet').textContent=privateState.bet!==null?`Твоя ставка: ${privateState.bet}`:'';
    for(const card of document.querySelectorAll('.obs-player-camera[data-player-id],.halloween-camera[data-player-id]')){
      const self=card.dataset.playerId===identity;
      card.classList.toggle('playerObsSelf',self&&privateState.settings.highlightSelf);
      const caption=card.querySelector('.camera-caption b');
      if(caption){let tag=caption.querySelector('.playerObsYou');if(self&&!tag){tag=node('small',' ТИ','playerObsYou');caption.append(tag);}else if(!self)tag?.remove();}
    }
    for(const el of document.querySelectorAll('video.quizVideo,audio.quizAudio'))registerMedia(el,'media');
    for(const el of [...media.keys()])if(el.tagName&&el.classList.contains('quizMedia')&&!el.isConnected)media.delete(el);
  }
  function attachScreen(context) {
    if(!isPlayerScreen||screen)return;screen=context;
    context.socket.on('playerObsSnapshot',data=>{
      if(data.code!==context.getCode()||(identity&&data.playerId!==identity))return;
      if(privateState?.questionInstanceId===data.questionInstanceId&&privateState.revision>=data.revision)return;
      identity=data.playerId;privateState=data;sound={...sound,...data.sound};
      clearInterval(blockTimer);blockTimer=null;blockDeadline=performance.now()+Number(data.falseStartRemainingMs||0);
      if(data.falseStartRemainingMs>0)blockTimer=setInterval(()=>{render();if(performance.now()>=blockDeadline){clearInterval(blockTimer);blockTimer=null;}},100);
      try{localStorage.setItem('sgPlayerObsSound_'+identity,JSON.stringify(sound));}catch{}
      QuizCameras.setViewerEnabled(authorized&&!!data.settings.showCameras);applyAudio();render();
    });
    const clear=()=>{QuizCameras.setViewerEnabled(false);authorized=false;privateState=null;clearInterval(blockTimer);blockTimer=null;statusBox?.remove();statusBox=null;for(const card of document.querySelectorAll('.playerObsSelf'))card.classList.remove('playerObsSelf');for(const tag of document.querySelectorAll('.playerObsYou'))tag.remove();for(const el of media.keys()){el.pause();}media.clear();};
    context.socket.on('playerObsRevoked',data=>{if(data.code!==context.getCode())return;clear();context.socket.emit('playerObsUnsubscribe',{},()=>{});document.getElementById('app').textContent=data.reason||'OBS-посилання відкликано.';});
    context.socket.on('roomClosed',clear);
    context.socket.on('disconnect',()=>{authorized=false;privateState=null;QuizCameras.setViewerEnabled(false);});
    window.addEventListener('pagehide',()=>{clear();context.socket.disconnect();},{once:true});
  }
  function attachPlayer({socket,getState,getCode}) {
    let config=null,panel=null,requested='',pending=false,draftTimer=null,soundTimer=null,lastSent=0,revision=0,latest=null,restored='';
    const emit=(event,payload,cb=()=>{})=>socket.timeout(5000).emit(event,{code:getCode(),...payload},(error,result)=>{if(!error&&result?.ok)cb(result);else{if(panel)panel.querySelector('.playerObsNotice').textContent=result?.error||'Персональний OBS недоступний.';cb(null);}});
    const soundKey=()=>config?'sgPlayerObsSound_'+config.playerId:'';
    function clear(){clearTimeout(draftTimer);clearTimeout(soundTimer);draftTimer=null;soundTimer=null;latest=null;config=null;panel?.remove();panel=null;requested='';}
    function accept(data){
      if(!data||!getState()||data.code!==getCode())return;
      if(config?.questionInstanceId!==data.questionInstanceId){clearTimeout(draftTimer);draftTimer=null;latest=null;revision=0;}
      config=data;revision=Math.max(revision,data.nextRevision||0);
      if(!panel)mount();
      panel.querySelector('.playerObsLink').value=data.path?GameUI.publicUrl(data.path):'';
      panel.querySelector('.playerObsSettings').hidden=!data.streaming;
      panel.querySelector('summary').textContent=data.streaming?'OBS для стріму':'Стрім';
      for(const b of panel.querySelectorAll('[data-streaming]'))b.setAttribute('aria-pressed',String(data.streaming===(b.dataset.streaming==='true')));
      if(data.streaming===null)panel.open=true;
      for(const [key]of Object.entries(privacy))panel.querySelector(`[data-privacy="${key}"]`).checked=!!data.settings[key];
      for(const key of Object.keys(groups)){const slider=panel.querySelector(`[data-sound="${key}"]`);slider.value=String(Math.round((data.sound[key]??1)*100));slider.nextElementSibling.textContent=slider.value+'%';}
      panel.querySelector('[data-sound="muted"]').checked=!!data.sound.muted;
      if(data.streaming&&restored!==data.playerId){restored=data.playerId;try{const saved=JSON.parse(localStorage.getItem(soundKey())||'null');if(saved&&JSON.stringify(saved)!==JSON.stringify(data.sound))emit('playerObsSettings',{sound:saved},accept);}catch{}}
    }
    function saveSound(){const value={muted:panel.querySelector('[data-sound="muted"]').checked};for(const key of Object.keys(groups))value[key]=Number(panel.querySelector(`[data-sound="${key}"]`).value)/100;try{localStorage.setItem(soundKey(),JSON.stringify(value));}catch{}emit('playerObsSettings',{sound:value},accept);}
    function mount(){
      panel=node('details','','playerObsControls');panel.id='playerObsControls';panel.append(node('summary','Стрім'));
      const wrapper=node('div','','playerObsControlsBody');panel.append(wrapper);wrapper.append(node('strong','Ви будете стрімити?'));
      for(const [label,value]of [['Так',true],['Ні',false]]){const choice=button(label,()=>emit('playerObsStreaming',{streaming:value},data=>{accept(data);if(data)panel.open=value;}));choice.dataset.streaming=String(value);wrapper.append(choice);}
      wrapper.append(node('p','','playerObsNotice'));
      const body=node('div','','playerObsSettings');body.hidden=true;wrapper.append(body);
      body.append(node('p','Browser Source: 1920×1080. Це приватне посилання лише для перегляду.','muted'));
      const input=node('input','','playerObsLink');input.readOnly=true;input.setAttribute('aria-label','Персональне OBS-посилання');body.append(input);
      body.append(button('Копіювати посилання',()=>{if(navigator.clipboard)navigator.clipboard.writeText(input.value).catch(()=>{input.focus();input.select();});else{input.focus();input.select();}}),button('Відкрити попередній перегляд',()=>window.open(input.value,'_blank','noopener')),button('Перевипустити посилання',()=>{if(confirm('Відкликати попереднє OBS-посилання?'))emit('playerObsRotate',{},accept);}));
      body.append(node('strong','Приватність'));
      for(const [key,label]of Object.entries(privacy)){const row=node('label'),check=node('input');check.type='checkbox';check.dataset.privacy=key;check.onchange=()=>{const value={};for(const name of Object.keys(privacy))value[name]=panel.querySelector(`[data-privacy="${name}"]`).checked;emit('playerObsSettings',{settings:value},next=>{accept(next);const id=Object.keys(fields).find(name=>fields[name]===config?.draftType);queueInput(document.getElementById(id));});};row.append(check,document.createTextNode(' '+label));body.append(row);}
      body.append(node('p','Відповіді та ставки побачать глядачі стріму лише після твого дозволу. Рекомендуємо затримку трансляції проти стрімснайпінгу.','muted'),node('strong','Звук персонального OBS'));
      const mute=node('label'),box=node('input');box.type='checkbox';box.dataset.sound='muted';box.onchange=saveSound;mute.append(box,document.createTextNode(' Вимкнути весь звук OBS'));body.append(mute);
      for(const [key,label]of Object.entries(groups)){const row=node('label',label,'playerObsSound'),slider=node('input'),out=node('output');slider.type='range';slider.min='0';slider.max='100';slider.dataset.sound=key;slider.oninput=()=>{out.textContent=slider.value+'%';clearTimeout(soundTimer);soundTimer=setTimeout(saveSound,200);};row.append(slider,out);body.append(row);}
      const header=document.querySelector('.playerPageHeader');header.insertBefore(panel,header.querySelector('.playerSessionControls'));
    }
    const fields={firstTurnAnswer:'firstTurn',numericAnswer:'numeric',finalAnswer:'finalAnswer',bet:'finalBet',vbBet:'vaBankBet'};
    function queueInput(input){
      if(!config?.streaming||!fields[input?.id]||fields[input.id]!==config.draftType)return;
      const bet=config.draftType.endsWith('Bet'),share=bet?config.settings.shareBets:config.settings.shareDraft;
      if(!share&&!config.settings.shareTyping)return;
      latest={questionInstanceId:config.questionInstanceId,draftType:config.draftType,draftValue:share?input.value:undefined,typing:input.value.length>0};
      if(draftTimer)return;
      draftTimer=setTimeout(()=>{draftTimer=null;if(!latest||!socket.connected)return;lastSent=Date.now();const value=latest;latest=null;emit('playerObsDraft',{...value,revision:++revision});},Math.max(0,260-(Date.now()-lastSent)));
    }
    const sync=()=>{if(!getState()){clear();return;}const current=getCode();if(config&&config.code!==current)clear();if(!current||requested===current||pending)return;pending=true;emit('playerObsConfigure',{},data=>{pending=false;requested=data?current:'';accept(data);});};
    const onInput=event=>queueInput(event.target);
    socket.on('state',sync);socket.on('connect',()=>{requested='';pending=false;sync();});socket.on('playerObsConfig',accept);
    document.addEventListener('input',onInput);
    document.addEventListener('playerSessionCleared',clear);
    window.addEventListener('pagehide',()=>{clear();document.removeEventListener('input',onInput);},{once:true});
    sync();
  }
  return {isPlayerScreen,token,attachPlayer,attachScreen,setIdentity:id=>{if(id){identity=id;authorized=true;}},get authorized(){return authorized;},render,registerMedia,applyAudio};
})();
