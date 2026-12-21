import BackButton from "@/components/common/backButton";
import useUserStore from "@/core/userState";
import { useTheme } from "@/hooks/useTheme";
import { getScreenTopPadding } from "@/utils/design";
import { enterApp } from "@/utils/navigation";
import {
  getSeekerConnectButton,
  isSeekerCancellation,
  signInWithSeeker,
} from "@/utils/seeker";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const SeekerConnectButton = getSeekerConnectButton();

type Step = "idle" | "wallet" | "account";

const POINTS = [
  {
    title: "No email or password",
    body: "Your Seeker wallet is your login. Approve once and you're in.",
  },
  {
    title: "Signing never moves funds",
    body: "EduLearn asks your wallet to sign a message to prove it's you. No transaction is sent.",
  },
  {
    title: "Same account every time",
    body: "Sign in with the same wallet on any Seeker to pick up where you left off.",
  },
];

export default function SeekerSignIn() {
  const { colors, isDark, statusBarStyle } = useTheme();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const busy = step !== "idle";

  const handleSignIn = async () => {
    if (running.current) return;
    running.current = true;
    setError(null);
    setStep("wallet");
    try {
      const outcome = await signInWithSeeker();
      setStep("account");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (outcome.needsUsername) {
        router.replace("/auth/setupUsername");
      } else {
        await useUserStore.getState().setUserAsync();
        enterApp();
      }
    } catch (e) {
      setStep("idle");
      if (!isSeekerCancellation(e)) {
        setError(
          e instanceof Error && e.message
            ? e.message
            : "Could not sign in with Seeker. Please try again.",
        );
      }
    } finally {
      running.current = false;
    }
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.canvas,
          paddingTop: getScreenTopPadding(insets),
          paddingBottom: Math.max(insets.bottom, 24),
        },
      ]}
    >
      <StatusBar style={statusBarStyle} />
      <View style={styles.header}>
        <BackButton />
      </View>

      <View style={styles.body}>
        <Image
          source={require("@/assets/images/fox.png")}
          style={styles.mascot}
          contentFit="contain"
        />
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          Continue with Seeker
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Sign in to EduLearn with the wallet built into your Seeker.
        </Text>

        <View style={styles.points}>
          {POINTS.map((point) => (
            <View
              key={point.title}
              style={[
                styles.point,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: colors.brand }]} />
              <View style={styles.pointText}>
                <Text
                  style={[styles.pointTitle, { color: colors.textPrimary }]}
                >
                  {point.title}
                </Text>
                <Text
                  style={[styles.pointBody, { color: colors.textSecondary }]}
                >
                  {point.body}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.footer}>
        {error ? (
          <Text style={[styles.error, { color: colors.destructive }]}>
            {error}
          </Text>
        ) : null}

        {busy ? (
          <View style={styles.progress}>
            <ActivityIndicator color={colors.textPrimary} />
            <Text style={[styles.progressText, { color: colors.textPrimary }]}>
              {step === "wallet"
                ? "Approve the request in your wallet…"
                : "Setting up your account…"}
            </Text>
          </View>
        ) : SeekerConnectButton ? (
          <SeekerConnectButton
            style={styles.seekerButton}
            variant="sign-in"
            theme={isDark ? "dark" : "light"}
            enabled={!busy}
            onPress={handleSignIn}
          />
        ) : (
          <TouchableOpacity
            style={[styles.fallbackButton, { backgroundColor: colors.primary }]}
            onPress={handleSignIn}
          >
            <Text style={[styles.fallbackText, { color: colors.onPrimary }]}>
              Sign in with Seeker
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          disabled={busy}
          onPress={() => router.replace("/auth")}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={[styles.secondary, { color: colors.textSecondary }]}>
            Use email instead
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 20,
  },
  header: {
    flexDirection: "row",
  },
  body: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  mascot: {
    width: 120,
    height: 120,
    marginBottom: 16,
  },
  title: {
    fontFamily: "Satoshi-Regular",
    fontSize: 28,
    fontWeight: "700",
    textAlign: "center",
  },
  subtitle: {
    fontFamily: "Satoshi-Regular",
    fontSize: 16,
    lineHeight: 22,
    textAlign: "center",
    marginTop: 8,
    maxWidth: 320,
  },
  points: {
    alignSelf: "stretch",
    gap: 12,
    marginTop: 28,
  },
  point: {
    flexDirection: "row",
    gap: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 7,
  },
  pointText: {
    flex: 1,
    gap: 4,
  },
  pointTitle: {
    fontFamily: "Satoshi-Regular",
    fontSize: 16,
    fontWeight: "700",
  },
  pointBody: {
    fontFamily: "Satoshi-Regular",
    fontSize: 14,
    lineHeight: 20,
  },
  footer: {
    gap: 16,
    alignItems: "center",
  },
  error: {
    fontFamily: "Satoshi-Regular",
    fontSize: 14,
    textAlign: "center",
  },
  progress: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  progressText: {
    fontFamily: "Satoshi-Regular",
    fontSize: 16,
  },
  // The native button cannot measure itself, so it needs an explicit size.
  seekerButton: {
    alignSelf: "stretch",
    height: 56,
  },
  fallbackButton: {
    alignSelf: "stretch",
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  fallbackText: {
    fontFamily: "Satoshi-Regular",
    fontSize: 16,
    fontWeight: "700",
  },
  secondary: {
    fontFamily: "Satoshi-Regular",
    fontSize: 15,
    fontWeight: "500",
  },
});
