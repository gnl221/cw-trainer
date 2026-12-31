"use strict";
(function(){
  const glyph=p=>p.replaceAll(".","·").replaceAll("-","−");
  const make=(tag,cls,value)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(value!=null)el.textContent=value;return el;};
  const reference=$("morse-reference-dialog");
  $("open-reference").addEventListener("click",()=>{
    if(!course||!["idle","complete"].includes(phase))return;
    cancelMapping();const grid=$("reference-grid");grid.replaceChildren();
    for(const [label,values] of [
      ["Alphabet",[...course.categories.alphabet].map(c=>[c,course.morse[c]])],
      ["Numbers",[...course.categories.numbers].map(c=>[c,course.morse[c]])],
      ["Punctuation",Object.entries({...Object.fromEntries([...course.categories.symbols].map(c=>[c,course.morse[c]])),...course.reference_extra})],
      ["Common prosigns (sent together)",Object.entries(course.prosigns||{})]
    ]){
      const section=make("section","reference-section");section.append(make("h3","",label));
      const cells=make("div","reference-cells");
      for(const [c,p] of values){const cell=make("div","reference-cell");cell.append(make("strong","",c),make("span","",glyph(p)));cells.append(cell);}
      section.append(cells);grid.append(section);
    }
    reference.showModal();
  });
  $("close-reference").addEventListener("click",()=>reference.close());

  const dialog=$("bot-dialog"), transcript=$("bot-conversation");
  let pid=null,presets=[],selected=null,busyPreset=false,openToken=0;
  let state="idle",config=null,session=null,decoder=null,origin=0,history=[],token=0,abort=null;
  let timer=null,turnTimer=null,queued=null,lastBot=null,retryAction=null;
  let copying=false,closing=false,station=0;
  const completed=new Map();
  const now=()=>performance.now()-origin;
  const active=()=>dialog.open&&state!=="idle";
  const keying=()=>active()&&state==="keying";
  const path=()=>"/api/profiles/"+pid+"/bot-presets";
  const connectionStatus=msg=>text("bot-connection-status",msg);
  function status(msg,kind=""){text("bot-status",msg);$("bot-status").className="game-status "+kind;}
  function setState(value,message){state=value;if(message)status(message);controls();}
  function controls(){
    const running=active(), sending=keying(), preset=Boolean(selected), locked=running||busyPreset;
    for(const id of ["bot-mode","bot-preset","bot-new","bot-name","bot-url","bot-model","bot-api-type","bot-token-budget","bot-key","bot-remove-key","bot-save","bot-char-gap","bot-word-gap","bot-turn-gap","bot-auto-turn","bot-copy"])$(id).disabled=locked;
    $("bot-test").disabled=locked||!preset;$("bot-delete").disabled=locked||!preset;
    $("bot-start").disabled=locked||!preset;$("bot-stop").disabled=!running;
    $("bot-download").disabled=$("bot-json").disabled=running||!completed.has(pid);
    for(const id of ["bot-dit","bot-dah","bot-space","bot-clear","bot-send"])$(id).disabled=!sending;
    $("bot-replay").disabled=!sending||!lastBot;$("bot-retry").hidden=state!=="error";
    $("bot-next-qso").hidden=state!=="qso_complete";
    text("bot-send",copying?"Submit copy (Enter)":"Send turn (Enter)");
    $("bot-copy-label").hidden=$("bot-mode").value!=="qso";
  }
  function showPreset(id){
    selected=presets.find(p=>p.id===id)||null;
    $("bot-preset").value=selected?.id||"";
    $("bot-name").value=selected?.name||"";$("bot-url").value=selected?.base_url||"";
    $("bot-model").value=selected?.model||"";$("bot-api-type").value=selected?.api_type||"auto";$("bot-token-budget").value=selected?.token_budget||1024;$("bot-key").value="";$("bot-remove-key").checked=false;
    $("bot-key").placeholder=selected?.has_key?"Saved key · leave blank to retain":"Optional API key";
    controls();
  }
  async function refreshPresets(preferred=null){
    const id=pid,t=openToken,list=await api(path());
    if(pid!==id||t!==openToken||!dialog.open)return;
    presets=list;$("bot-preset").replaceChildren(new Option("Create a connection",""));
    for(const p of presets)$("bot-preset").add(new Option(p.name+" · "+p.model,p.id));
    showPreset(preferred||presets[0]?.id||"");
    $("bot-connection").open=!selected;
    status(selected?"Ready. Select a mode and start.":"Create a model connection to get started.");
  }
  async function presetAction(fn){
    if(busyPreset||active())return;
    busyPreset=true;controls();connectionStatus("");
    try{await fn();}catch(e){connectionStatus(e.message);}
    finally{busyPreset=false;controls();}
  }
  $("bot-preset").addEventListener("change",()=>{showPreset($("bot-preset").value);connectionStatus("");});
  $("bot-new").addEventListener("click",()=>{showPreset("");$("bot-connection").open=true;$("bot-name").focus();});
  $("bot-save").addEventListener("click",()=>presetAction(async()=>{
    const key=$("bot-key").value;
    const body={name:$("bot-name").value,base_url:$("bot-url").value,model:$("bot-model").value,
      api_type:$("bot-api-type").value,token_budget:Number($("bot-token-budget").value),
      api_key:$("bot-remove-key").checked?"":(key||null)};
    const saved=await post(path()+(selected?"/"+selected.id:""),body,selected?"PUT":"POST");
    await refreshPresets(saved.id);$("bot-key").value="";$("bot-connection").open=true;
    connectionStatus("Connection saved.");
  }));
  $("bot-delete").addEventListener("click",()=>presetAction(async()=>{
    if(!selected||!confirm("Delete this saved model connection and key?"))return;
    await api(path()+"/"+selected.id,{method:"DELETE"});await refreshPresets();connectionStatus("Connection deleted.");
  }));
  $("bot-test").addEventListener("click",()=>presetAction(async()=>{
    connectionStatus("Requesting a short test reply…");
    const result=await post(path()+"/"+selected.id+"/turn",{mode:"test",messages:[]});
    connectionStatus("Connected. Model replied: "+result.text);
  }));
  $("bot-mode").addEventListener("change",controls);
  function render(){
    const log=session||completed.get(pid);
    const visible=$("bot-show").checked;
    show("bot-conversation",visible);show("bot-hidden",!visible);
    transcript.replaceChildren();
    if(visible){
      for(const entry of (log?.entries||[]).filter(e=>["bot","user","copy","draft","error"].includes(e.type)).slice(-100)){
        const item=make("div","bot-message "+entry.type);
        item.append(make("small","",entry.type==="bot"?"Radio bot":entry.type==="copy"?"Your copy":entry.type==="user"?"You":entry.type==="draft"?"Unsent draft":"Model error"),
                    make("div","",entry.text));
        if(entry.score)item.append(make("small","",entry.score.accuracy+"% copy match · "+entry.score.edit_distance+" edits"));
        transcript.append(item);
      }
      if(!transcript.children.length)transcript.append(make("div","muted","Your conversation will appear here."));
      transcript.scrollTop=transcript.scrollHeight;
    }
    renderDraft();
  }
  function renderDraft(){
    text("bot-draft",$("bot-show").checked?(decoder?.text||"—"):"Decoded draft hidden");
    text("bot-buffer",decoder?.pattern?glyph(decoder.pattern):"—");
  }
  $("bot-show").addEventListener("change",render);
  const entry=(type,details)=>{const e={type,at_ms:Math.round(now()),timestamp:new Date().toISOString(),...details};session.entries.push(e);return e;};
  function clearTimers(){clearTimeout(timer);clearTimeout(turnTimer);timer=turnTimer=null;}
  function unpress(){for(const id of ["bot-dit","bot-dah"])$(id).classList.remove("pressed");}
  function resetDraft(){clearTimers();queued=null;keyer.reset();unpress();decoder?.reset();render();}
  function schedule(){
    clearTimers();if(!keying()||keyer.busy||!decoder||!document.hasFocus())return;
    const current=now();decoder.advance(current);
    const delay=decoder.nextDelay(current);
    if(delay!==null)timer=setTimeout(schedule,Math.max(1,Math.ceil(delay)));
    if(config.autoTurn&&decoder.lastEnd!==null&&(decoder.text.trim()||decoder.pattern)){
      const gap=Math.max(config.turnSeconds*1000,decoder.wordGap+decoder.unit);
      turnTimer=setTimeout(()=>request("send"),Math.max(1,Math.ceil(decoder.lastEnd+gap-current)));
    }
  }
  function doAction(action){
    if(!keying())return;
    queued=null;clearTimers();
    if(action==="word"){decoder.word(now());schedule();return;}
    const captured=decoder.flush(now());
    if(!captured.text){status("Key a message first.");schedule();return;}
    const isCopy=copying;
    entry(isCopy?"copy":"user",{...captured,...(isCopy?{expected:lastBot.text,score:copyScore(lastBot.text,captured.text)}:{})});
    resetDraft();render();
    if(isCopy){
      copying=false;
      readyToReply();
    }else{
      history.push({role:"user",content:captured.text.replaceAll("�","?").slice(0,1000)});
      generate(token);
    }
  }
  function request(action){
    if(!keying()||queued||keyer.straightDown)return;
    clearTimers();
    if(keyer.busy){queued=action;keyer.releaseAll();unpress();}
    else doAction(action);
  }
  const keyer=new PaddleKeyer({
    mode:()=>config?.keying_mode||"iambic_a",unitMs:()=>1200/(config?.wpm||20),
    onKeyDown:()=>{try{startStraightTone(config);}catch{}},onKeyUp:stopStraightTone,
    onElement:(symbol,duration)=>{
      if(!keying())return;
      clearTimers();const t=now(),straight=config.keying_mode==="straight";
      decoder.mark(symbol,straight?t-duration:t,straight?t:t+duration);
      try{if(!straight&&ctx?.state==="running")toneAt(ctx.currentTime+.005,duration/1000,config);}catch{}
      if(decoder.text.length>800){queued="send";keyer.releaseAll();unpress();}
    },
    onIdle:()=>{if(queued)doAction(queued);else schedule();}
  });
  function paddle(symbol,down){
    if(!keying()||(config.keying_mode==="straight"&&symbol!=="."))return;
    $(symbol==="."?"bot-dit":"bot-dah").classList.toggle("pressed",down&&!queued);
    if(down&&!queued){clearTimers();if(!keyer.busy)decoder.advance(now());keyer.press(symbol);}
    else if(!down)keyer.release(symbol);
  }
  function stop(){
    if(!session||state==="idle")return;
    token++;abort?.abort();abort=null;
    if(decoder&&keyer.busy)decoder.events.push({type:"interrupted_keying",at_ms:Math.round(now()),straight_key_held:keyer.straightDown});
    clearTimers();keyer.reset();unpress();stopAudio();
    if(decoder&&(decoder.text||decoder.pattern||decoder.marks.length||decoder.events.length)){
      entry("draft",{...decoder.flush(now(),"session stopped")});
    }
    session.ended=new Date().toISOString();completed.set(pid,session);
    session=null;decoder=null;history=[];retryAction=null;lastBot=null;copying=false;closing=false;state="idle";
    status("Session ended. Download your conversation and timing logs.");render();controls();
  }
  async function play(e,t,after){
    if(!active()||t!==token)return;
    setState("listening","RX · Listening to CW");
    try{
      await audioReady();if(t!==token||!active())return;
      stopAudio();
      const schedule=morseSchedule(e.text,course.morse,config.wpm),start=ctx.currentTime+.035;
      for(const m of schedule.marks)toneAt(start+m.start_ms/1000,m.duration_ms/1000,config);
      const played=await new Promise(resolve=>{
        playbackResolve=resolve;
        playbackTimer=setTimeout(()=>{playbackTimer=null;playbackResolve=null;resolve(true);},schedule.duration_ms+80);
      });
      if(t!==token||!active()||!played)return;
      e.played=true;after();
    }catch(err){
      if(t!==token||!active())return;
      entry("error",{text:"Audio failed: "+err.message});retryAction=()=>play(e,t,after);
      setState("error","Audio failed. Retry or stop.");render();
    }
  }
  function readyToReply(){
    if(closing&&!copying){
      setState("qso_complete","QSO complete · 73! Start another QSO or stop the session.");
      return;
    }
    setState("keying",copying?"COPY · Key the transmission you heard":"TX · Key your reply");
    document.activeElement?.blur();schedule();
  }
  const afterRx=()=>readyToReply();
  $("bot-next-qso").addEventListener("click",()=>{
    if(!active()||state!=="qso_complete")return;
    station=(station+1+Math.floor(Math.random()*3))%4;
    history=[];lastBot=null;closing=false;copying=false;resetDraft();generate(token);
  });
  async function generate(t){
    if(!active()||t!==token)return;
    setState("thinking",config.mode==="qso"&&!history.length?"Preparing CQ…":"Waiting for model…");retryAction=null;
    const controller=new AbortController();abort=controller;
    // Limit only context sent to model, not the downloadable session log.
    const context=recentContext(history);
    try{
      const response=await api(path()+"/"+config.preset.id+"/turn",{method:"POST",signal:controller.signal,body:JSON.stringify({mode:config.mode,messages:context,station})});
      if(t!==token||!active())return;
      if(!history.length)history.push({role:"user",content:config.mode==="qso"?"Call CQ as your station.":"Start a friendly short CW ragchew."});
      history.push({role:"assistant",content:response.text});history=history.slice(-40);
      closing=config.mode==="qso"&&response.qso_complete===true;
      copying=config.mode==="qso"&&config.copy;
      lastBot=entry("bot",{text:response.text,played:false,...(config.mode==="qso"?{qso_complete:closing,station}:{})});render();
      await play(lastBot,t,afterRx);
    }catch(err){
      if(t!==token||!active())return;
      entry("error",{text:err.message});render();
      retryAction=()=>generate(t);setState("error","Model request failed. "+err.message);
    }finally{if(abort===controller)abort=null;}
  }
  $("bot-start").addEventListener("click",async()=>{
    if(active()||!selected||busyPreset)return;
    const char=Number($("bot-char-gap").value),word=Number($("bot-word-gap").value),turn=Number($("bot-turn-gap").value);
    if(!(char>=2&&char<=20&&word>=4&&word<=50&&word>char&&turn>=2&&turn<=60)){
      status("Choose 2–20 dit character gap, a longer 4–50 dit word gap, and 2–60 s turn pause.","miss");return;
    }
    config={...settingValues(),mode:$("bot-mode").value,copy:$("bot-copy").checked,
      charUnits:char,wordUnits:word,autoTurn:$("bot-auto-turn").checked,turnSeconds:turn,preset:{...selected}};
    origin=performance.now();const t=++token;history=[];lastBot=null;queued=null;closing=false;copying=false;station=Math.floor(Math.random()*4);
    session={version:1,profile:profile.name,started:new Date().toISOString(),mode:config.mode,copy_practice:config.mode==="qso"&&config.copy,
      connection:config.preset.name,model:config.preset.model,wpm:config.wpm,keying_mode:config.keying_mode,
      character_gap_dits:char,word_gap_dits:word,auto_send:config.autoTurn,message_gap_seconds:turn,entries:[]};
    decoder=new ConversationDecoder({morse:course.morse,wpm:config.wpm,characterUnits:char,wordUnits:word,onChange:renderDraft});
    configureKeyButtons("bot-dit","bot-dah","bot-dit-symbol","bot-dit-label","bot-dah-label",config);
    setState("thinking","Starting session…");render();
    try{await audioReady();if(t===token&&active())generate(t);}
    catch(e){if(t===token&&active()){entry("error",{text:e.message});retryAction=()=>generate(t);setState("error","Audio unavailable. Retry or stop.");}}
  });
  $("bot-stop").addEventListener("click",stop);
  $("bot-retry").addEventListener("click",()=>retryAction?.());
  $("bot-send").addEventListener("click",()=>request("send"));
  $("bot-space").addEventListener("click",()=>request("word"));
  function clearDraft(){
    if(!keying())return;
    clearTimers();queued=null;keyer.reset();unpress();stopAudio();decoder.clear(now());render();
  }
  $("bot-clear").addEventListener("click",clearDraft);
  $("bot-replay").addEventListener("click",()=>{
    if(!keying()||!lastBot||keyer.busy)return;
    clearTimers();entry("replay",{text:lastBot.text});play(lastBot,token,afterRx);
  });
  for(const [id,symbol] of [["bot-dit","."],["bot-dah","-"]]){
    const el=$(id);
    el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);paddle(symbol,true);});
    el.addEventListener("pointerup",e=>{e.preventDefault();paddle(symbol,false);});
    for(const event of ["pointercancel","lostpointercapture"])el.addEventListener(event,()=>{
      if(el.classList.contains("pressed")){keyer.releaseAll();unpress();schedule();}
    });
  }
  document.addEventListener("keydown",e=>{
    if(!keying())return;
    const {code,fresh}=physicalKeyboard.get(e),symbol=code===config.dit_key?".":code===config.dah_key?"-":null;
    if(symbol||["Space","Enter","NumpadEnter","Backspace"].includes(code)){
      e.preventDefault();e.stopImmediatePropagation();
      if(symbol){if(fresh)paddle(symbol,true);return;}
      if(e.repeat)return;
      if(code==="Backspace")clearDraft();else request(code==="Space"?"word":"send");
    }
  },true);
  document.addEventListener("keyup",e=>{
    if(!keying())return;const {code}=physicalKeyboard.get(e);
    if([config.dit_key,config.dah_key].includes(code)){
      e.preventDefault();e.stopImmediatePropagation();paddle(code===config.dit_key?".":"-",false);
    }
  },true);
  function blur(){if(keying()){clearTimers();keyer.releaseAll();unpress();stopStraightTone();}}
  window.addEventListener("blur",blur);
  window.addEventListener("focus",schedule);
  document.addEventListener("visibilitychange",()=>document.hidden?blur():schedule());
  function download(json){
    const log=completed.get(pid);if(!log)return;
    const raw=json?JSON.stringify(log,null,2):[
      "CW TRAINER PRACTICE LOG",log.profile+" | "+log.mode+" | "+log.model,
      "Started: "+log.started+" | Ended: "+log.ended,
      log.wpm+" WPM | "+log.keying_mode+" | char/word gaps: "+log.character_gap_dits+"/"+log.word_gap_dits+" dits",
      "",...log.entries.flatMap(e=>[
        "["+(e.at_ms/1000).toFixed(2)+"s] "+e.type.toUpperCase()+": "+(e.text||""),
        ...(e.type==="bot"?["  Audio completed: "+e.played]:[]),
        ...(e.expected?["  Expected: "+e.expected,"  Copy match: "+e.score.accuracy+"% ("+e.score.edit_distance+" edits)"]:[]),
        ...(e.events||[]).filter(x=>x.type==="character").map(x=>"  "+x.pattern+" → "+(x.decoded||"[invalid]")+" ("+x.reason+")"),
        ...(e.marks?.length?["  Element durations ms: "+e.marks.map(m=>m.symbol+":"+m.duration_ms+" gap:"+ (m.gap_ms??"-")).join(" ")]:[]),""
      ])
    ].join("\n");
    const url=URL.createObjectURL(new Blob([raw],{type:json?"application/json":"text/plain;charset=utf-8"}));
    const a=make("a");a.href=url;a.download="cw-practice-"+log.started.replace(/[:.]/g,"-")+(json?".json":".txt");document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $("bot-download").addEventListener("click",()=>download(false));$("bot-json").addEventListener("click",()=>download(true));
  $("open-bot").addEventListener("click",async()=>{
    if(!profile||!["idle","complete"].includes(phase)||dialog.open)return;
    cancelMapping();stopAudio();pid=profile.id;openToken++;state="idle";presets=[];selected=null;session=null;decoder=null;busyPreset=true;
    text("bot-profile",profile.name+" · "+settingValues().wpm+" WPM · "+keyingNames[settingValues().keying_mode]);
    $("bot-key").value="";$("bot-preset").replaceChildren(new Option("Loading…",""));connectionStatus("");
    dialog.showModal();render();controls();
    const t=openToken;
    try{await refreshPresets();}catch(e){if(t===openToken)status(e.message,"miss");}
    finally{if(t===openToken){busyPreset=false;controls();}}
  });
  $("close-bot").addEventListener("click",()=>{if(busyPreset)return;stop();dialog.close();});
  dialog.addEventListener("cancel",e=>{e.preventDefault();if(!busyPreset){stop();dialog.close();}});
  dialog.addEventListener("close",()=>{stop();openToken++;$("bot-key").value="";});
})();
