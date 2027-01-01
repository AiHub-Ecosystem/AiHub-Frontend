import type { Metadata } from "next";

import { DEMO_ENVIRONMENTS } from "@/lib/demo-environments";
import { writingEmbedId } from "@/lib/writing-embed-proxy";

import { WritingPracticeDemo } from "./writing-practice-demo";
import "../../aihub.css";
import "./writing-practice.css";

export const metadata: Metadata = {
  title: "Demo — Luyện tập Writing — EduAI",
  description:
    "Làm thử các bài luyện IELTS Writing của EduAI ngay trên trình duyệt.",
};

// The embed ids are runtime configuration, so one image serves every tier.
export const dynamic = "force-dynamic";

export default function WritingPracticePage() {
  return (
    <WritingPracticeDemo
      embedEnvironments={DEMO_ENVIRONMENTS.filter(
        (environment) => writingEmbedId(environment) !== null
      )}
    />
  );
}
