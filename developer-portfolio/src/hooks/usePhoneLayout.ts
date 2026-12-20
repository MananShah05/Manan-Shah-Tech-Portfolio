import { useSyncExternalStore } from "react";

// Keep the compact layout when a phone rotates to landscape.
const phones = window.matchMedia("(max-width: 767px), (pointer: coarse) and (max-height: 540px)");

function subscribe(notify: () => void) {
  phones.addEventListener("change", notify);
  return () => phones.removeEventListener("change", notify);
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => phones.matches);
}
