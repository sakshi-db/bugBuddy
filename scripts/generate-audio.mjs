import fs from 'fs';
import path from 'path';

const SAMPLE_RATE = 22050;
const OUT_DIR = path.resolve('media', 'audio');

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function writeWav(filename, samples) {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = clamp(samples[i], -1, 1);
    buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }

  fs.writeFileSync(path.join(OUT_DIR, filename), buffer);
}

function makeBuffer(durationSec) {
  return new Float32Array(Math.floor(SAMPLE_RATE * durationSec));
}

function normalize(buf, peak = 0.85) {
  let max = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > max) max = a;
  }
  if (max > 1e-5) {
    const scale = peak / max;
    for (let i = 0; i < buf.length; i++) buf[i] *= scale;
  }
  return buf;
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

// One-pole + biquad resonant bandpass helper for expressive noise/formant shaping.
function biquadBandpass(input, freqFn, q = 3.5) {
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = clamp(freqFn(t), 40, SAMPLE_RATE * 0.45);
    const w0 = (2 * Math.PI * f) / SAMPLE_RATE;
    const alpha = Math.sin(w0) / (2 * q);
    const b0 = alpha;
    const b1 = 0;
    const b2 = -alpha;
    const a0 = 1 + alpha;
    const a1 = -2 * Math.cos(w0);
    const a2 = 1 - alpha;

    const x0 = input[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

// Cartoon whack/punch: sharp transient slap + pitch-drop body thump.
function genPunch(variant) {
  const dur = 0.19;
  const buf = makeBuffer(dur);
  const rng = createRng(101 + variant * 37);
  const noise = makeBuffer(dur);
  for (let i = 0; i < noise.length; i++) {
    const t = i / SAMPLE_RATE;
    noise[i] = rng() * Math.exp(-t * (48 + variant * 6));
  }
  const slap = biquadBandpass(noise, (t) => 1800 - t * 6500 + variant * 220, 1.8);

  let phase = 0;
  const startF = 290 + variant * 45;
  const endF = 65 + variant * 8;
  for (let i = 0; i < buf.length; i++) {
    const t = i / SAMPLE_RATE;
    const freq = endF + (startF - endF) * Math.exp(-t * 36);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const body = Math.sin(phase) * Math.exp(-t * 24) * 0.85;
    const snap = Math.sin(phase * 2.3) * Math.exp(-t * 65) * 0.35;
    buf[i] = Math.tanh((body + snap + slap[i] * 2.2) * 1.4);
  }
  return normalize(buf, 0.88);
}

// Heavy impact: deeper sub thud + rubber wall bounce.
function genImpact(variant) {
  const dur = 0.32;
  const buf = makeBuffer(dur);
  const rng = createRng(211 + variant * 53);
  const noise = makeBuffer(dur);
  for (let i = 0; i < noise.length; i++) {
    const t = i / SAMPLE_RATE;
    noise[i] = rng() * Math.exp(-t * 28);
  }
  const thumpNoise = biquadBandpass(noise, (t) => 420 - t * 900, 1.4);

  let phase = 0;
  const startF = 165 - variant * 18;
  for (let i = 0; i < buf.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = 44 + (startF - 44) * Math.exp(-t * 20);
    phase += (2 * Math.PI * f) / SAMPLE_RATE;
    const sub = Math.sin(phase) * Math.exp(-t * 11.5);
    const over = Math.sin(phase * 1.5) * Math.exp(-t * 22) * 0.35;
    buf[i] = Math.tanh((sub + over + thumpNoise[i] * 1.4) * 1.35);
  }
  return normalize(buf, 0.9);
}

// Cartoon hurt yelp / grunt: pitched pulse wave through moving vowel formant.
function genHurt(variant) {
  const dur = 0.28;
  const raw = makeBuffer(dur);
  let phase = 0;
  const baseF = variant === 0 ? 310 : 250;
  for (let i = 0; i < raw.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = variant === 0
      ? baseF + 130 * Math.sin(t * 24) * Math.exp(-t * 6) - t * 240
      : baseF + 90 * Math.exp(-t * 14) - t * 180;
    phase += (2 * Math.PI * Math.max(95, f)) / SAMPLE_RATE;
    // Rich vocal sawtooth/harmonic mix.
    const voice = (Math.sin(phase) + 0.55 * Math.sin(phase * 2) + 0.3 * Math.sin(phase * 3)) * 0.6;
    const env = Math.min(1, t / 0.015) * Math.exp(-t * 9.5);
    raw[i] = voice * env;
  }
  const f1 = biquadBandpass(raw, (t) => 750 + Math.sin(t * 20) * 180, 4.2);
  const f2 = biquadBandpass(raw, (t) => 1450 - t * 900, 5.0);
  const out = makeBuffer(dur);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.tanh((f1[i] * 1.5 + f2[i] * 1.1 + raw[i] * 0.35) * 1.3);
  }
  return normalize(out, 0.85);
}

// Rubbery stretch squeak: FM rubber friction glide.
function genStretch(variant) {
  const dur = 0.24;
  const buf = makeBuffer(dur);
  let p = 0;
  let modP = 0;
  const f0 = variant === 0 ? 440 : 520;
  for (let i = 0; i < buf.length; i++) {
    const t = i / SAMPLE_RATE;
    const modF = 28 + variant * 9;
    modP += (2 * Math.PI * modF) / SAMPLE_RATE;
    const carrierF = f0 + t * 1350 + Math.sin(modP) * 95;
    p += (2 * Math.PI * carrierF) / SAMPLE_RATE;
    const env = Math.sin(Math.min(1, t / dur) * Math.PI);
    buf[i] = Math.sin(p) * env * 0.7;
  }
  return normalize(buf, 0.75);
}

// Funny jelly squelch: swept resonant wet noise + bubbly pitch bloop.
function genSquash(variant) {
  const dur = 0.22;
  const rng = createRng(317 + variant * 41);
  const noise = makeBuffer(dur);
  for (let i = 0; i < noise.length; i++) {
    const t = i / SAMPLE_RATE;
    noise[i] = rng() * Math.sin(Math.min(1, t / dur) * Math.PI);
  }
  const wet = biquadBandpass(noise, (t) => 1100 * Math.exp(-t * 8) + 280 + Math.sin(t * 75) * 180, 6.0);
  let p = 0;
  const out = makeBuffer(dur);
  for (let i = 0; i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = 360 - t * 650 + Math.sin(t * 55) * 60 + variant * 40;
    p += (2 * Math.PI * Math.max(85, f)) / SAMPLE_RATE;
    out[i] = wet[i] * 2.4 + Math.sin(p) * Math.exp(-t * 14) * 0.45;
  }
  return normalize(out, 0.82);
}

// Quick whoosh for throws.
function genThrow(variant) {
  const dur = 0.22;
  const rng = createRng(409 + variant * 29);
  const noise = makeBuffer(dur);
  for (let i = 0; i < noise.length; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.sin(Math.min(1, t / dur) * Math.PI);
    noise[i] = rng() * env;
  }
  const whoosh = biquadBandpass(
    noise,
    (t) => (variant === 0 ? 350 + t * 4800 : 1200 - t * 3200 + Math.sin(t * 18) * 350),
    1.7
  );
  return normalize(whoosh, 0.78);
}

// Short angry growl / frustrated grunt.
function genAngry(variant) {
  const dur = 0.34;
  const raw = makeBuffer(dur);
  let p = 0;
  let growlP = 0;
  const baseF = variant === 0 ? 128 : 148;
  for (let i = 0; i < raw.length; i++) {
    const t = i / SAMPLE_RATE;
    growlP += (2 * Math.PI * 34) / SAMPLE_RATE;
    const f = baseF - t * 45 + Math.sin(growlP) * 14;
    p += (2 * Math.PI * f) / SAMPLE_RATE;
    const saw = ((p / Math.PI) % 2) - 1;
    const flutter = 0.65 + 0.35 * Math.sin(growlP * 1.4);
    const env = Math.min(1, t / 0.025) * Math.exp(-t * 4.8);
    raw[i] = saw * flutter * env;
  }
  const form = biquadBandpass(raw, (t) => 520 + Math.sin(t * 18) * 110, 3.2);
  return normalize(form, 0.85);
}

// Sarcastic cartoon "ha-ha-ha!" staccato laugh bursts.
function genLaugh(variant) {
  const dur = 0.44;
  const raw = makeBuffer(dur);
  let p = 0;
  const syllables = variant === 0 ? [0.0, 0.13, 0.26] : [0.0, 0.11, 0.22, 0.33];
  const baseF = variant === 0 ? 340 : 390;

  for (let i = 0; i < raw.length; i++) {
    const t = i / SAMPLE_RATE;
    let env = 0;
    for (let k = 0; k < syllables.length; k++) {
      const dt = t - syllables[k];
      if (dt >= 0 && dt < 0.1) {
        env = Math.max(env, Math.sin((dt / 0.1) * Math.PI));
      }
    }
    const f = baseF - t * 140 + Math.sin(t * 36) * 18;
    p += (2 * Math.PI * f) / SAMPLE_RATE;
    const voice = Math.sin(p) + 0.6 * Math.sin(p * 2) + 0.35 * Math.sin(p * 3);
    raw[i] = voice * env * 0.5;
  }
  const form = biquadBandpass(raw, () => 950, 3.8);
  const out = makeBuffer(dur);
  for (let i = 0; i < out.length; i++) {
    out[i] = form[i] * 1.8 + raw[i] * 0.3;
  }
  return normalize(out, 0.82);
}

// Quick cartoon dodge zip.
function genDodge(variant) {
  const dur = 0.16;
  const buf = makeBuffer(dur);
  let p = 0;
  for (let i = 0; i < buf.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = variant === 0 ? 320 + t * 4400 : 880 - t * 3000 + Math.pow(t * 8, 2) * 120;
    p += (2 * Math.PI * Math.max(180, f)) / SAMPLE_RATE;
    const env = Math.sin(Math.min(1, t / dur) * Math.PI);
    buf[i] = (Math.sin(p) + 0.25 * Math.sin(p * 2)) * env;
  }
  return normalize(buf, 0.78);
}

// Funny dizzy vibrato wobble.
function genDizzy(variant) {
  const dur = 0.42;
  const buf = makeBuffer(dur);
  let p = 0;
  const centerF = variant === 0 ? 410 : 470;
  for (let i = 0; i < buf.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = centerF + Math.sin(t * 42) * 125 - t * 180;
    p += (2 * Math.PI * f) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.03) * Math.exp(-t * 3.8);
    buf[i] = Math.sin(p) * env;
  }
  return normalize(buf, 0.75);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

writeWav('punch_1.wav', genPunch(0));
writeWav('punch_2.wav', genPunch(1));
writeWav('punch_3.wav', genPunch(2));
writeWav('impact_1.wav', genImpact(0));
writeWav('impact_2.wav', genImpact(1));
writeWav('hurt_1.wav', genHurt(0));
writeWav('hurt_2.wav', genHurt(1));
writeWav('stretch_1.wav', genStretch(0));
writeWav('stretch_2.wav', genStretch(1));
writeWav('squash_1.wav', genSquash(0));
writeWav('squash_2.wav', genSquash(1));
writeWav('throw_1.wav', genThrow(0));
writeWav('throw_2.wav', genThrow(1));
writeWav('angry_1.wav', genAngry(0));
writeWav('angry_2.wav', genAngry(1));
writeWav('laugh_1.wav', genLaugh(0));
writeWav('laugh_2.wav', genLaugh(1));
writeWav('dodge_1.wav', genDodge(0));
writeWav('dodge_2.wav', genDodge(1));
writeWav('dizzy_1.wav', genDizzy(0));
writeWav('dizzy_2.wav', genDizzy(1));

console.log('Generated 21 cartoon WAV assets in media/audio.');
