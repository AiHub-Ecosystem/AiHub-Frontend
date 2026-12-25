"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
} from "react";
import {
  AUDIO_EXTENSIONS,
  audioProblem,
  fileSizeLabel,
} from "@/lib/playground-audio";

/**
 * Browser recordings (WebM) often carry no length, so the player shows none.
 * Seeking past the end makes the browser work it out; then back to the start.
 */
function Player(props: ComponentProps<"audio">) {
  const measuring = useRef(false);
  return (
    <audio
      controls
      onDurationChange={({ currentTarget: audio }) => {
        if (!measuring.current || !Number.isFinite(audio.duration)) return;
        measuring.current = false;
        audio.currentTime = 0;
      }}
      onLoadedMetadata={({ currentTarget: audio }) => {
        measuring.current = audio.duration === Infinity;
        if (measuring.current) audio.currentTime = 1e7;
      }}
      preload="metadata"
      {...props}
    />
  );
}

/** The recording EduAI publishes, which every Sandbox request sends. */
export function SampleAudio({
  field,
  file,
  question,
  fixedAnswer,
}: {
  field: string;
  file: { url: string; name: string };
  question: string;
  /** True where the answer is sample data, so it is not about this recording. */
  fixedAnswer: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="cx-audio">
      <div className="cx-req-h">
        <h2>File audio</h2>
        <code>{field}</code>
      </div>
      <div className="cx-audio-box">
        <p className="cx-audio-q">{question}</p>
        <Player
          aria-label="Nghe file audio mẫu"
          onError={() => setFailed(true)}
          src={file.url}
        />
        {failed && (
          <p className="cx-param-err" role="alert">
            Chưa phát được file mẫu. Kiểm tra mạng rồi tải lại trang.
          </p>
        )}
        <p>
          Bản ghi âm thật, được gửi kèm request này.
          {fixedAnswer
            ? " Transcript và điểm trả về là dữ liệu mẫu, không lấy từ bản ghi."
            : " Muốn chấm file của bạn, chuyển sang Production."}
        </p>
      </div>
    </div>
  );
}

/** The customer's own recording: chosen or dropped, then played back. */
export function AudioUpload({
  field,
  file,
  onFile,
}: {
  field: string;
  file: File | null;
  onFile: (file: File | null) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (!file || !player.current) return;
    const url = URL.createObjectURL(file);
    player.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(next: File | undefined) {
    if (!next) return;
    const reason = audioProblem(next);
    setProblem(reason);
    // A refused file leaves the one already chosen in place.
    if (!reason) onFile(next);
  }

  const drop = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(false);
      choose(event.dataTransfer.files[0]);
    },
  };

  return (
    <div className="cx-audio">
      <div className="cx-req-h">
        <h2>File audio của bạn</h2>
        <code>{field}</code>
      </div>
      <input
        accept={AUDIO_EXTENSIONS.map((item) => `.${item}`).join(",")}
        aria-label="Chọn file audio"
        className="cx-sr-only"
        onChange={(event) => {
          choose(event.target.files?.[0]);
          // So that choosing the same file again is still a change.
          event.target.value = "";
        }}
        ref={input}
        tabIndex={-1}
        type="file"
      />
      {file ? (
        <div className="cx-audio-box" data-over={over || undefined} {...drop}>
          <div className="cx-audio-file">
            <span>
              <strong>{file.name}</strong> {fileSizeLabel(file.size)}
            </span>
            <button onClick={() => input.current?.click()} type="button">
              Đổi file
            </button>
            <button
              onClick={() => {
                setProblem(null);
                onFile(null);
              }}
              type="button"
            >
              Bỏ file
            </button>
          </div>
          <Player aria-label="Nghe lại file đã chọn" ref={player} />
          <p>
            Sửa <code>part</code>, <code>question_id</code> và{" "}
            <code>prompt_text</code> bên dưới cho đúng câu hỏi mà file này trả
            lời.
          </p>
        </div>
      ) : (
        <button
          className="cx-audio-drop"
          data-over={over || undefined}
          onClick={() => input.current?.click()}
          type="button"
          {...drop}
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="20"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.6"
            viewBox="0 0 20 20"
            width="20"
          >
            <path d="M10 13V3.5m0 0L6.5 7M10 3.5 13.5 7M3.5 12.5v2a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-2" />
          </svg>
          <strong>Kéo file vào đây hoặc bấm để chọn</strong>
          <span>WAV, MP3, M4A, WebM, OGG · tối đa 25 MB</span>
        </button>
      )}
      {problem && (
        <p className="cx-param-err" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
