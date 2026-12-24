'use strict';
// Runs speech recognition in its own process, so the app stays responsive and a crash here cannot stop a recording.
const path = require('node:path');
const { RATE, pieces, rms } = require('./wav');
const { sentences } = require('./transcript');
// Longer pieces give the model more to go on, but memory grows with their length.
const PIECE = 30, SEARCH = 8;

async function transcribe({ file, model, threads }) {
  const { OfflineRecognizer } = require('sherpa-onnx-node'), at = name => path.join(model, name);
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') }, tokens: at('tokens.txt'), modelType: 'nemo_transducer', provider: 'cpu', numThreads: threads }
  });
  const segments = [];
  for await (const { start, seconds, total, pcm } of pieces(file, PIECE, SEARCH)) {
    // Silence takes time and tempts the model to invent words.
    if (rms(pcm) > 0.0008) {
      const samples = new Float32Array(pcm.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
      const stream = recognizer.createStream(); stream.acceptWaveform({ sampleRate: RATE, samples });
      segments.push(...sentences(await recognizer.decodeAsync(stream), start));
    }
    process.parentPort.postMessage({ progress: Math.min(1, (start + seconds) / total) });
  }
  return { segments };
}
process.parentPort.on('message', async ({ data }) => {
  try { process.parentPort.postMessage({ result: await transcribe(data) }); }
  catch (error) { process.parentPort.postMessage({ error: error.message }); }
});
