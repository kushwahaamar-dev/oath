import { redirect } from "next/navigation";

/** Lets the not-found form work without JavaScript. */
export function GET(request: Request) {
  const address =
    new URL(request.url).searchParams.get("address")?.trim() ?? "";
  redirect(address ? `/oath/${encodeURIComponent(address)}` : "/oath/none");
}
