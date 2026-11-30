// German text-to-speech on the Web Speech API. On iPhone this uses the same system voices
// AVSpeechSynthesizer did in the native app (Settings → Accessibility → Spoken Content → Voices).

const QUALITY_HINTS = [/premium/i, /enhanced/i, /erweitert/i, /neural/i, /natural/i];

function voiceScore(v) {
  let score = 0;
  QUALITY_HINTS.forEach((re, i) => { if (re.test(v.name)) score = Math.max(score, QUALITY_HINTS.length - i); });
  if (v.lang.replace('_', '-') === 'de-DE') score += 0.5;
  if (v.localService) score += 0.25;
  return score;
}

/// How long an utterance may take to start before we assume Safari's synthesizer is stuck.
const START_TIMEOUT_MS = 1500;

export class SpeechService {
  constructor(synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance,
    { audioSession = globalThis.navigator?.audioSession, setTimer = globalThis.setTimeout?.bind(globalThis),
      clearTimer = globalThis.clearTimeout?.bind(globalThis) } = {}) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.voice = null;
    this.isSpeaking = false;
    this.listeners = new Set();
    this.stallListeners = new Set();
    this.logListeners = new Set();
    /// Recent speech events, newest last, shown by the sound check in Settings.
    this.log = [];
    this.audioSession = audioSession;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    // Like the native app's .playback audio session: speech plays even with the iPhone's silent switch
    // on (Safari 17+; older versions ignore it and stay muted in silent mode).
    try { if (audioSession) audioSession.type = 'playback'; } catch { /* unsupported */ }
    if (!synth) return;
    this.pickVoice();
    synth.addEventListener?.('voiceschanged', () => this.pickVoice());
  }

  get isAvailable() { return Boolean(this.synth && this.Utterance); }
  get hasGermanVoice() { return Boolean(this.voice); }

  onChange(fn) { this.listeners.add(fn); }
  /// Called when speech didn't start even after one retry.
  onStall(fn) { this.stallListeners.add(fn); }
  /// Called after every logged speech event.
  onLog(fn) { this.logListeners.add(fn); }

  record(event) {
    this.log.push(`${new Date().toISOString().slice(11, 19)} ${event}`);
    if (this.log.length > 12) this.log.shift();
    for (const fn of this.logListeners) fn(event);
  }

  /// What the sound check in Settings shows: API support, voices, audio session and recent events.
  diagnostics() {
    const voices = this.synth?.getVoices?.() ?? [];
    const german = voices.filter((v) => /^de([-_]|$)/i.test(v.lang));
    return {
      speechAPI: this.isAvailable ? 'yes' : 'no',
      voices: `${voices.length} total, ${german.length} German`,
      germanVoices: german.map((v) => `${v.name} (${v.lang})`).join(', ') || 'none',
      chosenVoice: this.voice ? `${this.voice.name} (${this.voice.lang})` : 'none (system default for de-DE)',
      audioSession: this.audioSession ? this.audioSession.type : 'not supported',
      synthState: this.synth ? `speaking=${this.synth.speaking} pending=${this.synth.pending} paused=${this.synth.paused}` : 'n/a',
      log: this.log.slice(),
    };
  }
  setSpeaking(value) {
    if (this.isSpeaking === value) return;
    this.isSpeaking = value;
    for (const fn of this.listeners) fn(value);
  }

  /// The highest-quality installed German voice.
  pickVoice() {
    const voices = (this.synth.getVoices?.() ?? []).filter((v) => /^de([-_]|$)/i.test(v.lang));
    voices.sort((a, b) => voiceScore(b) - voiceScore(a));
    this.voice = voices[0] ?? null;
  }

  /// Speaks German, cutting off anything already playing so rapid taps don't overlap.
  /// `rate` is the settings scale, where 1.0 is normal speed.
  speak(text, rate = 1) {
    if (!text || !this.isAvailable) return;
    if (!this.voice) this.pickVoice();
    this.speakAttempt(text, rate, true);
  }

  speakAttempt(text, rate, mayRetry) {
    this.clearTimer?.(this.startTimer);
    // Cancelling an idle synthesizer right before speaking can swallow the utterance in Safari.
    if (this.synth.speaking || this.synth.pending) this.synth.cancel();
    // After the app returns from the background, iOS can leave the synthesizer paused.
    if (this.synth.paused) this.synth.resume();
    const u = new this.Utterance(text);
    u.lang = this.voice?.lang ?? 'de-DE';
    if (this.voice) u.voice = this.voice;
    u.rate = Math.min(Math.max(rate, 0.1), 2);
    let started = false;
    u.onstart = () => { started = true; this.record('started'); this.setSpeaking(true); };
    u.onend = () => { this.record('ended'); this.setSpeaking(false); };
    u.onerror = (e) => { this.record(`error: ${e?.error ?? 'unknown'}`); this.setSpeaking(false); };
    // Kept referenced until it ends: Safari can drop an utterance that gets garbage-collected.
    this.utterance = u;
    this.record(`${mayRetry ? 'speak' : 'retry'} "${text.slice(0, 24)}" voice=${this.voice?.name ?? 'default'} rate=${Number(u.rate).toFixed(2)}`);
    this.synth.speak(u);

    // A stuck synthesizer never starts the utterance: reset it and try once more, then report it.
    this.startTimer = this.setTimer?.(() => {
      if (started || this.utterance !== u) return;
      this.synth.cancel();
      this.record('did not start within 1.5 s');
      if (mayRetry) this.speakAttempt(text, rate, false);
      else for (const fn of this.stallListeners) fn();
    }, START_TIMEOUT_MS);
  }

  stop() {
    this.clearTimer?.(this.startTimer);
    this.utterance = null;
    this.synth?.cancel();
    this.setSpeaking(false);
  }
}
