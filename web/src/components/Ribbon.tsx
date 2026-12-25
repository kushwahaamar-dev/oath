import { ribbonTile } from "@/lib/rosette";

import styles from "./Ribbon.module.css";

const uri = (svg: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

/** The woven border of a note, drawn from the address like the rosette. */
export function Ribbon({
  address,
  side,
}: {
  address: string;
  side: "top" | "bottom" | "left" | "right";
}) {
  const vertical = side === "left" || side === "right";
  return (
    <div
      aria-hidden="true"
      className={`${styles.ribbon} ${styles[side]}`}
      style={{ ["--tile" as string]: uri(ribbonTile(address, vertical)) }}
    />
  );
}
