import { setOverlay } from "../state.ts"
import { AIM, cap } from "../words.ts"
import { openCommandBar } from "../views/CommandBar.tsx"
import { toggleSettings } from "../views/SettingsSheet.tsx"
import { Icon } from "./Icon.tsx"

/**
 * Phone only (CSS hides it elsewhere): search, aims and settings as small buttons in the day and
 * calendar headers, so the tab bar can keep to four tabs.
 */
export function PhoneTools() {
  return (
    <span className="ptools" role="toolbar" aria-label="Tools">
      <button type="button" aria-label="Search" onClick={openCommandBar}>
        <Icon name="search" />
      </button>
      <button type="button" aria-label={cap(AIM.many)} onClick={() => setOverlay("aims")}>
        <Icon name="quests" />
      </button>
      <button type="button" aria-label="Settings" onClick={() => toggleSettings(true)}>
        <Icon name="settings" />
      </button>
    </span>
  )
}
