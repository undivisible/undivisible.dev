import { useEffect, useState } from "react";
import { parseWeather, type WeatherInfo } from "./kuala-lumpur-weather";
import {
  WEATHER_CITIES,
  buildCityWeatherUrl,
  parseCitySolar,
  type CitySolar,
  type WeatherCity,
} from "./weather-cities";

type CityResult =
  | { cityId: string; status: "loading" | "unavailable" }
  | {
      cityId: string;
      status: "ready";
      solar: CitySolar;
      weather: WeatherInfo | null;
    };

const forecasts = new Map<
  string,
  { result: CityResult; expiresAt: number; pending: Promise<CityResult> | null }
>();
const freshness = 10 * 60_000;

function loadCity(city: WeatherCity): Promise<CityResult> {
  const cached = forecasts.get(city.id);
  if (cached?.pending) return cached.pending;
  if (cached && cached.expiresAt > Date.now())
    return Promise.resolve(cached.result);
  const entry: NonNullable<ReturnType<typeof forecasts.get>> = {
    result: cached?.result ?? { cityId: city.id, status: "loading" },
    expiresAt: 0,
    pending: null,
  };
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  entry.pending = (async (): Promise<CityResult> => {
    try {
      const response = await fetch(buildCityWeatherUrl(city), {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Weather unavailable");
      const payload: unknown = await response.json();
      const solar = parseCitySolar(payload);
      const weather = city.id === "kl" ? null : parseWeather(payload);
      if (!solar || (city.id !== "kl" && !weather))
        throw new Error("Invalid forecast");
      entry.result = { cityId: city.id, status: "ready", solar, weather };
      entry.expiresAt = Date.now() + freshness;
    } catch {
      entry.result = { cityId: city.id, status: "unavailable" };
    } finally {
      window.clearTimeout(timeout);
      entry.pending = null;
    }
    return entry.result;
  })();
  forecasts.set(city.id, entry);
  return entry.pending;
}

export function useWeatherCity(city: WeatherCity) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<CityResult>({
    cityId: city.id,
    status: "loading",
  });
  useEffect(() => {
    for (const forecastCity of WEATHER_CITIES) void loadCity(forecastCity);
  }, []);
  useEffect(() => {
    let active = true;
    void loadCity(city).then((forecast) => {
      if (active) setResult(forecast);
    });
    const refresh = window.setInterval(
      () => setAttempt((value) => value + 1),
      freshness,
    );
    return () => {
      active = false;
      window.clearInterval(refresh);
    };
  }, [city, attempt]);
  return {
    result:
      result.cityId === city.id
        ? result
        : (forecasts.get(city.id)?.result ?? {
            cityId: city.id,
            status: "loading" as const,
          }),
    retry: () => {
      const cached = forecasts.get(city.id);
      if (cached) cached.expiresAt = 0;
      setAttempt((value) => value + 1);
    },
  };
}
