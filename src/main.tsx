import "./dev/sweepInstall";
import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { trackStartupAssets } from "./lib/startupRetry";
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

const startup = trackStartupAssets();

// A failed lazy import must not leave a window blank, including the detached windows.
function StartupError() {
  const [retrying, setRetrying] = React.useState(false);
  const retry = async () => {
    setRetrying(true);
    startup.stop();
    await startup.refresh();
    window.location.reload();
  };

  return (
    <div className="ui-body flex h-screen flex-col items-center justify-center gap-3 bg-background text-foreground">
      <p role="alert">{i18n.t("app:app.errorApp")}</p>
      <button
        className="ui-focus rounded-lg bg-secondary px-4 py-2 disabled:opacity-60"
        disabled={retrying}
        aria-busy={retrying}
        onClick={retry}
      >
        {i18n.t("app:errorBoundary.retry")}
      </button>
    </div>
  );
}

async function start() {
  if (import.meta.env.DEV && view === "ui-gallery") {
    // Review page for the UI kit. The branch is removed from release bundles.
    const { default: UiGallery } = await import("./ui/gallery");
    root.render(<React.StrictMode><UiGallery /></React.StrictMode>);
  } else if (import.meta.env.DEV && view === "settings-harness") {
    // Review page for Settings with stubbed Tauri calls. Dev builds only.
    const { default: SettingsHarness } = await loadScreen("settings", import("./settings/harness"));
    root.render(<SettingsHarness />);
  } else if (view === "meeting-prompt") {
    // Its own tiny root. None of the app's hooks (global shortcuts, config sync) run here.
    const { MeetingPromptWindow } = await loadScreen("meetingPrompt", import("./meeting-prompt/MeetingPrompt"));
    root.render(<React.StrictMode><MeetingPromptWindow /></React.StrictMode>);
  } else if (view === "devlog") {
    // Subscribe to Tauri events independently and read from the shared devLogStore.
    const [{ DevLogFullPage }, { useDevLog }] = await Promise.all([
      import("./components/DevLogPanel"),
      import("./hooks/useDevLog"),
    ]);
    function DevLogWindow() {
      useDevLog();
      return <DevLogFullPage />;
    }
    root.render(<React.StrictMode><DevLogWindow /></React.StrictMode>);
  } else {
    // Allow Rust to reach the launcher SDK before the user can start a meeting.
    void registerAzureMaiSdk().catch(() => console.warn("Azure MAI Streaming SDK registration failed"));
    preloadForWindow();
    const { default: App } = await import("./App");
    root.render(<React.StrictMode><App /></React.StrictMode>);
  }
}

// A failed import can reject before its link dispatches error. Keep listening until Retry.
start().then(startup.stop, (error) => {
  console.error("CueTrace failed to start", error);
  root.render(<StartupError />);
});
