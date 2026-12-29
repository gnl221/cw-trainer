"use strict";
(function(){
  const dialog=$("paddle-test-dialog"), events=$("paddle-test-events");
  let config=null;
  function render(){
    if(!dialog.open||!config)return;
    for(const [symbol,code] of [["dit",config.dit_key],["dah",config.dah_key]]){
      const down=physicalKeyboard.held.has(code);
      $("test-"+symbol+"-state").classList.toggle("held",down);
      text("test-"+symbol+"-status",down?"Pressed":"Released");
    }
    const both=physicalKeyboard.held.has(config.dit_key)&&physicalKeyboard.held.has(config.dah_key);
    text("paddle-test-hint",both?"Both physical paddle inputs are registered.":"Press and release your physical keys. Events stay local to this diagnostic.");
  }
  function record(event){
    if(!dialog.open)return;
    const {code,down,fresh}=physicalKeyboard.get(event);
    // Preserve ordinary modal keyboard navigation and Escape-to-close.
    if(["Escape","Tab"].includes(code))return;
    event.preventDefault();event.stopImmediatePropagation();
    const row=document.createElement("tr");
    const binding=code===config.dit_key?"Dit":code===config.dah_key?"Dah":"Unmapped";
    const eventLabel=down?(fresh?"Down":"Held"):"Up";
    for(const value of [eventLabel,code===event.code?code:(event.code||"Unidentified")+" → "+code,
      ["Standard","Left","Right","Numpad"][event.location]||String(event.location),event.repeat?"Yes":"No",binding]){
      const cell=document.createElement("td");cell.textContent=value;row.append(cell);
    }
    if(down&&fresh)row.classList.add("key-event-down");
    events.prepend(row);while(events.children.length>16)events.lastElementChild.remove();
    render();
  }
  $("test-paddles").addEventListener("click",()=>{
    if(!profile||!["idle","complete"].includes(phase))return;
    cancelMapping();stopAudio();config=settingValues();events.replaceChildren();
    text("test-dit-code",config.dit_key);text("test-dah-code",config.dah_key);
    dialog.showModal();render();document.activeElement?.blur();
  });
  $("close-paddle-test").addEventListener("click",()=>dialog.close());
  $("clear-paddle-test").addEventListener("click",()=>{events.replaceChildren();document.activeElement?.blur();});
  document.addEventListener("keydown",record,true);
  document.addEventListener("keyup",record,true);
  window.addEventListener("blur",render);
  document.addEventListener("visibilitychange",render);
})();
