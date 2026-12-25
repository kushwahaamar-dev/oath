import { shortAddress } from "@/lib/format";
import { rosetteMarkup, VIEW_BOX } from "@/lib/rosette-svg";

/** The oath's face, drawn from its address. See `rosetteMarkup`. */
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
  return (
    <svg
      className={className}
      viewBox={VIEW_BOX}
      role={title ? "img" : undefined}
      aria-label={
        title
          ? `Rosette engraved from the address ${shortAddress(address)}`
          : undefined
      }
      aria-hidden={title ? undefined : true}
      dangerouslySetInnerHTML={{ __html: rosetteMarkup(address, detail) }}
    />
  );
}
