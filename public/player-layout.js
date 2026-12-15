/* PLAYER presentation only. Camera windows and media elements stay mounted. */
window.PlayerLayout = (() => {
  let frame = 0;
  const app = document.getElementById('app');
  const stage = document.getElementById('playerStage');
  const cameras = document.getElementById('playerCameras');
  cameras.innerHTML = Array.from({length:4}, (_,slot) => `<article class="playerCamera" data-camera-slot="${slot}"><div class="playerCameraWindow"></div><div class="playerCameraCaption"><div class="playerCameraName"><b></b><span class="playerCameraReaction"></span></div><span class="playerCameraScore"></span></div></article>`).join('');
  const text = (el,value) => { if(el.textContent!==value) el.textContent=value; };
  function update(state) {
    document.getElementById('leaveRoom').hidden=!state;
    const answerer=state?.paused || state?.phase==='paused' ? null : GameUI.answererId(state);
    for(const card of cameras.children) {
      const player=state?.players?.find(p=>p.cameraSlot===Number(card.dataset.cameraSlot));
      const classes=`playerCamera ${player?.id===answerer && player ? 'is-answering' : ''} ${player && state?.voice?.speakingPlayerIds?.includes(player.id) ? 'is-speaking' : ''} ${player && !player.connected ? 'is-offline' : ''} ${player ? GameUI.wrongAnswerClass(player,state) : ''}`;
      if(card.className!==classes) card.className=classes;
      if(player) card.dataset.playerId=player.id;
      else card.removeAttribute('data-player-id');
      text(card.querySelector('b'),player?.name || '');
      text(card.querySelector('.playerCameraScore'),GameUI.finalScoreText(player,state));
      const reaction=card.querySelector('.playerCameraReaction');
      const html=player ? GameUI.reactionHTML(player,state,true) : '';
      if(reaction.innerHTML!==html) reaction.innerHTML=html;
    }
    schedule();
  }
  function fit() {
    if(!app.clientWidth || !app.clientHeight) return;
    let content=app.querySelector(':scope > .playerFitContent');
    if(!content) {
      content=document.createElement('div');
      content.className='playerFitContent';
      content.append(...app.childNodes);
      app.append(content);
    }
    // Question text, emoji and images share one dynamic region above the fixed action.
    const action=content.querySelector(':scope > .playerAction');
    if(action && !content.querySelector(':scope > .playerQuestionArea')) {
      const area=document.createElement('div');
      area.className='playerQuestionArea';
      const parts=[...content.children].filter(el=>el.matches('.question,.playerImageRevealWrap,.playerEmoji,img'));
      action.before(area);
      area.append(...parts);
    }
    const style=getComputedStyle(app), left=parseFloat(style.paddingLeft)||0, top=parseFloat(style.paddingTop)||0;
    const width=app.clientWidth-left-(parseFloat(style.paddingRight)||0);
    let height=app.clientHeight-top-(parseFloat(style.paddingBottom)||0);
    if(width<=0) return;
    // Cap question text independently before fitting the full phase and its controls.
    content.style.width=`${width}px`;
    content.style.setProperty('--player-buzz-fit-scale','1');
    const probe=document.createElement('div');
    probe.style.cssText='position:absolute;visibility:hidden;width:0';
    stage.append(probe);
    const length=name=>{probe.style.height=`var(${name})`;return probe.getBoundingClientRect().height;};
    const textMax=length('--player-text-max-height');
    const mediaMax=length('--player-media-max-height');
    const mediaMin=length('--player-media-min-height');
    probe.remove();
    const images=[...content.querySelectorAll('.playerImageRevealImg,img[alt="Ілюстрація правильної відповіді"]')];
    const question=content.querySelector('.question');
    const video=document.getElementById('playerVideo');
    const videoPanel=document.getElementById('playerVideoPanel');
    const videoVisible=getComputedStyle(videoPanel).display!=='none';
    const textOnly=!!question && !!content.querySelector('.playerAction') && !videoVisible && !content.querySelector('img,video,.playerEmoji');
    const board=content.querySelector('.playerBoard');
    content.classList.toggle('playerTextOnly',textOnly);
    content.classList.toggle('playerBoardView',!!board);
    if(!textOnly&&!board) content.style.removeProperty('height');
    // First measure everything that must remain visible besides the media itself.
    for(const image of images) image.style.height='0px';
    if(videoVisible) {
      const panelStyle=getComputedStyle(videoPanel);
      const panelInsets=(parseFloat(panelStyle.paddingTop)||0)+(parseFloat(panelStyle.paddingBottom)||0)
        +(parseFloat(panelStyle.borderTopWidth)||0)+(parseFloat(panelStyle.borderBottomWidth)||0);
      const appInsets=app.offsetHeight-height;
      const gap=parseFloat(getComputedStyle(stage).rowGap)||0;
      // Leave room for fractional border/padding rounding. The fixed-height BUZZ
      // cannot shrink to recover a missing pixel; fitting it would erase its label.
      const required=Math.ceil(content.scrollHeight+appInsets+(images.length?Math.min(mediaMin,stage.clientHeight*.25):0))+2;
      const remaining=stage.clientHeight-gap-panelInsets-required;
      video.style.height=`${Math.max(Math.min(mediaMin,stage.clientHeight*.35),Math.min(mediaMax,remaining))}px`;
      height=app.clientHeight-top-(parseFloat(style.paddingBottom)||0);
    }
    if(height<=0) return;
    let fitQuestion=()=>{};
    if(question) {
      let inner=question.querySelector('.playerQuestionContent');
      if(!inner) {
        inner=document.createElement('div');
        inner.className='playerQuestionContent';
        inner.append(...question.childNodes);
        question.append(inner);
        question.classList.add('playerQuestionViewport');
      }
      const cap=Math.min(textMax,height*.45);
      fitQuestion=phaseScale=>{
        // The phase can reflow at a wider logical width while it scales down.
        // Re-measure against that actual parent width so text fills the visible panel.
        const questionWidth=question.clientWidth;
        const logicalCap=textOnly?question.clientHeight:cap/phaseScale;
        inner.style.width='100%';
        let scale=1;
        if(inner.scrollHeight>logicalCap) {
          let low=0, high=1;
          for(let i=0;i<12;i++) {
            const mid=(low+high)/2;
            inner.style.width=`${questionWidth/mid}px`;
            if(inner.scrollHeight*mid<=logicalCap) low=mid; else high=mid;
          }
          scale=Math.max(low,1/4096);
        }
        inner.style.width=scale===1?'100%':`${questionWidth/scale}px`;
        inner.style.transform=`scale(${scale})`;
        if(textOnly) {
          question.style.removeProperty('height');
          inner.style.top=`${Math.max(0,(question.clientHeight-inner.scrollHeight*scale)/2)}px`;
        } else {
          question.style.height=`${Math.ceil(inner.scrollHeight*scale)}px`;
          inner.style.top='0px';
        }
      };
    }
    const fits=scale=>{
      content.style.width=`${width/scale}px`;
      if(textOnly||board) content.style.height=`${height/scale}px`;
      // Keep BUZZ's visible height/font constant while the surrounding phase reflows.
      content.style.setProperty('--player-buzz-fit-scale',String(scale));
      fitQuestion(scale);
      if(board) for(const heading of board.querySelectorAll('.mobileCategoryName')) {
        heading.style.removeProperty('font-size');
        const label=heading.firstElementChild,style=getComputedStyle(heading);
        const available=heading.clientHeight-(parseFloat(style.paddingTop)||0)-(parseFloat(style.paddingBottom)||0);
        let font=parseFloat(style.fontSize);
        while(label.offsetHeight>available+1&&font>8){font-=.5;heading.style.fontSize=`${font}px`;}
      }
      if(images.length) {
        for(const image of images) image.style.height='0px';
        const remaining=(height/scale-content.scrollHeight-2)/images.length;
        const minimum=Math.min(mediaMin,height*.35/images.length)/scale;
        const target=Math.min(mediaMax/scale,Math.max(minimum,remaining));
        content.style.setProperty('--player-image-limit',`${mediaMax/scale}px`);
        for(const image of images) image.style.height=`${Math.max(0,target)}px`;
      }
      return content.scrollHeight*scale<=height+(textOnly||board?1:0) && content.scrollWidth*scale<=width+.5;
    };
    let scale=1;
    if(!fits(1)) {
      let low=0,high=1;
      for(let i=0;i<14;i++) { const mid=(low+high)/2; if(fits(mid))low=mid;else high=mid; }
      scale=Math.max(low,1/16384);fits(scale);
    }
    content.style.transform=`scale(${scale})`;
    content.style.left=`${left}px`;
    content.style.top=`${top}px`;
  }
  function schedule() {
    if(frame) return;
    frame=requestAnimationFrame(()=>{frame=0;fit();});
  }
  new MutationObserver(schedule).observe(app,{subtree:true,childList:true,characterData:true});
  if(typeof ResizeObserver!=='undefined') {
    const resize=new ResizeObserver(schedule);resize.observe(app);resize.observe(stage);
  }
  for(const id of ['playerVideoPanel','playerAudioPanel']) new MutationObserver(schedule).observe(document.getElementById(id),{attributes:true,attributeFilter:['style']});
  const parameters=new MutationObserver(schedule);
  parameters.observe(document.body,{attributes:true,attributeFilter:['style','data-ui-theme']});
  stage.addEventListener('load',schedule,true);
  stage.addEventListener('loadedmetadata',schedule,true);
  window.addEventListener('resize',schedule);
  window.visualViewport?.addEventListener('resize',schedule);
  document.fonts?.ready.then(schedule);
  return {update};
})();
