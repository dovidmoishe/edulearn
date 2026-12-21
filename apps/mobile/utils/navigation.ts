import { router } from "expo-router";

/**
 * Enters the main tabs after onboarding or sign-in. Clears the stack first so
 * the back gesture cannot return to the auth and onboarding screens.
 */
export function enterApp() {
  if (router.canDismiss()) router.dismissAll();
  router.replace("/(tabs)");
}
