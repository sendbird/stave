import { useEffect, useState } from "react";
import { startVisibleInterval } from "@/lib/performance/visible-interval";

export function useVisibleClock(activeKey: string | number | null, delayMs = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (activeKey === null) return;
    return startVisibleInterval(() => setNow(Date.now()), delayMs);
  }, [activeKey, delayMs]);
  return now;
}
