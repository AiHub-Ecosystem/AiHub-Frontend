"use client";

import { useEffect, useState } from "react";
import { dpopFetch } from "@/lib/dpop-fetch";

export const REFRESH_EVENT = "aihub:dpop-refresh";

/** Fetches JSON through DPoP; a null url fetches nothing (the caller may not open it). */
export function useDpopJson<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const onRefresh = () => setReload((value) => value + 1);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(REFRESH_EVENT, onRefresh);
  }, []);

  useEffect(() => {
    if (url === null) return;
    let active = true;
    dpopFetch(url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as T;
      })
      .then((value) => {
        if (!active) return;
        setData(value);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [url, reload]);

  // No url: nothing to wait for, and nothing left over from an earlier one.
  return url === null ? { data: null, loading: false } : { data, loading };
}
