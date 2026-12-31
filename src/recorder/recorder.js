'use strict';
// Runs in a hidden window, one per recording. It captures what the main process allows it to (a call window, or the
// screen) and sends the video and sound back in small pieces, so little is lost if anything goes wrong.
let recorder = null, stream = null, voice = null, playing = null, listening = null, paused = false, ending = false, queue = Promise.resolve(), looking = null;
const send = task => { queue = queue.then(task).catch(error => { fail(error); }); return queue; };
function fail(error) { if (!ending) { ending = true; bridge.failed(error.message || String(error)); } }

async function start({ videoBits, frameRate, maxHeight, microphone, slides }) {
  // Speech clean-up is for microphones. Applied to a call it makes voices thin and quiet.
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate, height: { max: maxHeight }, width: { max: Math.round(maxHeight * 16 / 9) } }, audio: { ...raw, channelCount: 2 } });
  const video = stream.getVideoTracks()[0], sound = stream.getAudioTracks()[0];
  const hasSound = Boolean(sound) && sound.readyState === 'live';
  let voiceError = '';
  if (microphone) { try { voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (error) { voiceError = error.message; } }

  // Nobody hears these, so they can work in larger steps, which asks less of a busy computer.
  playing = new AudioContext({ sampleRate: 48000, latencyHint: 'playback' }); listening = new AudioContext({ sampleRate: 16000, latencyHint: 'playback' });
  const mixed = playing.createMediaStreamDestination(), mono = new GainNode(listening, { channelCount: 1, channelCountMode: 'explicit' });
  // With nothing feeding it, the mix sends nothing at all, and the video recorder waits for ever for its sound. Silence
  // keeps it going, so a computer that gives no sound still gets its picture recorded.
  const silence = new ConstantSourceNode(playing, { offset: 0 }); silence.connect(mixed); silence.start();
  for (const source of [hasSound && new MediaStream([sound]), voice].filter(Boolean)) {
    playing.createMediaStreamSource(source).connect(mixed);
    listening.createMediaStreamSource(source).connect(mono);
  }
  await listening.audioWorklet.addModule('pcm-worklet.js');
  const meter = new AudioWorkletNode(listening, 'pcm', { numberOfOutputs: 1 });
  mono.connect(meter);
  meter.connect(new GainNode(listening, { gain: 0 })).connect(listening.destination);

  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  recorder = new MediaRecorder(new MediaStream([video, mixed.stream.getAudioTracks()[0]]), { mimeType: type, videoBitsPerSecond: videoBits, audioBitsPerSecond: 96000, videoKeyFrameIntervalDuration: 5000 });
  recorder.ondataavailable = ({ data }) => { if (data.size) send(async () => bridge.video(await data.arrayBuffer())); };
  recorder.onerror = ({ error }) => fail(error || Error('The recorder stopped unexpectedly.'));
  meter.port.onmessage = ({ data }) => { if (!paused && !ending) send(() => bridge.sound(data.pcm, data.level)); };
  video.addEventListener('ended', () => { if (!ending) bridge.ended(); });
  recorder.start(1000);
  if (slides) lookForSlides(video).catch(() => {});
  return { hasSound, voiceError };
}
// Slides are a bonus: if this fails, the recording carries on without them.
async function lookForSlides(track) {
  const view = document.createElement('video'), small = new OffscreenCanvas(SLIDE.width, SLIDE.height), pen = small.getContext('2d', { willReadFrequently: true }), finder = new SlideFinder();
  view.muted = true; view.srcObject = new MediaStream([track]); await view.play();
  looking = setInterval(async () => {
    if (paused || ending || !view.videoWidth) return;
    pen.drawImage(view, 0, 0, SLIDE.width, SLIDE.height);
    const { data } = pen.getImageData(0, 0, SLIDE.width, SLIDE.height), grey = new Uint8Array(data.length / 4);
    for (let i = 0; i < grey.length; i++) grey[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
    if (!finder.isNew(grey)) return;
    const width = Math.min(1280, view.videoWidth), full = new OffscreenCanvas(width, Math.round(width * view.videoHeight / view.videoWidth));
    full.getContext('2d').drawImage(view, 0, 0, full.width, full.height);
    try { await bridge.slide(await (await full.convertToBlob({ type: 'image/jpeg', quality: 0.82 })).arrayBuffer()); } catch { clearInterval(looking); }
  }, 2000);
}
function setPaused(value) {
  if (!recorder || ending || paused === value) return;
  paused = value;
  if (value) recorder.pause(); else recorder.resume();
}
async function stop() {
  ending = true; clearInterval(looking);
  if (recorder && recorder.state !== 'inactive') await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
  await queue;
  for (const s of [stream, voice]) s?.getTracks().forEach(t => t.stop());
}
// Reads the sound out of a video or audio file the person added, for the transcriber.
async function decode(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error('The file could not be read.');
  let audio;
  try { audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await response.arrayBuffer()); } catch { throw Error('No sound could be read from this file.'); }
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), block = 16000 * 30;
  for (let at = 0; at < audio.length; at += block) {
    const pcm = new Int16Array(Math.min(block, audio.length - at));
    for (let i = 0; i < pcm.length; i++) { let v = 0; for (const c of channels) v += c[at + i]; pcm[i] = Math.max(-1, Math.min(1, v / channels.length)) * 32767; }
    await bridge.sound(pcm.buffer, 0);
  }
  return audio.duration;
}
