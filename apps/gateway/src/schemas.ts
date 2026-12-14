import {
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  publicUserSchema,
  registerSchema,
} from "@leetlab/contracts";
import { z } from "zod";

export const metaSchema = z.object({ requestId: z.string() });

export function successEnvelope<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: metaSchema });
}

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().nullish(),
    requestId: z.string().optional(),
  }),
});

export const csrfResponseSchema = successEnvelope(z.object({ token: z.string() }));

export const registerBodySchema = registerSchema;

export const registerResponseSchema = successEnvelope(
  z.object({
    userId: z.uuid(),
    verificationRequired: z.boolean(),
    debugVerificationToken: z.string().optional(),
  }),
);

export const verifyEmailParamsSchema = z.object({
  token: z.string().min(16).max(512),
});

export const verifyEmailResponseSchema = successEnvelope(z.object({ userId: z.uuid() }));

export const loginBodySchema = loginSchema;

export const loginResponseSchema = successEnvelope(z.object({ user: publicUserSchema }));

export const refreshResponseSchema = successEnvelope(z.object({ rotated: z.boolean() }));

export const logoutResponseSchema = successEnvelope(z.object({ loggedOut: z.boolean() }));

export const meResponseSchema = successEnvelope(z.object({ user: publicUserSchema }));

export const passwordResetRequestBodySchema = passwordResetRequestSchema;

export const passwordResetRequestResponseSchema = successEnvelope(
  z.object({
    accepted: z.boolean(),
    debugResetToken: z.string().optional(),
  }),
);

export const passwordResetConfirmBodySchema = passwordResetConfirmSchema;

export const passwordResetConfirmResponseSchema = successEnvelope(z.object({ reset: z.boolean() }));

export const adminPingResponseSchema = successEnvelope(
  z.object({
    ok: z.boolean(),
    userId: z.uuid(),
    role: z.literal("ADMIN"),
  }),
);

export const errorResponses = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
  500: errorEnvelopeSchema,
} as const;
