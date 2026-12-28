import { useEffect } from "react";

export function useAppRoute(target: "/onboarding" | "/home" | "/workspace" | null) {
  useEffect(() => {
    if (!target) return;

    function guardRoute() {
      if (
        window.location.pathname !== target ||
        window.location.search ||
        window.location.hash
      ) {
        window.history.replaceState(null, "", target);
      }
    }

    guardRoute();
    window.addEventListener("popstate", guardRoute);
    return () => window.removeEventListener("popstate", guardRoute);
  }, [target]);
}
