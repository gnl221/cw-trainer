"use strict";
(function(){
  const dialog=$("game-dialog"), field=$("game-field");
  let game=null, config=null, pool="", round=1, frame=null, lastFrame=null, starting=false;
  let buffer="", timer=null, queuedSubmit=false, reverse={};
  const columns=new Map(), sprites=new Map();let dock=null;
  const inputIds=["game-dit","game-dah","game-clear","game-submit"];
  const isRunning=()=>dialog.open&&game?.status==="running";
  const isActive=()=>dialog.open&&["running","paused"].includes(game?.status);
  function status(message,kind=""){
    text("game-status",message);$("game-status").className="game-status "+kind;
  }
  function updateBuffer(){text("game-buffer",buffer?buffer.replaceAll(".","·").replaceAll("-","−"):"—");}
  function cancelTimer(){clearTimeout(timer);timer=null;}
  function unpress(){for(const id of ["game-dit","game-dah"])$(id).classList.remove("pressed");}
  function clearInput(){
    cancelTimer();queuedSubmit=false;keyer.reset();buffer="";updateBuffer();unpress();
  }
  function scheduleSubmit(){
    cancelTimer();
    if(isRunning()&&config.auto_submit&&buffer&&!keyer.busy&&document.hasFocus())
      timer=setTimeout(()=>requestSubmit(),config.gap_ms);
  }
  function commit(){
    if(!isRunning()||!buffer)return;
    const character=reverse[buffer]||null;
    clearInput();
    const result=game.command(character);
    status(result.message||"",result.kind);
    if(result.column!=null){
      const stripe=columns.get(result.column);
      stripe.classList.remove("shot");void stripe.offsetWidth;stripe.classList.add("shot");
    }
    render();
    if(game.status==="won"){finish();victory();}
  }
  function requestSubmit(){
    if(!isRunning()||!buffer||queuedSubmit||keyer.straightDown)return;
    cancelTimer();
    if(keyer.busy){queuedSubmit=true;keyer.releaseAll();unpress();}
    else commit();
  }
  const keyer=new PaddleKeyer({
    unitMs:()=>1200/(config?.wpm||20),
    mode:()=>config?.keying_mode||"iambic_a",
    onKeyDown:()=>{try{startStraightTone(config);}catch{}},
    onKeyUp:stopStraightTone,
    onElement:(symbol,duration)=>{
      if(!isRunning())return;
      cancelTimer();buffer+=symbol;updateBuffer();
      try{if(config.keying_mode!=="straight"&&ctx?.state==="running")toneAt(ctx.currentTime+.005,duration/1000,config);}catch{}
      if(buffer.length>=12){keyer.reset();if(queuedSubmit)commit();else scheduleSubmit();}
    },
    onIdle:()=>{if(queuedSubmit)commit();else scheduleSubmit();}
  });
  function paddle(symbol,down){
    if(!isRunning()||(config.keying_mode==="straight"&&symbol!=="."))return;
    $(symbol==="."?"game-dit":"game-dah").classList.toggle("pressed",down&&!queuedSubmit);
    if(down&&!queuedSubmit){cancelTimer();if(buffer.length+keyer.memory.length<12)keyer.press(symbol);}
    else if(!down)keyer.release(symbol);
  }
  function configureControls(){
    const active=isActive(), running=isRunning();
    $("game-start").disabled=active||starting||!pool;
    $("game-goal").disabled=active||starting;$("game-difficulty").disabled=active||starting;
    $("game-pause").disabled=!active;
    text("game-pause",game?.status==="paused"?"Resume":"Pause");
    text("game-start",game&&["won","lost"].includes(game.status)?"Play again":"Start game");
    for(const id of inputIds)$(id).disabled=!running;
  }
  function buildField(){
    columns.clear();sprites.clear();field.replaceChildren();
    const preview=[...new Set([...pool,..."ETIMANSOUR"])].slice(0,5);
    const lanes=game?.columns||preview.map((label,id)=>({label,id}));
    field.style.gridTemplateColumns="repeat("+Math.max(lanes.length,1)+",minmax(0,1fr)) minmax(48px,.65fr)";
    for(const {id,label:c} of lanes){
      const lane=document.createElement("div");lane.className="game-lane";lane.dataset.column=c;
      const sky=document.createElement("div");sky.className="game-sky";
      const base=document.createElement("div");base.className="game-base";
      const ship=document.createElement("span");ship.className="game-ship";ship.setAttribute("aria-hidden","true");
      const label=document.createElement("strong");label.className="game-column";label.textContent=c;
      base.append(ship,label);lane.append(sky,base);field.append(lane);columns.set(id,lane);
    }
    dock=document.createElement("div");dock.className="game-dock game-lane ship-here";
    const sky=document.createElement("div");sky.className="game-sky";
    const base=document.createElement("div");base.className="game-base";
    const ship=document.createElement("span");ship.className="game-ship";
    const label=document.createElement("strong");label.className="game-column";label.textContent="DOCK";
    base.append(ship,label);dock.append(sky,base);field.append(dock);
  }
  function render(){
    if(!game)return;
    text("game-score",game.score+" / "+game.goal);
    text("game-round",game.round);text("game-speed",InvadersGame.progression(game.round).multiplier.toFixed(2)+"×");
    text("game-selected",game.ship===null?"Dock":game.columns[game.ship].label);
    text("game-command",game.status==="won"?"Victory":game.status==="lost"?"Game over":game.status==="paused"?"Paused":game.selected===null?"Select column":"Fire");
    text("game-misses",game.misses);
    const target=game.target();
    for(const [id,lane] of columns){
      const label=game.columns[id].label;
      lane.dataset.column=label;lane.querySelector(".game-column").textContent=label;
      lane.classList.toggle("selected",id===game.selected);lane.classList.toggle("ship-here",id===game.ship);
    }
    dock.classList.toggle("ship-here",game.ship===null);
    $("game-command").classList.toggle("fire-phase",game.status==="running"&&game.selected!==null);
    const live=new Set(game.enemies.map(e=>e.id));
    for(const [id,node] of sprites)if(!live.has(id)){node.remove();sprites.delete(id);}
    for(const enemy of game.enemies){
      let node=sprites.get(enemy.id);
      if(!node){
        node=document.createElement("div");node.className="game-enemy";node.dataset.enemy=enemy.character;
        node.textContent=enemy.character;node.dataset.enemyId=enemy.id;
        columns.get(enemy.column).firstElementChild.append(node);sprites.set(enemy.id,node);
      }
      node.style.top=(Math.min(enemy.y,1)*100)+"%";
      node.classList.toggle("target",enemy.id===target?.id);
      node.classList.toggle("urgent",enemy.y>.76);
    }
  }
  function stopFrame(){if(frame!==null)cancelAnimationFrame(frame);frame=null;lastFrame=null;}
  function loop(now){
    if(!isRunning())return;
    if(lastFrame!==null)game.advance(Math.min(250,Math.max(0,now-lastFrame)));
    lastFrame=now;render();
    if(game.status==="lost"){
      status("Game over — an invader reached the defense line. "+game.score+" of "+game.goal+" eliminated.","miss");finish();
    }else frame=requestAnimationFrame(loop);
  }
  function finish(){
    stopFrame();clearInput();stopAudio();configureControls();
  }
  function victory(){
    const next=InvadersGame.progression(game.round+1);
    gameVictory.open({config,message:"Round "+game.round+" complete · "+game.goal+" invaders eliminated.",
      next:"Next: "+next.columns+" columns · "+next.multiplier.toFixed(2)+"× speed.",
      continueGame:()=>{round++;startGame(true);},cancelGame:()=>dialog.close()});
  }
  function pause(){
    if(!isRunning())return;
    game.pause();stopFrame();cancelTimer();keyer.suspend();unpress();stopAudio();render();
    status("Paused. Your current Morse input is preserved.");configureControls();
  }
  function resume(){
    if(game?.status!=="paused")return;
    game.resume();render();configureControls();status("Resumed. "+(game.selected===null?"Key a column.":"Key its lowest invader."));
    document.activeElement?.blur();
    keyer.resume();if(!keyer.busy){if(queuedSubmit)commit();else scheduleSubmit();}
    if(isRunning())frame=requestAnimationFrame(loop);
  }
  async function startGame(continuing=false){
    if(!dialog.open||isActive()||starting||!pool)return;
    starting=true;configureControls();
    try{
      await audioReady();if(!dialog.open)return;
      stopAudio();clearInput();stopFrame();
      if(continuing!==true)round=1;
      game=new InvadersGame({pool,round,goal:Number($("game-goal").value),difficulty:$("game-difficulty").value,wpm:config.wpm});
      text("game-pool","Invader pool: "+[...pool].join("  ")+" · "+config.wpm+" WPM"+(game.extra.length?" · Extra column codes: "+game.extra.join("  "):""));
      buildField();render();status("MOVE — key a column. An empty column stays in move mode.");
      document.activeElement?.blur();frame=requestAnimationFrame(loop);
    }catch(e){status(e.message,"miss");}
    finally{starting=false;configureControls();}
  }
  $("open-game").addEventListener("click",()=>{
    if(!profile||!["idle","complete"].includes(phase))return;
    cancelMapping();stopAudio();clearInput();
    config=settingValues();pool=poolFor();game=null;round=1;
    reverse=Object.fromEntries(Object.entries(course.morse).map(([c,pattern])=>[pattern,c]));
    text("game-pool",pool?"Character pool: "+[...pool].join("  ")+" · "+config.wpm+" WPM":"No characters selected. Change your training pool first.");
    configureKeyButtons("game-dit","game-dah","game-dit-symbol","game-dit-label","game-dah-label",config);
    text("game-help",keyingNames[config.keying_mode]+" · "+(config.auto_submit?"Auto-submit after "+config.gap_ms+" ms, or press Space / Enter.":"Press Space or Enter after each character.")+" Game results do not affect lesson statistics.");
    text("game-score","0 / "+$("game-goal").value);text("game-command","Select column");text("game-selected","Dock");text("game-misses","0");text("game-round","1");text("game-speed","1.00×");
    buildField();status("Ready to launch.");dialog.showModal();configureControls();
  });
  $("game-goal").addEventListener("change",()=>{if(!isActive())text("game-score","0 / "+$("game-goal").value);});
  $("game-start").addEventListener("click",startGame);
  $("game-pause").addEventListener("click",()=>game?.status==="paused"?resume():pause());
  $("close-game").addEventListener("click",()=>dialog.close());
  dialog.addEventListener("cancel",e=>{if(isActive()){e.preventDefault();pause();}});
  dialog.addEventListener("close",()=>{finish();game=null;});
  $("game-clear").addEventListener("click",()=>{clearInput();stopAudio();});
  $("game-submit").addEventListener("click",requestSubmit);
  for(const [id,symbol] of [["game-dit","."],["game-dah","-"]]){
    const el=$(id);
    el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);paddle(symbol,true);});
    el.addEventListener("pointerup",e=>{e.preventDefault();paddle(symbol,false);});
    for(const event of ["pointercancel","lostpointercapture"])el.addEventListener(event,e=>{
      e.preventDefault();if(el.classList.contains("pressed")){keyer.releaseAll();unpress();if(!keyer.busy)scheduleSubmit();}
    });
  }
  document.addEventListener("keydown",e=>{
    if(!isRunning())return;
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
    if(isRunning()&&[config.dit_key,config.dah_key].includes(code)){
      e.preventDefault();e.stopImmediatePropagation();paddle(code===config.dit_key?".":"-",false);
    }
  },true);
  window.addEventListener("blur",pause);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
})();
