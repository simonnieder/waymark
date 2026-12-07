/** The UI's word for a goal. The server and API call them quests; change it here to rename it everywhere in the UI. */
export const AIM = { one: "aim", many: "aims" } as const

/** Label for time and tasks without an aim. One place, so every view says the same thing. */
export const NO_AIM = "Other"

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
