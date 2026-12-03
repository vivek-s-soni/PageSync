import React, { useEffect, useRef } from 'react';

const LEAF_COLORS = [
  'rgba(170, 81, 21, 0.42)',   // Pumpkin Spice #AA5115
  'rgba(234, 162, 113, 0.48)', // Soft Halloween #EAA271
  'rgba(63, 38, 20, 0.28)',    // Caramel Macchiato #3F2614
  'rgba(196, 80, 31, 0.36)',   // Brand terracotta
];

/**
 * Draws a delicate maple-leaf silhouette centered at (0, 0).
 */
function drawMapleLeaf(ctx, size) {
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.18, -size * 0.42);
  ctx.lineTo(size * 0.72, -size * 0.58);
  ctx.lineTo(size * 0.48, -size * 0.12);
  ctx.lineTo(size * 0.92, size * 0.08);
  ctx.lineTo(size * 0.36, size * 0.3);
  ctx.lineTo(size * 0.45, size * 0.68);
  ctx.lineTo(0, size * 0.42);
  ctx.lineTo(-size * 0.45, size * 0.68);
  ctx.lineTo(-size * 0.36, size * 0.3);
  ctx.lineTo(-size * 0.92, size * 0.08);
  ctx.lineTo(-size * 0.48, -size * 0.12);
  ctx.lineTo(-size * 0.72, -size * 0.58);
  ctx.lineTo(-size * 0.18, -size * 0.42);
  ctx.closePath();
  ctx.fill();
}

/**
 * Renders the watercolor Autumn Forest background and subtle drifting
 * maple leaves & shimmering warm light particles behind the Dashboard UI.
 */
export default function AutumnForestBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const leaves = Array.from({ length: 18 }, (_, i) => ({
      x: ((i * 137.5) % 100) / 100,
      y: ((i * 53.7) % 100) / 100,
      size: 5.5 + (i % 4) * 2.2,
      vy: 14 + (i % 5) * 4.5,
      vx: -8 + (i % 3) * 5,
      swayAmp: 12 + (i % 4) * 6,
      swayFreq: 0.7 + (i % 3) * 0.35,
      rot: (i * 0.9) % (Math.PI * 2),
      rotSpeed: ((i % 2 === 0 ? 1 : -1) * (0.25 + (i % 4) * 0.1)),
      color: LEAF_COLORS[i % LEAF_COLORS.length],
    }));

    const motes = Array.from({ length: 26 }, (_, i) => ({
      x: ((i * 97.3) % 100) / 100,
      y: ((i * 61.9) % 100) / 100,
      r: 1.4 + (i % 3) * 1.1,
      phase: i * 0.8,
      speed: 0.8 + (i % 4) * 0.3,
      driftY: 6 + (i % 3) * 3,
    }));

    let lastTime = performance.now();

    const renderFrame = (now) => {
      const dt = Math.min(0.05, (now - lastTime) * 0.001);
      lastTime = now;
      const t = now * 0.001;

      ctx.clearRect(0, 0, width, height);

      // Shimmering warm sunlight motes
      for (const m of motes) {
        if (!prefersReducedMotion) {
          m.y -= (m.driftY * dt) / Math.max(height, 1);
          if (m.y < -0.05) m.y = 1.05;
        }
        const alpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * m.speed + m.phase));
        const px = m.x * width;
        const py = m.y * height;

        ctx.beginPath();
        ctx.arc(px, py, m.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 244, 224, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // Delicate drifting maple-leaf silhouettes
      for (const leaf of leaves) {
        if (!prefersReducedMotion) {
          leaf.y += (leaf.vy * dt) / Math.max(height, 1);
          leaf.x += (leaf.vx * dt) / Math.max(width, 1);
          leaf.rot += leaf.rotSpeed * dt;
          if (leaf.y > 1.08) {
            leaf.y = -0.06;
            leaf.x = ((leaf.x + 0.37) % 1 + 1) % 1;
          }
          if (leaf.x < -0.06) leaf.x = 1.06;
          if (leaf.x > 1.06) leaf.x = -0.06;
        }

        const lx = leaf.x * width + Math.sin(t * leaf.swayFreq + leaf.rot) * leaf.swayAmp;
        const ly = leaf.y * height;

        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(leaf.rot);
        ctx.fillStyle = leaf.color;
        drawMapleLeaf(ctx, leaf.size);
        ctx.restore();
      }

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div className="autumn-backdrop" aria-hidden="true">
      <div className="autumn-backdrop-image" />
      <div className="autumn-backdrop-veil" />
      <canvas ref={canvasRef} className="autumn-backdrop-canvas" />
    </div>
  );
}
