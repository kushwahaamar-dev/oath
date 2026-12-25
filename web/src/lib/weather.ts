const BASE = "https://services.swpc.noaa.gov/products";

export interface SpaceWeather {
  source: string;
  retrievedAt: string;
  solarWind: { speedKmPerSecond: number; measuredAt: string };
  kp: { index: number; measuredAt: string };
  scales: {
    radioBlackouts: Scale;
    solarRadiation: Scale;
    geomagneticStorms: Scale;
  };
}

interface Scale {
  scale: number;
  text: string;
}

type Fetch = (url: string) => Promise<Response>;

async function read<T>(get: Fetch, path: string): Promise<T> {
  const response = await get(`${BASE}/${path}`);
  if (!response.ok)
    throw new Error(`NOAA answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

const scaleOf = (raw: {
  Scale: string | null;
  Text: string | null;
}): Scale => ({
  scale: Number(raw.Scale ?? 0),
  text: raw.Text ?? "none",
});

/** Live numbers from NOAA's Space Weather Prediction Center. Throws if they cannot be read. */
export async function fetchSpaceWeather(
  get: Fetch = (url) => fetch(url, { signal: AbortSignal.timeout(8000) }),
  now = new Date(),
): Promise<SpaceWeather> {
  const [wind, kp, scales] = await Promise.all([
    read<{ proton_speed: number; time_tag: string }[]>(
      get,
      "summary/solar-wind-speed.json",
    ),
    read<{ time_tag: string; Kp: number }[]>(
      get,
      "noaa-planetary-k-index.json",
    ),
    read<Record<string, { R: never; S: never; G: never }>>(
      get,
      "noaa-scales.json",
    ),
  ]);
  const speed = wind[0];
  const latestKp = kp.at(-1);
  const current = scales["0"];
  if (
    !speed ||
    !latestKp ||
    !current ||
    !Number.isFinite(Number(speed.proton_speed))
  ) {
    throw new Error("NOAA's answer was not in the expected shape");
  }
  return {
    source: "NOAA Space Weather Prediction Center, services.swpc.noaa.gov",
    retrievedAt: now.toISOString(),
    solarWind: {
      speedKmPerSecond: Number(speed.proton_speed),
      measuredAt: speed.time_tag,
    },
    kp: { index: Number(latestKp.Kp), measuredAt: latestKp.time_tag },
    scales: {
      radioBlackouts: scaleOf(current.R),
      solarRadiation: scaleOf(current.S),
      geomagneticStorms: scaleOf(current.G),
    },
  };
}
