import { supabase } from "@/utils/supabase";
import { AppState, Platform } from "react-native";

type SeekerModule = typeof import("@solana-mobile/seeker-connect-react-native");

// Seeker Connect is an Android native module. Load it lazily so iOS never
// touches it.
let seekerModule: SeekerModule | null | undefined;
function loadSeeker(): SeekerModule | null {
  if (Platform.OS !== "android") return null;
  if (seekerModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      seekerModule = require("@solana-mobile/seeker-connect-react-native");
    } catch {
      seekerModule = null;
    }
  }
  return seekerModule ?? null;
}

let configured: Promise<void> | null = null;
function configureSeeker(seeker: SeekerModule): Promise<void> {
  configured ??= seeker.SeekerConnect.configure({
    identity: {
      name: "EduLearn",
      uri: "https://edulearn.fun",
      icon: "favicon.ico",
    },
    chain: "solana:mainnet",
  }).catch((error) => {
    configured = null;
    throw error;
  });
  return configured;
}

// Seeker accounts are keyed by wallet and get a placeholder email that
// cannot receive mail. Keep in step with the API's Seeker sign-in.
const SEEKER_EMAIL_DOMAIN = "@seeker.edulearn.fun";

/** True for accounts created with Sign in with Seeker. */
export function isSeekerAccountEmail(email?: string | null): boolean {
  return !!email && email.toLowerCase().endsWith(SEEKER_EMAIL_DOMAIN);
}

/** The native "… with Seeker" button, or null where Seeker is unsupported. */
export function getSeekerConnectButton() {
  return loadSeeker()?.SeekerConnectButton ?? null;
}

/** Whether this device has a certified Seeker wallet to sign in with. */
export async function isSeekerAvailable(): Promise<boolean> {
  const seeker = loadSeeker();
  if (!seeker) return false;
  try {
    await configureSeeker(seeker);
    return (await seeker.SeekerConnect.walletAvailability()) === "certified";
  } catch {
    return false;
  }
}

/** True when the person backed out of the wallet prompt. */
export function isSeekerCancellation(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "cancelled" || code === "authorization-declined";
}

export interface SeekerSignInOutcome {
  isNewUser: boolean;
  needsUsername: boolean;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Resolves once EduLearn is on screen. The wallet answers while it is still
 * in front, and Android blocks network access for apps in the background, so
 * a request sent before EduLearn returns fails with "Unable to resolve host".
 */
function whenActive(): Promise<void> {
  if (AppState.currentState === "active") return Promise.resolve();
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      subscription.remove();
      resolve();
    });
  });
}

// Android can keep the block for a moment after EduLearn returns.
const NETWORK_RETRY_DELAY_MS = 1000;

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const send = async () => {
    await whenActive();
    return fetch(`${process.env.EXPO_PUBLIC_API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  };
  // fetch rejects when no response came back; retry once.
  const response = await send().catch(async () => {
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    return send();
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      (data as { message?: string } | null)?.message ||
        "Could not sign in with Seeker. Please try again.",
    );
  }
  return data as T;
}

/**
 * Signs in with the Seeker wallet: the API issues a one-time Sign In With
 * Solana request, the wallet signs it, and the API exchanges the signature
 * for a normal session on the account tied to the wallet.
 */
export async function signInWithSeeker(): Promise<SeekerSignInOutcome> {
  const seeker = loadSeeker();
  if (!seeker) throw new Error("Seeker sign-in is only available on Android.");
  await configureSeeker(seeker);

  const challenge = await postJson<Record<string, string>>(
    "/auth/seeker/challenge",
    {},
  );
  const signed = await seeker.SeekerConnect.signIn(challenge);
  const session = await postJson<{
    accessToken: string;
    refreshToken: string;
    isNewUser: boolean;
    needsUsername: boolean;
  }>("/auth/seeker/sign-in", {
    address: signed.address,
    signedMessage: toBase64(signed.signedMessage),
    signature: toBase64(signed.signature),
  });

  const { error } = await supabase.auth.setSession({
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
  });
  if (error) throw error;

  return {
    isNewUser: session.isNewUser,
    needsUsername: session.needsUsername,
  };
}

/** Forgets the wallet authorization so the next sign-in asks again. */
export async function disconnectSeeker(): Promise<void> {
  const seeker = loadSeeker();
  if (!seeker) return;
  try {
    await configureSeeker(seeker);
    await seeker.SeekerConnect.disconnect();
  } catch {}
}
