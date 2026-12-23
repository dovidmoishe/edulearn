import BackButton from "@/components/common/backButton";
import useActivityStore from "@/core/activityState";
import useUserStore from "@/core/userState";
import { UserService } from "@/services/auth.service";
import { supabase } from "@/utils/supabase";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useState } from "react";
import { Alert, StyleSheet, Text, TouchableOpacity, View } from "react-native";

type Props = Record<string, never>;

const Settings = (_props: Props) => {
  const { user, logout, clearAllUserData, theme } = useUserStore();
  const { resetState: resetActivityState } = useActivityStore();
  const [loading, setLoading] = useState(false);
  const userService = new UserService();
  const deleteAccount = async () => {
    Alert.alert(
      "Delete Account",
      "Are you sure you want to delete your account? This action is irreversible.",
      [
        {
          text: "Cancel",
          style: "cancel",
        },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              setLoading(true);
              await userService.deleteUser(
                user?.id as unknown as string,
                (await supabase.auth.getUser()).data.user?.id as string,
              );

              await clearAllUserData();
              resetActivityState();
              if (router.canDismiss()) router.dismissAll();
              router.replace("/onboarding");
            } catch (error) {
              Alert.alert(
                "Error",
                "Failed to delete account. Please try again.",
              );
            } finally {
              setLoading(false);
            }
          },
        },
      ],
    );
  };

  return (
    <View
      style={[
        styles.container,
        theme === "dark" && { backgroundColor: "#0D0D0D" },
      ]}
    >
      <StatusBar style={theme === "dark" ? "light" : "dark"} />
      <View>
        <View style={styles.headerNav}>
          <BackButton />
          <Text
            style={[
              styles.headerTitle,
              theme === "dark" && { color: "#E0E0E0" },
            ]}
          >
            Settings
          </Text>
        </View>

        <View style={styles.settings}>
          <TouchableOpacity
            style={[styles.getPro, theme === "dark" && styles.getProDark]}
            activeOpacity={0.8}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
              router.push({
                pathname: "/subscription",
                params: { source: "settings" },
              });
            }}
          >
            {theme === "dark" ? (
              <LinearGradient
                colors={["#131313", "#00FF80"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.getProGradient}
              >
                <View style={styles.getProContent}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <Image
                      source={require("@/assets/images/mainlogo.png")}
                      style={styles.getProLogo}
                    />
                    <View>
                      <Text style={styles.getProTitle}>Get Pro</Text>
                      <Text style={styles.getProDescription}>
                        Unlock all features
                      </Text>
                    </View>
                  </View>
                  <View style={styles.getProButtonDark}>
                    <Image
                      source={require("@/assets/images/icons/dark/CaretRight.png")}
                      style={{ width: 20, height: 20 }}
                    />
                  </View>
                </View>
              </LinearGradient>
            ) : (
              <LinearGradient
                colors={["#000000", "#00FF80"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.getProGradient}
              >
                <View style={styles.getProContent}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <Image
                      source={require("@/assets/images/mainlogo.png")}
                      style={styles.getProLogo}
                    />
                    <View>
                      <Text style={styles.getProTitleLight}>Get Pro</Text>
                      <Text style={styles.getProDescriptionLight}>
                        Unlock all features
                      </Text>
                    </View>
                  </View>
                  <View style={styles.getProButtonLight}>
                    <Image
                      source={require("@/assets/images/icons/CaretRight.png")}
                      style={{ width: 20, height: 20, tintColor: "#000" }}
                    />
                  </View>
                </View>
              </LinearGradient>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => router.push("/editProfile")}
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/dark/user.png")
                    : require("@/assets/images/icons/user2.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Edit Profile Info
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push("/agents");
            }}
            disabled={loading}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/aichat.png")
                    : require("@/assets/images/icons/aichat.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Create learning agent
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
            onPress={() => router.push("/theme")}
            disabled={loading}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/dark/moon.png")
                    : require("@/assets/images/icons/moon.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Theme
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
            onPress={() => deleteAccount()}
            disabled={loading}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/dark/delete.png")
                    : require("@/assets/images/icons/delete.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Delete Account
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
            onPress={() => router.push("/community")}
            disabled={loading}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/dark/message.png")
                    : require("@/assets/images/icons/message.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Community
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.settingItem,
              theme === "dark" && {
                backgroundColor: "#131313",
                borderColor: "#2E3033",
              },
            ]}
            onPress={() => router.push("/feedback")}
            disabled={loading}
          >
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 10 }}
            >
              <Image
                source={
                  theme === "dark"
                    ? require("@/assets/images/icons/dark/notebook.png")
                    : require("@/assets/images/icons/notebook.png")
                }
                style={{ width: 24, height: 24 }}
              />
              <Text
                style={[
                  styles.settingText,
                  theme === "dark" && { color: "#E0E0E0" },
                ]}
              >
                Give Feedback
              </Text>
            </View>

            <Image
              source={
                theme === "dark"
                  ? require("@/assets/images/icons/dark/CaretRight.png")
                  : require("@/assets/images/icons/CaretRight.png")
              }
              style={{ width: 24, height: 24 }}
            />
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        onPress={async () => {
          await logout();
          router.dismissAll();
          router.replace("/");
        }}
        style={[styles.logoutButton]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={[styles.logoutText]}>Logout</Text>
          <Image
            source={require("@/assets/images/icons/logout.png")}
            style={{ width: 20, height: 20 }}
          />
        </View>
      </TouchableOpacity>
    </View>
  );
};

export default Settings;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F9FBFC",
    padding: 20,
    justifyContent: "space-between",
  },

  headerNav: {
    marginTop: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    marginBottom: 24,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 500,
    color: "#2D3C52",
    fontFamily: "Satoshi-Regular",
    lineHeight: 24,
  },
  logoutButton: {
    backgroundColor: "#FBEAE9",
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    marginTop: 16,
    marginBottom: 8,
  },
  logoutText: {
    fontSize: 14,
    fontWeight: 700,
    color: "#940803",
    fontFamily: "Satoshi-Regular",
    lineHeight: 24,
  },
  settings: {
    gap: 16,
    flexDirection: "column",
    alignItems: "flex-start",
    marginTop: 16,
    width: "100%",
  },
  settingText: {
    lineHeight: 24,
    fontSize: 14,
    fontFamily: "Satoshi-Regular",
    fontWeight: "500",
    color: "#2D3C52",
  },
  settingItem: {
    display: "flex",
    paddingVertical: 16,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "stretch",
    justifyContent: "space-between",
    width: "100%",
    borderRadius: 12,
    marginBottom: 12,
    backgroundColor: "#FFFFFF",
  },
  getPro: {
    width: "100%",
    borderRadius: 16,
    overflow: "hidden",
    marginBottom: 12,
  },
  getProDark: {
    borderWidth: 0,
  },
  getProGradient: {
    borderRadius: 16,
  },
  getProContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
  },
  getProLogo: {
    width: 36,
    height: 36,
  },
  getProTitle: {
    fontSize: 16,
    fontFamily: "Satoshi-Regular",
    fontWeight: "700",
    color: "#E0E0E0",
    lineHeight: 20,
    marginBottom: 2,
  },
  getProTitleLight: {
    fontSize: 16,
    fontFamily: "Satoshi-Regular",
    fontWeight: "700",
    color: "#FFFFFF",
    lineHeight: 20,
    marginBottom: 2,
  },
  getProDescription: {
    fontSize: 12,
    fontFamily: "Satoshi-Regular",
    fontWeight: "400",
    color: "#B3B3B3",
    lineHeight: 16,
  },
  getProDescriptionLight: {
    fontSize: 12,
    fontFamily: "Satoshi-Regular",
    fontWeight: "400",
    color: "rgba(255, 255, 255, 0.8)",
    lineHeight: 16,
  },
  getProButtonDark: {
    backgroundColor: "#0D0D0D",
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#2E3033",
  },
  getProButtonLight: {
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
});
