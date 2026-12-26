"use client";

import { useRouter } from "next/navigation";

import { useWhileWatching } from "@/lib/while-watching";

/** Reloads the page's server data every few seconds while somebody is looking. */
export function Refresher({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  useWhileWatching(() => router.refresh(), seconds);
  return null;
}
