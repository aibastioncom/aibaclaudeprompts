import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';

import { api, TrackingMode } from './api';

// The app's one global preference: which usage-tracking mode the UI
// foregrounds. The backend owns the durable copy (GET/PUT /settings); we
// cache it in localStorage for instant paint and revalidate on mount. This
// is the first shared context in the app — keep it minimal.

const STORAGE_KEY = 'aibaclaudeprompts.tracking_mode';

function loadCachedMode(): TrackingMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v === 'api' || v === 'subscription') return v;
    }
  } catch {
    // ignore (private mode / SSR)
  }
  return 'api';
}

function cacheMode(mode: TrackingMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // ignore
  }
}

type SettingsContextValue = {
  trackingMode: TrackingMode;
  setTrackingMode: (mode: TrackingMode) => Promise<void>;
  saving: boolean;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [trackingMode, setMode] = useState<TrackingMode>(loadCachedMode);
  const [saving, setSaving] = useState(false);

  // Revalidate from the backend (source of truth) after first paint.
  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setMode(s.tracking_mode);
        cacheMode(s.tracking_mode);
      })
      .catch(() => {
        // Offline / backend down: keep the cached value.
      });
  }, []);

  const setTrackingMode = useCallback(async (mode: TrackingMode) => {
    // Optimistic: update + cache immediately, then persist.
    setMode(mode);
    cacheMode(mode);
    setSaving(true);
    try {
      const s = await api.updateSettings(mode);
      setMode(s.tracking_mode);
      cacheMode(s.tracking_mode);
    } finally {
      setSaving(false);
    }
  }, []);

  return (
    <SettingsContext.Provider value={{ trackingMode, setTrackingMode, saving }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return ctx;
}
