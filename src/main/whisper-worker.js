'use strict';
// Runs speech recognition in its own process, so the app stays responsive and a crash here cannot stop a recording.
const { pieces, rms } = require('./wav');
let context = null, stopping = null;
async function transcribe({ file, model, language, threads }) {
  const { WhisperContext } = require(`@fugood/node-whisper-${process.platform}-${process.arch}`);
  context = await new WhisperContext({ filePath: model, useGpu: true });
  const segments = []; let prompt = '', detected = '';
  for await (const piece of pieces(file)) {
    // Silence is skipped: it takes time and makes the model invent words.
    if (rms(piece.pcm) > 0.0008) {
      const audio = piece.pcm.buffer.slice(piece.pcm.byteOffset, piece.pcm.byteOffset + piece.pcm.length);
      const job = context.transcribeData(audio, { language: detected || language, maxThreads: threads, prompt: prompt || undefined, onProgress: p => post(piece.start + piece.seconds * p / 100, piece.total) });
      stopping = job.stop;
      const result = await job.promise;
      if (language === 'auto' && result.language) detected = result.language;
      // This library reports times in hundredths of a second.
      for (const s of result.segments) segments.push({ start: piece.start + s.t0 / 100, end: piece.start + s.t1 / 100, text: s.text });
      prompt = result.segments.slice(-3).map(s => s.text).join(' ').slice(-200);
    }
    post(piece.start + piece.seconds, piece.total);
  }
  await context.release();
  return { segments, language: detected || language };
}
const post = (done, total) => process.parentPort.postMessage({ progress: total ? Math.min(1, done / total) : 1 });
process.parentPort.on('message', async ({ data }) => {
  if (data === 'stop') { await stopping?.(); process.exit(0); }
  try { process.parentPort.postMessage({ result: await transcribe(data) }); }
  catch (error) { process.parentPort.postMessage({ error: error.message }); }
});
