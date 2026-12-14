export const judge0Languages = {
  python: 71,
  javascript: 63,
  java: 62,
  cpp: 54,
} as const;

export type Language = keyof typeof judge0Languages;
