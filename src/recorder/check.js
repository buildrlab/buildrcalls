'use strict';
// A pretend call for "Test recording": a moving picture and a steady note.
const context = new AudioContext(), note = new OscillatorNode(context, { frequency: 440 });
note.connect(new GainNode(context, { gain: 0.2 })).connect(context.destination); note.start();
setInterval(() => { document.getElementById('count').textContent = (performance.now() / 1000).toFixed(1); }, 100);
