import ActivityKit
import SwiftUI
import WidgetKit

@main
struct WaymarkTimer: Widget {
    private func color(_ state: TimerAttributes.ContentState) -> Color {
        let value = state.color.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard value.count == 6, let rgb = UInt32(value, radix: 16) else { return .accentColor }
        return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }

    private func clock(_ start: Date) -> some View {
        Text(start, style: .timer)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
    }

    private func icon(_ state: TimerAttributes.ContentState) -> some View {
        Group {
            if state.icon.isEmpty {
                Image(systemName: "timer")
            } else {
                Text(state.icon)
            }
        }
        .foregroundStyle(color(state))
        .accessibilityHidden(true)
    }

    private let appURL = URL(string: "waymark:///")!

    private var stop: some View {
        Link(destination: appURL) {
            Label("Open to stop", systemImage: "stop.circle")
                .font(.subheadline.weight(.semibold))
        }
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TimerAttributes.self) { context in
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    icon(context.state)
                    Text(context.state.title).font(.headline).lineLimit(2)
                    clock(context.attributes.started).font(.title2.weight(.semibold))
                }
                stop
            }
            .padding()
            .widgetURL(appURL)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { icon(context.state) }
                DynamicIslandExpandedRegion(.trailing) { clock(context.attributes.started).frame(width: 100) }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        Text(context.state.title).lineLimit(1)
                        Spacer()
                        stop
                    }
                }
            } compactLeading: {
                icon(context.state)
            } compactTrailing: {
                clock(context.attributes.started).frame(width: 53)
            } minimal: {
                icon(context.state)
            }
            .widgetURL(appURL)
            .keylineTint(color(context.state))
        }
    }
}
