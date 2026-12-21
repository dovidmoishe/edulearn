import useUserStore from "@/core/userState";
import {
  openNotificationTarget,
  takePendingLaunchNotification,
} from "@/hooks/useNotifications";
import {
  peekPendingDeepLinkIntent,
  signedOutDeepLinkPath,
} from "@/utils/deepLinks";
import { openPendingDeepLink } from "@/utils/navigation";
import { supabase } from "@/utils/supabase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import LottieView from "lottie-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from "react-native";

async function loadSignedInUser(): Promise<
  "signedIn" | "signedOut" | "failed"
> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) return "signedOut";
  try {
    await useUserStore.getState().setUserAsync();
  } catch {
    return "failed";
  }
  // A session without a loaded profile usually means the network or API is
  // unavailable; let the user retry instead of sending them to onboarding.
  return useUserStore.getState().user ? "signedIn" : "failed";
}

export default function Index() {
  const setTheme = useUserStore((s) => s.setTheme);
  const logout = useUserStore((s) => s.logout);
  const colorScheme = useColorScheme();
  const [loadFailed, setLoadFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const routeFromSession = async () => {
    const result = await loadSignedInUser().catch(() => "failed" as const);
    if (result === "signedIn") {
      router.replace("/(tabs)");
      const launchNotification = takePendingLaunchNotification();
      if (launchNotification) {
        requestAnimationFrame(() => openNotificationTarget(launchNotification));
      } else {
        void openPendingDeepLink();
      }
    } else if (result === "signedOut") {
      // A referral link should land on sign-up with its code filled in.
      const intent = await peekPendingDeepLinkIntent().catch(() => null);
      router.replace(
        intent?.type === "referral"
          ? (signedOutDeepLinkPath(intent) as Href)
          : "/onboarding",
      );
    } else setLoadFailed(true);
  };

  const initializeApp = useEffectEvent(async () => {
    try {
      const theme = await AsyncStorage.getItem("theme");
      await setTheme(
        theme === "dark" || theme === "light"
          ? theme
          : colorScheme === "dark"
            ? "dark"
            : "light",
      );
    } catch {
      // Keep the default theme if storage is unavailable.
    }
    await routeFromSession();
  });

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void initializeApp();
    }, 1500);
    return () => clearTimeout(initTimer);
  }, []);

  const retry = async () => {
    setRetrying(true);
    setLoadFailed(false);
    await routeFromSession();
    setRetrying(false);
  };

  const signOut = async () => {
    await logout();
    router.replace("/onboarding");
  };

  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#000",
      }}
    >
      <StatusBar style="light" />
      <LottieView
        autoPlay
        loop={false}
        source={require("../assets/animations/edulearn.json")}
        style={{ width: 280, height: 280 }}
        speed={2}
      />

      {loadFailed && (
        <View style={styles.retryContainer}>
          <Text style={styles.retryTitle}>
            We couldn&apos;t load your profile
          </Text>
          <Text style={styles.retryBody}>
            Check your connection and try again.
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={retry}
            disabled={retrying}
            accessibilityRole="button"
          >
            {retrying ? (
              <ActivityIndicator color="#000" />
            ) : (
              <Text style={styles.retryButtonText}>Try again</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity onPress={signOut} accessibilityRole="button">
            <Text style={styles.signOutText}>Sign out</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  retryContainer: {
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 12,
  },
  retryTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  retryBody: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 15,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 8,
    minWidth: 180,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  retryButtonText: {
    color: "#000",
    fontSize: 16,
    fontWeight: "600",
  },
  signOutText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 15,
    paddingVertical: 8,
  },
});
