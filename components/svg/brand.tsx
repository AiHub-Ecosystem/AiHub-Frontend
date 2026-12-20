import { EduaiLogo } from "@/components/brand/eduai-logo";

/** Tên cũ giữ lại để các import hiện có không vỡ; hiển thị logo EduAI. */
export function AiHubLogo({ className }: { className?: string }) {
  return <EduaiLogo className={`text-2xl ${className ?? ""}`.trim()} />;
}

/** Alias for backward compatibility */
export const MeltanoLogo = AiHubLogo;
