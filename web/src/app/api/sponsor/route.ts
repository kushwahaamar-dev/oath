import { handleSponsor } from "@/lib/sponsor-handler";
import { clientId, sponsorDeps, sponsorKeypair } from "@/lib/sponsor-server";

export const dynamic = "force-dynamic";

/** Who pays the network fee, so a script can build a transaction for it. */
export function GET() {
  const sponsor = sponsorKeypair();
  return sponsor
    ? Response.json({ feePayer: sponsor.publicKey.toBase58() })
    : Response.json({ error: "no-fee-payer" }, { status: 503 });
}

export function POST(request: Request) {
  return handleSponsor(request, sponsorDeps(), clientId(request));
}
