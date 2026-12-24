'use strict';
// Spots a new slide in a call: the picture has changed, has settled, and has not been kept before. Pictures are
// compared as small grey copies, so a face moving in a corner does not count as a change.
const SLIDE = { width: 48, height: 27, step: 14, changed: 0.06, settled: 0.03, most: 300 };
class SlideFinder {
  constructor() { this.kept = []; this.last = null; }
  static difference(a, b) { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > SLIDE.step) n++; return n / a.length; }
  isNew(grey) {
    const last = this.last; this.last = grey;
    if (!last || this.kept.length >= SLIDE.most || SlideFinder.difference(grey, last) > SLIDE.settled) return false;
    let low = 255, high = 0; for (const v of grey) { if (v < low) low = v; if (v > high) high = v; }
    if (high - low < 12 || this.kept.some(k => SlideFinder.difference(grey, k) < SLIDE.changed)) return false;
    this.kept.push(grey); return true;
  }
}
if (typeof module !== 'undefined') module.exports = { SlideFinder, SLIDE };
