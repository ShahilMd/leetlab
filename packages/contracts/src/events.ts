/**
 * NATS JetStream subjects owned by the platform. Domain events and notification
 * requests live here so producers and consumers cannot drift.
 */
export const SUBJECTS = {
  healthPing: "system.health.ping",

  emailRequested: "leetlab.notification.email.requested.v1",

  identityUserRegistered: "leetlab.identity.user.registered.v1",
  identityUserVerified: "leetlab.identity.user.verified.v1",
  identityPasswordResetRequested: "leetlab.identity.password.reset_requested.v1",

  catalogProblemPublished: "leetlab.catalog.problem.published.v1",
  catalogProblemUpdated: "leetlab.catalog.problem.updated.v1",

  submissionRequested: "leetlab.execution.requested.v1",
  submissionDeadLetter: "leetlab.execution.dlq.v1",
  submissionCompleted: "leetlab.execution.completed.v1",

  importRequested: "leetlab.practice.import.requested.v1",
  importCompleted: "leetlab.practice.import.completed.v1",
} as const;

export type Subject = (typeof SUBJECTS)[keyof typeof SUBJECTS];

export const STREAMS = {
  notifications: {
    name: "NOTIFICATIONS",
    subjects: ["leetlab.notification.>"],
  },
  lifecycle: {
    name: "LIFECYCLE",
    subjects: ["leetlab.identity.>"],
  },
} as const;

export function subjectMatches(pattern: string, subject: string): boolean {
  const patternTokens = pattern.split(".");
  const subjectTokens = subject.split(".");

  return patternTokens.every((token, index) => {
    if (token === ">") return true;
    if (subjectTokens[index] === undefined) return false;
    return token === "*" || token === subjectTokens[index];
  });
}
