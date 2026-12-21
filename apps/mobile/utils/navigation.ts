import {
  deepLinkIntentPath,
  popPendingDeepLinkIntent,
} from "@/utils/deepLinks";
import { router, type Href } from "expo-router";

/**
 * Enters the main tabs after onboarding or sign-in. Clears the stack first so
 * the back gesture cannot return to the auth and onboarding screens, then
 * opens a link the user followed before signing in.
 */
export function enterApp() {
  if (router.canDismiss()) router.dismissAll();
  router.replace("/(tabs)");
  void openPendingDeepLink();
}

/** Opens the link saved while the user was signed out or the app launched. */
export async function openPendingDeepLink(): Promise<void> {
  const intent = await popPendingDeepLinkIntent().catch(() => null);
  if (!intent) return;
  requestAnimationFrame(() => router.push(deepLinkIntentPath(intent) as Href));
}
