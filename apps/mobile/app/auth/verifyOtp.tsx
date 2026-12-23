import OtpCodeInput from "@/components/auth/OtpCodeInput";
import BackButton from "@/components/common/backButton";
import ScreenLoader from "@/components/common/ScreenLoader";
import useUserStore from "@/core/userState";
import { UserService } from "@/services/auth.service";
import { NotificationService } from "@/services/notification.service";
import { enterApp } from "@/utils/navigation";
import { supabase } from "@/utils/supabase";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type Props = Record<string, never>;

function maskEmailHint(email: string) {
  if (!email) return "";
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const user = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = user.slice(0, Math.min(2, user.length));
  return `${head}•••••@${domain}`;
}

const VerifyOtp = (_props: Props) => {
  const { email, isReviewer, isLogin, name, username, referralCode } =
    useLocalSearchParams<{
      email: string;
      isReviewer?: string;
      isLogin?: string;
      name?: string;
      username?: string;
      referralCode?: string;
    }>();

  const [otp, setOtp] = useState("");
  const [reviewerPassword, setReviewerPassword] = useState("");
  const [timeLeft, setTimeLeft] = useState(2 * 60);
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [canResend, setCanResend] = useState(false);
  const [loadingText, setLoadingText] = useState("Verifying...");
  const autoSubmitLock = useRef(false);
  const handleSubmitRef = useRef<() => Promise<void>>(async () => {});
  const { setUser } = useUserStore();
  const theme = useUserStore((state) => state.theme);

  useEffect(() => {
    if (otp.length < 6) autoSubmitLock.current = false;
  }, [otp]);

  useEffect(() => {
    if (timeLeft <= 0) {
      setCanResend(true);
      return;
    }

    const timer = setInterval(() => {
      setTimeLeft((prevTime) => prevTime - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [timeLeft]);

  // App and Play Store reviewers sign in to a real account with a password,
  // since they can't receive the email code.
  const handleReviewerLogin = async () => {
    if (loading || !reviewerPassword) return;
    setLoading(true);
    setLoadingText("Signing in...");
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password: reviewerPassword,
      });
      if (error) {
        Alert.alert(
          "Sign-in failed",
          "Check the reviewer password and try again.",
        );
        return;
      }
      await useUserStore.getState().setUserAsync();
      if (!useUserStore.getState().user) {
        await supabase.auth.signOut();
        Alert.alert(
          "Account not set up",
          "The review account has no EduLearn profile yet. Please contact support.",
        );
        return;
      }
      enterApp();
    } catch {
      Alert.alert(
        "Connection Error",
        "Unable to sign in. Please check your connection and try again.",
      );
    } finally {
      setLoading(false);
      setLoadingText("Verifying...");
    }
  };

  const formatTime = () => {
    const minutes = Math.floor(timeLeft / 60);
    const seconds = timeLeft % 60;
    return `${minutes.toString().padStart(2, "0")}:${seconds
      .toString()
      .padStart(2, "0")}`;
  };

  const handleResendOtp = async () => {
    if (isReviewer === "1") return;

    try {
      setResendLoading(true);

      const { error } = await supabase.auth.signInWithOtp({
        email: email,
      });

      if (error) {
        if (error.message.includes("rate limit")) {
          Alert.alert(
            "Too Many Attempts",
            "Please wait before requesting another code",
          );
        } else {
          Alert.alert(
            "Resend Failed",
            "Unable to resend code. Please try again later.",
          );
        }
        return;
      }

      setTimeLeft(2 * 60);
      setCanResend(false);
      Alert.alert(
        "Code Sent",
        "A new verification code has been sent to your email",
      );
      NotificationService.scheduleNotification(
        "New Verification Code",
        "A new verification code has been sent to your email",
        {
          screen: "verifyOtp",
          email: email,
        },
      );
    } catch (error) {
      Alert.alert(
        "Network Error",
        "Unable to resend code. Please check your connection.",
      );
    } finally {
      setResendLoading(false);
    }
  };

  const createAccount = async (userService: UserService) => {
    try {
      await userService.createUser({
        name: name || "",
        username: username || "",
        referralCode: referralCode || "",
      });
    } catch (error: any) {
      const message = String(
        error?.response?.data?.message || error?.message || "",
      ).toLowerCase();
      // Retrying after a dropped connection finds the account already made.
      if (!message.includes("already exists")) throw error;
    }
  };

  const handleSubmit = async () => {
    if (isReviewer === "1") return handleReviewerLogin();

    if (loading) return;

    if (otp.length !== 6) {
      Alert.alert(
        "Invalid Code",
        "Please enter the complete 6-digit verification code",
      );
      return;
    }

    setLoading(true);
    setLoadingText("Verifying your OTP...");

    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: email,
        token: otp,
        type: "email",
      });

      if (error) {
        if (error.message.includes("expired")) {
          Alert.alert(
            "Code Expired",
            "Your verification code has expired. Please request a new one.",
          );
        } else if (error.message.includes("invalid")) {
          Alert.alert(
            "Invalid Code",
            "The verification code you entered is incorrect. Please try again.",
          );
        } else {
          Alert.alert(
            "Verification Failed",
            "Unable to verify your code. Please try again.",
          );
        }
        return;
      }

      if (data && data.user) {
        setLoadingText("Loading your profile...");

        try {
          const userService = new UserService();
          if (isLogin === "0") {
            setLoadingText("Creating your account...");
            await createAccount(userService);
          }
          const userData = await userService.getUser(data.user.email || "");

          if (!userData) {
            Alert.alert(
              "User Not Found",
              "Unable to find your account. Please contact support.",
            );
            return;
          }

          setUser(userData);

          if (isLogin === "0") {
            NotificationService.scheduleNotification(
              "Welcome to EduLearn!",
              "Account verified successfully! Let's set up your profile.",
              {
                screen: "identity",
                email: email,
              },
            );
            router.replace("/auth/identity");
          } else {
            NotificationService.scheduleNotification(
              "Welcome Back!",
              "You're all set up and ready to continue learning.",
              {
                screen: "welcome",
                email: email,
              },
            );
            router.replace("/auth/welcome");
          }
        } catch (getUserError: any) {
          const errorMessage =
            getUserError?.response?.data?.message ||
            getUserError?.message ||
            "Unknown error";
          Alert.alert(
            "Login Failed",
            `Error: ${errorMessage}\n\nPlease try again or contact support.`,
          );
        }
      }
    } catch (error) {
      Alert.alert(
        "Connection Error",
        "Unable to connect to our servers. Please check your internet connection and try again.",
      );
    } finally {
      setLoading(false);
      setLoadingText("Verifying...");
    }
  };

  handleSubmitRef.current = handleSubmit;

  useEffect(() => {
    if (isReviewer === "1") return;
    if (otp.length !== 6 || loading || autoSubmitLock.current) return;
    autoSubmitLock.current = true;
    const t = setTimeout(() => {
      void handleSubmitRef.current();
    }, 240);
    return () => clearTimeout(t);
  }, [otp, loading, isReviewer]);

  return (
    <View
      style={[
        styles.container,
        theme === "dark" && { backgroundColor: "#0D0D0D" },
      ]}
    >
      <StatusBar style={theme === "dark" ? "light" : "dark"} />
      <View style={styles.topNav}>
        <BackButton />
      </View>

      <View style={styles.contentContainer}>
        <Text
          style={[styles.boldText, theme === "dark" && { color: "#E0E0E0" }]}
        >
          {isReviewer === "1" ? "Reviewer sign-in" : "Verify account with OTP"}
        </Text>
        <Text
          style={[styles.subtitle, theme === "dark" && { color: "#B3B3B3" }]}
        >
          {isReviewer === "1"
            ? "Enter the password for the review account."
            : `We've sent a 6-digit code to ${maskEmailHint(email || "")}`}
        </Text>

        {isReviewer === "1" && (
          <>
            <View style={styles.formContainer}>
              <TextInput
                style={[
                  styles.passwordInput,
                  theme === "dark" && styles.passwordInputDark,
                ]}
                value={reviewerPassword}
                onChangeText={setReviewerPassword}
                placeholder="Password"
                placeholderTextColor={theme === "dark" ? "#6B6B6B" : "#94A3B8"}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                editable={!loading}
                onSubmitEditing={handleReviewerLogin}
                returnKeyType="go"
              />
            </View>
            <TouchableOpacity
              style={[
                styles.signInButton,
                theme === "dark" && { backgroundColor: "#00FF80" },
                (loading || !reviewerPassword) && styles.disabledButton,
              ]}
              onPress={handleReviewerLogin}
              disabled={loading || !reviewerPassword}
            >
              <Text
                style={[
                  styles.buttonText,
                  theme === "dark" && styles.buttonTextDark,
                ]}
              >
                Sign in
              </Text>
            </TouchableOpacity>
          </>
        )}

        {isReviewer !== "1" && (
          <>
            <View style={styles.formContainer}>
              <OtpCodeInput
                value={otp}
                onChange={setOtp}
                theme={theme === "dark" ? "dark" : "light"}
                editable={!loading}
                autoFocus
              />
            </View>

            {loading ? (
              <Text
                style={[
                  styles.verifyHint,
                  theme === "dark" && styles.verifyHintDark,
                ]}
              >
                Verifying your OTP…
              </Text>
            ) : null}

            <Text
              style={[
                styles.expiryText,
                theme === "dark" && { color: "#B3B3B3" },
              ]}
            >
              Code expires in{" "}
              <Text
                style={[
                  styles.timerText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                {formatTime()}
              </Text>
            </Text>

            <View style={styles.resendContainer}>
              <Text
                style={[
                  styles.expiryText,
                  theme === "dark" && { color: "#B3B3B3" },
                ]}
              >
                Didn&apos;t receive a code?{" "}
              </Text>
              <TouchableOpacity
                onPress={handleResendOtp}
                disabled={!canResend || resendLoading}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text
                  style={[
                    styles.resendText,
                    theme === "dark" && { color: "#00FF80" },
                    (!canResend || resendLoading) && { opacity: 0.5 },
                  ]}
                >
                  {resendLoading ? "Resending..." : "Resend Code"}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[
                styles.signInButton,
                theme === "dark" && { backgroundColor: "#00FF80" },
                loading && styles.disabledButton,
              ]}
              onPress={() => handleSubmit()}
              disabled={loading}
            >
              <Text
                style={[
                  styles.buttonText,
                  theme === "dark" && styles.buttonTextDark,
                ]}
              >
                Submit
              </Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      <ScreenLoader visible={loading} message={loadingText} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F9FBFC",
    padding: 20,
  },
  topNav: {
    marginTop: 30,
    marginBottom: 30,
  },
  contentContainer: {
    paddingHorizontal: 4,
  },
  boldText: {
    fontFamily: "Satoshi-Regular",
    color: "#2D3C52",
    fontWeight: "700",
    fontSize: 28,
    lineHeight: 42,
    marginBottom: 12,
  },
  subtitle: {
    fontFamily: "Satoshi-Regular",
    lineHeight: 24,
    fontWeight: "500",
    color: "#61728C",
    marginBottom: 30,
  },
  formContainer: {
    marginBottom: 8,
  },
  verifyHint: {
    fontFamily: "Satoshi-Regular",
    fontSize: 14,
    color: "#61728C",
    textAlign: "center",
    marginBottom: 16,
  },
  verifyHintDark: {
    color: "#94A3B8",
  },
  expiryText: {
    fontFamily: "Satoshi-Regular",
    fontSize: 14,
    color: "#61728C",
    marginTop: 10,
    textAlign: "center",
    marginBottom: 8,
  },
  timerText: {
    fontWeight: "700",
    color: "#2D3C52",
  },
  resendContainer: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
  },
  resendText: {
    fontFamily: "Satoshi-Regular",
    fontSize: 14,
    color: "#2D3C52",
    textDecorationLine: "underline",
  },
  signInButton: {
    backgroundColor: "#000",
    width: "100%",
    borderRadius: 50,
    paddingVertical: 16,
    marginTop: 30,
  },
  resendButton: {
    backgroundColor: "#000",
    width: "100%",
    borderRadius: 50,
    paddingVertical: 16,
    marginTop: 10,
  },
  buttonText: {
    color: "#00FF80",
    fontWeight: "700",
    fontFamily: "Satoshi-Medium",
    textAlign: "center",
    fontSize: 16,
  },
  buttonTextDark: {
    color: "#000",
  },
  passwordInput: {
    borderWidth: 1,
    borderColor: "#EDF3FC",
    backgroundColor: "#fff",
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    fontFamily: "Satoshi-Regular",
    color: "#000",
  },
  passwordInputDark: {
    borderColor: "#2E3033",
    backgroundColor: "#131313",
    color: "#E0E0E0",
  },
  disabledButton: {
    opacity: 0.5,
  },
});

export default VerifyOtp;
