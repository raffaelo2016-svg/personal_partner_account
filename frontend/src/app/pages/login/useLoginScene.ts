import { useEffect, useRef, useState } from 'react';

const motionQuery = '(prefers-reduced-motion: reduce)';
const pulse = (angle: number) => (1 + Math.cos(angle)) / 2;

// Координаты заданы в системе фонового изображения 1672 × 941.
function iceRenderer(ctx: CanvasRenderingContext2D) {
  const curves = [
    'M1007 315 C1066 165 1184 97 1295 107 C1443 121 1540 256 1525 421 C1510 569 1386 690 1230 674 Q1051 655 1006 455',
    'M1055 417 C1036 248 1231 137 1368 242 C1504 364 1405 590 1225 588 C1136 582 1060 516 1055 417',
    'M1006 672 L1007 93 L918 106 L918 667',
    'M1138 398 L1222 481 L1375 319',
    'M1124 406 L1218 495 L1387 329',
    'M1170 358 L1226 410 L1342 283',
  ].map((d) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    const length = path.getTotalLength();
    return Array.from({ length: 241 }, (_, n) => path.getPointAtLength(length * n / 240));
  });

  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 96;
  const pen = sprite.getContext('2d')!;
  const glow = pen.createRadialGradient(48, 48, 0, 48, 48, 48);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.18, '#c6f8ff9e');
  glow.addColorStop(0.45, '#3abbff40');
  glow.addColorStop(1, '#2183ff00');
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 96, 96);

  function shine(x: number, y: number, alpha: number, rx: number, ry = rx) {
    if (alpha < 0.015) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, x - rx, y - ry, rx * 2, ry * 2);
  }

  return (t: number) => {
    ctx.clearRect(0, 0, 1672, 941);
    ctx.globalCompositeOperation = 'lighter';
    const phase = (t + 1.2) % 6.5;
    curves.forEach((points, i) => {
      const u = i < 3 ? (t / (8 + i) + 0.23 + i * 0.38) % 1 : (phase - (i - 3) * 0.1) / 2.9;
      if (u <= 0 || u >= 1) return;
      const intensity = Math.min(1, u * 9, (1 - u) * 8);
      const head = Math.round(u * 240);
      for (let j = 0; j < 36 && j <= head; j++) {
        const { x, y } = points[head - j];
        shine(x, y, intensity * (1 - j / 36) * 0.62, i < 3 ? 10 : 7);
      }
      shine(points[head].x, points[head].y, intensity, i < 3 ? 48 : 76);
    });
    const flare = pulse(t * 0.95);
    shine(1437, 179, flare * 0.74, 95);
    shine(1437, 179, flare, 182, 3);
    shine(1006, 95, pulse(t * 1.4 + 1) ** 5, 42);
    shine(1373, 318, Math.max(0, 1 - Math.abs(phase - 2.92) * 2), 66);
    shine(1220, 485, 0.25 + 0.52 * pulse(phase * Math.PI / 3.25 - 1.3), 80);
    for (let i = 0; i < 90; i++) {
      const x = 1102 + (i * 67) % 295 + 6 * Math.sin(t + i);
      const y = 743 + (i * 43) % 146 + Math.sin(0.7 * t + i);
      shine(x, y, pulse(t * (1 + i % 5 * 0.48) + i * 7) ** 5, 19 + i % 34, 3);
    }
  };
}

function createAmbience(ctx: AudioContext) {
  const bus = ctx.createGain();
  bus.gain.value = 0;
  bus.connect(ctx.destination);
  function wave(param: AudioParam, depth: number, rate: number) {
    const lfo = ctx.createOscillator(), level = ctx.createGain();
    lfo.frequency.value = rate;
    level.gain.value = depth;
    lfo.connect(level).connect(param);
    lfo.start();
  }
  [110, 164.81, 220, 246.94, 329.63, 440.4, 554.37].forEach((hz, i) => {
    const tone = ctx.createOscillator(), level = ctx.createGain();
    tone.frequency.value = hz;
    level.gain.value = 0.23 / (1 + i * 0.65);
    wave(level.gain, level.gain.value * 0.89, 0.032 + 0.016 * i);
    tone.connect(level).connect(bus);
    tone.start();
  });
  const surf = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter(), level = ctx.createGain();
  surf.buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const noise = surf.buffer.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  surf.loop = true;
  filter.frequency.value = 710;
  level.gain.value = 0.38;
  wave(level.gain, 0.19, 0.104);
  wave(filter.frequency, 270, 0.085);
  surf.connect(filter).connect(level).connect(bus);
  surf.start();
  bus.gain.setTargetAtTime(0.14, ctx.currentTime, 0.38);
}

export function useLoginScene(covered: boolean) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(motionQuery)?.matches);
  const [soundOn, setSoundOn] = useState(false);
  const [hidden, setHidden] = useState(() => globalThis.document?.hidden ?? false);
  const inactive = covered || hidden;

  useEffect(() => {
    const media = window.matchMedia?.(motionQuery);
    const onMotion = () => setPaused(!!media?.matches);
    const onVisibility = () => setHidden(document.hidden);
    media?.addEventListener?.('change', onMotion);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      media?.removeEventListener?.('change', onMotion);
      document.removeEventListener('visibilitychange', onVisibility);
      void audio.current?.close().catch(() => {});
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || inactive || paused || !window.CanvasRenderingContext2D || !window.requestAnimationFrame) return;
    let frame = 0, last = performance.now();
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx || !window.SVGPathElement?.prototype.getTotalLength) return;
      const draw = iceRenderer(ctx);
      // CSS масштабирует оба слоя вместе. Ограничиваем буфер разрешением оригинала.
      const scale = Math.min(1, (canvas.clientWidth || 1672) * (window.devicePixelRatio || 1) / 1672);
      canvas.width = Math.round(1672 * scale);
      canvas.height = Math.round(941 * scale);
      ctx.setTransform(canvas.width / 1672, 0, 0, canvas.height / 941, 0, 0);
      const tick = (now: number) => {
        if (now - last >= 32) {
          elapsed.current += Math.min(now - last, 100) / 1000;
          last = now;
          draw(elapsed.current);
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    } catch { /* Без поддержки графики остаётся статичный фон. */ }
  }, [inactive, paused]);

  useEffect(() => {
    const ctx = audio.current;
    if (!ctx) return;
    void (inactive || !soundOn ? ctx.suspend() : ctx.resume()).catch(() => {
      if (audio.current === ctx) setSoundOn(false);
    });
  }, [inactive, soundOn]);

  function toggleSound() {
    if (inactive || !window.AudioContext) return;
    try {
      if (!audio.current) {
        audio.current = new AudioContext();
        createAmbience(audio.current);
      }
      setSoundOn(on => !on);
    } catch {
      void audio.current?.close().catch(() => {});
      audio.current = null;
      setSoundOn(false);
    }
  }
  return { canvasRef, paused, toggleMotion: () => setPaused(p => !p), soundOn, toggleSound };
}
