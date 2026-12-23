import useUserStore from "@/core/userState";
import type { User } from "@/interface/User";
import { Platform } from "react-native";
import Purchases from "react-native-purchases";

/** RevenueCat is configured on iOS only, and only when its key is set. */
export const REVENUECAT_APPLE_API_KEY =
  Platform.OS === "ios"
    ? process.env.EXPO_PUBLIC_REVENUECAT_PROJECT_APPLE_API_KEY || undefined
    : undefined;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The API learns about App Store purchases through the RevenueCat webhook,
 * which can land a few seconds after the purchase completes. Poll the user
 * record until the purchase shows up, or give up and let the next refresh
 * catch it.
 */
export async function waitForUser(
  isUpdated: (user: User) => boolean,
  attempts = 6,
  delayMs = 1500,
): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const user = await useUserStore
      .getState()
      .refreshUserFromServer()
      .catch(() => null);
    if (user && isUpdated(user)) return true;
    if (attempt < attempts - 1) await wait(delayMs);
  }
  return false;
}

export const waitForPremium = () => waitForUser((user) => user.isPremium);

/**
 * Restores App Store purchases for the signed-in user. Returns whether an
 * active entitlement was found and whether the account now shows premium.
 */
export async function restorePurchases(
  userId: string,
): Promise<{ hasActiveEntitlement: boolean; isPremium: boolean }> {
  await Purchases.logIn(userId);
  const customerInfo = await Purchases.restorePurchases();
  const hasActiveEntitlement =
    Object.keys(customerInfo.entitlements.active).length > 0;
  if (!hasActiveEntitlement) {
    return { hasActiveEntitlement, isPremium: false };
  }
  return { hasActiveEntitlement, isPremium: await waitForPremium() };
}
