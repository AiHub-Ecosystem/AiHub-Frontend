import { LegalAcceptancePrompt } from "@/components/legal-acceptance-prompt";

export default function ConsoleLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {children}
      <LegalAcceptancePrompt />
    </>
  );
}
