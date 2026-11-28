import { beforeEach, describe, expect, test, vi } from "vitest";
import type {
  AudioReviewCacheUsage,
  LlmConfig,
} from "../../settingsClient";
import type { InsightPreferenceState } from "../../insightPreferencesClient";
import type { SettingsController } from "./useSettingsController";
import type { DiagnosticExportController } from "../diagnostics/useDiagnosticExport";

type StateUpdater<T> = T | ((current: T) => T);

type HookHarness = {
  resetRender: () => void;
  useCallback: <T extends (...args: never[]) => unknown>(callback: T) => T;
  useState: <T>(initialValue: T | (() => T)) => [T, (next: StateUpdater<T>) => void];
  useEffect: (run: () => void, deps?: readonly unknown[]) => void;
};

const mocks = vi.hoisted(() => ({
  clearAudioReviewCache: vi.fn<() => Promise<AudioReviewCacheUsage>>(),
  clearInspirationProfile: vi.fn<() => Promise<InsightPreferenceState>>(),
  getAudioReviewCacheUsage: vi.fn<() => Promise<AudioReviewCacheUsage>>(),
  getInsightPreferences: vi.fn<() => Promise<InsightPreferenceState>>(),
  getLlmConfig: vi.fn<() => Promise<LlmConfig>>(),
  revealItemInDir: vi.fn<(path: string) => Promise<void>>(),
}));

vi.mock("../../settingsClient", () => ({
  clearAudioReviewCache: mocks.clearAudioReviewCache,
  getAudioReviewCacheUsage: mocks.getAudioReviewCacheUsage,
  getLlmConfig: mocks.getLlmConfig,
}));

vi.mock("../../insightPreferencesClient", () => ({
  clearInspirationProfile: mocks.clearInspirationProfile,
  getInsightPreferences: mocks.getInsightPreferences,
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  revealItemInDir: mocks.revealItemInDir,
}));

function createHookHarness(): HookHarness {
  const states: unknown[] = [];
  let cursor = 0;

  return {
    resetRender: () => {
      cursor = 0;
    },
    useCallback: (callback) => callback,
    useEffect: () => undefined,
    useState: <T,>(initialValue: T | (() => T)) => {
      const stateIndex = cursor;
      cursor += 1;
      if (states.length <= stateIndex) {
        states[stateIndex] =
          typeof initialValue === "function"
            ? (initialValue as () => T)()
            : initialValue;
      }
      const setState = (next: StateUpdater<T>) => {
        states[stateIndex] =
          typeof next === "function"
            ? (next as (current: T) => T)(states[stateIndex] as T)
            : next;
      };
      return [states[stateIndex] as T, setState];
    },
  };
}

function createLlmConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    outputDir: "D:/Locus/outputs",
    asrModel: "iic/SenseVoiceSmall-onnx",
    configPath: "D:/Locus/app-data/app-settings.json",
    ...overrides,
  };
}

function createAudioCacheUsage(
  overrides: Partial<AudioReviewCacheUsage> = {},
): AudioReviewCacheUsage {
  return {
    sizeBytes: 4096,
    cachePath: "D:/Locus/app-cache/.app-audio-review",
    ...overrides,
  };
}

function createInsightPreferences(
  overrides: Partial<InsightPreferenceState> = {},
): InsightPreferenceState {
  return {
    profile: null,
    profileSkipped: false,
    profileStatus: "missing",
    profileError: null,
    defaultGenerationPreferences: null,
    preferencesPath: "D:/Locus/app-data/insight-preferences.json",
    ...overrides,
  };
}

function mockSettingsLoad(options: {
  config?: LlmConfig;
  audioCacheUsage?: AudioReviewCacheUsage;
  insightPreferences?: InsightPreferenceState;
  insightPreferenceError?: Error;
} = {}) {
  const config = options.config ?? createLlmConfig();
  const audioCacheUsage = options.audioCacheUsage ?? createAudioCacheUsage();
  const insightPreferences = options.insightPreferences ?? createInsightPreferences();

  mocks.getLlmConfig.mockResolvedValueOnce(config);
  mocks.getAudioReviewCacheUsage.mockResolvedValueOnce(audioCacheUsage);
  if (options.insightPreferenceError) {
    mocks.getInsightPreferences.mockRejectedValueOnce(options.insightPreferenceError);
  } else {
    mocks.getInsightPreferences.mockResolvedValueOnce(insightPreferences);
  }

  return { audioCacheUsage, config, insightPreferences };
}

const diagnosticExportController: DiagnosticExportController = {
  diagnosticExportBusy: false,
  diagnosticExportNotice: null,
  exportDiagnostics: vi.fn(async () => undefined),
};

async function createController(): Promise<{
  render: () => SettingsController;
}> {
  const harness = createHookHarness();
  vi.doMock("react", () => ({
    useCallback: harness.useCallback,
    useState: harness.useState,
    useEffect: harness.useEffect,
  }));
  const { useSettingsController } = await import("./useSettingsController");

  return {
    render: () => {
      harness.resetRender();
      return useSettingsController(diagnosticExportController);
    },
  };
}

describe("useSettingsController", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const mock of Object.values(mocks)) {
      mock.mockReset();
    }
  });

  test("exposes the shared diagnostic export capability without coupling settings busy state", async () => {
    const shared: DiagnosticExportController = {
      diagnosticExportBusy: true,
      diagnosticExportNotice: { messageCode: "diagnostics.notice.exported" },
      exportDiagnostics: vi.fn(async () => undefined),
    };
    const harness = createHookHarness();
    vi.doMock("react", () => ({
      useCallback: harness.useCallback,
      useState: harness.useState,
      useEffect: harness.useEffect,
    }));
    const { useSettingsController } = await import("./useSettingsController");

    harness.resetRender();
    const controller = useSettingsController(shared);

    expect(controller.diagnosticExportBusy).toBe(true);
    expect(controller.diagnosticExportNotice).toBe(shared.diagnosticExportNotice);
    expect(controller.exportDiagnostics).toBe(shared.exportDiagnostics);
    expect(controller.settingsLoading).toBe(false);
    expect(controller.settingsSaving).toBe(false);
  });

  test("opens settings and loads config, cache usage, and insight preferences", async () => {
    const { audioCacheUsage, config, insightPreferences } = mockSettingsLoad();
    const { render } = await createController();

    let controller = render();
    expect(controller.settingsOpen).toBe(false);
    expect(controller.settingsLoading).toBe(false);

    const load = controller.openSettings();
    controller = render();
    expect(controller.settingsOpen).toBe(true);
    expect(controller.settingsLoading).toBe(true);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.reading" });

    await load;
    controller = render();
    expect(mocks.getLlmConfig).toHaveBeenCalledTimes(1);
    expect(mocks.getAudioReviewCacheUsage).toHaveBeenCalledTimes(1);
    expect(mocks.getInsightPreferences).toHaveBeenCalledTimes(1);
    expect(controller.settingsOpen).toBe(true);
    expect(controller.settingsLoading).toBe(false);
    expect(controller.settingsConfigPath).toBe(config.configPath);
    expect(controller.audioReviewCacheUsage).toEqual(audioCacheUsage);
    expect(controller.settingsInsightPreferences).toEqual(insightPreferences);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.loadedAll" });
  });

  test("keeps base settings available when insight preferences fail to load", async () => {
    const { audioCacheUsage, config } = mockSettingsLoad({
      insightPreferenceError: new Error("preferences unavailable"),
    });
    const { render } = await createController();

    let controller = render();
    await controller.openSettings();
    controller = render();

    expect(controller.settingsLoading).toBe(false);
    expect(controller.settingsConfigPath).toBe(config.configPath);
    expect(controller.audioReviewCacheUsage).toEqual(audioCacheUsage);
    expect(controller.settingsInsightPreferences).toBeNull();
    expect(controller.settingsNotice).toEqual({
      messageCode: "settings.notice.loadedWithoutPreferences",
    });
  });

  test("surfaces config load failures and resets loading state", async () => {
    mocks.getLlmConfig.mockRejectedValueOnce(new Error("config unavailable"));
    mocks.getAudioReviewCacheUsage.mockResolvedValueOnce(createAudioCacheUsage());
    mocks.getInsightPreferences.mockResolvedValueOnce(createInsightPreferences());
    const { render } = await createController();

    let controller = render();
    const load = controller.openSettings();
    controller = render();
    expect(controller.settingsOpen).toBe(true);
    expect(controller.settingsLoading).toBe(true);

    await load;
    controller = render();

    expect(controller.settingsLoading).toBe(false);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.loadFailed" });
    expect(JSON.stringify(controller.settingsNotice)).not.toContain("config unavailable");
  });

  test("surfaces audio cache usage load failures and resets loading state", async () => {
    mocks.getLlmConfig.mockResolvedValueOnce(createLlmConfig());
    mocks.getAudioReviewCacheUsage.mockRejectedValueOnce(new Error("cache unavailable"));
    mocks.getInsightPreferences.mockResolvedValueOnce(createInsightPreferences());
    const { render } = await createController();

    let controller = render();
    const load = controller.openSettings();
    controller = render();
    expect(controller.settingsLoading).toBe(true);

    await load;
    controller = render();

    expect(controller.settingsLoading).toBe(false);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.loadFailed" });
  });

  test("clears audio review cache and refreshes cache usage", async () => {
    const clearedUsage = createAudioCacheUsage({ sizeBytes: 0 });
    mocks.clearAudioReviewCache.mockResolvedValueOnce(clearedUsage);
    const { render } = await createController();

    let controller = render();
    await controller.clearAudioReviewCacheFromSettings();
    controller = render();

    expect(mocks.clearAudioReviewCache).toHaveBeenCalledTimes(1);
    expect(controller.settingsSaving).toBe(false);
    expect(controller.audioReviewCacheUsage).toEqual(clearedUsage);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.cacheCleared" });
  });

  test("surfaces audio cache clear failures and resets saving state", async () => {
    mocks.clearAudioReviewCache.mockRejectedValueOnce(new Error("permission denied"));
    const { render } = await createController();

    let controller = render();
    const clearCache = controller.clearAudioReviewCacheFromSettings();
    controller = render();
    expect(controller.settingsSaving).toBe(true);

    await clearCache;
    controller = render();

    expect(mocks.clearAudioReviewCache).toHaveBeenCalledTimes(1);
    expect(controller.settingsSaving).toBe(false);
    expect(controller.settingsNotice).toEqual({
      messageCode: "settings.notice.cacheClearFailed",
    });
  });

  test("locates the settings config file when a path is loaded", async () => {
    const { config } = mockSettingsLoad();
    mocks.revealItemInDir.mockResolvedValueOnce();
    const { render } = await createController();

    let controller = render();
    await controller.locateSettingsConfigFile();
    controller = render();
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();
    expect(controller.settingsNotice).toEqual({
      messageCode: "settings.notice.configPathUnavailable",
    });

    await controller.openSettings();
    controller = render();
    await controller.locateSettingsConfigFile();
    controller = render();

    expect(mocks.revealItemInDir).toHaveBeenCalledWith(config.configPath);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.configLocated" });
  });

  test("surfaces settings config locate failures", async () => {
    const { config } = mockSettingsLoad();
    mocks.revealItemInDir.mockRejectedValueOnce(new Error("shell unavailable"));
    const { render } = await createController();

    let controller = render();
    await controller.openSettings();
    controller = render();
    await controller.locateSettingsConfigFile();
    controller = render();

    expect(mocks.revealItemInDir).toHaveBeenCalledWith(config.configPath);
    expect(controller.settingsNotice).toEqual({
      messageCode: "settings.notice.configLocateFailed",
    });
  });

  test("clears inspiration profile from settings and refreshes preference state", async () => {
    const clearedPreferences = createInsightPreferences({
      profileSkipped: false,
      profileStatus: "missing",
      preferencesPath: "D:/Locus/app-data/cleared-preferences.json",
    });
    mocks.clearInspirationProfile.mockResolvedValueOnce(clearedPreferences);
    const { render } = await createController();

    let controller = render();
    await controller.clearProfileFromSettings();
    controller = render();

    expect(mocks.clearInspirationProfile).toHaveBeenCalledTimes(1);
    expect(controller.settingsSaving).toBe(false);
    expect(controller.settingsInsightPreferences).toEqual(clearedPreferences);
    expect(controller.settingsNotice).toEqual({ messageCode: "settings.notice.profileCleared" });
  });

  test("surfaces inspiration profile clear failures and resets saving state", async () => {
    mocks.clearInspirationProfile.mockRejectedValueOnce(new Error("profile locked"));
    const { render } = await createController();

    let controller = render();
    const clearProfile = controller.clearProfileFromSettings();
    controller = render();
    expect(controller.settingsSaving).toBe(true);

    await clearProfile;
    controller = render();

    expect(mocks.clearInspirationProfile).toHaveBeenCalledTimes(1);
    expect(controller.settingsSaving).toBe(false);
    expect(controller.settingsNotice).toEqual({
      messageCode: "settings.notice.profileClearFailed",
    });
  });
});
