import useUserStore from "@/core/userState";
import {
  deepLinkIntentPath,
  parseDeepLinkIntent,
  setPendingDeepLinkIntent,
  signedOutDeepLinkPath,
} from "@/utils/deepLinks";

/**
 * Maps links from outside the app (universal links and the app scheme) to
 * routes. On launch, the link is saved and the app starts at the splash
 * screen, which loads the user and then opens it, so a screen never opens
 * before the user is known.
 */
export async function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): Promise<string> {
  try {
    const intent = parseDeepLinkIntent(path);
    if (!intent) return path;

    if (initial) {
      await setPendingDeepLinkIntent(intent);
      return "/";
    }

    if (useUserStore.getState().user?.id) {
      return deepLinkIntentPath(intent);
    }

    await setPendingDeepLinkIntent(intent);
    return signedOutDeepLinkPath(intent);
  } catch {
    return "/";
  }
}
