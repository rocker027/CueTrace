import "./dev/sweepInstall";
import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { installFrontendLogging } from "./lib/logger";
import { registerAzureMaiSdk } from "./lib/azureMaiBridge";
import i18n from "./i18n";
import { loadScreen } from "./i18n/screens";
import { preloadForWindow } from "./lazyViews";
import { installContextMenu } from "./ui/installContextMenu";

// Check if this window was opened as a detached DevLog view
const params = new URLSearchParams(window.location.search);
const view = params.get("view");

installFrontendLogging();
// No WebView menu in any window; the app draws its own (see ui/appContextMenu.ts).
installContextMenu();
const root = ReactDOM.createRoot(document.getElementById("root")!);

// A failed lazy import must not leave a window blank, including the detached windows.
function showStartupError(error: unknown) {
  console.error("CueTrace failed to start", error);
  root.render(
    <div className="ui-body flex h-screen flex-col items-center justify-center gap-3 bg-background text-foreground">
      <p role="alert">{i18n.t("app:app.errorApp")}</p>
      <button className="ui-focus rounded-lg bg-secondary px-4 py-2" onClick={() => window.location.reload()}>
        {i18n.t("app:errorBoundary.retry")}
      </button>
    </div>,
  );
}

if (import.meta.env.DEV && view === "ui-gallery") {
  // Review page for the UI kit. Dev builds only: the branch is removed from release bundles.
  import("./ui/gallery").then(({ default: UiGallery }) => {
    root.render(
      <React.StrictMode>
        <UiGallery />
      </React.StrictMode>
    );
  }).catch(showStartupError);
} else if (import.meta.env.DEV && view === "settings-harness") {
  // Review page: the Settings screen with stubbed Tauri calls, for screenshots. Dev builds only.
  loadScreen("settings", import("./settings/harness")).then(({ default: SettingsHarness }) => {
    root.render(<SettingsHarness />);
  }).catch(showStartupError);
} else if (view === "meeting-prompt") {
  // Meeting detection prompt: its own tiny root, none of the app's hooks
  // (global shortcuts, config sync) run in this window.
  loadScreen("meetingPrompt", import("./meeting-prompt/MeetingPrompt")).then(({ MeetingPromptWindow }) => {
    root.render(
      <React.StrictMode>
        <MeetingPromptWindow />
      </React.StrictMode>
    );
  }).catch(showStartupError);
} else if (view === "devlog") {
  // Render only the DevLog in this window — it subscribes to Tauri events
  // independently and reads from the shared devLogStore.
  Promise.all([import("./components/DevLogPanel"), import("./hooks/useDevLog")]).then(
    ([{ DevLogFullPage }, { useDevLog }]) => {
      function DevLogWindow() {
        useDevLog();
        return <DevLogFullPage />;
      }
      root.render(
        <React.StrictMode>
          <DevLogWindow />
        </React.StrictMode>
      );
    },
  ).catch(showStartupError);
} else {
  // Allow Rust to reach the launcher SDK before the user can start a meeting.
  void registerAzureMaiSdk().catch(() => console.warn("Azure MAI Streaming SDK registration failed"));
  preloadForWindow();
  import("./App").then(({ default: App }) => {
    root.render(<React.StrictMode><App /></React.StrictMode>);
  }).catch(showStartupError);
}
