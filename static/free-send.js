"use strict";
(function(){
  const dialog=$("free-send-dialog");
  let config=null,reverse={},buffer="",transcript="",timer=null,queuedSubmit=false,ready=false,openSerial=0;
  const inputIds=["free-dit","free-dah","free-clear","free-submit","free-auto","free-gap","free-word-space","free-reset"];
  const active=()=>dialog.open&&ready;
  const glyph=pattern=>pattern.replaceAll(".","·").replaceAll("-","−");
  function updateBuffer(){text("free-buffer",buffer?glyph(buffer):"—");}
  function updateTranscript(){
    text("free-transcript",transcript||"Your decoded characters will appear here.");
    $("free-transcript").classList.toggle("empty",!transcript);
    $("free-transcript").scrollTop=$("free-transcript").scrollHeight;
  }
  function cancelTimer(){clearTimeout(timer);timer=null;}
  function unpress(){for(const id of ["free-dit","free-dah"])$(id).classList.remove("pressed");}
  function clearInput(){
    cancelTimer();queuedSubmit=false;keyer.reset();buffer="";updateBuffer();unpress();
  }
  function gap(){
    return Math.max(250,Math.min(2500,Number($("free-gap").value)||700));
  }
  function schedule(){
    cancelTimer();
    if(active()&&$("free-auto").checked&&buffer&&!keyer.busy&&document.hasFocus())
      timer=setTimeout(requestSubmit,gap());
  }
  function decode(){
    if(!active()||!buffer)return;
    const pattern=buffer,character=reverse[pattern];
    clearInput();
    text("free-decoded",character||"Invalid");
    $("free-decoded").className=character?"valid":"invalid";
    text("free-decoded-pattern",glyph(pattern)+(character?"":" · No matching Morse character"));
    transcript=(transcript+(character||"[invalid]")).slice(-6000);
    updateTranscript();
  }
  function requestSubmit(){
    if(!active()||!buffer||queuedSubmit||keyer.straightDown)return;
    cancelTimer();
    if(keyer.busy){queuedSubmit=true;keyer.releaseAll();unpress();}
    else decode();
  }
  const keyer=new PaddleKeyer({
    mode:()=>config?.keying_mode||"iambic_a",
    unitMs:()=>1200/(config?.wpm||20),
    onKeyDown:()=>{try{startStraightTone(config);}catch{}},
    onKeyUp:stopStraightTone,
    onElement:(symbol,duration)=>{
      if(!active())return;
      cancelTimer();buffer+=symbol;updateBuffer();
      try{if(config.keying_mode!=="straight"&&ctx?.state==="running")toneAt(ctx.currentTime+.005,duration/1000,config);}catch{}
      if(buffer.length>=12){keyer.reset();unpress();if(queuedSubmit)decode();else schedule();}
    },
    onIdle:()=>{if(queuedSubmit)decode();else schedule();}
  });
  function paddle(symbol,down){
    if(!active()||(config.keying_mode==="straight"&&symbol!=="."))return;
    $(symbol==="."?"free-dit":"free-dah").classList.toggle("pressed",down&&!queuedSubmit);
    if(down&&!queuedSubmit){cancelTimer();if(buffer.length+keyer.memory.length<12)keyer.press(symbol);}
    else if(!down)keyer.release(symbol);
  }
  function setControls(){
    for(const id of inputIds)$(id).disabled=!active();
    $("free-gap").disabled=!active()||!$("free-auto").checked;
  }
  $("open-free-send").addEventListener("click",async()=>{
    if(!profile||!["idle","complete"].includes(phase)||dialog.open)return;
    const token=++openSerial;
    cancelMapping();stopAudio();clearInput();ready=false;
    config=settingValues();
    reverse=Object.fromEntries(Object.entries(course.morse).map(([c,p])=>[p,c]));
    transcript="";updateTranscript();
    $("free-auto").checked=true;$("free-gap").value=config.gap_ms;
    text("free-keying",keyingNames[config.keying_mode]+" · "+config.wpm+" WPM");
    configureKeyButtons("free-dit","free-dah","free-dit-symbol","free-dit-label","free-dah-label",config);
    text("free-decoded","—");$("free-decoded").className="";
    text("free-decoded-pattern","Key a character to begin.");
    dialog.showModal();setControls();
    try{await audioReady();if(token!==openSerial||!dialog.open)return;ready=true;setControls();document.activeElement?.blur();}
    catch(e){if(token===openSerial&&dialog.open)text("free-decoded-pattern",e.message);}
  });
  $("close-free-send").addEventListener("click",()=>dialog.close());
  dialog.addEventListener("close",()=>{openSerial++;ready=false;clearInput();stopAudio();});
  $("free-clear").addEventListener("click",()=>{clearInput();stopAudio();document.activeElement?.blur();});
  $("free-submit").addEventListener("click",()=>{requestSubmit();document.activeElement?.blur();});
  $("free-word-space").addEventListener("click",()=>{if(transcript&&!transcript.endsWith(" ")){transcript+=" ";updateTranscript();}document.activeElement?.blur();});
  $("free-reset").addEventListener("click",()=>{clearInput();stopAudio();transcript="";updateTranscript();text("free-decoded","—");$("free-decoded").className="";text("free-decoded-pattern","Key a character to begin.");document.activeElement?.blur();});
  $("free-auto").addEventListener("change",()=>{setControls();schedule();document.activeElement?.blur();});
  $("free-gap").addEventListener("change",()=>{$("free-gap").value=gap();schedule();document.activeElement?.blur();});
  for(const [id,symbol] of [["free-dit","."],["free-dah","-"]]){
    const el=$(id);
    el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);paddle(symbol,true);});
    el.addEventListener("pointerup",e=>{e.preventDefault();paddle(symbol,false);});
    for(const event of ["pointercancel","lostpointercapture"])el.addEventListener(event,e=>{
      e.preventDefault();if(el.classList.contains("pressed")){keyer.releaseAll();unpress();if(!keyer.busy)schedule();}
    });
  }
  document.addEventListener("keydown",e=>{
    if(!active()||e.target===$("free-gap"))return;
    const {code,fresh}=physicalKeyboard.get(e);
    const symbol=code===config.dit_key?".":code===config.dah_key?"-":null;
    if(symbol||["Space","Enter","NumpadEnter","Backspace"].includes(e.code)){
      e.preventDefault();e.stopImmediatePropagation();
      if(symbol){if(fresh)paddle(symbol,true);return;}
      if(e.repeat)return;
      if(e.code==="Backspace"){clearInput();stopAudio();}
      else requestSubmit();
    }
  },true);
  document.addEventListener("keyup",e=>{
    const {code}=physicalKeyboard.get(e);
    if(active()&&[config.dit_key,config.dah_key].includes(code)){
      e.preventDefault();e.stopImmediatePropagation();paddle(code===config.dit_key?".":"-",false);
    }
  },true);
  function releaseOnBlur(){
    if(!active())return;
    cancelTimer();keyer.releaseAll();unpress();stopAudio();
  }
  window.addEventListener("blur",releaseOnBlur);
  window.addEventListener("focus",()=>{if(active()&&!keyer.busy)schedule();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)releaseOnBlur();else if(active()&&!keyer.busy)schedule();});
})();
