import { isSeekerAvailable } from "@/utils/seeker";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

/** Whether to offer "Continue with Seeker": Android with a certified wallet. */
export function useSeekerAvailable(): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    let cancelled = false;
    isSeekerAvailable().then((result) => {
      if (!cancelled) setAvailable(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return available;
}
