// Barcodes lesen: aus der Kamera oder aus einem Foto (zxing-wasm, liegt der App bei).
import { normCode } from './calc.js';
const OPT = { formats: ['EAN13', 'EAN8', 'UPCA'], tryHarder: true, tryRotate: true, tryInvert: false, maxNumberOfSymbols: 1 };
const ANGLES = [0, 12, -12, 0, 24, -24, 36, -36];
let lib;
function load() {
  return lib ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'zxing.js';
    s.onload = () => { ZXingWASM.prepareZXingModule({ overrides: { locateFile: p => p.endsWith('.wasm') ? new URL('zxing_reader.wasm', document.baseURI).href : p } }); ok(ZXingWASM); };
    s.onerror = () => { lib = null; no(new Error('Scanner nicht geladen')); };
    document.head.append(s);
  });
}
const pick = rs => { for (const r of rs) { const c = r.isValid !== false && normCode(r.text); if (c) return c; } return null; };
export async function readImage(blob) {
  const z = await load(), im = await createImageBitmap(blob), cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  try {
    for (const size of [1600, 900, 2600]) {
      const k = Math.min(1, size / Math.max(im.width, im.height));
      cv.width = im.width * k; cv.height = im.height * k;
      for (const a of ANGLES) {
        cx.setTransform(1, 0, 0, 1, cv.width / 2, cv.height / 2); cx.rotate(a * Math.PI / 180);
        cx.drawImage(im, -cv.width / 2, -cv.height / 2, cv.width, cv.height);
        const c = pick(await z.readBarcodes(cx.getImageData(0, 0, cv.width, cv.height), OPT));
        if (c) return c;
      }
    }
    return null;
  } finally { im.close(); }
}

// Startet die Kamera. Meldet einen Code erst, wenn er zweimal hintereinander gleich gelesen wurde.
export async function startCamera(video, onCode, onError) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('keine Kamera'), { name: 'NotFoundError' });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  const track = stream.getVideoTracks()[0];
  let on = true, last = null, timer, n = 0;
  const stop = () => { on = false; clearTimeout(timer); stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  try {
    video.srcObject = stream;
    await video.play();
    const z = await load(), cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (!on) return;
      try {
        const vw = video.videoWidth, vh = video.videoHeight;
        if (vw && !video.paused) {
          // nur die Bildmitte auswerten, höchstens 1280 Punkte breit
          const w = vw * .9, h = vh * .6, k = Math.min(1, 1280 / w);
          cv.width = w * k; cv.height = h * k;
          // schräg gehaltene Codes liest die Erkennung schlecht, deshalb wechselt der Winkel von Bild zu Bild
          cx.translate(cv.width / 2, cv.height / 2); cx.rotate(ANGLES[n++ % ANGLES.length] * Math.PI / 180);
          cx.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, -cv.width / 2, -cv.height / 2, cv.width, cv.height);
          const code = pick(await z.readBarcodes(cx.getImageData(0, 0, cv.width, cv.height), OPT));
          if (!on) return;
          if (code && code === last) { stop(); navigator.vibrate?.(60); onCode(code); return; }
          if (code) last = code;
        }
      } catch (e) { if (on) { stop(); onError(e); } return; }
      timer = setTimeout(tick, 60);
    };
    tick();
  } catch (e) { stop(); throw e; }
  const caps = track.getCapabilities?.() ?? {};
  return { stop, torch: caps.torch ? on => track.applyConstraints({ advanced: [{ torch: on }] }) : null };
}
