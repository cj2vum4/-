/**
 * 幾個短音效，用瀏覽器直接合成，不用載音檔。
 * 瀏覽器規定使用者點過畫面才能發聲；還沒點過就安靜跳過，不影響遊戲。
 */
let ctx: AudioContext | null = null;

function tone(type: OscillatorType, freqs: number[], start: number, length: number, gain: number) {
  if (!ctx) return;
  const t = ctx.currentTime + start;
  const vol = ctx.createGain();
  vol.gain.setValueAtTime(0, t);
  vol.gain.linearRampToValueAtTime(gain, t + 0.04);
  vol.gain.setValueAtTime(gain, t + length - 0.08);
  vol.gain.linearRampToValueAtTime(0, t + length);
  vol.connect(ctx.destination);
  for (const f of freqs) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    osc.connect(vol);
    osc.start(t);
    osc.stop(t + length);
  }
}

export type SoundName = "horn" | "ring" | "knock" | "train" | "coin";

export function play(name: SoundName) {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    if (name === "horn") tone("sawtooth", [110, 138.6], 0, 1.6, 0.06);
    if (name === "ring") for (let i = 0; i < 12; i++) tone("sine", [i % 2 ? 880 : 1046], i * 0.07, 0.08, 0.12);
    if (name === "knock") [0, 0.22, 0.44].forEach((s) => tone("triangle", [95, 140], s, 0.12, 0.4));
    if (name === "coin") [0, 0.09].forEach((s, i) => tone("sine", [i ? 1568 : 1175], s, 0.18, 0.1));
    if (name === "train") for (let i = 0; i < 14; i++) tone("square", [70], i * 0.19 + (i % 2 ? 0.05 : 0), 0.1, Math.max(0.01, 0.1 - i * 0.007));
  } catch {
    /* 這台裝置不支援就算了 */
  }
}
