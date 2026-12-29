/* A browser paddle keyer. The keyer chooses elements; audio is a separate concern. */
(function(root) {
  class PaddleKeyer {
    constructor({unitMs, onElement, onIdle, setTimer = setTimeout, clearTimer = clearTimeout}) {
      Object.assign(this, {unitMs, onElement, onIdle, setTimer, clearTimer});
      this.held = new Set();
      this.memory = new Set();
      this.last = "-";
      this.timer = null;
      this.busy = false;
    }
    press(symbol) {
      if (this.held.has(symbol)) return;
      this.held.add(symbol);
      this.memory.add(symbol);
      if (!this.busy) this.tick();
    }
    release(symbol) {
      this.held.delete(symbol);
    }
    tick() {
      const available = new Set([...this.held, ...this.memory]);
      if (!available.size) {
        this.busy = false;
        this.timer = null;
        this.onIdle();
        return;
      }
      const symbol = available.size === 2 ? (this.last === "." ? "-" : ".") : [...available][0];
      this.memory.delete(symbol);
      this.last = symbol;
      this.busy = true;
      const unit = this.unitMs();
      const duration = unit * (symbol === "." ? 1 : 3);
      this.onElement(symbol, duration);
      this.timer = this.setTimer(() => this.tick(), duration + unit);
    }
    reset() {
      if (this.timer !== null) this.clearTimer(this.timer);
      this.timer = null;
      this.held.clear();
      this.memory.clear();
      this.busy = false;
      this.last = "-";
    }
  }
  root.PaddleKeyer = PaddleKeyer;
  if (typeof module !== "undefined") module.exports = {PaddleKeyer};
})(typeof window !== "undefined" ? window : globalThis);
