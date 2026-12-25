import { isAddress } from "@/lib/address";
import { LAYERS, type Layer, printLayer } from "@/lib/print";

/** One layer of a note's engraving. It depends on the address alone, so it is kept forever. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ address: string; layer: string }> },
) {
  const { address, layer } = await params;
  if (!isAddress(address) || !LAYERS.includes(layer as Layer)) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(printLayer(address, layer as Layer), {
    headers: {
      "content-type": "image/svg+xml",
      "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}
