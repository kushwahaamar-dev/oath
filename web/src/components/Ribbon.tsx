import { layerUrl } from "@/lib/print";

import styles from "./Ribbon.module.css";

/** The woven border of a note, drawn from the address like the rosette. */
export function Ribbon({ address }: { address: string }) {
  return (["top", "bottom", "left", "right"] as const).map((side) => (
    <div
      key={side}
      aria-hidden="true"
      className={`${styles.ribbon} ${styles[side]}`}
      style={{
        ["--tile" as string]: layerUrl(
          address,
          side === "top" || side === "bottom" ? "edge" : "edge-upright",
        ),
      }}
    />
  ));
}
