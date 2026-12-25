declare module "lucide-react" {
  import type { ComponentType } from "react";

  export type LucideIcon = ComponentType<{
    size?: number | string;
    className?: string;
    color?: string;
    strokeWidth?: number | string;
  }>;

  export const ArrowDown: LucideIcon;
  export const ArrowRight: LucideIcon;
  export const ArrowUp: LucideIcon;
  export const CircleCheck: LucideIcon;
  export const CircleX: LucideIcon;
  export const Clock3: LucideIcon;
  export const FileText: LucideIcon;
  export const Lightbulb: LucideIcon;
  export const Type: LucideIcon;
}
