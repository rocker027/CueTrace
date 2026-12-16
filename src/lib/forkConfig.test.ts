import { describe, expect, it } from "vitest";
import tauriConf from "../../src-tauri/tauri.conf.json";
import linuxConf from "../../src-tauri/tauri.linux.conf.json";
import macConf from "../../src-tauri/tauri.macos.conf.json";
import windowsConf from "../../src-tauri/tauri.windows.conf.json";
import license from "../../LICENSE?raw";
import { AUTOMATIC_UPDATE_CHECKS, RELEASES_URL } from "../hooks/useUpdater";
import { changelogUrl } from "./changelog";
import { APP_NEW_ISSUE_URL, APP_REPO_URL } from "./links";

// CueTrace is a fork of NexQ: it must never pull NexQ's releases over itself,
// share CueTrace's data folder or install location, or send its users to CueTrace.
describe("fork configuration", () => {
  it("runs under its own identifier and product name", () => {
    expect(tauriConf.identifier).toBe("com.cuetrace.app");
    // productName names the install folder, the uninstall key, the login item
    // and the macOS bundle: as CueTrace it would replace upstream's install.
    expect(tauriConf.productName).toBe("CueTrace");
  });

  it("has no updater endpoint, trusts no update key and never checks on its own", () => {
    expect(tauriConf.plugins.updater.endpoints).toEqual([]);
    // Upstream's minisign key is not trusted: a release feed needs CueTrace's own key pair.
    expect(tauriConf.plugins.updater.pubkey).toBe("");
    expect(AUTOMATIC_UPDATE_CHECKS).toBe(false);
    // No platform build makes update archives that no CueTrace build could verify.
    for (const conf of [tauriConf, macConf, windowsConf, linuxConf]) {
      expect(conf.bundle.createUpdaterArtifacts).toBe(false);
    }
  });

  it("ships the MIT notice of NexQ with every platform's build", () => {
    for (const conf of [macConf, windowsConf, linuxConf]) {
      expect(conf.bundle.resources).toMatchObject({
        "../LICENSE": "LICENSE",
        "../THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md",
      });
    }
    expect(license).toContain("Copyright (c) 2026 Vahid Alizadeh");
    expect(license).toContain("Copyright (c) 2026 CueTrace contributors");
    expect(license).toContain("The above copyright notice and this permission notice shall be included in all");
    expect(tauriConf.bundle.license).toBe("MIT");
    expect(tauriConf.bundle.publisher).toBe("CueTrace");
    expect(tauriConf.bundle.copyright).toContain("Vahid Alizadeh");
    expect(tauriConf.bundle.copyright).toContain("CueTrace");
  });

  it("links to the fork's own pages, never upstream's", () => {
    for (const url of [APP_REPO_URL, APP_NEW_ISSUE_URL, RELEASES_URL, changelogUrl("3.9.0")]) {
      expect(url).toContain("rocker027/CueTrace");
      expect(url).not.toContain("naxhq");
    }
  });

  it("disables global Tauri injection and enforces a strict CSP", () => {
    expect(tauriConf.app.withGlobalTauri).toBe(false);
    const csp = tauriConf.app.security.csp;
    expect(typeof csp).toBe("string");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
  });
});
