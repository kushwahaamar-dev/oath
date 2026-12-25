import { challenge } from "@/lib/challenge";
import { OG_SIZE, oathImage } from "@/lib/og";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "An AI agent's private key, and the money it cannot take";

export default function Image() {
  return oathImage(
    challenge?.oath ?? "11111111111111111111111111111111",
    "Try to steal an AI agent's money.",
    "Its private key is public. A Solana program checks every payment.",
  );
}
