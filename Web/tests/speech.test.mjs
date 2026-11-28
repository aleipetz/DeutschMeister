import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpeechService } from '../js/speech.js';

/// A fake speechSynthesis. With `stuck`, utterances never start (Safari's stuck state).
function fakeSynth({ stuck = false, paused = false, voices = [] } = {}) {
  const synth = {
    speaking: false, pending: false, paused, stuck, spoken: [], cancels: 0, resumes: 0,
    getVoices: () => voices,
    addEventListener() {},
    cancel() { this.cancels += 1; this.speaking = false; },
    resume() { this.resumes += 1; this.paused = false; },
    speak(u) { this.spoken.push(u); if (!this.stuck) { this.speaking = true; u.onstart?.(); } },
  };
  return synth;
}
class Utterance { constructor(text) { this.text = text; } }
function fakeTimers() {
  const pending = [];
  return {
    setTimer: (fn) => { pending.push(fn); return pending.length; },
    clearTimer: () => {},
    fire: () => { while (pending.length) pending.shift()(); },
  };
}

test('speaks in German with the chosen voice and rate, and asks for playback audio', () => {
  const synth = fakeSynth({ voices: [{ lang: 'en-US', name: 'Sam' }, { lang: 'de-DE', name: 'Anna' }] });
  const audioSession = { type: 'auto' };
  const s = new SpeechService(synth, Utterance, { audioSession, ...fakeTimers() });
  s.speak('der Abend. Am Abend sehe ich fern.', 0.9);
  assert.equal(audioSession.type, 'playback');
  assert.equal(synth.spoken[0].text, 'der Abend. Am Abend sehe ich fern.');
  assert.equal(synth.spoken[0].lang, 'de-DE');
  assert.equal(synth.spoken[0].voice.name, 'Anna');
  assert.equal(synth.spoken[0].rate, 0.9);
  assert.equal(s.isSpeaking, true);
});

test('resumes a paused synthesizer before speaking', () => {
  const synth = fakeSynth({ paused: true });
  new SpeechService(synth, Utterance, fakeTimers()).speak('Haus');
  assert.equal(synth.resumes, 1);
  assert.equal(synth.spoken.length, 1);
});

test('a stuck synthesizer is reset and retried once, then reported', () => {
  const synth = fakeSynth({ stuck: true });
  const timers = fakeTimers();
  const s = new SpeechService(synth, Utterance, timers);
  let stalls = 0;
  s.onStall(() => { stalls += 1; });
  s.speak('Haus');
  timers.fire();
  assert.equal(synth.spoken.length, 2);
  assert.equal(stalls, 1);
});

test('a retry that starts is not reported', () => {
  const synth = fakeSynth({ stuck: true });
  const timers = fakeTimers();
  const s = new SpeechService(synth, Utterance, timers);
  let stalls = 0;
  s.onStall(() => { stalls += 1; });
  s.speak('Haus');
  synth.stuck = false;
  timers.fire();
  assert.equal(synth.spoken.length, 2);
  assert.equal(stalls, 0);
});

test('without speech support, speaking does nothing', () => {
  const s = new SpeechService(undefined, undefined, fakeTimers());
  assert.equal(s.isAvailable, false);
  s.speak('Haus');
});
