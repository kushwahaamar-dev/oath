import { drawRosette, EXTENT } from "@/lib/rosette";
import { shortAddress } from "@/lib/format";

const MICROPRINT = "Pays only what the owner allowed. ";

/**
 * The oath's face. Every curve comes from its address. Strokes are drawn as a
 * mask and the inks are gradients behind it, so one colour runs across the
 * whole rosette the way iris printing does.
 */
export function Rosette({
  address,
  detail = "full",
  className,
  title = true,
}: {
  address: string;
  detail?: "full" | "icon";
  className?: string;
  title?: boolean;
}) {
  const r = drawRosette(address, detail);
  const id = `r${address.slice(0, 6)}${detail}`;
  const a = (r.inkAngle * Math.PI) / 180;
  const reach = 900;
  const line = {
    x1: -Math.cos(a) * reach,
    y1: -Math.sin(a) * reach,
    x2: Math.cos(a) * reach,
    y2: Math.sin(a) * reach,
  };
  const box = { x: -EXTENT, y: -EXTENT, width: 2 * EXTENT, height: 2 * EXTENT };
  const icon = detail === "icon";

  return (
    <svg
      className={className}
      viewBox={`${-EXTENT} ${-EXTENT} ${2 * EXTENT} ${2 * EXTENT}`}
      role={title ? "img" : undefined}
      aria-label={title ? `Rosette engraved from the address ${shortAddress(address)}` : undefined}
      aria-hidden={title ? undefined : true}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        {[0, 1].map((ink) => (
          <linearGradient
            key={ink}
            id={`${id}g${ink}`}
            gradientUnits="userSpaceOnUse"
            {...line}
          >
            <stop offset="0" style={{ stopColor: ink ? "var(--ink-b)" : "var(--ink-a)" }} />
            <stop offset="1" style={{ stopColor: ink ? "var(--ink-a)" : "var(--ink-b)" }} />
          </linearGradient>
        ))}
        {r.families.map((f, i) => (
          <path key={i} id={`${id}f${i}`} d={f.d} />
        ))}
        {[0, 1].map((ink) => (
          <mask key={ink} id={`${id}m${ink}`} maskUnits="userSpaceOnUse" {...box}>
            <g fill="none" stroke="#fff" strokeLinejoin="round">
              {r.families.map((f, i) =>
                f.ink === ink
                  ? f.copies.map((c, j) => (
                      <use
                        key={`${i}-${j}`}
                        href={`#${id}f${i}`}
                        transform={`rotate(${c.angle}) scale(${c.scale})`}
                        strokeWidth={c.width / c.scale}
                      />
                    ))
                  : null,
              )}
              {ink === 0
                ? r.rings.map((ring, i) => (
                    <path key={i} d={ring.d} strokeWidth={ring.width} />
                  ))
                : null}
            </g>
          </mask>
        ))}
        {icon ? null : (
          <path
            id={`${id}ring`}
            d={`M${-r.ringRadius} 0a${r.ringRadius} ${r.ringRadius} 0 1 1 ${2 * r.ringRadius} 0a${r.ringRadius} ${r.ringRadius} 0 1 1 ${-2 * r.ringRadius} 0`}
          />
        )}
      </defs>
      {[0, 1].map((ink) => (
        <rect key={ink} {...box} fill={`url(#${id}g${ink})`} mask={`url(#${id}m${ink})`} />
      ))}
      {icon ? null : (
        <text fontSize="13" letterSpacing="1.2" fill={`url(#${id}g0)`}>
          <textPath href={`#${id}ring`} textLength="6300" lengthAdjust="spacing">
            {MICROPRINT.repeat(24)}
          </textPath>
        </text>
      )}
    </svg>
  );
}
