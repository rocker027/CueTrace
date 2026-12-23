import { useEffect, useState } from "react";
import { CheckCircle, Info, Loader2, Mic, Server } from "lucide-react";
import { listAudioDevices } from "../../lib/ipc";
import type { AudioDeviceList } from "../../lib/types";
import { useT } from "../../i18n";

export interface DetectionResult {
  audioDevices: AudioDeviceList | null;
  ollamaRunning: boolean;
  ollamaModels: string[];
  lmStudioRunning: boolean;
  lmStudioModels: string[];
}

async function localModels(service: "ollama" | "studio", signal: AbortSignal): Promise<string[] | null> {
  const ollama = service === "ollama";
  const url = ollama ? "http://localhost:11434/api/tags" : "http://localhost:1234/v1/models";
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return null;
    const data = await response.json();
    const models = ollama ? data.models : data.data;
    const key = ollama ? "name" : "id";
    return Array.isArray(models) ? models.map((model) => model[key]) : [];
  } catch {
    // Local models are optional. The setup can continue without either service.
    return null;
  }
}

export function WelcomeStep({ onDetectionComplete }: { onDetectionComplete: (result: DetectionResult) => void }) {
  const t = useT("wizard");
  // undefined: still checking. null: no answer. An empty array is a running server with no models.
  const [audio, setAudio] = useState<AudioDeviceList | null>();
  const [ollama, setOllama] = useState<string[] | null>();
  const [studio, setStudio] = useState<string[] | null>();

  useEffect(() => {
    let closed = false;
    const controller = new AbortController();
    const { signal } = controller;
    // Native device enumeration cannot be aborted. Bound its wait as well as the two local requests.
    const deadline = new Promise<null>((resolve) => {
      signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    const timer = setTimeout(() => controller.abort(), 3000);

    async function check<T>(task: Promise<T | null>, show: (value: T | null) => void) {
      const value = await Promise.race([task, deadline]);
      if (!closed) show(value);
      return value;
    }

    async function detect() {
      if (closed) return;
      const [audioDevices, ollamaModels, lmStudioModels] = await Promise.all([
        check(listAudioDevices().catch(() => null), setAudio),
        check(localModels("ollama", signal), setOllama),
        check(localModels("studio", signal), setStudio),
      ]);
      clearTimeout(timer);
      if (!closed) onDetectionComplete({
        audioDevices,
        ollamaRunning: ollamaModels !== null,
        ollamaModels: ollamaModels ?? [],
        lmStudioRunning: lmStudioModels !== null,
        lmStudioModels: lmStudioModels ?? [],
      });
    }

    queueMicrotask(detect);
    return () => {
      closed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [onDetectionComplete]);

  const pending = audio === undefined || ollama === undefined || studio === undefined;
  const modelsLabel = (models: string[] | null | undefined) => models
    ? t("welcome.running", { count: models.length })
    : t("welcome.notDetected");
  const local = !!ollama || !!studio;
  return (
    <div className="mx-auto w-full max-w-xl">
      <div className="mb-5 flex items-center gap-4">
        <img src="/cuetrace-icon.png" alt="" className="h-12 w-12 shrink-0 rounded-xl" />
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">{t("welcome.title")}</h2>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">{t("welcome.intro")}</p>
        </div>
      </div>
      <ul className="divide-y divide-border/40 rounded-xl border border-border/60 bg-card/60" aria-busy={pending}>
        <DetectionRow
          icon={Mic}
          label={t("welcome.audioDevices")}
          loading={audio === undefined}
          detail={audio ? t("welcome.audioSummary", {
            microphones: t("welcome.microphones", { count: audio.inputs.length }),
            speakers: t("welcome.speakers", { count: audio.outputs.length }),
          }) : t("welcome.notDetected")}
          found={!!audio && (audio.inputs.length > 0 || audio.outputs.length > 0)}
        />
        <DetectionRow icon={Server} label={t("welcome.ollama")} loading={ollama === undefined} detail={modelsLabel(ollama)} found={!!ollama} />
        <DetectionRow icon={Server} label={t("welcome.lmStudio")} loading={studio === undefined} detail={modelsLabel(studio)} found={!!studio} />
      </ul>
      <div role="status" className="mt-4 flex items-start gap-2 text-sm leading-5 text-muted-foreground">
        {!pending && <>
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>{local ? t("welcome.localFound") : t("welcome.noLocal")}</p>
        </>}
      </div>
    </div>
  );
}

function DetectionRow({ icon: Icon, label, loading, detail, found }: {
  icon: typeof Mic;
  label: string;
  loading: boolean;
  detail: string;
  found: boolean;
}) {
  const t = useT("wizard");
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
      <div className="flex flex-1 items-center gap-2.5 text-sm font-medium text-foreground [min-width:min(100%,13rem)]">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {label}
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {loading ? t("audio:device.loading") : detail}
        {loading ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
          : found && <CheckCircle className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />}
      </div>
    </li>
  );
}
