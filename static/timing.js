/* A monotonic response clock: audio, network, and paused time are excluded. */
(function(root){
  class ResponseClock {
    constructor(now=()=>root.performance.now()){
      this.now=now;this.reset();
    }
    reset(){this.accumulated=0;this.started=null;}
    resume(){if(this.started===null)this.started=this.now();}
    pause(){
      if(this.started!==null){
        this.accumulated+=Math.max(0,this.now()-this.started);
        this.started=null;
      }
    }
    elapsed(){return Math.round(this.accumulated+(this.started===null?0:Math.max(0,this.now()-this.started)));}
  }
  root.ResponseClock=ResponseClock;
  if(typeof module!=="undefined")module.exports={ResponseClock};
})(typeof window!=="undefined"?window:globalThis);
