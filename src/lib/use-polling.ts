"use client";
import { useEffect } from "react";

/** Odświeżanie co ms tylko w widocznej karcie (karta w tle nie budzi bazy); po powrocie do karty – od razu. */
export function usePolling(load: () => unknown, ms: number, on = true) {
  useEffect(() => {
    load();
    if (!on) return;
    const t = setInterval(() => document.visibilityState === "visible" && load(), ms);
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [load, ms, on]);
}
