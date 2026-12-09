import fs from "fs";
import { resolveWritableDataFile } from "../utils/storagePath";

export interface UserWorkspacePreferences {
  enabledFeatures?: Record<string, boolean>;
  interfaceMode?: "simple" | "advanced";
  theme?: "dark" | "light";
  locationName?: string;
  scanSpeed?: "ultra" | "fast" | "normal";
  customNames?: Record<string, string>;
  customVendors?: Record<string, string>;
  customLocations?: Record<string, string>;
  updatedAt?: string;
}

const PREFS_FILE = resolveWritableDataFile("user-preferences.json");

function readAllPrefs(): Record<string, UserWorkspacePreferences> {
  if (!fs.existsSync(PREFS_FILE)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(PREFS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeAllPrefs(data: Record<string, UserWorkspacePreferences>): void {
  try {
    fs.writeFileSync(PREFS_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to save user-preferences.json:", err);
  }
}

export function getUserPreferences(userId: string): UserWorkspacePreferences {
  const all = readAllPrefs();
  return all[userId] || {};
}

export function updateUserPreferences(
  userId: string,
  patch: Partial<UserWorkspacePreferences>
): UserWorkspacePreferences {
  const all = readAllPrefs();
  const current = all[userId] || {};
  const next: UserWorkspacePreferences = {
    ...current,
    ...(patch.enabledFeatures && typeof patch.enabledFeatures === "object"
      ? { enabledFeatures: patch.enabledFeatures }
      : {}),
    ...(patch.interfaceMode === "simple" || patch.interfaceMode === "advanced"
      ? { interfaceMode: patch.interfaceMode }
      : {}),
    ...(patch.theme === "dark" || patch.theme === "light"
      ? { theme: patch.theme }
      : {}),
    ...(typeof patch.locationName === "string"
      ? { locationName: patch.locationName.slice(0, 120) }
      : {}),
    ...(patch.scanSpeed === "ultra" || patch.scanSpeed === "fast" || patch.scanSpeed === "normal"
      ? { scanSpeed: patch.scanSpeed }
      : {}),
    ...(patch.customNames && typeof patch.customNames === "object"
      ? { customNames: patch.customNames }
      : {}),
    ...(patch.customVendors && typeof patch.customVendors === "object"
      ? { customVendors: patch.customVendors }
      : {}),
    ...(patch.customLocations && typeof patch.customLocations === "object"
      ? { customLocations: patch.customLocations }
      : {}),
    updatedAt: new Date().toISOString()
  };

  all[userId] = next;
  writeAllPrefs(all);
  return next;
}
