import { useState } from "react";

import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import type { Preferences } from "../../mygo";

/**
 * Saves preferences and waits for the bootstrap reload. The returned busy
 * state covers both requests and resets after the reload finishes.
 */
export function useSettingsSave(onReload: () => void | Promise<void>) {
  const [busy, setBusy] = useState(false);
  const savePref = async (pref: Preferences): Promise<boolean> => {
    setBusy(true);
    try {
      await api.setPreferences(pref);
      await onReload();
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
