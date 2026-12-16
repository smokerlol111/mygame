/* PLAYER presentation only. Compact scores and persistent question media. */
window.PlayerLayout = (() => {
  let frame = 0;
  const app = document.getElementById('app');
  const stage = document.getElementById('playerStage');
  const cameras = document.getElementById('playerCameras');
  cameras.innerHTML = Array.from({length:4}, (_,slot) => `<article class="playerCamera" data-camera-slot="${slot}"><div class="playerCameraCaption"><div class="playerCameraName"><b></b><span class="playerCameraReaction"></span></div><span class="playerCameraScore"></span></div></article>`).join('');
  const text = (el,value) => { if(el.textContent!==value) el.textContent=value; };
  function fitQuestionFrame(content, action) {
    const area=content.querySelector(':scope > .playerQuestionArea');
    let question=area?.querySelector('.question');
    if(area&&action&&!question){question=document.createElement('div');question.className='question';area.prepend(question);}
    const videoPanel=document.getElementById('playerVideoPanel'), audioPanel=document.getElementById('playerAudioPanel');
    const videoVisible=videoPanel.style.display!=='none', audioVisible=audioPanel.style.display!=='none';
    const active=!!action && !!question;
    stage.classList.toggle('playerQuestionFrame',active);
    content.classList.toggle('playerQuestionView',active);
    if(!active) {
      for(const panel of [videoPanel,audioPanel]) for(const key of ['top','left','height','width']) if(panel.style[key]) panel.style.removeProperty(key);
      return false;
    }
    content.classList.remove('playerTextOnly','playerTextResult','playerBoardView');
    const style=getComputedStyle(app), left=parseFloat(style.paddingLeft)||0, top=parseFloat(style.paddingTop)||0;
    const width=app.clientWidth-left-(parseFloat(style.paddingRight)||0);
    const height=app.clientHeight-top-(parseFloat(style.paddingBottom)||0);
    Object.assign(content.style,{width:width+'px',height:height+'px',left:left+'px',top:top+'px',transform:'none'});
    content.style.setProperty('--player-buzz-fit-scale','1');
    // An answer illustration must not change the placement of a text question.
    const visual=videoVisible||audioVisible||!!area.querySelector('.playerImageRevealWrap,.playerEmoji');
    content.classList.toggle('playerTextOnly',!visual);
    // Keep the action fixed; center the content above it at its natural height.
    area.classList.add('has-media');
    for(const image of action.querySelectorAll('img')) area.append(image);
    let mediaRegion=area.querySelector(':scope > .playerMediaRegion');
    if(!mediaRegion) {mediaRegion=document.createElement('div');mediaRegion.className='playerMediaRegion';area.append(mediaRegion);}
    mediaRegion.append(...[...area.children].filter(el=>el!==question&&el!==mediaRegion));
    question.classList.add('playerQuestionViewport');
    let inner=question.querySelector('.playerQuestionContent');
    if(!inner) { inner=document.createElement('div');inner.className='playerQuestionContent';inner.append(...question.childNodes);question.append(inner); }
    question.style.removeProperty('height');
    inner.style.width='100%';
    const probe=document.createElement('div');probe.style.cssText='position:absolute;visibility:hidden;width:0';stage.append(probe);
    const length=name=>{probe.style.height=`var(${name})`;return probe.getBoundingClientRect().height;};
    const textMax=length('--player-text-max-height'),mediaMax=length('--player-media-max-height');probe.remove();
    const gap=parseFloat(getComputedStyle(area).rowGap)||0,available=area.clientHeight;
    const textSize=()=>Math.max(inner.scrollHeight,inner.offsetHeight);
    const textHeight=visual?Math.max(0,Math.min(textSize()+2,textMax,available*.45)):available;
    question.style.height=textHeight+'px';
    const textLimit=visual?textHeight:Math.min(textMax,available);
    const fits=scale=>{inner.style.width=width/scale+'px';return textSize()*scale<=textLimit-2;};
    let scale=1;
    if(!fits(1)) {let low=0,high=1;for(let i=0;i<14;i++){const mid=(low+high)/2;if(fits(mid))low=mid;else high=mid;}scale=Math.max(low,1/16384);fits(scale);}
    inner.style.transform=`scale(${scale})`;inner.style.top=Math.max(0,(question.clientHeight-textSize()*scale)/2)+'px';
    const remaining=Math.max(0,available-textHeight-gap);
    const imageLabels=image=>{const wrap=image.closest('.playerImageRevealWrap'),frame=image.closest('.playerImageRevealFrame');return wrap?[...wrap.children].filter(el=>el!==frame).reduce((sum,el)=>sum+el.offsetHeight+8,0):0;};
    let naturalMedia=0;
    for(const image of area.querySelectorAll('.playerImageRevealImg')) naturalMedia+=imageLabels(image)+16+(image.naturalWidth?width*.9*image.naturalHeight/image.naturalWidth:remaining);
    const emoji=area.querySelector('.playerEmoji');
    if(emoji){const s=getComputedStyle(emoji);naturalMedia+=emoji.offsetHeight+(parseFloat(s.marginTop)||0)+(parseFloat(s.marginBottom)||0);}
    if(videoVisible){const video=document.getElementById('playerVideo');naturalMedia=Math.max(naturalMedia,width*.9*(video.videoHeight||9)/(video.videoWidth||16)+14);}
    if(audioVisible)naturalMedia=Math.max(naturalMedia,88);
    let mediaHeight=visual?Math.max(0,Math.min(naturalMedia,mediaMax,remaining)):0;
    area.style.gridTemplateRows=visual?`${textHeight}px ${mediaHeight}px`:`${textHeight}px`;
    let mediaTop;
    if(!visual){
      // Reserve the space below the centered text for a later answer image.
      mediaTop=Math.min(available,(available+textSize()*scale)/2+gap);
      mediaHeight=Math.max(0,available-mediaTop);
      mediaRegion.style.top=mediaTop+'px';mediaRegion.style.height=mediaHeight+'px';
    }else{
      mediaRegion.style.removeProperty('top');mediaRegion.style.removeProperty('height');
      mediaTop=mediaRegion.offsetTop;
    }
    for(const image of area.querySelectorAll('img')) {
      const labels=imageLabels(image);
      const available=Math.max(0,mediaHeight-labels-16), imageWidth=width*.9;
      image.style.height=Math.min(available,image.naturalWidth?imageWidth*image.naturalHeight/image.naturalWidth:available)+'px';
    }
    if(audioVisible&&audioPanel.style.display!=='flex')audioPanel.style.display='flex';
    for(const [panel,visible] of [[videoPanel,videoVisible],[audioPanel,audioVisible]]) if(visible) {
      const positions={top:(content.offsetTop+area.offsetTop+mediaTop+app.offsetTop+app.clientTop)+'px',left:(app.offsetLeft+app.clientLeft+content.offsetLeft+area.offsetLeft)+'px',height:mediaHeight+'px',width:width+'px'};
      for(const [key,value] of Object.entries(positions)) if(panel.style[key]!==value) panel.style[key]=value;
    }
    if(videoVisible) document.getElementById('playerVideo').style.height=Math.max(0,mediaHeight-14)+'px';
    if(action.classList.contains('playerQuestionResult')) {
      let viewport=action.querySelector('.playerAnswerResultViewport');
      if(!viewport) {viewport=document.createElement('div');viewport.className='playerAnswerResultViewport';const answer=document.createElement('div');answer.className='playerAnswerResultContent';answer.append(...action.childNodes);viewport.append(answer);action.append(viewport);}
      const answer=viewport.firstElementChild, answerWidth=viewport.clientWidth;
      const fitsAnswer=scale=>{answer.style.width=answerWidth/scale+'px';return answer.scrollHeight*scale<=viewport.clientHeight-4;};
      let answerScale=1;
      if(!fitsAnswer(1)){let low=0,high=1;for(let i=0;i<14;i++){const mid=(low+high)/2;if(fitsAnswer(mid))low=mid;else high=mid;}answerScale=Math.max(low,1/16384);fitsAnswer(answerScale);}
      answer.style.transform=`scale(${answerScale})`;answer.style.top=Math.max(0,(viewport.clientHeight-answer.scrollHeight*answerScale)/2)+'px';
    }
    return true;
  }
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
    const action=content.querySelector(':scope > .playerAction,:scope > .playerQuestionResult');
    if(action && !content.querySelector(':scope > .playerQuestionArea')) {
      const area=document.createElement('div');
      area.className='playerQuestionArea';
      const parts=[...content.children].filter(el=>el.matches('.question,.playerImageRevealWrap,.playerEmoji,img'));
      action.before(area);
      area.append(...parts);
    }
    if(fitQuestionFrame(content,action)) return;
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
    const noVisualMedia=!videoVisible && !content.querySelector('img,video,.playerEmoji');
    const textOnly=!!question && !!content.querySelector('.playerAction') && noVisualMedia;
    const textResult=!!question && !!content.querySelector('.playerQuestionResult') && noVisualMedia;
    const board=content.querySelector('.playerBoard');
    content.classList.toggle('playerTextOnly',textOnly);
    content.classList.toggle('playerTextResult',textResult);
    content.classList.toggle('playerBoardView',!!board);
    if(!textOnly&&!board&&!textResult) content.style.removeProperty('height');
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
      const videoWidth=videoPanel.clientWidth-(parseFloat(panelStyle.paddingLeft)||0)-(parseFloat(panelStyle.paddingRight)||0);
      const aspectLimit=videoWidth*(video.videoHeight||9)/(video.videoWidth||16);
      video.style.height=`${Math.max(0,Math.min(aspectLimit,Math.max(Math.min(mediaMin,stage.clientHeight*.35),Math.min(mediaMax,remaining))))}px`;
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
      if(textOnly||board||textResult) content.style.height=`${height/scale}px`;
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
        for(const image of images) {
          const parent=image.closest('.playerImageRevealWrap');
          const imageWidth=parent ? parent.clientWidth : content.clientWidth*(parseFloat(getComputedStyle(image).maxWidth)||90)/100;
          const aspectLimit=image.naturalWidth>0 ? imageWidth*image.naturalHeight/image.naturalWidth : Infinity;
          image.style.height=`${Math.max(0,Math.min(target,aspectLimit))}px`;
        }
      }
      return content.scrollHeight*scale<=height+(textOnly||board||textResult?1:0) && content.scrollWidth*scale<=width+.5;
    };
    let scale=1;
    if(!fits(1)) {
      let low=0,high=1;
      for(let i=0;i<14;i++) { const mid=(low+high)/2; if(fits(mid))low=mid;else high=mid; }
      scale=Math.max(low,1/16384);fits(scale);
    }
    content.style.transform=`scale(${scale})`;
    content.style.left=`${left}px`;
    content.style.top=`${top+(question||images.length?Math.max(0,(height-content.scrollHeight*scale)/2):0)}px`;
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
