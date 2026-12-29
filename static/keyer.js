/* A browser paddle keyer. The keyer chooses elements; audio is a separate concern. */
(function(root) {
  class PaddleKeyer {
    // Browser timer functions need the Window receiver, not this PaddleKeyer.
    constructor({unitMs, onElement, onIdle,
      setTimer = (callback, ms) => root.setTimeout(callback, ms),
      clearTimer = id => root.clearTimeout(id)}) {
      Object.assign(this, {unitMs, onElement, onIdle, setTimer, clearTimer});
      this.held = new Set();
      this.memory = [];
      this.last = "-";
      this.timer = null;
      this.busy = false;
    }
    press(symbol) {
      if (this.held.has(symbol)) return;
      this.held.add(symbol);
      // Every discrete tap is distinct, including repeated taps of one paddle.
      this.memory.push(symbol);
      if (!this.busy) this.tick();
    }
    release(symbol) {
      this.held.delete(symbol);
    }
    releaseAll() {
      // Stop held-paddle repetition; retain already queued individual taps.
      this.held.clear();
    }
    tick() {
      let symbol;
      if (this.memory.length) symbol = this.memory.shift();
      else if (this.held.size === 2) symbol = this.last === "." ? "-" : ".";
      else if (this.held.size === 1) symbol = [...this.held][0];
      else {
        this.busy = false;
        this.timer = null;
        this.onIdle();
        return;
      }
      this.last = symbol;
      this.busy = true;
      const unit = this.unitMs();
      const duration = unit * (symbol === "." ? 1 : 3);
      // Schedule before callbacks so callback resets cannot leave an orphan timer.
      this.timer = this.setTimer(() => this.tick(), duration + unit);
      this.onElement(symbol, duration);
    }
    suspend() {
      // Preserve discrete taps already queued; stop repetition and the timer.
      if(this.timer!==null)this.clearTimer(this.timer);
      this.timer=null;this.held.clear();this.busy=false;
    }
    resume() {
      if(!this.busy&&this.memory.length)this.tick();
    }
    reset() {
      if (this.timer !== null) this.clearTimer(this.timer);
      this.timer = null;
      this.held.clear();
      this.memory.length = 0;
      this.busy = false;
      this.last = "-";
    }
  }
  root.PaddleKeyer = PaddleKeyer;
  if (typeof module !== "undefined") module.exports = {PaddleKeyer};
})(typeof window !== "undefined" ? window : globalThis);
