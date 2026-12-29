"use strict";
// One modal for all games. A fresh press/release selects a choice without
// feeding that element (or a held repeat) into the next game's keyer.
(function(){
  const dialog=$("victory-dialog"), confetti=$("victory-confetti");
  let settings=null,onContinue=null,onCancel=null,press=null,blocked=false;
  const paddleHeld=()=>settings&&[settings.dit_key,settings.dah_key].some(k=>physicalKeyboard.held.has(k));
  function choose(again){
    if(!dialog.open)return;
    const action=again?onContinue:onCancel;
    press=null;settings=null;onContinue=null;onCancel=null;
    dialog.close();confetti.replaceChildren();
    action?.();
  }
  function open({config,message,next,continueGame,cancelGame}){
    settings=config;onContinue=continueGame;onCancel=cancelGame;press=null;blocked=Boolean(paddleHeld());
    text("victory-message",message);text("victory-next",next);
    const straight=config.keying_mode==="straight";
    text("victory-dit",straight?"Short press · "+keyName(config.dit_key):"Dit · "+keyName(config.dit_key));
    text("victory-dah",straight?"Long press − "+keyName(config.dit_key):"Dah − "+keyName(config.dah_key));
    text("victory-hint","No submit needed. "+(blocked?"Release the paddles first.":""));
    confetti.replaceChildren();
    for(let i=0;i<36;i++){
      const piece=document.createElement("i");
      piece.style.setProperty("--x",(i*29%100)+"%");
      piece.style.setProperty("--delay",(i%9)*.06+"s");
      piece.style.setProperty("--spin",(i%2===0?1:-1)*(180+i*23)+"deg");
      piece.style.background=["#a1e9ad","#70c9fb","#ffd28a","#caadf3"][i%4];confetti.append(piece);
    }
    dialog.showModal();
  }
  $("victory-continue").addEventListener("click",()=>choose(true));
  $("victory-cancel").addEventListener("click",()=>choose(false));
  dialog.addEventListener("cancel",e=>{e.preventDefault();choose(false);});
  document.addEventListener("keydown",e=>{
    if(!dialog.open||!settings)return;
    const {code,fresh}=physicalKeyboard.get(e);
    if(![settings.dit_key,settings.dah_key].includes(code))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(blocked||!fresh)return;
    if(press){blocked=true;press=null;return;}
    if(settings.keying_mode==="straight"&&code!==settings.dit_key)return;
    press={code,at:performance.now()};
  },true);
  document.addEventListener("keyup",e=>{
    if(!dialog.open||!settings)return;
    const {code}=physicalKeyboard.get(e);
    if(![settings.dit_key,settings.dah_key].includes(code))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(paddleHeld())return;
    if(blocked){blocked=false;press=null;text("victory-hint","No submit needed.");return;}
    if(press?.code!==code){press=null;return;}
    const again=settings.keying_mode==="straight"?performance.now()-press.at<2400/settings.wpm:code===settings.dit_key;
    choose(again);
  },true);
  window.addEventListener("blur",()=>{press=null;blocked=false;});
  window.gameVictory={open};
})();
