'use strict';
// Voice enhancer for the microphone track (Web Audio, 100% local).
//
//   mic -> high-pass (rumble) -> noise gate -> EQ (mud cut, presence, air) -> compressor -> boost -> limiter
//
// Chromium's WebRTC noise suppression / echo cancellation / auto gain run first, on the raw
// getUserMedia track (see VoiceFX.constraints). The chain then evens out the level, makes speech
// clearer and lets the user raise the volume without clipping.
(function () {
  const PRESETS = {
    off: null,
    natural: { hpf: 80, gateDb: -52, rangeDb: -14, mud: -2, presence: 3, air: 2, thr: -22, ratio: 3, makeup: 4 },
    studio: { hpf: 100, gateDb: -46, rangeDb: -30, mud: -3.5, presence: 5, air: 3, thr: -28, ratio: 5, makeup: 7 }
  };
  const LABELS = { off: 'Off (raw microphone)', natural: 'Natural (recommended)', studio: 'Studio (strong cleanup)' };
  const dbToGain = (db) => Math.pow(10, db / 20);

  function constraints(o) {
    const enhance = o.voicePreset && o.voicePreset !== 'off';
    return {
      deviceId: o.micDeviceId && o.micDeviceId !== 'default' ? { exact: o.micDeviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: enhance ? !!o.autoLevel : false,
      channelCount: 1
    };
  }

  // Connects `input` (any AudioNode carrying the voice) into a new chain and returns
  // { first, output, setBoost(db) }: `first` is the node `input` feeds, so the chain can be detached later.
  async function build(ctx, input, o) {
    const p = PRESETS[o.voicePreset] || null;
    const boost = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.08;
    const extra = Number(o.micBoost) || 0;
    if (!p) { // raw mic, boost only (+ limiter so the boost cannot clip)
      boost.gain.value = dbToGain(extra);
      input.connect(boost); boost.connect(limiter);
      return { first: boost, output: limiter, setBoost: (db) => { boost.gain.value = dbToGain(Number(db) || 0); } };
    }
    const hpf = ctx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = p.hpf; hpf.Q.value = 0.707;
    let gate = null;
    try {
      await ctx.audioWorklet.addModule('voice-gate-worklet.js');
      gate = new AudioWorkletNode(ctx, 'voice-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      gate.parameters.get('thresholdDb').value = p.gateDb; gate.parameters.get('rangeDb').value = p.rangeDb;
    } catch (e) { console.warn('noise gate unavailable', e); }
    const mud = ctx.createBiquadFilter(); mud.type = 'peaking'; mud.frequency.value = 300; mud.Q.value = 1; mud.gain.value = p.mud;
    const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 3500; presence.Q.value = 0.9; presence.gain.value = p.presence;
    const air = ctx.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 10000; air.gain.value = p.air;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = p.thr; comp.knee.value = 8; comp.ratio.value = p.ratio; comp.attack.value = 0.005; comp.release.value = 0.2;
    boost.gain.value = dbToGain(p.makeup + extra);

    const chain = [input, hpf, gate, mud, presence, air, comp, boost, limiter].filter(Boolean);
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    return { first: hpf, output: limiter, setBoost: (db) => { boost.gain.value = dbToGain(p.makeup + (Number(db) || 0)); } };
  }

  window.VoiceFX = { PRESETS, LABELS, constraints, build };
})();
