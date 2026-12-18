import { useState } from "react";

import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import type { Preferences } from "../../mygo";

/**
 * Saves preferences and reloads the bootstrap state. The returned busy state
 * covers only the request and resets after the save finishes.
 */
export function useSettingsSave(onReload: () => void) {
  const [busy, setBusy] = useState(false);
  const savePref = async (pref: Preferences): Promise<boolean> => {
    setBusy(true);
    try {
      await api.setPreferences(pref);
      onReload();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, setBusy, savePref };
}
