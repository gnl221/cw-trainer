"use strict";
const $ = id => document.getElementById(id);
const modeNames = {receive:"Receive", send:"Send", follow:"Follow"};
const fieldNames = ["scope","adaptive","alphabet","numbers","symbols","wpm","auto-speed","tone","volume","rounds","keying-mode","auto-submit","gap-ms"];
const configFields = [...fieldNames,"lesson","wpm-range","dit-key","dah-key","reset-keys","test-tone"];
const text = (id,value) => { $(id).textContent=value; };
const show = (id,visible) => { $(id).hidden=!visible; };
const pad = n => String(n).padStart(2,"0");
const pct = (a,b) => b ? Math.round(a/b*100)+"%" : "—";
let course, profile, mode="receive", mapping=null, session=null, phase="idle";
let keys={dit_key:"ControlLeft",dah_key:"ControlRight"};
let buffer="", submitTimer=null, nextTimer=null, pending=null, submitRequested=false;
const responseClock=new ResponseClock();
let pausedFrom=null, autoElapsed=null;
// Capture physical key state before routing to a lesson, game, or free send.
const physicalKeyboard=new PhysicalKeyboard();
window.addEventListener("keydown",event=>physicalKeyboard.observe(event,true),true);
window.addEventListener("keyup",event=>physicalKeyboard.observe(event,false),true);
window.addEventListener("blur",()=>physicalKeyboard.clear());
document.addEventListener("visibilitychange",()=>{if(document.hidden)physicalKeyboard.clear();});
const reservedKeys=new Set(["Space","Enter","NumpadEnter","Backspace","Tab","Escape","Unidentified"]);
let serial=0, saveQueue=Promise.resolve(), switching=false;
let ctx=null, straightAudio=null, activeAudio=[], playbackTimer=null, playbackResolve=null;

async function api(path, options={}) {
  const response=await fetch(path,{...options,headers:{"Content-Type":"application/json",...options.headers}});
  let data; try {data=await response.json();} catch {throw new Error("Invalid server response");}
  if(!response.ok) throw new Error(typeof data.detail==="string"?data.detail: data.detail?.map?.(x=>x.msg).join("; ")||"Request failed");
  return data;
}
function post(path, body, method="POST"){return api(path,{method,body:JSON.stringify(body)});}
function setError(message=""){
  text("global-error",message);show("global-error",Boolean(message));
  $("connection").classList.toggle("offline",Boolean(message));
  $("connection").lastChild.textContent=message?" Error":" Connected";
}
function settingValues(){
  const num=id=>Number($(id).value);
  return {scope:$("scope").value, adaptive:$("adaptive").checked, alphabet:$("alphabet").checked,numbers:$("numbers").checked,symbols:$("symbols").checked,
    keying_mode:$("keying-mode").value,wpm:num("wpm"),auto_speed:$("auto-speed").checked,tone:num("tone"),volume:num("volume"),rounds:num("rounds"),auto_submit:$("auto-submit").checked,gap_ms:num("gap-ms"),...keys};
}
function keyName(code){
  return {ControlLeft:"Left Ctrl",ControlRight:"Right Ctrl",ShiftLeft:"Left Shift",ShiftRight:"Right Shift",
    AltLeft:"Left Alt",AltRight:"Right Alt",BracketLeft:"[",BracketRight:"]",Space:"Space",
    Comma:",",Period:".",Slash:"/",Semicolon:";",Minus:"-"}[code] || code.replace(/^Key|^Digit/,"");
}
const keyingNames={iambic_a:"Iambic A",iambic_b:"Iambic B",straight:"Straight key"};
function configureKeyButtons(ditButton,dahButton,ditSymbol,ditLabel,dahLabel,s){
  const straight=s.keying_mode==="straight";
  show(dahButton,!straight);
  $(ditButton).parentElement.classList.toggle("single-key",straight);
  text(ditSymbol,straight?"KEY":"·");
  text(ditLabel,keyName(s.dit_key));text(dahLabel,keyName(s.dah_key));
}
function updateKeyLabels(){
  for(const [button,field] of [["dit-key","dit_key"],["dah-key","dah_key"]]){
    text(button,mapping===field?"Press a key…":keyName(keys[field]));
    $(button).classList.toggle("capturing",mapping===field);
  }
  const s=settingValues(),straight=s.keying_mode==="straight";
  text("dit-mapping-label",straight?"Straight key":"Dit ·");show("dah-mapping",!straight);
  text("keying-help",straight?"Hold the dit binding for the actual tone length. Dah binding is unused.":s.keying_mode==="iambic_b"?"Squeeze release adds one alternating element.":"Squeeze release finishes the current element.");
  configureKeyButtons("dit-paddle","dah-paddle","dit-symbol","dit-label","dah-label",s);
}
function applySettings(s){
  for (const id of fieldNames){
    const value=s[id.replaceAll("-","_")], el=$(id);
    if(value===undefined)continue;
    if(el.type==="checkbox")el.checked=value;else el.value=value;
  }
  keys={dit_key:s.dit_key,dah_key:s.dah_key};
  // A previous version allowed Space/Backspace as paddle bindings. Keep submit
  // and clear controls available, and reset incompatible legacy bindings.
  if(reservedKeys.has(keys.dit_key)||reservedKeys.has(keys.dah_key)){
    keys={dit_key:"ControlLeft",dah_key:"ControlRight"};
  }
  $("gap-ms").disabled=!$("auto-submit").checked;
  $("wpm-range").value=s.wpm;text("volume-value",s.volume+"%");updateKeyLabels();
}
function saveSettings(){
  if(!profile||switching)return;
  const s=settingValues(), pid=profile.id;
  if(!s.alphabet&&!s.numbers&&!s.symbols){setError("Select at least one character category.");return;}
  saveQueue=saveQueue.catch(()=>{}).then(async()=>{
    try{await post("/api/profiles/"+pid+"/settings",s,"PUT");if(profile?.id===pid){profile.settings=s;setError();}}
    catch(e){if(profile?.id===pid)setError("Settings could not be saved: "+e.message);}
  });
}
function poolFor(){
  const s=settingValues(), learned=course.order.slice(0,Number($("lesson").value)+1);
  let pool=s.scope==="free"?Object.values(course.categories).join(""):s.scope==="learned"?learned:learned.slice(-course.window);
  const allowed=Object.entries(course.categories).filter(([k])=>s[k]).map(([,v])=>v).join("");
  return [...pool].filter(c=>allowed.includes(c)).join("");
}
function renderPool(){
  const s=settingValues(), pool=poolFor(), lesson=Number($("lesson").value);
  show("lesson-setting",s.scope!=="free");text("pool-count",pool.length+" characters");
  text("pool-description",s.scope==="free"?"Full alphabet, numbers and selected punctuation":s.scope==="learned"?"Cumulative review through lesson "+lesson:"Rolling course pool · new character highlighted");
  $("characters").replaceChildren();
  const stats=profile.stats[mode].characters;
  for(const c of pool){
    const el=document.createElement("span");el.className="character";el.textContent=c;
    if(s.scope==="course" && (lesson===1?course.order.slice(0,2).includes(c):course.order[lesson]===c))el.classList.add("new");
    const stat=stats[c], recent=stat?.recent_accuracy||[];
    if(recent.length>=3 && recent.reduce((a,b)=>a+b,0)/recent.length<.8)el.classList.add("weak");
    if(session?.adaptive_weights?.[c]>1.5)el.classList.add("focus-character");
    el.title=stat?stat.correct+" / "+stat.attempts+" correct":"Not practiced yet";
    if(session?.adaptive_weights)el.title+=" · adaptive weight "+session.adaptive_weights[c];
    $("characters").append(el);
  }
  if(!pool){const el=document.createElement("p");el.className="muted";el.textContent="No characters match your selection."; $("characters").append(el);}
  $("start").disabled=!pool||switching;
  text("lesson-kicker",s.adaptive?"ADAPTIVE PRACTICE":s.scope==="free"?"FREE PRACTICE":"LESSON "+pad(lesson));
  const eligible=!s.adaptive&&s.scope==="course"&&s.alphabet&&s.numbers&&s.symbols&&lesson===profile.progress[mode].lesson&&!profile.progress[mode].mastered;
  if(phase==="idle")text("start",s.adaptive?"▶ Start adaptive session":"▶ Start session");
  text("course-rule",eligible?"90% to advance":s.adaptive?"Adaptive review · no lesson advancement":"Practice only · no lesson advancement");
}
function renderMetrics(){
  for(const m of Object.keys(modeNames)){
    const p=profile.progress[m];text(m+"-level",p.mastered?"✓":"L"+pad(p.lesson));
  }
  const p=profile.progress[mode], stats=profile.stats[mode];
  $("progress-metric").replaceChildren(document.createTextNode(String(p.mastered?course.max_lesson:p.lesson)),Object.assign(document.createElement("small"),{textContent:" / "+course.max_lesson}));
  $("course-bar").style.width=((p.mastered?course.max_lesson:p.lesson-1)/course.max_lesson*100)+"%";
  text("accuracy-metric",pct(stats.correct,stats.attempts));text("attempts-metric",stats.attempts?stats.correct+" / "+stats.attempts+" correct":"No attempts yet");
  const answered=session?.answered||0,total=session?.total||Number($("rounds").value);
  $("session-metric").replaceChildren(document.createTextNode(String(answered)),Object.assign(document.createElement("small"),{textContent:" / "+total}));
  text("session-accuracy",answered?pct(session.correct,answered)+" correct":"Waiting to start");
  $("session-bar").style.width=(answered/total*100)+"%";
}
const formatTime=ms=>ms==null?"—":(ms/1000).toFixed(2)+" s";
const emptyTiming=()=>({attempts:0,correct:0,timed:0,response_total_ms:0,avg_ms:null,characters:{}});
function mergeTiming(a={},b={}){
  const recent_ms=[...(a.recent_ms||[]),...(b.recent_ms||[])].slice(-20);
  const recent_accuracy=[...(a.recent_accuracy||[]),...(b.recent_accuracy||[])].slice(-20);
  const timed=recent_ms.length,total=recent_ms.reduce((x,y)=>x+y,0);
  return {attempts:(a.attempts||0)+(b.attempts||0),correct:(a.correct||0)+(b.correct||0),timed,
          response_total_ms:total,avg_ms:timed?total/timed:null,recent_ms,recent_accuracy};
}
function trendFor(current,previous){
  if(!current?.timed||!previous?.timed||!previous.avg_ms)return ["—","trend-flat","No comparable earlier timed answers"];
  const change=(previous.avg_ms-current.avg_ms)/previous.avg_ms*100;
  const title="Previous comparable average: "+formatTime(previous.avg_ms)+" ("+previous.timed+" samples)";
  if(Math.abs(change)<1)return ["≈","trend-flat",title];
  return [change>0?"↑ "+Math.round(change)+"%":"↓ "+Math.round(Math.abs(change))+"%",change>0?"trend-up":"trend-down",title];
}
function renderTiming(){
  if(!profile)return;
  const last=profile.latest?.[mode], current=session?.session_stats||(!session&&last?.stats)||emptyTiming();
  const comparison=session?.comparison||(!session&&last?.comparison)||emptyTiming();
  const baseline=session?.baseline;
  const profileStats=profile.stats[mode];
  const running=baseline&&phase!=="complete"?mergeTiming(baseline,current):profileStats;
  const runningChar=c=>baseline&&phase!=="complete"?mergeTiming(baseline.characters[c],current.characters[c]):profileStats.characters[c];
  text("timing-mode",modeNames[mode]);
  text("session-average-label",session?"Session average":"Last session average");
  text("session-average",formatTime(current.avg_ms));
  text("running-average",formatTime(running.avg_ms));
  const config=session?.config||last;
  text("timing-description",config?"Correct answers · "+config.wpm+" WPM"+(mode!=="receive"?" · "+keyingNames[config.keying_mode||"iambic_a"]+(config.auto_submit?" · auto submit":" · manual submit"):""):"Correct answers only · selected mode");
  const pool=session?.pool||poolFor();
  const chars=[...new Set([...pool,...Object.keys(current.characters||{})])];
  chars.sort((a,b)=>((current.characters[b]?.avg_ms??runningChar(b)?.avg_ms??-1)-(current.characters[a]?.avg_ms??runningChar(a)?.avg_ms??-1))||a.localeCompare(b));
  const root=$("timing-rows");root.replaceChildren();
  for(const c of chars){
    const recent=current.characters[c], total=runningChar(c), prior=comparison.characters[c];
    const row=document.createElement("tr");
    const cell=(value,sub=null,cls=null,title=null)=>{
      const td=document.createElement("td");td.textContent=value;if(cls)td.className=cls;if(title)td.title=title;
      if(sub){const small=document.createElement("small");small.textContent=sub;td.append(small);}row.append(td);
    };
    cell(c);cell(formatTime(recent?.avg_ms),recent?.timed?recent.timed+" timed":null);
    cell(formatTime(total?.avg_ms),total?.timed?total.timed+" timed":null);
    const acc=total?.recent_accuracy||[], correctRecent=acc.reduce((a,b)=>a+b,0);
    cell(pct(correctRecent,acc.length),acc.length?correctRecent+"/"+acc.length:null);
    const [label,cls,title]=trendFor(recent,prior);cell(label,null,cls,title);root.append(row);
  }
  if(!chars.length){const row=document.createElement("tr"),td=document.createElement("td");td.colSpan=5;td.className="no-timing";td.textContent="Choose practice characters to begin.";row.append(td);root.append(row);}
}
function renderProfileStats(){
  text("stats-heading",profile.name+" · statistics");
  const all=Object.values(profile.stats), total=all.reduce((out,s)=>({attempts:out.attempts+s.attempts,correct:out.correct+s.correct,sessions:out.sessions+s.sessions}),{attempts:0,correct:0,sessions:0});
  text("profile-total-stats",total.attempts+" total attempts · "+pct(total.correct,total.attempts)+" overall accuracy · "+total.sessions+" completed sessions");
  const root=$("profile-mode-stats");root.replaceChildren();
  for(const m of Object.keys(modeNames)){
    const s=profile.stats[m], card=document.createElement("section");card.className="profile-mode-card";
    const header=document.createElement("div");header.className="panel-header";
    const h=document.createElement("h3");h.textContent=modeNames[m]+" · Lesson "+profile.progress[m].lesson;
    const reset=document.createElement("button");reset.className="secondary danger reset-stat";reset.dataset.resetMode=m;reset.textContent="Reset stats";reset.disabled=!s.attempts&&!s.sessions;
    reset.addEventListener("click",()=>resetModeStats(m));header.append(h,reset);card.append(header);
    const grid=document.createElement("div");grid.className="stats-grid";
    for(const [label,value,detail] of [["Accuracy",pct(s.correct,s.attempts),s.correct+"/"+s.attempts+" correct"],
      ["Last 20 avg",formatTime(s.avg_ms),s.timed+" timed correct"],["Sessions",s.sessions,s.attempts+" attempts"]]){
      const div=document.createElement("div"), small=document.createElement("small"), strong=document.createElement("strong"), sub=document.createElement("small");
      small.textContent=label;strong.textContent=value;sub.textContent=detail;div.append(small,strong,sub);grid.append(div);
    }
    card.append(grid);root.append(card);
  }
}
async function resetModeStats(m){
  if(!profile||!["idle","complete"].includes(phase))return;
  if(!window.confirm("Reset "+modeNames[m]+" accuracy, response times and session statistics? Lesson progress and other modes will be kept."))return;
  for(const b of document.querySelectorAll(".reset-stat"))b.disabled=true;
  try{
    await saveQueue;profile=await post("/api/profiles/"+profile.id+"/stats/"+m+"/reset",{});
    renderIdle();renderProfileStats();setError();
  }catch(e){renderProfileStats();setError("Could not reset stats: "+e.message);}
}
function populateLessons(){
  $("lesson").replaceChildren();
  for(let l=1;l<=course.max_lesson;l++){
    const opt=document.createElement("option");opt.value=l;
    opt.textContent="Lesson "+pad(l)+" · "+(l===1?"M, K":"+"+course.order[l]);$("lesson").append(opt);
  }
  $("lesson").value=profile.progress[mode].lesson;
}
function modeHelp(){
  return {receive:"Type a single character after the tone.",send:"Key the displayed character; press Space or Enter to submit.",follow:"Listen first, key the pattern, and press Space or Enter."}[mode];
}
function setControls(active){
  for(const id of configFields)$(id).disabled=active;
  $("gap-ms").disabled=active||!$("auto-submit").checked; $("auto-speed").disabled=active||$("adaptive").checked;
  for(const el of document.querySelectorAll(".mode"))el.disabled=active;
  $("test-paddles").disabled=active; $("open-game").disabled=active; $("open-river").disabled=active; $("open-maze").disabled=active; $("open-free-send").disabled=active; $("open-reference").disabled=active; $("open-bot").disabled=active; $("profile-select").disabled=active;$("new-profile").disabled=active;$("profile-stats").disabled=active||!profile;
}
function setStage(stage){
  phase=stage;
  text("stage",({idle:"READY",starting:"STARTING",playing:"LISTEN",answer:"YOUR TURN",grading:"SAVING",feedback:"RESULT",error:"SAVE ERROR",complete:"COMPLETE",paused:"PAUSED"})[stage]||stage);
  const active=!["idle","complete"].includes(stage);
  setControls(active);
  show("start",!active);show("stop",active);show("next",stage==="feedback");
  show("skip",stage==="answer");show("replay",stage==="answer"&&mode!=="send");
  show("retry",stage==="error");show("answer-ui",stage==="answer");$("stop").disabled=stage==="grading";
  show("pause",["playing","answer","feedback","paused"].includes(stage));
  text("pause",stage==="paused"?"Resume lesson":"Pause lesson");$("pause").disabled=false;
  show("receive-answer",mode==="receive");show("paddle-answer",mode!=="receive");
  $("receive-answer").disabled=stage!=="answer";$("signal").classList.toggle("playing",stage==="playing");
}
function renderIdle(){
  session=null;pending=null;pausedFrom=null;responseClock.reset();cancelInput();setStage("idle");
  text("practice-title",modeNames[mode]+" practice");text("prompt-symbol","CW");show("prompt-symbol",true);show("signal",true);show("prompt-character",false);show("feedback",false);
  text("prompt-heading",mode==="send"?"Key the character":"Listen to the character");
  text("prompt-caption",mode==="follow"?"Hear a character and repeat its dit/dah pattern.":"Start a session to practice randomized characters from the selected pool.");
  text("start",settingValues().adaptive?"▶ Start adaptive session":"▶ Start session");text("mode-help",modeHelp());renderPool();renderMetrics();renderTiming();
}
function selectMode(next){
  if(!profile||session&&!["idle","complete"].includes(phase))return;
  mode=next;for(const btn of document.querySelectorAll(".mode")){btn.classList.toggle("active",btn.dataset.mode===mode);btn.setAttribute("aria-pressed",String(btn.dataset.mode===mode));}
  populateLessons();renderIdle();
}
async function refreshProfiles(){
  const list=await api("/api/profiles");$("profile-select").replaceChildren(new Option("Select profile",""));
  for(const p of list)$("profile-select").add(new Option(p.name,p.id));
  if(profile)$("profile-select").value=profile.id;
}
async function openProfile(id,name){
  if(switching)return;switching=true;
  try{
    await saveQueue;cancelAll();
    profile=name?await post("/api/profiles",{name}):await api("/api/profiles/"+id);
    applySettings(profile.settings);localStorage.setItem("cw-profile",profile.id);text("avatar",profile.name.slice(0,2).toUpperCase());
    text("greeting","Welcome, "+profile.name);show("welcome",false);show("dashboard",true);await refreshProfiles();
    $("profile-dialog").close();setError();switching=false;selectMode(mode);
  }catch(e){setError(e.message);}finally{switching=false;}
}
async function audioReady(){
  if(!ctx)ctx=new (window.AudioContext||window.webkitAudioContext)();
  if(ctx.state!=="running")await ctx.resume();
  if(ctx.state!=="running")throw new Error("Audio is blocked. Click Start or Test sidetone again.");
}
function toneAt(seconds, duration, settings){
  const oscillator=ctx.createOscillator(),gain=ctx.createGain(),amp=settings.volume/100*.20;
  oscillator.type="sine";oscillator.frequency.value=settings.tone;oscillator.connect(gain);gain.connect(ctx.destination);
  const ramp=Math.min(.005,duration/4);
  gain.gain.setValueAtTime(0,seconds);gain.gain.linearRampToValueAtTime(amp,seconds+ramp);
  gain.gain.setValueAtTime(amp,seconds+duration-ramp);gain.gain.linearRampToValueAtTime(0,seconds+duration);
  const item={oscillator,gain};activeAudio.push(item);oscillator.onended=()=>{activeAudio=activeAudio.filter(x=>x!==item);oscillator.disconnect();gain.disconnect();};
  oscillator.start(seconds);oscillator.stop(seconds+duration+.001);
}
function startStraightTone(settings){
  stopStraightTone();
  if(!ctx||ctx.state!=="running")return;
  const oscillator=ctx.createOscillator(),gain=ctx.createGain(),now=ctx.currentTime;
  oscillator.type="sine";oscillator.frequency.value=settings.tone;
  oscillator.connect(gain);gain.connect(ctx.destination);
  gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(settings.volume/100*.20,now+.005);
  oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
  straightAudio={oscillator,gain};oscillator.start(now);
}
function stopStraightTone(){
  if(!straightAudio)return;
  const {oscillator,gain}=straightAudio;straightAudio=null;
  try{
    const now=ctx.currentTime;
    gain.gain.cancelAndHoldAtTime?gain.gain.cancelAndHoldAtTime(now):gain.gain.cancelScheduledValues(now);
    gain.gain.linearRampToValueAtTime(0,now+.005);oscillator.stop(now+.006);
  }catch{try{oscillator.stop();}catch{}}
}
function stopAudio(){
  stopStraightTone();
  clearTimeout(playbackTimer);playbackTimer=null;if(playbackResolve){const resolve=playbackResolve;playbackResolve=null;resolve(false);}
  for(const item of activeAudio){try{item.gain.gain.cancelScheduledValues(ctx.currentTime);item.gain.gain.setValueAtTime(0,ctx.currentTime);item.oscillator.stop();}catch{}}
  activeAudio=[];
}
async function playPattern(pattern,s,token=null){
  await audioReady();if(token!==null&&token!==serial)return false;stopAudio();const d=1.2/s.wpm;let t=ctx.currentTime+.04;
  for(const symbol of pattern){const length=d*(symbol==="."?1:3);toneAt(t,length,s);t+=length+d;}
  return new Promise(resolve=>{playbackResolve=resolve;playbackTimer=setTimeout(()=>{playbackResolve=null;resolve(true);},Math.max(0,(t-d-ctx.currentTime)*1000)+40);});
}
function cancelSubmitTimer(){
  clearTimeout(submitTimer);submitTimer=null;
}
function resetPaddles(){
  cancelSubmitTimer();submitRequested=false;autoElapsed=null;keyer.reset();
  for(const id of ["dit-paddle","dah-paddle"])$(id).classList.remove("pressed");
}
function cancelInput(){
  resetPaddles();buffer="";text("morse-buffer","—");$("receive-answer").value="";
}
function cancelAll(){serial++;clearTimeout(nextTimer);stopAudio();cancelInput();responseClock.reset();pausedFrom=null;}
function scheduleAutoSubmit(){
  cancelSubmitTimer();
  if(buffer && phase==="answer" && !keyer.busy && session.config.auto_submit && document.hasFocus()){
    if(autoElapsed===null)autoElapsed=responseClock.elapsed();
    submitTimer=setTimeout(()=>submit(buffer,autoElapsed),session.config.gap_ms);
  }
}
function requestPaddleSubmit(){
  if(mode==="receive"||phase!=="answer"||!buffer||submitRequested||keyer.straightDown)return;
  cancelSubmitTimer();responseClock.pause();$("pause").disabled=true;
  if(keyer.busy){
    // Let every tap already in the queue reach the answer buffer before grading.
    submitRequested=true;keyer.releaseAll();
  }else submit(buffer);
}
const keyer=new PaddleKeyer({
  unitMs:()=>1200/(session?.config.wpm||20),
  mode:()=>session?.config.keying_mode||"iambic_a",
  onKeyDown:()=>{try{startStraightTone(session.config);}catch(e){console.warn("CW sidetone:",e);}},
  onKeyUp:stopStraightTone,
  onElement:(symbol,duration)=>{
    if(phase!=="answer")return;
    cancelSubmitTimer();autoElapsed=null;
    buffer+=symbol;
    text("morse-buffer",buffer.replaceAll(".","·").replaceAll("-","−"));
    // A sidetone problem must never interrupt input capture.
    try{if(session.config.keying_mode!=="straight"&&ctx?.state==="running")toneAt(ctx.currentTime+.005,duration/1000,session.config);}
    catch(e){console.warn("CW sidetone:",e);}
    if(buffer.length>=12){
      keyer.reset();
      if(submitRequested)submit(buffer);else scheduleAutoSubmit();
    }
  },
  onIdle:()=>{
    if(submitRequested&&phase==="answer"&&buffer){submitRequested=false;submit(buffer);}
    else scheduleAutoSubmit();
  }
});
function paddle(symbol,down){
  if(mode==="receive"||phase!=="answer"||(session.config.keying_mode==="straight"&&symbol!=="."))return;
  const id=symbol==="."?"dit-paddle":"dah-paddle";$(id).classList.toggle("pressed",down);
  if(down&&!submitRequested){cancelSubmitTimer();autoElapsed=null;if(buffer.length+keyer.memory.length<12)keyer.press(symbol);}
  else if(!down)keyer.release(symbol);
}
async function start(){
  if(!profile||!poolFor()||!["idle","complete"].includes(phase))return;
  const config=settingValues(), token=++serial;
  try{
    setStage("starting");show("feedback",false);text("prompt-heading","Starting session…");await audioReady();
    await saveQueue;
    const response=await post("/api/profiles/"+profile.id+"/sessions",{mode,lesson:Number($("lesson").value),settings:config});
    if(token!==serial)return;
    session={...response,config,answered:0,correct:0,session_stats:emptyTiming()};setError();renderMetrics();renderTiming();renderPool();await prompt(response.question);
  }catch(e){if(token!==serial)return;setError(e.message);renderIdle();}
}
async function prompt(character,keepElapsed=false){
  if(!session)return;
  const token=++serial;clearTimeout(nextTimer);cancelInput();if(keepElapsed)responseClock.pause();else responseClock.reset();session.question=character;
  show("feedback",false);show("prompt-symbol",false);show("prompt-character",mode==="send");show("signal",mode!=="send");
  text("prompt-character",mode==="send"?character:"");text("prompt-heading",mode==="send"?"Send this character":"Listen carefully");
  text("prompt-caption",mode==="send"?(session.config.keying_mode==="straight"?"Use your straight key.":"Use your dit and dah paddles.") :"The character is played at "+session.config.wpm+" WPM.");
  if(mode!=="send"){
    setStage("playing");
    try{const finished=await playPattern(course.morse[character],session.config,token);if(!finished||token!==serial)return;}
    catch(e){if(token!==serial)return;setError(e.message);endSession();return;}
  }
  if(token!==serial)return;
  enterAnswerStage();
}
function enterAnswerStage(){
  show("prompt-character",mode==="send");show("signal",mode!=="send");
  setStage("answer");text("prompt-heading",mode==="receive"?"What did you hear?":mode==="send"?"Send this character":"Repeat the pattern");
  text("prompt-caption",mode==="receive"?"Type your answer.":session.config.auto_submit?"Key the pattern, then pause or press Space or Enter.":"Key the entire pattern, then press Space or Enter to submit.");
  if(mode==="receive")$("receive-answer").focus();else document.activeElement?.blur();
  responseClock.resume();
}
function pauseLesson(){
  if(!session||!["answer","playing","feedback"].includes(phase)||submitRequested)return;
  pausedFrom=phase;responseClock.pause();serial++;clearTimeout(nextTimer);cancelSubmitTimer();
  keyer.suspend();stopAudio();
  for(const id of ["dit-paddle","dah-paddle"])$(id).classList.remove("pressed");
  setStage("paused");show("feedback",false);show("prompt-character",false);show("signal",false);
  text("prompt-heading","Lesson paused");text("prompt-caption","Response timing is stopped. Resume when you are ready.");
}
function resumeLesson(){
  if(phase!=="paused"||!session)return;
  const from=pausedFrom;pausedFrom=null;
  if(from==="playing")prompt(session.question,true);
  else if(from==="feedback"&&session.next)prompt(session.next);
  else{
    enterAnswerStage();
    if(mode!=="receive"){
      keyer.resume();if(!keyer.busy)scheduleAutoSubmit();
    }
  }
}
async function submit(value,measuredMs=null){
  if(!["answer","error"].includes(phase)||!session)return;
  if(phase==="answer"){responseClock.pause();pending={index:session.answered,answer:value,response_ms:value?(measuredMs??responseClock.elapsed()):null};}
  const token=++serial;cancelInput();stopAudio();setStage("grading");
  try{
    const result=await post("/api/profiles/"+profile.id+"/sessions/"+session.id+"/answer",pending);
    if(token!==serial)return;
    pending=null;session.answered=result.answered;session.correct=result.correct;session.next=result.next;session.session_stats=result.session_stats;
    renderMetrics();renderTiming();setError();const a=result.result;
    show("feedback",true);$("feedback").className="feedback "+(a.correct?"good":"bad");
    text("feedback",(a.correct?"Correct!":"Expected: "+a.character+"   "+course.morse[a.character].replaceAll(".","·").replaceAll("-","−"))+(a.correct?"   "+a.character:"")+(a.response_ms!=null?" · "+formatTime(a.response_ms):""));
    show("prompt-character",true);show("signal",false);text("prompt-character",a.character);
    text("prompt-heading",a.correct?"Nice copy":"Keep practicing");text("prompt-caption",a.correct?"":"The next character is a fresh chance.");
    if(result.done){
      profile=result.profile;applySettings(profile.settings);populateLessons();
      setStage("complete");renderMetrics();renderTiming();renderPool();
      text("prompt-heading",result.passed?"Session passed!":"Session complete");
      text("prompt-caption",result.advanced?(profile.progress[mode].mastered?"Course mastered in this mode.":"Lesson unlocked: "+profile.progress[mode].lesson):session.config.adaptive?"Adaptive review complete. Course level and speed are unchanged.":result.passed?"Passing score achieved.":"Aim for 90% in a full course session.");
      text("feedback",result.correct+" / "+result.total+" correct ("+pct(result.correct,result.total)+")");
      text("start","▶ New session");text("stage","COMPLETE");
    }else{
      setStage("feedback");nextTimer=setTimeout(()=>{if(phase==="feedback"&&session?.next)prompt(session.next);},a.correct?850:1800);
    }
  }catch(e){
    if(token!==serial)return;setError("Answer not confirmed: "+e.message);setStage("error");text("prompt-heading","Could not save answer");text("prompt-caption","Retry to continue without counting the attempt twice.");
  }
}
function endSession(){
  if(phase==="grading")return; // wait for the current write to resolve
  cancelAll();renderIdle();
  api("/api/profiles/"+profile.id).then(p=>{if(profile?.id===p.id && phase==="idle"){profile=p;renderMetrics();renderTiming();renderPool();}}).catch(e=>setError(e.message));
}
function settingChanged(){
  if(!profile||!["idle","complete"].includes(phase))return;
  const s=settingValues();$("wpm-range").value=s.wpm;text("volume-value",s.volume+"%");$("gap-ms").disabled=!s.auto_submit; $("auto-speed").disabled=s.adaptive;
  cancelMapping();updateKeyLabels();
  if(phase==="complete")renderIdle();else{renderPool();renderMetrics();renderTiming();}
  saveSettings();
}
function cancelMapping(){
  if(!mapping)return;mapping=null;updateKeyLabels();text("key-hint","Select either binding to capture a new keyboard key.");
}
document.addEventListener("keydown",e=>{
  const {code,fresh}=physicalKeyboard.get(e);
  if(mapping){
    e.preventDefault();e.stopPropagation();
    if(code==="Escape"){cancelMapping();return;}
    if(reservedKeys.has(code)||!fresh){text("key-hint","Choose another key (Space, Enter, Backspace and navigation controls are reserved).");return;}
    const other=mapping==="dit_key"?"dah_key":"dit_key";
    if(code===keys[other]){text("key-hint","Dit and dah must have different bindings.");return;}
    keys[mapping]=code;cancelMapping();saveSettings();return;
  }
  if(phase!=="answer")return;
  if(mode!=="receive"){
    if(["Space","Enter","NumpadEnter"].includes(e.code)){
      e.preventDefault();e.stopPropagation();if(!e.repeat)requestPaddleSubmit();return;
    }
    if(e.code==="Backspace"){e.preventDefault();e.stopPropagation();if(!e.repeat){cancelInput();stopAudio();}return;}
    const symbol=code===keys.dit_key?".":code===keys.dah_key?"-":null;
    if(symbol){e.preventDefault();e.stopPropagation();if(fresh)paddle(symbol,true);return;}
  }else if(!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.length===1&&course.morse[e.key.toUpperCase()]){
    e.preventDefault();$("receive-answer").value=e.key.toUpperCase();submit(e.key);
  }
});
document.addEventListener("keyup",e=>{
  const {code}=physicalKeyboard.get(e);
  if(phase==="answer" && mode!=="receive" && [keys.dit_key,keys.dah_key].includes(code)){
    e.preventDefault();paddle(code===keys.dit_key?".":"-",false);
  }
});
window.addEventListener("blur",()=>{if(phase==="answer"&&mode!=="receive"){
  // Release stuck keys on loss of focus, but never erase the answer so far.
  cancelSubmitTimer();keyer.releaseAll();
  for(const id of ["dit-paddle","dah-paddle"])$(id).classList.remove("pressed");
}});
window.addEventListener("focus",()=>{if(phase==="answer"&&mode!=="receive"&&!keyer.busy)scheduleAutoSubmit();});
for(const [id,symbol] of [["dit-paddle","."],["dah-paddle","-"]]){
  const el=$(id);el.addEventListener("pointerdown",e=>{e.preventDefault();el.setPointerCapture(e.pointerId);paddle(symbol,true);});
  el.addEventListener("pointerup",e=>{e.preventDefault();paddle(symbol,false);});
  for(const event of ["pointercancel","lostpointercapture"])el.addEventListener(event,e=>{
    e.preventDefault();if(el.classList.contains("pressed")){keyer.releaseAll();for(const id of ["dit-paddle","dah-paddle"])$(id).classList.remove("pressed");if(!keyer.busy)scheduleAutoSubmit();}
  });
}
$("receive-answer").addEventListener("input",e=>{if(phase==="answer"&&e.target.value)submit(e.target.value.slice(-1));});
for(const btn of document.querySelectorAll(".mode"))btn.addEventListener("click",()=>selectMode(btn.dataset.mode));
for(const id of fieldNames)$(id).addEventListener("change",settingChanged);
$("lesson").addEventListener("change",()=>{if(phase==="complete")renderIdle();else{renderPool();renderTiming();}});
$("wpm-range").addEventListener("input",()=>{$("wpm").value=$("wpm-range").value;});$("wpm-range").addEventListener("change",settingChanged);
$("volume").addEventListener("input",()=>text("volume-value",$("volume").value+"%"));
for(const [id,field] of [["dit-key","dit_key"],["dah-key","dah_key"]])$(id).addEventListener("click",()=>{mapping=field;updateKeyLabels();text("key-hint","Press the new key, or Escape to cancel.");});
$("reset-keys").addEventListener("click",()=>{keys={dit_key:"ControlLeft",dah_key:"ControlRight"};cancelMapping();updateKeyLabels();saveSettings();});
$("test-tone").addEventListener("click",async()=>{try{await playPattern(".-",settingValues());}catch(e){setError(e.message);}});
$("start").addEventListener("click",()=>{cancelMapping();start();});
$("pause").addEventListener("click",()=>phase==="paused"?resumeLesson():pauseLesson());
$("stop").addEventListener("click",endSession);$("replay").addEventListener("click",()=>prompt(session.question,true));$("skip").addEventListener("click",()=>submit(""));
$("next").addEventListener("click",()=>{if(phase==="feedback"&&session?.next)prompt(session.next);});
$("retry").addEventListener("click",()=>submit(pending.answer));$("clear-input").addEventListener("click",()=>{cancelInput();stopAudio();});$("submit-input").addEventListener("click",requestPaddleSubmit);
$("profile-select").addEventListener("change",()=>{const id=$("profile-select").value;if(id)openProfile(id);});
$("profile-stats").addEventListener("click",()=>{if(profile){renderProfileStats();$("stats-dialog").showModal();}});
$("close-stats").addEventListener("click",()=>$("stats-dialog").close());
$("new-profile").addEventListener("click",()=>{$("dialog-name").value="";$("profile-dialog").showModal();$("dialog-name").focus();});
$("cancel-profile").addEventListener("click",()=>$("profile-dialog").close());
$("profile-form").addEventListener("submit",e=>{e.preventDefault();openProfile(null,$("profile-name").value.trim());});
$("dialog-form").addEventListener("submit",e=>{e.preventDefault();openProfile(null,$("dialog-name").value.trim());});
(async()=>{
  try{course=await api("/api/course");await refreshProfiles();const previous=localStorage.getItem("cw-profile");if(previous&&[...$("profile-select").options].some(o=>o.value===previous))await openProfile(previous);}
  catch(e){setError("Could not connect to CW Trainer: "+e.message);}
})();
