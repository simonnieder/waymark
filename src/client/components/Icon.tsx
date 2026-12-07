import type { SVGProps } from "react"

const paths = {
  today: "M12 4v1.5M12 18.5V20M4 12h1.5M18.5 12H20M6.3 6.3l1.1 1.1M16.6 16.6l1.1 1.1M6.3 17.7l1.1-1.1M16.6 7.4l1.1-1.1M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z",
  week: "M4 5.5h16v13H4zM9.33 5.5v13M14.67 5.5v13",
  calendar: "M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4",
  focus: "M12 4.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15ZM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z",
  quests: "M6 20V4.5M6 5h10.5l-2 3.5 2 3.5H6",
  review: "M5 19.5V13M10 19.5V8M15 19.5v-5M20 19.5V5M3.5 19.5h17",
  backlog: "M4.5 13.5l2-8h11l2 8M4.5 13.5v5h15v-5M4.5 13.5h4.5a3 3 0 0 0 6 0h4.5",
  recurring: "M17 4.5l2.5 2.5L17 9.5M19.5 7H8a3.5 3.5 0 0 0-3.5 3.5v1M7 19.5L4.5 17 7 14.5M4.5 17H16a3.5 3.5 0 0 0 3.5-3.5v-1",
  settings:
    "M12 9.25a2.75 2.75 0 1 1 0 5.5 2.75 2.75 0 0 1 0-5.5ZM12 3.5l1.6 2.2 2.7-.5.6 2.7 2.4 1.3-1 2.5 1 2.6-2.4 1.3-.6 2.7-2.7-.5L12 20.5l-1.6-2.2-2.7.5-.6-2.7-2.4-1.3 1-2.6-1-2.5 2.4-1.3.6-2.7 2.7.5Z",
  play: "M8.5 6.5v11l9-5.5z",
  pause: "M8.5 6.5v11M15.5 6.5v11",
  stop: "M7 7h10v10H7z",
  check: "M6 12.5l4 4 8-9",
  plus: "M12 5.5v13M5.5 12h13",
  left: "M14.5 6l-6 6 6 6",
  right: "M9.5 6l6 6-6 6",
  down: "M6 9.5l6 6 6-6",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  search: "M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11ZM14.5 14.5l5 5",
  trash: "M5 7h14M10 4.5h4M7 7l.8 12.5h8.4L17 7M10.3 10.5v6M13.7 10.5v6",
  clock: "M12 4.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15ZM12 8v4.3l2.8 1.7",
  notes: "M6 5.5h12M6 10h12M6 14.5h8M6 19h5",
  grip: "M9.5 7h.01M14.5 7h.01M9.5 12h.01M14.5 12h.01M9.5 17h.01M14.5 17h.01",
  moon: "M18.5 14.5A7 7 0 0 1 9.5 5.5a7 7 0 1 0 9 9Z",
  sun: "M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2",
  undo: "M9 7.5L5 11.5l4 4M5.5 11.5h8a5 5 0 0 1 0 10h-2",
  eye: "M3.5 12s3-6 8.5-6 8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6ZM12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  sidebar: "M4.5 5.5h15v13h-15zM9.5 5.5v13",
  dots: "M6 12h.01M12 12h.01M18 12h.01",
  edit: "M5 19l1-4L15.5 5.5l3 3L9 18zM13.5 7.5l3 3",
  download: "M12 4.5v11M7 11l5 5 5-5M5 19.5h14",
  keyboard: "M3.5 7h17v10h-17zM7 10.5h.01M10.3 10.5h.01M13.7 10.5h.01M17 10.5h.01M8 14h8",
} as const

export type IconName = keyof typeof paths

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  const fill = name === "play" ? "currentColor" : "none"
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={name === "grip" || name === "dots" ? 2.6 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={paths[name]} />
    </svg>
  )
}
