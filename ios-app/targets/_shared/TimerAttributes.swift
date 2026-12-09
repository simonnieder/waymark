import ActivityKit
import Foundation

struct TimerAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var icon: String
        var color: String
    }

    var key: String
    var started: Date
}
