export const NO_SPEECH = "No speech detected";

/** Conservative acoustic VAD: suppress clear non-speech, favour keeping quiet speech.
 * This is not a learned speech classifier; some speech-like background sounds can pass.
 */
export class VoiceActivity {
  private speechMs = 0;
  private uncertain = false;

  get shouldTranscribe() { return this.uncertain || this.speechMs >= 90; }

  allowUncertain() { this.uncertain = true; }

  observe(samples: Float32Array, spectrum: Float32Array, sampleRate: number, elapsedMs: number) {
    if (this.shouldTranscribe) return;
    // Timer throttling must never turn an unobserved phrase into "no speech".
    if (elapsedMs > 150 || !Number.isFinite(elapsedMs) || elapsedMs < 0 || !samples.length || !spectrum.length || !(sampleRate > 0)) {
      this.allowUncertain(); return;
    }
    let sum = 0, squares = 0;
    for (const value of samples) { sum += value; squares += value * value; }
    const rms = Math.sqrt(Math.max(0, squares / samples.length - (sum / samples.length) ** 2));
    if (!Number.isFinite(rms)) { this.allowUncertain(); return; }
    // About -86 dBFS: deliberately below normal quiet speech. Remove DC first.
    if (rms < .00005) return;

    let total = 0, speechBand = 0, logPower = 0, strongest = 0, strongestBin = 1;
    const binHz = sampleRate / (spectrum.length * 2);
    for (let i = 1; i < spectrum.length; i++) {
      const power = 10 ** (spectrum[i] / 10);
      if (!Number.isFinite(power)) { this.allowUncertain(); return; }
      total += power;
      logPower += Math.log(Math.max(power, 1e-20));
      if (i * binHz >= 80 && i * binHz <= 6000) speechBand += power;
      if (power > strongest) { strongest = power; strongestBin = i; }
    }
    if (!total) return;
    let tonePower = 0;
    for (let i = Math.max(1, strongestBin - 2); i <= Math.min(spectrum.length - 1, strongestBin + 2); i++) {
      tonePower += 10 ** (spectrum[i] / 10);
    }
    const flatness = Math.exp(logPower / (spectrum.length - 1)) / (total / (spectrum.length - 1));
    // Reject low rumble, broadband hiss and isolated tones; require more than a click.
    if (speechBand / total >= .4 && flatness < .5 && tonePower / total < .94) {
      this.speechMs += Math.min(elapsedMs, 50);
    }
    // Evidence accumulates across pauses and never expires within this recording.
  }
}
