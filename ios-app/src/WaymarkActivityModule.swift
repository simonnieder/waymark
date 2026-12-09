import ActivityKit
import UIKit
internal import ExpoModulesCore

class WaymarkActivityModule: Module {
    public func definition() -> ModuleDefinition {
        AsyncFunction("sync") { (key: String?, start: Double, title: String, icon: String, color: String) in
            await Self.sync(key: key, start: start, title: title, icon: icon, color: color)
        }
    }

    @MainActor
    private static func sync(key: String?, start: Double, title: String, icon: String, color: String) async {
        let activities = Activity<TimerAttributes>.activities
        for activity in activities where activity.attributes.key != key {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        guard let key else { return }
        let state = TimerAttributes.ContentState(title: title, icon: icon, color: color)
        let content = ActivityContent(state: state, staleDate: nil)
        if let activity = activities.first(where: { $0.attributes.key == key }) {
            if activity.content.state != state { await activity.update(content) }
        } else if UIApplication.shared.applicationState == .active && ActivityAuthorizationInfo().areActivitiesEnabled {
            do {
                let attributes = TimerAttributes(key: key, started: Date(timeIntervalSince1970: start / 1000))
                _ = try Activity.request(attributes: attributes, content: content, pushType: nil)
            } catch {
                NSLog("Waymark could not start a Live Activity: %@", error.localizedDescription)
            }
        }
    }
}
