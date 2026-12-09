import { readFileSync, statSync } from "node:fs"
import { basename } from "node:path"

const ipa = process.argv[2]
const repo = process.env.GITHUB_REPOSITORY
const sha = process.env.GITHUB_SHA
const buildVersion = process.env.WAYMARK_IOS_BUILD_NUMBER
if (!ipa || !repo || !sha || !buildVersion) throw new Error("Missing IPA or workflow metadata")

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const iconURL = `https://raw.githubusercontent.com/${repo}/${sha}/ios-app/assets/icon.png`
const description = "Plan your day and track time on your self-hosted Waymark server."
console.log(JSON.stringify({
  name: "Waymark",
  identifier: "com.simonnieder.waymark.source",
  iconURL,
  apps: [{
    name: "Waymark",
    bundleIdentifier: "com.simonnieder.waymark",
    developerName: "Simon Nieder",
    localizedDescription: description,
    iconURL,
    appPermissions: {
      entitlements: [],
      privacy: { NSLocalNetworkUsageDescription: "Connect to your Waymark server on your local network." },
    },
    versions: [{
      version,
      buildVersion,
      date: new Date().toISOString(),
      downloadURL: `https://github.com/${repo}/releases/download/ios-latest/${basename(ipa)}`,
      size: statSync(ipa).size,
      minOSVersion: "16.4",
    }],
  }],
  news: [],
}, null, 2))
