"use client";

import Link from "next/link";
import { useState } from "react";
import { Clock3, FileText } from "lucide-react";
import { ChartImage, Tabs } from "@/components/console/lms/lms-parts";
import {
  wordCount,
  type ListedTest,
  type Prompt,
  type TestPart,
  type Topic,
} from "@/lib/lms-view";

/** A Writing prompt in the exam room, ready to be answered. */
export function PromptScreen({
  prompts,
  gradingHref,
}: {
  prompts: Prompt[];
  gradingHref: string;
}) {
  const [active, setActive] = useState(0);
  const [essay, setEssay] = useState("");
  const prompt = prompts[active];
  return (
    <>
      <Tabs
        active={active}
        items={prompts.map((_, index) => `Đề ${index + 1}`)}
        label="Chọn đề"
        onSelect={setActive}
      />
      <div className="cx-lms-exam">
        <section className="cx-lms-card">
          <div className="cx-lms-cardh">
            <h3>IELTS Writing Task {prompt.task}</h3>
            <span>
              <Clock3 aria-hidden="true" size={15} />
              {prompt.task === 1 ? "20:00" : "40:00"}
            </span>
          </div>
          {prompt.type && <span className="cx-lms-chip">{prompt.type}</span>}
          <p className="cx-lms-prompt">{prompt.question}</p>
          <ChartImage url={prompt.imageUrl} />
        </section>
        <section className="cx-lms-card">
          <div className="cx-lms-cardh">
            <h3>
              <FileText aria-hidden="true" size={18} />
              Bài làm
            </h3>
            <span>{wordCount(essay)} từ</span>
          </div>
          <textarea
            aria-label="Viết thử bài làm"
            onChange={(event) => setEssay(event.target.value)}
            placeholder="Bắt đầu viết bài làm của bạn ở đây."
            rows={9}
            value={essay}
          />
          <p className="cx-lms-help">
            Khi học viên nộp bài, gọi{" "}
            <Link href={gradingHref}>API Chấm chữa IELTS Writing</Link>.
          </p>
        </section>
      </div>
    </>
  );
}

export function TopicScreen({ topics }: { topics: Topic[] }) {
  const [active, setActive] = useState(0);
  const topic = topics[active];
  return (
    <>
      <Tabs
        active={active}
        items={topics.map((item) => item.title)}
        label="Chọn chủ đề"
        onSelect={setActive}
      />
      <section className="cx-lms-card">
        {topic.part !== null && (
          <span className="cx-lms-chip">Part {topic.part}</span>
        )}
        <h3>{topic.title}</h3>
        <ol className="cx-lms-list">
          {topic.questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ol>
        {topic.cueCard.length > 0 && (
          <div className="cx-lms-cue">
            <b>You should say:</b>
            <ul>
              {topic.cueCard.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  );
}

export function TestListScreen({
  tests,
  onOpen,
}: {
  tests: ListedTest[];
  onOpen: ((id: string) => void) | null;
}) {
  return (
    <ul className="cx-lms-tests">
      {tests.map((test) => (
        <li className="cx-lms-card" key={test.id}>
          <h3>{test.title}</h3>
          <p className="cx-lms-help">
            {[
              test.source,
              test.questions !== null && `${test.questions} câu`,
              test.minutes !== null && `${test.minutes} phút`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <button
            className="cx-lms-cta"
            disabled={!onOpen}
            onClick={() => onOpen?.(test.id)}
            title={onOpen ? undefined : "Đề mẫu. Gửi request để mở đề thật."}
            type="button"
          >
            Làm bài
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A Reading or Listening paper: the passage or recording, and its questions. */
export function TestScreen({
  title,
  minutes,
  parts,
}: {
  title: string;
  minutes: number | null;
  parts: TestPart[];
}) {
  const [active, setActive] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const part = parts[active];
  const total = parts
    .flatMap((item) => item.groups)
    .reduce((sum, group) => sum + group.questions.length, 0);
  const done = Object.values(answers).filter((item) =>
    item.some((value) => value.trim())
  ).length;

  return (
    <>
      <div className="cx-lms-cardh">
        <h3>{title}</h3>
        <span>
          {minutes !== null && (
            <>
              <Clock3 aria-hidden="true" size={15} />
              {minutes}:00 ·{" "}
            </>
          )}
          Đã làm {done}/{total}
        </span>
      </div>
      <Tabs
        active={active}
        items={parts.map((item) => item.label)}
        label="Chọn part"
        onSelect={setActive}
      />
      <div className={part.paragraphs.length > 0 ? "cx-lms-exam" : undefined}>
        {part.paragraphs.length > 0 && (
          <section className="cx-lms-card cx-lms-passage">
            <h3>{part.title}</h3>
            {part.paragraphs.map((paragraph, index) => (
              <p key={index}>
                {paragraph.label && <b>{paragraph.label} </b>}
                {paragraph.text}
              </p>
            ))}
          </section>
        )}
        <section className="cx-lms-card">
          {part.audioUrl && (
            <audio
              aria-label={`Bài nghe ${part.label}`}
              controls
              preload="none"
              src={part.audioUrl}
            />
          )}
          {part.groups.map((group) => (
            <div className="cx-lms-group" key={group.id}>
              <p className="cx-lms-help">{group.instruction}</p>
              <ChartImage url={group.imageUrl} />
              {group.content && (
                <p className="cx-lms-prompt">{group.content}</p>
              )}
              {group.questions.map((question) => {
                const given = answers[question.id] ?? [];
                const set = (value: string[]) =>
                  setAnswers((current) => ({
                    ...current,
                    [question.id]: value,
                  }));
                return (
                  <fieldset className="cx-lms-q" key={question.id}>
                    <legend>
                      <b>{question.label}</b> {question.text}
                    </legend>
                    {question.options.length > 0 ? (
                      question.options.map((option) => (
                        <label className="cx-lms-opt" key={option.key}>
                          <input
                            checked={given.includes(option.key)}
                            name={question.id}
                            onChange={(event) =>
                              set(
                                group.choices < 2
                                  ? [option.key]
                                  : event.target.checked
                                    ? [...given, option.key]
                                    : given.filter((key) => key !== option.key)
                              )
                            }
                            type={group.choices > 1 ? "checkbox" : "radio"}
                          />
                          {option.key !== option.text && <b>{option.key}</b>}
                          {option.text}
                        </label>
                      ))
                    ) : (
                      <input
                        aria-label={`Trả lời câu ${question.label}`}
                        className="cx-lms-input"
                        onChange={(event) => set([event.target.value])}
                        value={given[0] ?? ""}
                      />
                    )}
                  </fieldset>
                );
              })}
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
