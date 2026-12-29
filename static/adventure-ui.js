"use strict";
(function(){
  const dialog=$("adventure-dialog"),field=$("adventure-field"),hud=$("adventure-hud");
  let type="river",game=null,config=null,pool="",frame=null,lastFrame=null,starting=false,serialOpen=0;
  let buffer="",timer=null,queuedSubmit=false,reverse={};
  const inputs=["adventure-dit","adventure-dah","adventure-clear","adventure-submit"];
  const running=()=>dialog.open&&game?.status==="running";
  const active=()=>dialog.open&&["running","paused"].includes(game?.status);
  const glyph=p=>p.replaceAll(".","·").replaceAll("-","−");
  function status(message,kind=""){text("adventure-status",message);$("adventure-status").className="game-status "+kind;}
  function updateBuffer(){text("adventure-buffer",buffer?glyph(buffer):"—");}
  function cancelTimer(){clearTimeout(timer);timer=null;}
  function unpress(){for(const id of ["adventure-dit","adventure-dah"])$(id).classList.remove("pressed");}
  function clearInput(){cancelTimer();queuedSubmit=false;keyer.reset();buffer="";updateBuffer();unpress();}
  function schedule(){cancelTimer();if(running()&&buffer&&!keyer.busy&&config.auto_submit&&document.hasFocus())timer=setTimeout(submit,config.gap_ms);}
  function commit(){
    if(!running()||!buffer)return;
    const character=reverse[buffer]||null;clearInput();
    const result=game.command(character);status(result.message||"",result.kind);render();
    if(!running()){finish();if(["won","level_complete"].includes(game.status))victory();}
  }
  function submit(){
    if(!running()||!buffer||queuedSubmit||keyer.straightDown)return;
    cancelTimer();if(keyer.busy){queuedSubmit=true;keyer.releaseAll();unpress();}else commit();
  }
  const keyer=new PaddleKeyer({
    unitMs:()=>1200/(config?.wpm||20),mode:()=>config?.keying_mode||"iambic_a",
    onKeyDown:()=>{try{startStraightTone(config);}catch{}},onKeyUp:stopStraightTone,
    onElement:(symbol,duration)=>{
      if(!running())return;cancelTimer();buffer+=symbol;updateBuffer();
      try{if(config.keying_mode!=="straight"&&ctx?.state==="running")toneAt(ctx.currentTime+.005,duration/1000,config);}catch{}
      if(buffer.length>=12){keyer.reset();unpress();if(queuedSubmit)commit();else schedule();}
    },
    onIdle:()=>{if(queuedSubmit)commit();else schedule();}
  });
  function paddle(symbol,down){
    if(!running()||(config.keying_mode==="straight"&&symbol!=="."))return;
    $(symbol==="."?"adventure-dit":"adventure-dah").classList.toggle("pressed",down&&!queuedSubmit);
    if(down&&!queuedSubmit){cancelTimer();if(buffer.length+keyer.memory.length<12)keyer.press(symbol);}
    else if(!down)keyer.release(symbol);
  }
  function controls(){
    const busy=active()||starting; $("adventure-start").disabled=busy||!pool;
    text("adventure-start",game?.status==="level_complete"?"Next level":game?.status==="won"?"Play again":"Start game");
    $("adventure-pause").disabled=!active();text("adventure-pause",game?.status==="paused"?"Resume":"Pause");
    for(const id of ["river-levels","river-difficulty","river-lateral","maze-size","maze-difficulty"])$(id).disabled=busy||game?.status==="level_complete";
    for(const id of inputs)$(id).disabled=!running();
  }
  const make=(tag,cl,content)=>{const e=document.createElement(tag);if(cl)e.className=cl;if(content!=null)e.textContent=content;return e;};
  let riverRows=[],riverLogs=new Map(),riverSpots=new Map(),frog=null,hudItems=new Map();
  function hudValue(key,label,value){
    let item=hudItems.get(key);if(!item){item=make("div","adventure-stat");item.append(make("small","",label),make("strong","",value));hud.append(item);hudItems.set(key,item);}
    item.lastChild.textContent=value;
  }
  function build(){
    field.replaceChildren();hud.replaceChildren();hudItems.clear();riverRows=[];riverLogs.clear();riverSpots.clear();frog=null;
    field.className="adventure-field "+(type==="river"?"river-field":"maze-field");
    if(!game)return;
    if(type==="river"){
      for(let row=0;row<=game.rows+1;row++){
        const bank=row===0||row===game.rows+1,el=make("div",bank?"river-bank":"river-lane");
        el.dataset.row=row;
        if(bank)el.append(make("span","bank-text",row===0?"START":"FINISH"));
        if(bank)for(const spot of game.spots(row)){
          const mark=make("span","river-spot river-bank-spot",spot.char);mark.dataset.char=spot.char;mark.dataset.spot=spot.id;mark.style.left=spot.x*100+"%";
          el.append(mark);riverSpots.set(spot.id,mark);
        }
        riverRows.push(el);field.append(el);
      }
      for(const lane of game.lanes){
        riverRows[lane.row].classList.add(lane.velocity>0?"flow-right":"flow-left");
        for(const log of lane.logs){
          const node=make("div","river-log");riverRows[lane.row].append(node);riverLogs.set(log.id,node);
          for(const spot of log.spots){const cell=make("span","river-spot",spot.char);cell.dataset.char=spot.char;cell.dataset.spot=spot.id;node.append(cell);riverSpots.set(spot.id,cell);}
        }
      }
      frog=make("div","river-frog");frog.setAttribute("aria-label","Frog");frog.dataset.frog="";riverRows[0].append(frog);
    }else{
      field.style.setProperty("--maze-size",game.size);
      for(let i=0;i<game.cells.length;i++){
        const el=make("div","maze-cell");el.dataset.cell=i;
        for(const [bit,side] of [[1,"n"],[2,"e"],[4,"s"],[8,"w"]])if(game.cells[i]&bit)el.classList.add("wall-"+side);
        if(i===0)el.classList.add("maze-start");if(i===game.exit){el.classList.add("maze-exit");el.textContent="OUT";}
        field.append(el);
      }
    }
  }
  function render(){
    if(!game)return;
    if(type==="river"){
      hudValue("level","Crossing",game.level+" / "+game.levels);hudValue("row","River row",Math.min(game.row,game.rows)+" / "+game.rows);hudValue("falls","Falls",game.falls);
      hudValue("left","← Left",game.controls?.left||"Off");hudValue("right","Right →",game.controls?.right||"Off");
      const reachable=new Set(game.reachable().map(s=>s.id));
      const backward=new Set(game.backward().map(s=>s.id));
      for(const lane of game.lanes)for(const log of lane.logs)riverLogs.get(log.id).style.left=log.x*100+"%";
      for(const [id,node] of riverSpots){node.classList.toggle("reachable",reachable.has(id));node.classList.toggle("backward",backward.has(id));}
      text("adventure-pool","Landing pool: "+game.labels.join("  ")+(game.extra.length?" · Added "+game.extra.join("  ")+" for distinct forward/backward codes.":""));
      if(frog.parentElement!==riverRows[game.row])riverRows[game.row].append(frog);
      frog.style.left=game.x*100+"%";
      frog.dataset.row=game.row;
    }else{
      hudValue("round","Round",game.round);hudValue("size","Size",game.size+" × "+game.size);hudValue("snake","Snake",game.difficulty==="training"?"Off":game.snake===null?"Starts in "+(3-game.moves):game.status==="lost"?"Caught":"Chasing");
      hudValue("moves","Moves",game.moves);hudValue("remap","Codes change in",5-game.moves%5);hudValue("misses","Misses",game.misses);
      for(const [key,arrow] of [["N","↑ North"],["E","→ East"],["S","↓ South"],["W","← West"]]){
        hudValue(key,arrow,game.mapping[key]);hudItems.get(key).dataset.direction=key;
      }
      for(const el of field.children){const i=Number(el.dataset.cell);el.classList.toggle("visited",game.visited.has(i));el.classList.toggle("player",i===game.position);el.classList.toggle("snake",i===game.snake);}
      text("adventure-pool","Movement pool: "+game.pool.join("  ")+(game.extra.length?" · Added "+game.extra.join(", ")+" for four distinct commands.":""));
    }
  }
  function stopFrame(){if(frame!==null)cancelAnimationFrame(frame);frame=null;lastFrame=null;}
  function loop(now){
    if(!running())return;
    if(lastFrame!==null){const result=game.advance(Math.min(250,Math.max(0,now-lastFrame)));if(result)status(result.message,result.kind);}
    lastFrame=now;render();if(running())frame=requestAnimationFrame(loop);else finish();
  }
  function finish(){stopFrame();clearInput();stopAudio();controls();}
  function victory(){
    const river=type==="river";
    gameVictory.open({config,message:river?"Crossing "+game.level+" complete!":"Maze "+game.round+" complete in "+game.moves+" moves.",
      next:river?"Next crossing: "+Math.min(6,4+game.level)+" river rows.":"Next maze: "+Math.min(21,game.size+2)+" × "+Math.min(21,game.size+2)+".",
      continueGame:()=>start(true),cancelGame:()=>dialog.close()});
  }
  function pause(){if(!running())return;game.pause();stopFrame();cancelTimer();keyer.suspend();unpress();stopAudio();status("Paused. Current key input preserved.");controls();}
  function resume(){if(game?.status!=="paused")return;game.resume();controls();status(type==="river"?"Key a highlighted spot in the next row.":"Key a direction from the legend.");document.activeElement?.blur();keyer.resume();if(!keyer.busy){if(queuedSubmit)commit();else schedule();}if(running())frame=requestAnimationFrame(loop);}
  async function start(continuing=false){
    if(!dialog.open||active()||starting||!pool)return;
    const token=serialOpen;starting=true;controls();
    try{
      await audioReady();if(token!==serialOpen||!dialog.open)return;
      stopAudio();clearInput();stopFrame();
      if(type==="river"&&continuing===true&&game)game.nextLevel();
      else game=type==="river"?new RiverGame({pool,levels:Number($("river-levels").value),difficulty:$("river-difficulty").value,lateral:$("river-lateral").checked,wpm:config.wpm}):new MazeGame({pool,size:continuing===true?Math.min(21,game.size+2):Number($("maze-size").value),round:continuing===true?game.round+1:1,difficulty:$("maze-difficulty").value,wpm:config.wpm});
      build();render();status(type==="river"?"Key a green forward spot or a blue backward spot.":"Key a direction from the legend to reach OUT.");
      document.activeElement?.blur();frame=requestAnimationFrame(loop);
    }catch(e){status(e.message,"miss");}
    finally{starting=false;controls();}
  }
  function open(which){
    if(!profile||!["idle","complete"].includes(phase)||dialog.open)return;
    serialOpen++;cancelMapping();stopAudio();clearInput();stopFrame();type=which;game=null;starting=false;config=settingValues();pool=poolFor();
    reverse=Object.fromEntries(Object.entries(course.morse).map(([c,p])=>[p,c]));
    const river=type==="river";text("adventure-title",river?"River Hop":"CW Labyrinth");
    text("adventure-description",river?"Cross the river on moving logs. Green spots jump forward; blue spots jump backward. A missed jump sends you back.":"Explore a procedurally generated maze. Codes change every five moves; mistakes cost up to five steps. Outrun the snake on higher difficulties.");
    for(const id of ["river-levels-label","river-difficulty-label","river-lateral-label"])show(id,river);show("maze-size-label",!river);show("maze-difficulty-label",!river);
    text("adventure-pool",pool?"Practice pool: "+[...pool].join("  ")+" · "+config.wpm+" WPM":"No characters selected. Change your training pool first.");
    configureKeyButtons("adventure-dit","adventure-dah","adventure-dit-symbol","adventure-dit-label","adventure-dah-label",config);
    text("adventure-help",keyingNames[config.keying_mode]+" · "+(config.auto_submit?"Auto-submit after "+config.gap_ms+" ms, or press Space / Enter.":"Press Space or Enter after each character.")+" Games do not change your lesson statistics.");
    dialog.showModal();build();field.append(make("div","adventure-ready",river?"Ready to cross the river.":"Ready to explore."));status("Ready.");controls();
  }
  $("open-river").addEventListener("click",()=>open("river"));$("open-maze").addEventListener("click",()=>open("maze"));
  $("adventure-start").addEventListener("click",start);$("adventure-pause").addEventListener("click",()=>game?.status==="paused"?resume():pause());
  $("close-adventure").addEventListener("click",()=>dialog.close());
  dialog.addEventListener("cancel",e=>{if(active()){e.preventDefault();pause();}});
  dialog.addEventListener("close",()=>{serialOpen++;finish();game=null;});
  $("adventure-clear").addEventListener("click",()=>{clearInput();stopAudio();});$("adventure-submit").addEventListener("click",submit);
  for(const [id,symbol] of [["adventure-dit","."],["adventure-dah","-"]]){
    const el=$(id);el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);paddle(symbol,true);});
    el.addEventListener("pointerup",e=>{e.preventDefault();paddle(symbol,false);});
    for(const event of ["pointercancel","lostpointercapture"])el.addEventListener(event,e=>{e.preventDefault();if(el.classList.contains("pressed")){keyer.releaseAll();unpress();if(!keyer.busy)schedule();}});
  }
  document.addEventListener("keydown",e=>{
    if(!running())return;const {code,fresh}=physicalKeyboard.get(e),symbol=code===config.dit_key?".":code===config.dah_key?"-":null;
    if(symbol||["Space","Enter","NumpadEnter","Backspace"].includes(e.code)){
      e.preventDefault();e.stopImmediatePropagation();if(symbol){if(fresh)paddle(symbol,true);return;}
      if(e.repeat)return;if(e.code==="Backspace"){clearInput();stopAudio();}else submit();
    }
  },true);
  document.addEventListener("keyup",e=>{const {code}=physicalKeyboard.get(e);if(running()&&[config.dit_key,config.dah_key].includes(code)){e.preventDefault();e.stopImmediatePropagation();paddle(code===config.dit_key?".":"-",false);}},true);
  window.addEventListener("blur",pause);document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
})();
