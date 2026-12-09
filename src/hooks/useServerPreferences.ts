import { useEffect, useRef, useCallback } from 'react';
import { apiFetch } from '../utils/apiAuthInterceptor';

export interface SyncedWorkspacePreferences {
  enabledFeatures?: Record<string, boolean>;
  interfaceMode?: 'simple' | 'advanced';
  theme?: 'dark' | 'light';
  locationName?: string;
  scanSpeed?: 'ultra' | 'fast' | 'normal';
  customNames?: Record<string, string>;
  customVendors?: Record<string, string>;
  customLocations?: Record<string, string>;
}

interface UseServerPreferencesArgs {
  authToken: string | null;
  onHydratePreferences: (prefs: SyncedWorkspacePreferences) => void;
}

export function useServerPreferences({ authToken, onHydratePreferences }: UseServerPreferencesArgs) {
  const hydratedRef = useRef<boolean>(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<SyncedWorkspacePreferences>({});
  const hydrateCbRef = useRef(onHydratePreferences);
  hydrateCbRef.current = onHydratePreferences;

  useEffect(() => {
    if (!authToken) {
      hydratedRef.current = false;
      return;
    }

    let cancelled = false;
    apiFetch('/api/preferences')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !data.preferences) return;
        hydratedRef.current = true;
        hydrateCbRef.current(data.preferences);
      })
      .catch(() => {
        hydratedRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, [authToken]);

  const syncPreferencePatch = useCallback(
    (patch: SyncedWorkspacePreferences) => {
      if (!authToken) return;
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(() => {
        const payload = { ...pendingPatchRef.current };
        pendingPatchRef.current = {};
        apiFetch('/api/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(() => {
          // Offline or transient network issue; localStorage preserves immediate state
        });
      }, 300);
    },
    [authToken]
  );

  return { syncPreferencePatch, isServerHydrated: hydratedRef.current };
}
