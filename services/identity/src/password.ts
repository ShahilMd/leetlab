import { hash, verify } from "@node-rs/argon2";

/**
 * OWASP-recommended Argon2id baseline: 19 MiB, 2 passes, 1 lane.
 * Argon2id is the library default; parameters are encoded in the hash, so
 * raising them later only requires rehashing on the next successful login.
 */
const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Login burns the same Argon2 work when the email does not exist, so response
 * timing does not reveal which accounts are registered.
 */
export function getDummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword("leetlab-timing-equalization-placeholder");
  return dummyHash;
}
