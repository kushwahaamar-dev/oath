import { getShop } from "@/lib/shop";
import { clientId, limits } from "@/lib/sponsor-server";

export const dynamic = "force-dynamic";

/** $0.50 through x402. The report is live from NOAA. */
export async function GET(request: Request) {
  // The shared budget is spent only by clients inside their own limit.
  let wait = limits.shopPerClient.take(clientId(request));
  if (wait === 0) wait = limits.shopEveryone.take("all");
  if (wait === 0) wait = limits.shopPerDay.take("all");
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000);
    return Response.json(
      { error: "rate-limited" },
      { status: 429, headers: { "retry-after": String(seconds) } },
    );
  }
  const shop = await getShop();
  if (!shop) return Response.json({ error: "no-fee-payer" }, { status: 503 });
  return shop(request);
}
