import { useState, useCallback, useLayoutEffect, useRef } from "react";
import { useConfigStore } from "../../stores/configStore";
import { useMeetingStore } from "../../stores/meetingStore";
import { WelcomeStep, type DetectionResult } from "./WelcomeStep";
import { AudioSetupStep } from "./AudioSetupStep";
import { STTSetupStep } from "./STTSetupStep";
import { LLMSetupStep } from "./LLMSetupStep";
import { ReadyStep } from "./ReadyStep";
import { CheckCircle, Circle, CircleDot, ChevronLeft, ChevronRight, SkipForward } from "lucide-react";
import { useT } from "../../i18n";
import { Tooltip, TruncatedText } from "../../ui";

const STEP_COUNT = 5;
const STEP_KEYS = ["welcome", "audio", "stt", "llm", "ready"] as const;
/** The speech step, where "Go back to the speech step" on the last screen leads. */
const STT_STEP = 2;

export function FirstRunWizard() {
  const t = useT("wizard");
  const setFirstRunCompleted = useConfigStore((s) => s.setFirstRunCompleted);
  const startMeetingFlow = useMeetingStore((s) => s.startMeetingFlow);
  const setSettingsOpen = useMeetingStore((s) => s.setSettingsOpen);

  const [currentStep, setCurrentStep] = useState(0);
  const [detection, setDetection] = useState<DetectionResult | null>(null);
  const content = useRef<HTMLElement>(null);
  const previousStep = useRef(currentStep);
  const canNext = currentStep === 0 ? !!detection : currentStep < STEP_COUNT - 1;

  function goToStep(step: number) {
    if (step < 0 || step >= STEP_COUNT || step === currentStep) return;
    if (step === 0) setDetection(null);
    setCurrentStep(step);
  }

  useLayoutEffect(() => {
    if (previousStep.current === currentStep || !content.current) return;
    previousStep.current = currentStep;
    content.current.scrollTop = 0;
    content.current.focus({ preventScroll: true });
  }, [currentStep]);

  const handleStartMeeting = useCallback(async () => {
    setFirstRunCompleted(true);
    try {
      await startMeetingFlow();
    } catch (err) {
      console.error("[FirstRunWizard] Failed to start meeting:", err);
    }
  }, [setFirstRunCompleted, startMeetingFlow]);

  const handleGoToLauncher = useCallback(() => {
    setFirstRunCompleted(true);
  }, [setFirstRunCompleted]);

  const handleOpenContext = useCallback(() => {
    // Complete the wizard and open settings where the context panel is accessible
    setFirstRunCompleted(true);
    // Small delay so the launcher renders, then open settings
    setTimeout(() => {
      setSettingsOpen(true);
    }, 100);
  }, [setFirstRunCompleted, setSettingsOpen]);

  const stepLabel = t("chrome.stepOf", { current: currentStep + 1, total: STEP_COUNT });
  const stepName = (i: number) => t("chrome.stepName", { n: i + 1, name: t(`chrome.steps.${STEP_KEYS[i]}`) });

  return (
    <div className="flex h-full flex-col bg-background">
      <nav aria-label={t("chrome.setup")} className="shrink-0 border-b border-border/40 bg-card/30 px-5 py-2">
        <ol className="mx-auto flex max-w-3xl items-center gap-1">
          {STEP_KEYS.map((step, i) => {
            const current = i === currentStep;
            const reachable = i <= currentStep || (i === currentStep + 1 && canNext);
            const name = stepName(i);
            const Icon = current ? CircleDot : i < currentStep ? CheckCircle : Circle;
            return (
              <li key={step} className="flex min-w-0 flex-auto items-center gap-1">
                {i > 0 && <span className={`hidden h-px w-3 shrink-0 min-[800px]:block ${i <= currentStep ? "bg-primary/50" : "bg-border"}`} />}
                <Tooltip content={name}>
                  <button
                    type="button"
                    disabled={!reachable}
                    onClick={() => goToStep(i)}
                    className={`ui-focus flex min-h-9 min-w-0 flex-auto items-center justify-center gap-2 rounded-lg px-2 text-xs font-medium transition-colors enabled:hover:bg-accent ${current ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}
                    aria-label={name}
                    aria-current={current ? "step" : undefined}
                  >
                    <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${i < currentStep ? "text-success" : ""}`} />
                    <TruncatedText bare text={t(`chrome.steps.${step}`)} className="min-w-0" />
                  </button>
                </Tooltip>
              </li>
            );
          })}
        </ol>
      </nav>

      <main ref={content} aria-label={stepName(currentStep)} tabIndex={0} className="ui-focus min-h-0 flex-1 overflow-y-auto">
        <div key={currentStep} className={`ui-fade-in mx-auto flex min-h-full max-w-2xl flex-col px-8 py-5 ${currentStep === 0 ? "justify-center" : ""}`}>
          {currentStep === 0 && (
            <WelcomeStep onDetectionComplete={setDetection} />
          )}
          {currentStep === 1 && <AudioSetupStep />}
          {currentStep === 2 && <STTSetupStep />}
          {currentStep === 3 && detection && (
            <LLMSetupStep
              ollamaRunning={detection.ollamaRunning}
              ollamaModels={detection.ollamaModels}
              lmStudioRunning={detection.lmStudioRunning}
              lmStudioModels={detection.lmStudioModels}
            />
          )}
          {currentStep === 4 && (
            <ReadyStep
              onStartMeeting={handleStartMeeting}
              onGoToLauncher={handleGoToLauncher}
              onOpenContext={handleOpenContext}
              onFixSetup={() => goToStep(STT_STEP)}
            />
          )}
        </div>
      </main>

      {currentStep < STEP_COUNT - 1 && (
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border/40 px-6 py-2.5">
          <div className="flex items-center gap-4">
            <span className="text-xs font-medium tabular-nums text-muted-foreground">{stepLabel}</span>
            {currentStep > 0 && (
              <Tooltip content={t("chrome.backHelp")}>
                <button
                  type="button"
                  onClick={() => goToStep(currentStep - 1)}
                  className="ui-focus inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  {t("chrome.back")}
                </button>
              </Tooltip>
            )}
          </div>

          <div className="flex items-center gap-3">
            {/* Skip button — available on steps 1-3 */}
            {currentStep > 0 && (
              <Tooltip content={t("chrome.skipHelp")}>
                <button
                  type="button"
                  onClick={() => goToStep(STEP_COUNT - 1)}
                  className="ui-focus inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("chrome.skip")}
                </button>
              </Tooltip>
            )}

            <Tooltip content={t("chrome.nextHelp")}>
              <button
                type="button"
                onClick={() => goToStep(currentStep + 1)}
                disabled={!canNext}
                className="ui-focus inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground shadow-sm outline-none transition-all hover:bg-primary/90 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("chrome.next")}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </footer>
      )}
    </div>
  );
}
