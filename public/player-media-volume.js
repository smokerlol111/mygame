/* Personal media gain only. Playback/seek remain under the existing HOST controls. */
window.PlayerMediaVolume = (() => {
  const elements={audio:document.getElementById('playerAudio'),video:document.getElementById('playerVideo')};
  const preferences={},base={audio:1,video:1};
  const key=kind=>`sgPlayerMediaVolume_${kind}`;
  const clamp=value=>Math.max(0,Math.min(1,value));
  function read(kind) {
    try {
      const saved=localStorage.getItem(key(kind));
      const value=saved===null||saved.trim()===''?NaN:Number(saved);
      if(Number.isFinite(value)&&value>=0&&value<=1)return value;
    } catch { /* Volume still works for this tab if browser storage is unavailable. */ }
    return 1;
  }
  function apply(kind) {
    elements[kind].volume=clamp(preferences[kind]*base[kind]);
    document.getElementById(`mediaVolumeValue_${kind}`).textContent=`${Math.round(preferences[kind]*100)}%`;
  }
  for(const kind of Object.keys(elements)) {
    preferences[kind]=read(kind);
    const slider=document.getElementById(`mediaVolume_${kind}`);
    slider.value=String(Math.round(preferences[kind]*100));
    slider.addEventListener('input',()=>{
      const value=Number(slider.value);
      if(!Number.isFinite(value))return;
      preferences[kind]=clamp(value/100);
      apply(kind);
      if(!window.QuizPreview)try {localStorage.setItem(key(kind),String(preferences[kind]));}catch { /* Keep the live setting. */ }
    });
    apply(kind);
  }
  return {
    setBase(kind,value) {
      if(!(kind in elements)||!Number.isFinite(value))return;
      base[kind]=clamp(value);
      apply(kind);
    },
  };
})();
