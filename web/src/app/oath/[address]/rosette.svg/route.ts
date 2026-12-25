import { PublicKey } from "@solana/web3.js";

import { rosetteMarkup, VIEW_BOX } from "@/lib/rosette-svg";

const STYLE = `svg{--ink-a:#0a6572;--ink-b:#5a3d9e}@media(prefers-color-scheme:dark){svg{--ink-a:#3df2cf;--ink-b:#b99bff}}`;

/** The rosette as a standalone picture: the page's icon, or a link preview. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  try {
    new PublicKey(address);
  } catch {
    return new Response("Not an address", { status: 404 });
  }
  const detail = new URL(request.url).searchParams.has("icon")
    ? "icon"
    : "full";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="${VIEW_BOX}"><style>${STYLE}</style>${rosetteMarkup(address, detail)}</svg>`;
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
