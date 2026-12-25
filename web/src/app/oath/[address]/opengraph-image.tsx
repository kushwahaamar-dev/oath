import { OG_SIZE, oathImage } from "@/lib/og";
import { readNote } from "@/lib/chain";
import { dollars, longDate, shortAddress } from "@/lib/format";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "An oath on Solana";
export const dynamic = "force-dynamic";

export default async function Image({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  const note = await readNote(address).catch(() => null);
  return oathImage(
    address,
    note
      ? `${dollars(note.oath.spendCap - note.oath.spent)} left to spend`
      : `Oath ${shortAddress(address)}`,
    note
      ? `${note.status}. No more than ${dollars(note.oath.perTxCap)} a payment, until ${longDate(note.oath.expiry)}.`
      : "An oath on Solana.",
  );
}
