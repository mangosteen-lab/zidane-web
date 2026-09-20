/**
 * Choosing the zone the console writes times in.
 *
 * Beside the theme switch, because it is the same kind of setting: how this browser
 * draws what the account already holds. A native `<select>` rather than a dialog — the
 * list is long, and type-to-jump in a real select beats any listbox worth writing.
 */

import { useMemo } from "react";
import { browserZone, offsetLabel, setTimezone, useTimezone, zoneNames } from "../lib/timezone";
import { Icon } from "./icons";

/** `Asia/Shanghai` → `Shanghai`, which is the half anybody scans for. */
function place(zone: string): string {
  return zone.split("/").slice(1).join(" / ").replace(/_/g, " ") || zone;
}

export function TimezoneSelect() {
  const preference = useTimezone();
  // Offsets are the same for everything in the list until the clocks change, and asking
  // ~400 zones costs enough to be worth doing once rather than on every render.
  const options = useMemo(() => {
    const now = Date.now();
    return zoneNames().map((zone) => ({
      zone,
      label: `${place(zone)} · ${offsetLabel(now, zone)}`,
    })).sort((left, right) => left.label.localeCompare(right.label));
  }, []);

  return <label className="timezone-select" title="How times are shown in this browser">
    <Icon name="clock" />
    <select
      value={preference}
      aria-label="Timezone"
      onChange={(event) => setTimezone(event.target.value)}
    >
      <option value="">System · {place(browserZone())}</option>
      {options.map((option) => <option key={option.zone} value={option.zone}>{option.label}</option>)}
    </select>
  </label>;
}
