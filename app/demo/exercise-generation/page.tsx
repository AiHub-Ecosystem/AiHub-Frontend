import type { Metadata } from "next";
import { ExerciseGenerationDemo } from "./exercise-generation-demo";
import "../../aihub.css";

export const metadata: Metadata = {
  title: "Demo — Tạo bài tập — EduAI",
  description: "Chạy thử luồng tạo bài tập luyện viết của EduAI ngay trên trình duyệt.",
};

export default function Page() {
  return <ExerciseGenerationDemo />;
}
