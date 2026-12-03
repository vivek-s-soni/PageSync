import React, { useEffect, useRef } from 'react';

/**
 * Full-screen animated halftone radial wave dot-matrix canvas
 * inspired by halftone.figma.site.
 */
export default function HalftoneBackground() {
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
    const pointer = { x: -9999, y: -9999, active: false };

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

    const onPointerMove = (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerleave', onPointerLeave);

    const startTime = performance.now();

    const drawFrame = (now) => {
      const t = (now - startTime) * 0.001;
      ctx.clearRect(0, 0, width, height);

      const spacing = 40;
      const maxRadius = 18.5;
      const minRadius = 2.8;
      const cx = width * 0.5;
      const cy = height * 0.52;
      const maxDist = Math.hypot(cx, cy) || 1;

      const cols = Math.ceil(width / spacing) + 2;
      const rows = Math.ceil(height / spacing) + 2;
      const offsetX = (width - (cols - 1) * spacing) * 0.5;
      const offsetY = (height - (rows - 1) * spacing) * 0.5;

      ctx.fillStyle = 'rgba(40, 8, 0, 0.19)';

      for (let r = 0; r < rows; r++) {
        const y = offsetY + r * spacing;
        for (let c = 0; c < cols; c++) {
          const x = offsetX + c * spacing;
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.hypot(dx, dy);
          const normDist = dist / maxDist;

          // Concentric radial wave + subtle center-weighted halftone falloff
          const wave = Math.sin(dist * 0.016 - t * 2.1);
          const harmonic = Math.cos(dist * 0.009 + t * 0.85);
          const envelope = Math.exp(-normDist * normDist * 2.0);

          let intensity =
            0.16 +
            envelope * 0.56 +
            (wave * 0.5 + 0.5) * (0.18 + envelope * 0.32) +
            (harmonic * 0.5 + 0.5) * 0.08;

          if (pointer.active) {
            const pDist = Math.hypot(x - pointer.x, y - pointer.y);
            if (pDist < 240) {
              intensity += (1 - pDist / 240) * 0.32;
            }
          }

          intensity = Math.max(0, Math.min(1, intensity));
          const radius = minRadius + intensity * (maxRadius - minRadius);

          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="halftone-canvas" aria-hidden="true" />;
}
