import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { rosetteMarkup, VIEW_BOX } from "./rosette-svg";

export const OG_SIZE = { width: 1200, height: 630 };

const INKS = { "var(--ink-a)": "#0a6572", "var(--ink-b)": "#5a3d9e" } as const;

const font = (file: string) => readFile(join(process.cwd(), "src/fonts", file));

/** A link preview: the oath's rosette on note paper, with a line of words. */
export async function oathImage(
  address: string,
  headline: string,
  detail: string,
) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="560" viewBox="${VIEW_BOX}">${rosetteMarkup(address)}</svg>`
      .replaceAll("var(--ink-a)", INKS["var(--ink-a)"])
      .replaceAll("var(--ink-b)", INKS["var(--ink-b)"]);
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        background: "#e3eeea",
        color: "#0a2620",
        padding: 56,
        gap: 48,
        fontFamily: "Archivo",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} width={560} height={560} alt="" />
      <div
        style={{ display: "flex", flexDirection: "column", gap: 24, flex: 1 }}
      >
        <div
          style={{
            fontFamily: "Archivo Expanded",
            fontSize: 58,
            lineHeight: 1,
            letterSpacing: -1,
          }}
        >
          {headline}
        </div>
        <div style={{ fontSize: 30, color: "#3b5750" }}>{detail}</div>
        <div
          style={{
            fontFamily: "Archivo Expanded",
            fontSize: 28,
            color: "#5a3d9e",
          }}
        >
          Oath
        </div>
      </div>
    </div>,
    {
      ...OG_SIZE,
      fonts: [
        {
          name: "Archivo Expanded",
          data: await font("Archivo-Expanded-ExtraBold.ttf"),
        },
        { name: "Archivo", data: await font("Archivo-Medium.ttf") },
      ],
    },
  );
}
