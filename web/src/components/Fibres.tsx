const TILE_W = 1600;
const TILE_H = 1000;

/**
 * Security fibres: long thin threads lying on the paper. One tile repeats down
 * the page, and the CSS shows it only in the margins, never behind text.
 */
const THREADS = Array.from({ length: 16 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const x = r(1) * TILE_W;
  const y = r(2) * TILE_H;
  const angle = (r(3) - 0.5) * 1.4 + Math.PI / 2;
  const length = 70 + r(4) * 110;
  const bend = (r(5) - 0.5) * 0.25;
  const dx = Math.cos(angle) * length;
  const dy = Math.sin(angle) * length;
  return {
    d: `M${x.toFixed(0)} ${y.toFixed(0)}q${(dx / 2 - dy * bend).toFixed(1)} ${(dy / 2 + dx * bend).toFixed(1)} ${dx.toFixed(1)} ${dy.toFixed(1)}`,
    ink: i % 5 === 0 ? "c" : i % 2 === 0 ? "a" : "b",
  };
});

export function Fibres() {
  return (
    <svg aria-hidden="true" className="fibres">
      <defs>
        <pattern
          id="fibre-tile"
          width={TILE_W}
          height={TILE_H}
          patternUnits="userSpaceOnUse"
        >
          {THREADS.map((t) => (
            <path key={t.d} d={t.d} className={`fibre-${t.ink}`} />
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#fibre-tile)" />
    </svg>
  );
}
