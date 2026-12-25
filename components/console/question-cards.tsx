"use client";

import { useEffect, useRef, useState } from "react";
import type { PlayableQuestion } from "@/lib/speaking-questions";

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Reads a question aloud with the browser's own voice, because the API has no
 * recording of an examiner. British English when the device has it.
 */
function useMachineVoice() {
  const [reading, setReading] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Also keeps the utterance alive: Chrome drops its events once collected.
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const supported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  function stop() {
    if (!current.current) return;
    current.current = null;
    setReading(null);
    window.speechSynthesis.cancel();
  }

  function speak(id: string, text: string, voice: SpeechSynthesisVoice | null) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-GB";
    utterance.voice = voice;
    let started = false;
    // A replaced utterance reports its end late; only the current one counts.
    const settle = () => {
      if (current.current !== utterance) return;
      // Some browsers list voices they cannot play, and end at once in silence.
      if (!started && voice) {
        speak(id, text, null);
        return;
      }
      current.current = null;
      setReading(null);
      if (!started) setFailed(id);
    };
    utterance.onstart = () => {
      started = true;
    };
    utterance.onend = settle;
    utterance.onerror = settle;
    current.current = utterance;
    window.speechSynthesis.speak(utterance);
  }

  function read(id: string, text: string) {
    stop();
    setReading(id);
    setFailed(null);
    const voices = window.speechSynthesis.getVoices();
    speak(
      id,
      text,
      voices.find((voice) => voice.lang.replace("_", "-") === "en-GB") ??
        voices.find((voice) => voice.lang.startsWith("en")) ??
        null
    );
  }

  useEffect(
    () => () => {
      if (!current.current) return;
      current.current = null;
      window.speechSynthesis.cancel();
    },
    []
  );

  return { supported, reading, failed, read, stop };
}

/** Each question to hear read out, and its sample answer; one at a time. */
export function QuestionCards({
  questions,
  production,
}: {
  questions: PlayableQuestion[];
  production: boolean;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ at: 0, total: 0 });
  const [failed, setFailed] = useState(false);
  const voice = useMachineVoice();

  function toggle(question: PlayableQuestion) {
    const player = audio.current;
    if (!player || !question.audioUrl) return;
    if (active === question.id && playing) {
      player.pause();
      return;
    }
    voice.stop();
    if (active !== question.id || failed) {
      player.src = question.audioUrl;
      setActive(question.id);
      setTime({ at: 0, total: 0 });
      setFailed(false);
    }
    // A refusal arrives as the element's error event.
    player.play().catch(() => undefined);
  }

  return (
    <div className="cx-qs">
      <p className="cx-qs-note">
        Nút tròn phát bản ghi một câu trả lời mẫu.
        {voice.supported &&
          " “Đọc đề” dùng giọng máy của trình duyệt, không phải giọng giám khảo và không có trong API."}
      </p>
      <audio
        onEnded={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          setFailed(true);
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onTimeUpdate={({ currentTarget: { currentTime, duration } }) =>
          setTime({
            at: currentTime,
            total: Number.isFinite(duration) ? duration : 0,
          })
        }
        preload="none"
        ref={audio}
      />
      <ul>
        {questions.map((question) => {
          const current = question.id === active;
          const on = current && playing;
          return (
            <li
              className="cx-q"
              data-active={current || undefined}
              key={question.id}
            >
              <button
                aria-label={`${on ? "Dừng" : "Nghe"} câu trả lời mẫu: ${question.prompt}`}
                disabled={!question.audioUrl}
                onClick={() => toggle(question)}
                type="button"
              >
                <svg
                  aria-hidden="true"
                  fill="currentColor"
                  height="14"
                  viewBox="0 0 14 14"
                  width="14"
                >
                  {on ? (
                    <path d="M3 2h3v10H3zM8 2h3v10H8z" />
                  ) : (
                    <path d="M3.5 1.6v10.8a.6.6 0 0 0 .9.5l8.4-5.4a.6.6 0 0 0 0-1L4.4 1.1a.6.6 0 0 0-.9.5Z" />
                  )}
                </svg>
              </button>
              <div>
                <p className="cx-q-text">{question.prompt}</p>
                <p>
                  Part {question.part}
                  {!question.audioUrl
                    ? " · Dữ liệu mẫu không có audio cho câu này"
                    : current && !failed
                      ? ` · ${clock(time.at)}${time.total ? ` / ${clock(time.total)}` : ""}`
                      : " · Câu trả lời mẫu"}
                </p>
                {voice.supported && (
                  <button
                    aria-label={`${voice.reading === question.id ? "Dừng đọc" : "Đọc"} đề bằng giọng máy: ${question.prompt}`}
                    className="cx-q-read"
                    onClick={() => {
                      if (voice.reading === question.id) {
                        voice.stop();
                        return;
                      }
                      audio.current?.pause();
                      voice.read(question.id, question.prompt);
                    }}
                    type="button"
                  >
                    {voice.reading === question.id ? "Dừng đọc" : "Đọc đề"}
                    <span>giọng máy</span>
                  </button>
                )}
                {voice.failed === question.id && (
                  <p className="cx-q-err" role="alert">
                    Trình duyệt này không phát được giọng máy. Thử Chrome, Edge
                    hoặc Safari.
                  </p>
                )}
                {current && failed && (
                  <p className="cx-q-err" role="alert">
                    Máy chủ audio từ chối link này. Link chỉ dùng được 15 phút,
                    gửi lại request để lấy link mới.
                    {!production &&
                      " Nếu vẫn lỗi, chuyển sang Production để nghe."}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
