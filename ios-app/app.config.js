const { withEntitlementsPlist } = require("expo/config-plugins")

function withoutPushEntitlement(config) {
  return withEntitlementsPlist(config, (result) => {
    delete result.modResults["aps-environment"]
    return result
  })
}

module.exports = {
  name: "Waymark",
  slug: "waymark",
  scheme: "waymark",
  version: require("./package.json").version,
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: "com.simonnieder.waymark",
    buildNumber: process.env.WAYMARK_IOS_BUILD_NUMBER || "1",
    infoPlist: {
      NSSupportsLiveActivities: true,
      NSLocalNetworkUsageDescription: "Connect to your Waymark server on your local network.",
    },
  },
  experiments: { inlineModules: { watchedDirectories: ["src"] } },
  plugins: ["expo-router", "expo-background-task", "@bacons/apple-targets", withoutPushEntitlement],
}
