/**
 * Values set by hand in Secrets Manager. They are cached briefly, so a changed
 * secret takes effect within a minute without a deploy.
 */
import { serverTime } from "./time.js";

const MAX_AGE_MS = 60_000;

export type SecretReader = (secretId: string) => Promise<string | undefined>;

const cache = new Map<string, { value: string; readAt: number }>();
let reader: SecretReader = readFromAws;

/** Override the source (tests). `undefined` restores the real one. */
export function setSecretReader(fn: SecretReader | undefined): void {
  reader = fn ?? readFromAws;
  cache.clear();
}

async function readFromAws(secretId: string): Promise<string | undefined> {
  // Loaded on demand: this Lambda also serves buzzes, which should not pay for it.
  const { GetSecretValueCommand, SecretsManagerClient } = await import("@aws-sdk/client-secrets-manager");
  const result = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: secretId }));
  return result.SecretString;
}

/** The secret's trimmed value, or undefined when it is unset or unreadable (callers then stay locked). */
export async function readSecret(secretId: string | undefined): Promise<string | undefined> {
  if (!secretId) return undefined;
  const cached = cache.get(secretId);
  if (cached && serverTime() - cached.readAt < MAX_AGE_MS) return cached.value;
  cache.delete(secretId);
  try {
    const value = (await reader(secretId))?.trim();
    if (!value) return undefined;
    cache.set(secretId, { value, readAt: serverTime() });
    return value;
  } catch (cause) {
    // ResourceNotFoundException is the normal "nobody has set it yet" case.
    const name = cause instanceof Error ? cause.name : "unknown";
    if (name !== "ResourceNotFoundException") console.error("Could not read a secret:", name);
    return undefined;
  }
}
