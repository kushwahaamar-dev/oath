/**
 * Security fibres: a few short threads scattered over the paper. Faint on the
 * desk, bright under UV. Fixed positions, so the server and browser agree.
 */
const THREADS = Array.from({ length: 70 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const x = r(1) * 100;
  const y = r(2) * 100;
  const angle = r(3) * Math.PI * 2;
  const length = 1.2 + r(4) * 2.2;
  const bend = (r(5) - 0.5) * 1.6;
  const dx = Math.cos(angle) * length;
  const dy = Math.sin(angle) * length;
  return {
    d: `M${x.toFixed(2)} ${y.toFixed(2)}q${(dx / 2 - dy * bend).toFixed(2)} ${(dy / 2 + dx * bend).toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)}`,
    ink: i % 5 === 0 ? "c" : i % 2 === 0 ? "a" : "b",
  };
});

export function Fibres() {
  return (
    <svg
      aria-hidden="true"
      className="fibres"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      {THREADS.map((t) => (
        <path key={t.d} d={t.d} className={`fibre-${t.ink}`} />
      ))}
    </svg>
  );
}
