import { Stack } from "expo-router";
import { View } from "react-native";

export default function TabLayout() {
  return (
    <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch" }}>
      <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch" }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { flex: 1, width: "100%", minWidth: 0 } }} />
      </View>
    </View>
  );
}
