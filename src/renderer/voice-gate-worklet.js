'use strict';
// Noise gate / downward expander (AudioWorklet). Quiet passages between words - fan hum, keyboard,
// room hiss that the WebRTC noise suppressor leaves behind - are turned down by `rangeDb`, while
// speech passes untouched. Runs entirely on the local audio thread.
class VoiceGate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'thresholdDb', defaultValue: -50, minValue: -90, maxValue: 0, automationRate: 'k-rate' },
      { name: 'rangeDb', defaultValue: -18, minValue: -80, maxValue: 0, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    const sr = sampleRate;
    this.env = 0; this.gain = 1; this.hold = 0;
    this.envAtk = Math.exp(-1 / (0.004 * sr)); this.envRel = Math.exp(-1 / (0.080 * sr));
    this.openCoef = Math.exp(-1 / (0.003 * sr)); this.closeCoef = Math.exp(-1 / (0.150 * sr));
    this.holdSamples = Math.round(0.200 * sr); // keep open briefly so word endings are not clipped
  }
  process(inputs, outputs, params) {
    const input = inputs[0], output = outputs[0];
    if (!input || !input.length) return true;
    const thr = Math.pow(10, params.thresholdDb[0] / 20), floor = Math.pow(10, params.rangeDb[0] / 20);
    const n = input[0].length;
    for (let i = 0; i < n; i++) {
      let peak = 0; for (let c = 0; c < input.length; c++) peak = Math.max(peak, Math.abs(input[c][i]));
      this.env = peak > this.env ? this.envAtk * this.env + (1 - this.envAtk) * peak : this.envRel * this.env + (1 - this.envRel) * peak;
      let target;
      if (this.env >= thr) { target = 1; this.hold = this.holdSamples; } else if (this.hold > 0) { target = 1; this.hold--; } else target = floor;
      const k = target > this.gain ? this.openCoef : this.closeCoef;
      this.gain = k * this.gain + (1 - k) * target;
      for (let c = 0; c < output.length; c++) output[c][i] = (input[c] || input[0])[i] * this.gain;
    }
    return true;
  }
}
registerProcessor('voice-gate', VoiceGate);
