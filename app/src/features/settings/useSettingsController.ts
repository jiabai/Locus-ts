import { useCallback, useState } from "react";
import { asrSettingsErrorMessage, uiMessage, type UiMessage } from "../../i18n/uiMessage";

import {
  clearAudioReviewCache,
  getAudioReviewCacheUsage,
  getLlmConfig,
  type AudioReviewCacheUsage,
} from "../../settingsClient";
import {
  clearInspirationProfile,
  getInsightPreferences,
  type InsightPreferenceState,
} from "../../insightPreferencesClient";
import type { DiagnosticExportController } from "../diagnostics/useDiagnosticExport";
import { revealFileInDirectory } from "../common/revealPath";
import { useLlmProvidersController } from "./useLlmProvidersController";

export type SettingsCategory = "basic" | "inspiration" | "storage" | "advanced" | "models";

export function useSettingsController(
  diagnosticExportController: DiagnosticExportController,
) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>("basic");
  const [settingsConfigPath, setSettingsConfigPath] = useState("");
  const [audioReviewCacheUsage, setAudioReviewCacheUsage] =
    useState<AudioReviewCacheUsage | null>(null);
  const [settingsInsightPreferences, setSettingsInsightPreferences] =
    useState<InsightPreferenceState | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<UiMessage | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  // Load the saved providers exactly while the Models section is on screen;
  // the section has no other refresh trigger.
  const llmProviders = useLlmProvidersController(
    settingsOpen && settingsCategory === "models",
  );

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  const openSettings = useCallback(async () => {
    setSettingsCategory("basic");
    setSettingsOpen(true);
    setSettingsLoading(true);
    setSettingsNotice(uiMessage("settings.notice.reading"));
    try {
      const [config, audioCacheUsage, insightPreferences] = await Promise.all([
        getLlmConfig(),
        getAudioReviewCacheUsage(),
        getInsightPreferences().catch(() => null),
      ]);
      setSettingsConfigPath(config.configPath);
      setAudioReviewCacheUsage(audioCacheUsage);
      setSettingsInsightPreferences(insightPreferences);
      setSettingsNotice(
        insightPreferences
          ? uiMessage("settings.notice.loadedAll")
          : uiMessage("settings.notice.loadedWithoutPreferences"),
      );
    } catch (error) {
      setSettingsNotice(asrSettingsErrorMessage(error, "settings.notice.loadFailed"));
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const clearAudioReviewCacheFromSettings = useCallback(async () => {
    setSettingsSaving(true);
    setSettingsNotice(null);
    try {
      const usage = await clearAudioReviewCache();
      setAudioReviewCacheUsage(usage);
      setSettingsNotice(uiMessage("settings.notice.cacheCleared"));
    } catch {
      setSettingsNotice(uiMessage("settings.notice.cacheClearFailed"));
    } finally {
      setSettingsSaving(false);
    }
  }, []);

  const locateSettingsConfigFile = useCallback(async () => {
    if (!settingsConfigPath) {
      setSettingsNotice(uiMessage("settings.notice.configPathUnavailable"));
      return;
    }

    try {
      await revealFileInDirectory(settingsConfigPath);
      setSettingsNotice(uiMessage("settings.notice.configLocated"));
    } catch {
      setSettingsNotice(uiMessage("settings.notice.configLocateFailed"));
    }
  }, [settingsConfigPath]);

  const clearProfileFromSettings = useCallback(async () => {
    setSettingsSaving(true);
    setSettingsNotice(null);
    try {
      const preferences = await clearInspirationProfile();
      setSettingsInsightPreferences(preferences);
      setSettingsNotice(uiMessage("settings.notice.profileCleared"));
    } catch {
      setSettingsNotice(uiMessage("settings.notice.profileClearFailed"));
    } finally {
      setSettingsSaving(false);
    }
  }, []);

  return {
    ...diagnosticExportController,
    settingsOpen,
    settingsCategory,
    settingsConfigPath,
    audioReviewCacheUsage,
    settingsInsightPreferences,
    settingsNotice,
    settingsLoading,
    settingsSaving,
    closeSettings,
    openSettings,
    setSettingsCategory,
    clearAudioReviewCacheFromSettings,
    clearProfileFromSettings,
    locateSettingsConfigFile,
    llmProviders,
  };
}

export type SettingsController = ReturnType<typeof useSettingsController>;
