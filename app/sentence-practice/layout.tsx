import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sentence practice",
};

export default function SentencePracticeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
