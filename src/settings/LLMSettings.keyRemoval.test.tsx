// Settings show credential presence and require an explicit action to delete the stored key.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));

const ipc = vi.hoisted(() => ({
  getApiKey: vi.fn(),
  storeApiKey: vi.fn(),
  deleteApiKey: vi.fn(),
  hasApiKey: vi.fn(),
}));

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cliAgentStatus: async () => ({ installed: false, binary_path: null, version: null, auth: null, npm_only: false, required_version: null }),
  cliAgentModels: async () => [],
  getAgentSessions: async () => [],
  testLLMConnection: async () => false,
  hasApiKey: (...a: unknown[]) => ipc.hasApiKey(...a),
  getApiKey: (...a: unknown[]) => ipc.getApiKey(...a),
  storeApiKey: (...a: unknown[]) => ipc.storeApiKey(...a),
  deleteApiKey: (...a: unknown[]) => ipc.deleteApiKey(...a),
  listModels: async () => [],
  listLocalSTTEngines: async () => [],
  getLLMProviders: async () => [],
}));

import { LLMSettings } from "./LLMSettings";
import { resetAgentStoreForTests } from "../stores/agentStore";
import { DEFAULT_CLI_AGENT_CONFIGS, useConfigStore } from "../stores/configStore";
import { useToastStore } from "../stores/toastStore";

const keyField = () => screen.getByLabelText("API key", { selector: "input" }) as HTMLInputElement;
const groqCard = () => screen.getByRole("button", { name: /^Groq\b/ });

describe("LLM API key field", () => {
  beforeEach(() => {
    resetAgentStoreForTests();
    useConfigStore.setState({
      llmProvider: "groq",
      llmModel: "llama-3.3-70b",
      lastModelByProvider: { groq: "llama-3.3-70b" },
      cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS,
      verifiedCloudProviders: ["groq"],
      customLlmBaseUrl: "",
    });
    ipc.getApiKey.mockReset().mockImplementation(async (p: string) => (p === "groq" ? "gsk-stored" : null));
    ipc.storeApiKey.mockReset().mockResolvedValue(undefined);
    ipc.deleteApiKey.mockReset().mockResolvedValue(undefined);
    ipc.hasApiKey.mockReset().mockImplementation(async (p: string) => p === "groq");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useToastStore.setState({ toasts: [] });
  });

  it("shows a stored key without requesting or rendering its value", async () => {
    render(<LLMSettings />);
    await waitFor(() => expect(ipc.hasApiKey).toHaveBeenCalledWith("groq"));
    expect(keyField()).toHaveValue("");
    expect(ipc.getApiKey).not.toHaveBeenCalled();
  });

  it("removes the stored key when Clear is pressed", async () => {
    render(<LLMSettings />);
    await screen.findByRole("button", { name: "Clear" });
    await waitFor(() => expect(groqCard()).toHaveAttribute("aria-label", expect.stringContaining("ready")));

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(ipc.deleteApiKey).toHaveBeenCalledWith("groq"));
    expect(ipc.storeApiKey).not.toHaveBeenCalled();
    await waitFor(() => expect(groqCard()).not.toHaveAttribute("aria-label", expect.stringContaining("ready")));
    expect(useConfigStore.getState().verifiedCloudProviders).not.toContain("groq");
  });

  it("keeps the key when the field is empty only because the key could not be read", async () => {
    ipc.hasApiKey.mockReset().mockRejectedValue(new Error("keyring locked"));
    render(<LLMSettings />);
    await waitFor(() => expect(ipc.hasApiKey).toHaveBeenCalledWith("groq"));

    fireEvent.focus(keyField());
    fireEvent.blur(keyField());

    await new Promise((r) => setTimeout(r, 0));
    expect(ipc.deleteApiKey).not.toHaveBeenCalled();
    expect(useConfigStore.getState().verifiedCloudProviders).toContain("groq");
  });

  it("still saves a key that was typed", async () => {
    render(<LLMSettings />);
    await screen.findByRole("button", { name: "Clear" });

    fireEvent.change(keyField(), { target: { value: "gsk-new" } });
    fireEvent.blur(keyField());

    await waitFor(() => expect(ipc.storeApiKey).toHaveBeenCalledWith("groq", "gsk-new"));
    expect(ipc.deleteApiKey).not.toHaveBeenCalled();
  });

  it("says so when the key cannot be removed, and keeps the provider ready", async () => {
    ipc.deleteApiKey.mockRejectedValue(new Error("keyring locked"));
    render(<LLMSettings />);
    await screen.findByRole("button", { name: "Clear" });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("Failed to remove API key"));
    expect(useConfigStore.getState().verifiedCloudProviders).toContain("groq");
  });
});
