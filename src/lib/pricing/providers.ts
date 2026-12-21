import type { AIProvider } from "@/lib/domain/types";

export const PROVIDERS: ReadonlyArray<AIProvider> = [
  {
    id: "openai",
    name: "OpenAI",
    officialDocumentationUrl: "https://developers.openai.com/api/docs/pricing",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    officialDocumentationUrl:
      "https://platform.claude.com/docs/en/about-claude/pricing",
  },
  {
    id: "google-gemini",
    name: "Google Gemini",
    officialDocumentationUrl:
      "https://ai.google.dev/gemini-api/docs/pricing",
  },
  {
    id: "mistral",
    name: "Mistral",
    officialDocumentationUrl:
      "https://docs.mistral.ai/inference/pricing",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    officialDocumentationUrl:
      "https://api-docs.deepseek.com/quick_start/pricing",
  },
  {
    id: "groq",
    name: "Groq",
    officialDocumentationUrl: "https://console.groq.com/docs/models",
  },
  {
    id: "together",
    name: "Together AI",
    officialDocumentationUrl:
      "https://docs.together.ai/docs/serverless/models",
  },
] as const;
