import { connectGanCube } from "gan-web-bluetooth";

const btn = document.getElementById("connect");
const logEl = document.getElementById("log");

function log(msg) {
  logEl.textContent += msg + "\n";
}

// ===================== MIDI HELPERS =====================

function noteOn(out, note, vel = 100, ch = 0) {
  out.send([0x90 + ch, note, vel]);
}

function noteOff(out, note, ch = 0) {
  out.send([0x80 + ch, note, 0]);
}

function sendCC(out, cc, value, ch = 0) {
  out.send([0xB0 + ch, cc, value]);
}

// ===================== INSTRUMENT MAPPING =====================
// Harmonica-style layout in C major

function baseNote(move) {
  const isPrime = move.includes("'");
  const face = move[0];

  const scaleMap = {
    U: { cw: 60, ccw: 62 }, // C, D
    R: { cw: 64, ccw: 65 }, // E, F
    F: { cw: 67, ccw: 69 }, // G, A
    D: { cw: 71, ccw: 72 }, // B, C (oct)
    L: { cw: 74, ccw: 76 }, // D, E (oct)
    B: { cw: 77, ccw: 79 }, // F, G (oct)
  };

  const mapping = scaleMap[face];
  if (!mapping) return 60;

  return isPrime ? mapping.ccw : mapping.cw;
}

// ===================== STATE =====================

let lastMove = null;
let lastMoveTime = 0;
let lastMoveAt = 0;

let moveTimestamps = [];

let lastCC = 0; // for smoothing

// ===================== MAIN =====================

btn.addEventListener("click", async () => {
  const midi = await navigator.requestMIDIAccess();
  const outputs = [...midi.outputs.values()];

  const out =
    outputs.find((o) => (o.name || "").includes("GAN Cube")) ||
    outputs.find((o) => (o.name || "").includes("IAC"));

  if (!out) {
    log("❌ No MIDI output found (IAC).");
    return;
  }

  log(`✅ MIDI out: ${out.name}`);
  log("Opening Bluetooth picker...");

  const conn = await connectGanCube();
  log("✅ Cube connected.");

  conn.events$.subscribe((ev) => {
    const type = ev?.type;

    // ===================== GYRO → CC1 (SMOOTHED) =====================
    if (type === "GYRO") {
      const v = ev.velocity || {};

      const rawSpin =
        Math.abs(v.x || 0) +
        Math.abs(v.y || 0) +
        Math.abs(v.z || 0);

      const target = Math.min(127, rawSpin * 15);

      // Low-pass smoothing
      const smoothing = 0.18; // lower = smoother
      const smoothed = lastCC + (target - lastCC) * smoothing;

      const ccValue = Math.floor(smoothed);

      sendCC(out, 1, ccValue);
      lastCC = smoothed;

      return;
    }

    // ===================== MOVE → NOTE =====================
    const move =
      ev.move ||
      ev.data?.move ||
      ev.payload?.move;

    if (type === "MOVE" && move) {
      const now = performance.now();

      // anti-spam protection
      if (now - lastMoveAt < 40) return;
      lastMoveAt = now;

      // track recent move timestamps (last 1 second)
      moveTimestamps.push(now);
      moveTimestamps = moveTimestamps.filter(
        (t) => now - t < 1000
      );

      const tps = moveTimestamps.length; // turns per second approx

      let note = baseNote(move);

      // DOUBLE TURN detection (octave up)
      const isSameMove = move === lastMove;
      const isFastRepeat = now - lastMoveTime < 180;

      if (isSameMove && isFastRepeat) {
        note += 12;
        log(`DOUBLE ${move} → NOTE ${note}`);
      } else {
        log(`${move} → NOTE ${note}`);
      }

      lastMove = move;
      lastMoveTime = now;

      // ===================== VELOCITY (speed-based) =====================
      const velocity = Math.min(127, 50 + tps * 10);

      // ===================== SUSTAIN (EXAGGERATED) =====================
      // slow = very short
      // fast = much longer

      let duration = 60 + tps * 80; // exaggerated scaling
      duration = Math.max(40, Math.min(700, duration));

      noteOn(out, note, velocity);
      setTimeout(() => noteOff(out, note), duration);
    }
  });
});
