export const DESKTOP_TABS = ["overview", "harnesses", "activity", "servers", "projects", "plugins", "skills", "settings"] as const;

export type DesktopTab = (typeof DESKTOP_TABS)[number];

export interface DesktopSettings {
  autoUpdateEnabled: boolean;
  startOnLoginEnabled: boolean;
  errorNotificationsEnabled: boolean;
  activeTab?: DesktopTab;
}

export type DesktopSettingsPatch = Partial<DesktopSettings>;

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  autoUpdateEnabled: true,
  startOnLoginEnabled: true,
  errorNotificationsEnabled: true,
  activeTab: "overview"
};
