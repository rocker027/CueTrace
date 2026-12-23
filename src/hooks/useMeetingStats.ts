import { useMemo } from "react";
import type { Meeting } from "../lib/types";
import { effectiveText } from "../lib/transcriptText";
import { useMeetingStore } from "../stores/meetingStore";
import { formatDuration, useLanguage } from "../i18n";

export interface MeetingStats {
  durationDisplay: string;
  wordCount: number;
  wordsPerMinute: number;
  speakerBreakdown: { speaker: string; percentage: number; color: string }[];
  aiCount: number;
  avgLatencyMs: number | null;
}

const SPEAKER_COLORS: Record<string, string> = {
  User: "text-blue-400",
  Interviewer: "text-purple-400",
  Them: "text-emerald-400",
  Unknown: "text-muted-foreground",
};

function countWords(text: string): number {
  let cjkCount = 0;
  // Chinese and Japanese don't put spaces between words, so count each
  // character, including the Japanese long vowel mark ー. Korean does, so its
  // words are counted by whitespace like other scripts.
  const remaining = text.normalize("NFC").replace(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu,
    () => { cjkCount += 1; return " "; }
  );
  // Keep whitespace-delimited words for other scripts, ignoring punctuation
  // alone. Replacing CJK characters with spaces separates adjacent Latin words.
  return cjkCount + remaining.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export function useMeetingStats(meeting: Meeting | null): MeetingStats {
  const lang = useLanguage();
  const durationSec = useMeetingStore((s) =>
    meeting && meeting.id === s.activeMeeting?.id ? s.elapsedMs / 1000 : meeting?.duration_seconds ?? 0,
  );
  const transcript = meeting?.transcript;
  const interactions = meeting?.ai_interactions;

  // A running clock changes the pace, but never the words or the speaker split.
  const speech = useMemo(() => {
    // Word counts per speaker
    const speakerWords: Record<string, number> = {};
    let totalWords = 0;
    for (const seg of transcript ?? []) {
      if (seg.hidden) continue;
      const words = countWords(effectiveText(seg));
      totalWords += words;
      speakerWords[seg.speaker] = (speakerWords[seg.speaker] || 0) + words;
    }

    const speakerBreakdown = Object.entries(speakerWords)
      .map(([speaker, words]) => ({
        speaker,
        percentage: totalWords > 0 ? Math.round((words / totalWords) * 100) : 0,
        color: SPEAKER_COLORS[speaker] || SPEAKER_COLORS.Unknown,
      }))
      .sort((a, b) => b.percentage - a.percentage);

    return { wordCount: totalWords, speakerBreakdown };
  }, [transcript]);

  const aiStats = useMemo(() => {
    const aiCount = interactions?.length ?? 0;
    const avgLatencyMs = interactions?.length
      ? Math.round(interactions.reduce((sum, ai) => sum + ai.latency_ms, 0) / aiCount)
      : null;
    return { aiCount, avgLatencyMs };
  }, [interactions]);

  return useMemo(() => ({
    ...speech,
    ...aiStats,
    durationDisplay: durationSec > 0 ? formatDuration(durationSec, lang) : "—",
    wordsPerMinute: durationSec > 0 ? Math.round(speech.wordCount / (durationSec / 60)) : 0,
  }), [speech, aiStats, durationSec, lang]);
}
