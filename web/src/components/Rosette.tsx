import { shortAddress } from "@/lib/format";
import { layerUrl } from "@/lib/print";
import { drawRosette } from "@/lib/rosette";

import styles from "./Rosette.module.css";

/**
 * The oath's face, drawn from its address, with a second smaller one that
 * overlaps it the way a banknote's does. Two inks run across each other.
 */
export function Rosette({ address }: { address: string }) {
  return (
    <div
      className={styles.rosette}
      role="img"
      aria-label={`Rosette engraved from the address ${shortAddress(address)}`}
      style={{
        // CSS measures the angle from the top, the drawing from the right.
        ["--angle" as string]: `${drawRosette(address, "icon").inkAngle + 90}deg`,
        ["--a" as string]: layerUrl(address, "rosette-a"),
        ["--b" as string]: layerUrl(address, "rosette-b"),
        ["--a-fine" as string]: layerUrl(address, "rosette-a-fine"),
        ["--b-fine" as string]: layerUrl(address, "rosette-b-fine"),
        ["--counter" as string]: layerUrl(address, "counter"),
      }}
    >
      <span className={styles.counter} />
    </div>
  );
}
