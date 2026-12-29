/* Browser CW input. Audio is supplied by the caller. All timing is monotonic.
 * Isolated keyboard taps are queued; overlapping paddle closures use iambic
 * squeeze memory instead of becoming two unconditional queued taps.
 */
(function(root) {
  // Modifier keys share a logical key name ("Control"), but their physical
  // codes and locations differ. Never use the native repeat flag as proof
  // that a physical paddle is already held.
  function physicalKeyCode(event){
    const base={Control:"Control",Shift:"Shift",Alt:"Alt",AltGraph:"Alt",Meta:"Meta"}[event.key];
    if(base&&(event.location===1||event.location===2))return base+(event.location===1?"Left":"Right");
    return event.code||"Unidentified";
  }

  class PhysicalKeyboard {
    constructor(){this.held=new Set();this.transitions=new WeakMap();}
    observe(event,down){
      const code=physicalKeyCode(event);
      const wasHeld=this.held.has(code);
      if(code!=="Unidentified"){
        if(down)this.held.add(code);else this.held.delete(code);
      }
      const transition={code,down,fresh:down&&!wasHeld&&code!=="Unidentified"};
      this.transitions.set(event,transition);
      return transition;
    }
    get(event){
      // The window capture listener normally observes this event first.
      return this.transitions.get(event)||{code:physicalKeyCode(event),fresh:false};
    }
    clear(){this.held.clear();}
  }

  class PaddleKeyer {
    constructor({unitMs, onElement, onIdle, mode=()=>"iambic_a",
      onKeyDown=()=>{}, onKeyUp=()=>{}, now=()=>root.performance.now(),
      setTimer=(callback,ms)=>root.setTimeout(callback,ms),
      clearTimer=id=>root.clearTimeout(id)}) {
      Object.assign(this,{unitMs,onElement,onIdle,mode,onKeyDown,onKeyUp,now,setTimer,clearTimer});
      this.held=new Set();this.memory=[];this.last="-";this.timer=null;
      this.busy=false;this.squeezed=false;this.squeezeMemory=false;this.straightStart=null;
    }
    get straightDown(){return this.straightStart!==null;}
    opposite(){return this.last==="."?"-":".";}
    press(symbol){
      if(this.mode()==="straight"){
        if(symbol!=="."||this.straightDown)return;
        this.straightStart=this.now();this.busy=true;this.onKeyDown();return;
      }
      if(this.held.has(symbol))return;
      if(this.held.size===1){
        this.squeezed=true;this.squeezeMemory=true;
      }else{
        // A discrete non-overlapping tap must not be lost even during a tone.
        this.memory.push(symbol);
      }
      this.held.add(symbol);
      if(!this.busy)this.tick();
    }
    release(symbol){
      if(this.mode()==="straight"){
        if(symbol!=="."||!this.straightDown)return;
        const duration=Math.max(0,this.now()-this.straightStart);
        this.straightStart=null;this.busy=false;this.onKeyUp();
        // Nominal dit = 1 unit, dah = 3 units; their midpoint is 2 units.
        this.onElement(duration<2*this.unitMs()?".":"-",duration);
        this.onIdle();return;
      }
      if(!this.held.delete(symbol))return;
      if(this.held.size===0&&this.squeezed){
        // A discards the squeeze latch when both paddles are released before
        // the next element. B remembers exactly one opposite element.
        if(this.mode()==="iambic_b")this.memory.push(this.opposite());
        this.squeezed=false;this.squeezeMemory=false;
      }
    }
    releaseAll(){
      // Forced release (focus loss or explicit submit) is not a physical
      // squeeze release. Never synthesize an extra tail or unfinished mark.
      if(this.straightDown){
        this.straightStart=null;this.busy=false;this.onKeyUp();
      }
      this.held.clear();this.squeezed=false;this.squeezeMemory=false;
    }
    tick(){
      let symbol;
      if(this.memory.length)symbol=this.memory.shift();
      else if(this.held.size===2||this.squeezeMemory)symbol=this.opposite();
      else if(this.held.size===1)symbol=[...this.held][0];
      else{
        this.busy=false;this.timer=null;this.squeezed=false;this.squeezeMemory=false;
        this.onIdle();return;
      }
      this.last=symbol;this.busy=true;
      this.squeezed=this.held.size===2;this.squeezeMemory=false;
      const unit=this.unitMs(),duration=unit*(symbol==="."?1:3);
      // Schedule before callbacks so callback resets cannot leave an orphan.
      this.timer=this.setTimer(()=>this.tick(),duration+unit);
      this.onElement(symbol,duration);
    }
    suspend(){
      if(this.timer!==null)this.clearTimer(this.timer);
      this.timer=null;this.releaseAll();this.busy=false;
    }
    resume(){if(!this.busy&&this.memory.length)this.tick();}
    reset(){
      this.suspend();this.memory.length=0;this.last="-";
    }
  }
  root.PaddleKeyer=PaddleKeyer;root.PhysicalKeyboard=PhysicalKeyboard;root.physicalKeyCode=physicalKeyCode;
  if(typeof module!=="undefined")module.exports={PaddleKeyer,PhysicalKeyboard,physicalKeyCode};
})(typeof window!=="undefined"?window:globalThis);
