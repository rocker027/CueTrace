import { lazy } from "react";
import { loadNamespaces } from "./i18n";
import { loadScreen, SHARED_NAMESPACES } from "./i18n/screens";

// Each window loads only what it shows. A first run skips the launcher entirely.
// Each loader brings the screen's text catalogs with its code (src/i18n/screens.ts).

const loaders = {
  launcher: () => loadScreen("launcher", import("./launcher/LauncherView")),
  overlay: () => loadScreen("overlay", import("./overlay/OverlayView")),
  settings: () => loadScreen("settings", import("./settings/SettingsOverlay")),
  wizard: () => loadScreen("wizard", import("./components/wizard/FirstRunWizard")),
  updateDialog: () => loadScreen("updateDialog", import("./components/UpdateDialog")),
  starPrompt: () => loadScreen("starPrompt", import("./components/StarPrompt")),
  selectionToolbar: () => loadScreen("selectionToolbar", import("./components/SelectionToolbar")),
  resizeHandles: () => loadScreen("resizeHandles", import("./overlay/OverlayResizeHandles")),
  demoPicker: () => loadScreen("demoPicker", import("./demo/DemoPicker")),
  demoBadge: () => loadScreen("demoBadge", import("./demo/DemoBadge")),
};

export const LauncherView = lazy(() => loaders.launcher().then((m) => ({ default: m.LauncherView })));
export const OverlayView = lazy(() => loaders.overlay().then((m) => ({ default: m.OverlayView })));
export const SettingsOverlay = lazy(() => loaders.settings().then((m) => ({ default: m.SettingsOverlay })));
export const FirstRunWizard = lazy(() => loaders.wizard().then((m) => ({ default: m.FirstRunWizard })));
export const UpdateDialog = lazy(() => loaders.updateDialog().then((m) => ({ default: m.UpdateDialog })));
export const StarPrompt = lazy(() => loaders.starPrompt().then((m) => ({ default: m.StarPrompt })));
export const SelectionToolbar = lazy(() => loaders.selectionToolbar().then((m) => ({ default: m.SelectionToolbar })));
export const OverlayResizeHandles = lazy(() => loaders.resizeHandles().then((m) => ({ default: m.OverlayResizeHandles })));
export const DemoPicker = lazy(() => loaders.demoPicker().then((m) => ({ default: m.DemoPicker })));
export const DemoBadge = lazy(() => loaders.demoBadge().then((m) => ({ default: m.DemoBadge })));

/** The label of this window, known synchronously in the Tauri shell (empty in a browser or a test). */
export function currentWindowLabel(): string {
  try {
    const meta = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
    return meta?.metadata?.currentWindow?.label ?? "";
  } catch {
    return "";
  }
}

const ignorePreloadError = () => {}; // The actual view reports any failure through its error boundary.

/** Keep the hidden meeting surface warm. The launcher waits for config to distinguish setup from home. */
export function preloadForWindow(label: string = currentWindowLabel()): void {
  if (label === "overlay") {
    void loaders.overlay().catch(ignorePreloadError);
    void loaders.resizeHandles().catch(ignorePreloadError);
  } else {
    void loadNamespaces(SHARED_NAMESPACES).catch(ignorePreloadError);
  }
}

/** Mouse and keyboard intent both give the settings view a head start. */
export function preloadSettings() {
  void loaders.settings().catch(ignorePreloadError);
}
