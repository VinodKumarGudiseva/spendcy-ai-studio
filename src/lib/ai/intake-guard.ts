import "server-only";
import crypto from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { INTAKE_LIMITS } from "@/lib/ai/intake-config";

export type GuardMode = "redis" | "dev-in-memory";

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly window: "minute" | "day";
}

export interface BudgetReservation {
  readonly reservationId: string;
  readonly utcDayKey: string;
  readonly reservedMicroUsd: number;
  readonly totalSpendAfterReserveMicroUsd: number;
  readonly mode: GuardMode;
}

export type ReserveBudgetResult =
  | {
      readonly ok: true;
      readonly reservation: BudgetReservation;
    }
  | {
      readonly ok: false;
      readonly reason: "budget_exhausted";
      readonly currentSpendMicroUsd: number;
      readonly limitMicroUsd: number;
      readonly retryAfterSeconds: number;
      readonly mode: GuardMode;
    }
  | {
      readonly ok: false;
      readonly reason: "guard_unavailable";
      readonly message: string;
    };

export type ReconcileBudgetResult =
  | {
      readonly ok: true;
      readonly updatedSpendMicroUsd: number;
      readonly overrun: boolean;
      readonly overrunMicroUsd: number;
      readonly dailyLimitExceeded: boolean;
      readonly mode: GuardMode;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface RedisEvalClient {
  eval<TData = unknown>(
    script: string,
    keys: string[],
    args: Array<string | number>,
  ): Promise<TData>;
}

export interface RateLimiterLike {
  limit(identifier: string): Promise<{
    success: boolean;
    limit: number;
    remaining: number;
    reset: number;
  }>;
}

export interface IntakeGuard {
  readonly mode: GuardMode;
  checkRateLimit(clientIp: string): Promise<
    | { readonly ok: true; readonly decision: RateLimitDecision }
    | {
        readonly ok: false;
        readonly reason: "rate_limited";
        readonly decision: RateLimitDecision;
        readonly retryAfterSeconds: number;
      }
    | {
        readonly ok: false;
        readonly reason: "guard_unavailable";
        readonly message: string;
      }
  >;
  reserveDailyBudget(reservedMicroUsd: number): Promise<ReserveBudgetResult>;
  reconcileDailyBudget(
    reservation: BudgetReservation,
    actualMicroUsd: number,
  ): Promise<ReconcileBudgetResult>;
}

/**
 * Atomic Lua script: validates inputs and checks current spend + reservation <= daily limit
 * before incrementing.
 * KEYS[1] = daily spend counter key (integer micro-USD)
 * KEYS[2] = daily active reservations hash key (reservationId -> reservedMicroUsd)
 * ARGV[1] = reservedMicroUsd (integer > 0)
 * ARGV[2] = dailyLimitMicroUsd (integer > 0)
 * ARGV[3] = reservationId
 * ARGV[4] = ttlSeconds
 * Returns: { allowed (0|1), resultingSpendMicroUsd, reservedMicroUsd }
 */
export const RESERVE_BUDGET_LUA = `
local spendKey = KEYS[1]
local resKey = KEYS[2]
local reserved = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local reservationId = ARGV[3]
local ttl = tonumber(ARGV[4])

if not reserved or not limit or reserved <= 0 or limit <= 0 then
  return {0, 0, 0}
end

local current = tonumber(redis.call("GET", spendKey) or "0")
if (current + reserved) > limit then
  return {0, current, 0}
end

local updated = redis.call("INCRBY", spendKey, reserved)
redis.call("HSET", resKey, reservationId, tostring(reserved))

if redis.call("TTL", spendKey) == -1 then
  redis.call("EXPIRE", spendKey, ttl)
end
if redis.call("TTL", resKey) == -1 then
  redis.call("EXPIRE", resKey, ttl)
end

return {1, updated, reserved}
`;

/**
 * Atomic, idempotent Lua script: adjusts the daily counter by (actual - reserved)
 * only once per reservationId. Prevents double-reconciliation or forged refunds,
 * NEVER clamps actual spend down to hide overruns, and explicitly tracks any
 * reservation overrun or daily-cap breach in a dedicated overrun hash.
 *
 * KEYS[1] = daily spend counter key
 * KEYS[2] = daily active reservations hash key
 * KEYS[3] = daily overruns hash key (count, total_overrun_micro_usd, last_reservation_id)
 * ARGV[1] = reservationId
 * ARGV[2] = actualMicroUsd (integer >= 0)
 * ARGV[3] = ttlSeconds
 * ARGV[4] = dailyLimitMicroUsd (integer > 0)
 * Returns: { reconciled (0|1), resultingSpendMicroUsd, overrun (0|1), overrunMicroUsd, dailyLimitExceeded (0|1) }
 */
export const RECONCILE_BUDGET_LUA = `
local spendKey = KEYS[1]
local resKey = KEYS[2]
local overrunKey = KEYS[3]
local reservationId = ARGV[1]
local actual = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local limit = tonumber(ARGV[4])

local current = tonumber(redis.call("GET", spendKey) or "0")
if not actual or actual < 0 then
  return {0, current, 0, 0, 0}
end

local reservedRaw = redis.call("HGET", resKey, reservationId)
if not reservedRaw then
  local alreadyExceeded = (limit and limit > 0 and current > limit) and 1 or 0
  return {0, current, 0, 0, alreadyExceeded}
end

local reserved = tonumber(reservedRaw)
redis.call("HDEL", resKey, reservationId)

local delta = actual - reserved
local updated = redis.call("INCRBY", spendKey, delta)
if updated < 0 then
  redis.call("SET", spendKey, "0")
  updated = 0
end
if redis.call("TTL", spendKey) == -1 then
  redis.call("EXPIRE", spendKey, ttl)
end

local overrun = 0
local overrunMicroUsd = 0
if actual > reserved then
  overrun = 1
  overrunMicroUsd = actual - reserved
  if overrunKey then
    redis.call("HINCRBY", overrunKey, "count", 1)
    redis.call("HINCRBY", overrunKey, "total_overrun_micro_usd", overrunMicroUsd)
    redis.call("HSET", overrunKey, "last_reservation_id", reservationId)
    if redis.call("TTL", overrunKey) == -1 then
      redis.call("EXPIRE", overrunKey, ttl)
    end
  end
end

local dailyLimitExceeded = (limit and limit > 0 and updated > limit) and 1 or 0
return {1, updated, overrun, overrunMicroUsd, dailyLimitExceeded}
`;

export function getUtcDayKey(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function secondsUntilNextUtcDay(now: Date = new Date()): number {
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  );
  return Math.max(1, Math.ceil((nextMidnight - now.getTime()) / 1000));
}

function dailyKeyTtlSeconds(now: Date): number {
  // Retain counter for 48h past midnight UTC for safe auditing and clock skew resilience.
  return secondsUntilNextUtcDay(now) + 48 * 3600;
}

export function hashClientIp(rawIp: string): string {
  const normalized = rawIp.trim().toLowerCase() || "unknown-client";
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

export function extractClientIp(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first && first.length <= 128) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 128) return realIp;
  return "unknown-client";
}

function spendKeyForDay(utcDayKey: string): string {
  return `spendcy:intake:budget:${utcDayKey}:micro_usd`;
}

function reservationsKeyForDay(utcDayKey: string): string {
  return `spendcy:intake:budget:${utcDayKey}:reservations`;
}

function overrunsKeyForDay(utcDayKey: string): string {
  return `spendcy:intake:budget:${utcDayKey}:overruns`;
}

/**
 * Redis-backed shared production guard using Upstash Redis + Ratelimit.
 * Fails closed on any Redis error so neither rate limits nor the $5 cap are bypassed.
 */
export function createRedisIntakeGuard(params: {
  redis: RedisEvalClient;
  minuteLimiter: RateLimiterLike;
  dayLimiter: RateLimiterLike;
  dailyBudgetMicroUsd?: number;
  now?: () => Date;
  createId?: () => string;
}): IntakeGuard {
  const dailyBudgetMicroUsd =
    params.dailyBudgetMicroUsd ?? INTAKE_LIMITS.dailyBudgetMicroUsd;
  const now = params.now ?? (() => new Date());
  const createId = params.createId ?? (() => crypto.randomUUID());

  return {
    mode: "redis",

    async checkRateLimit(clientIp: string) {
      const hashedId = hashClientIp(clientIp);
      try {
        const minuteResult = await params.minuteLimiter.limit(hashedId);
        if (!minuteResult.success) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((minuteResult.reset - now().getTime()) / 1000),
          );
          return {
            ok: false,
            reason: "rate_limited",
            decision: {
              allowed: false,
              limit: minuteResult.limit,
              remaining: minuteResult.remaining,
              resetAtMs: minuteResult.reset,
              window: "minute",
            },
            retryAfterSeconds,
          };
        }

        const dayResult = await params.dayLimiter.limit(hashedId);
        if (!dayResult.success) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((dayResult.reset - now().getTime()) / 1000),
          );
          return {
            ok: false,
            reason: "rate_limited",
            decision: {
              allowed: false,
              limit: dayResult.limit,
              remaining: dayResult.remaining,
              resetAtMs: dayResult.reset,
              window: "day",
            },
            retryAfterSeconds,
          };
        }

        return {
          ok: true,
          decision: {
            allowed: true,
            limit: Math.min(minuteResult.limit, dayResult.limit),
            remaining: Math.min(minuteResult.remaining, dayResult.remaining),
            resetAtMs: minuteResult.reset,
            window: "minute",
          },
        };
      } catch {
        return {
          ok: false,
          reason: "guard_unavailable",
          message:
            "Rate limiting service is temporarily unavailable. Request rejected for safety.",
        };
      }
    },

    async reserveDailyBudget(reservedMicroUsd: number) {
      if (!Number.isSafeInteger(reservedMicroUsd) || reservedMicroUsd <= 0) {
        return {
          ok: false,
          reason: "guard_unavailable",
          message: "Invalid budget reservation amount.",
        };
      }

      const currentDate = now();
      const utcDayKey = getUtcDayKey(currentDate);
      const reservationId = createId();
      const ttl = dailyKeyTtlSeconds(currentDate);

      try {
        const result = await params.redis.eval<[number, number, number]>(
          RESERVE_BUDGET_LUA,
          [spendKeyForDay(utcDayKey), reservationsKeyForDay(utcDayKey)],
          [reservedMicroUsd, dailyBudgetMicroUsd, reservationId, ttl],
        );

        const allowed = Number(result?.[0]) === 1;
        const spendAfter = Number(result?.[1] ?? 0);
        const reserved = Number(result?.[2] ?? 0);

        if (!allowed) {
          return {
            ok: false,
            reason: "budget_exhausted",
            currentSpendMicroUsd: spendAfter,
            limitMicroUsd: dailyBudgetMicroUsd,
            retryAfterSeconds: secondsUntilNextUtcDay(currentDate),
            mode: "redis",
          };
        }

        return {
          ok: true,
          reservation: {
            reservationId,
            utcDayKey,
            reservedMicroUsd: reserved,
            totalSpendAfterReserveMicroUsd: spendAfter,
            mode: "redis",
          },
        };
      } catch {
        return {
          ok: false,
          reason: "guard_unavailable",
          message:
            "Budget enforcement service is temporarily unavailable. Request rejected for safety.",
        };
      }
    },

    async reconcileDailyBudget(reservation: BudgetReservation, actualMicroUsd: number) {
      if (
        typeof actualMicroUsd !== "number" ||
        !Number.isFinite(actualMicroUsd) ||
        !Number.isSafeInteger(actualMicroUsd) ||
        actualMicroUsd < 0
      ) {
        return {
          ok: false,
          message: "Invalid actual usage amount; reservation retained.",
        };
      }
      const ttl = dailyKeyTtlSeconds(now());
      try {
        const result = await params.redis.eval<
          [number, number, number?, number?, number?]
        >(
          RECONCILE_BUDGET_LUA,
          [
            spendKeyForDay(reservation.utcDayKey),
            reservationsKeyForDay(reservation.utcDayKey),
            overrunsKeyForDay(reservation.utcDayKey),
          ],
          [reservation.reservationId, actualMicroUsd, ttl, dailyBudgetMicroUsd],
        );
        const updatedSpendMicroUsd = Number(result?.[1] ?? 0);
        const overrun = Number(result?.[2] ?? 0) === 1;
        const overrunMicroUsd = Number(result?.[3] ?? 0);
        const dailyLimitExceeded =
          Number(result?.[4] ?? 0) === 1 ||
          updatedSpendMicroUsd > dailyBudgetMicroUsd;

        return {
          ok: true,
          updatedSpendMicroUsd,
          overrun,
          overrunMicroUsd,
          dailyLimitExceeded,
          mode: "redis",
        };
      } catch {
        return {
          ok: false,
          message: "Failed to reconcile budget reservation in Redis.",
        };
      }
    },
  };
}

// --- Isolated NON-PRODUCTION local development fallback ---
interface DevInMemoryGuardState {
  minuteHits: Map<string, number[]>;
  dayHits: Map<string, number[]>;
  dailySpendMicroUsd: Map<string, number>;
  reservations: Map<string, Map<string, number>>;
  overruns: Map<string, { count: number; totalOverrunMicroUsd: number }>;
  warned: boolean;
}

const GLOBAL_DEV_GUARD_KEY = "__spendcyIntakeDevGuardState__";

function getDevGuardState(): DevInMemoryGuardState {
  const g = globalThis as unknown as Record<string, DevInMemoryGuardState | undefined>;
  if (!g[GLOBAL_DEV_GUARD_KEY]) {
    g[GLOBAL_DEV_GUARD_KEY] = {
      minuteHits: new Map(),
      dayHits: new Map(),
      dailySpendMicroUsd: new Map(),
      reservations: new Map(),
      overruns: new Map(),
      warned: false,
    };
  }
  return g[GLOBAL_DEV_GUARD_KEY]!;
}

export function resetDevInMemoryGuardStateForTests(): void {
  const g = globalThis as unknown as Record<string, DevInMemoryGuardState | undefined>;
  delete g[GLOBAL_DEV_GUARD_KEY];
}

/**
 * NON-PRODUCTION ONLY: process-local in-memory fallback used solely when
 * NODE_ENV !== "production" and Upstash Redis env vars are not set.
 * Never shared across server instances or persisted across restarts.
 */
export function createDevInMemoryIntakeGuard(params: {
  dailyBudgetMicroUsd?: number;
  now?: () => Date;
  createId?: () => string;
} = {}): IntakeGuard {
  const dailyBudgetMicroUsd =
    params.dailyBudgetMicroUsd ?? INTAKE_LIMITS.dailyBudgetMicroUsd;
  const now = params.now ?? (() => new Date());
  const createId = params.createId ?? (() => crypto.randomUUID());

  const state = getDevGuardState();
  if (!state.warned) {
    state.warned = true;
    console.warn(
      "[spendcy/ai-intake] NON-PRODUCTION FALLBACK ACTIVE: Upstash Redis credentials are missing. Using process-local in-memory rate limiting and daily budget tracking. Do NOT rely on this in production.",
    );
  }

  function checkWindow(
    map: Map<string, number[]>,
    key: string,
    limit: number,
    windowMs: number,
    windowName: "minute" | "day",
  ): RateLimitDecision {
    const currentMs = now().getTime();
    const cutoff = currentMs - windowMs;
    const recent = (map.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= limit) {
      map.set(key, recent);
      const oldest = recent[0] ?? currentMs;
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAtMs: oldest + windowMs,
        window: windowName,
      };
    }
    recent.push(currentMs);
    map.set(key, recent);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - recent.length),
      resetAtMs: currentMs + windowMs,
      window: windowName,
    };
  }

  return {
    mode: "dev-in-memory",

    async checkRateLimit(clientIp: string) {
      const hashedId = hashClientIp(clientIp);
      const minuteDecision = checkWindow(
        state.minuteHits,
        hashedId,
        INTAKE_LIMITS.rateLimitPerMinutePerIp,
        60_000,
        "minute",
      );
      if (!minuteDecision.allowed) {
        return {
          ok: false,
          reason: "rate_limited",
          decision: minuteDecision,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((minuteDecision.resetAtMs - now().getTime()) / 1000),
          ),
        };
      }
      const dayDecision = checkWindow(
        state.dayHits,
        hashedId,
        INTAKE_LIMITS.rateLimitPerDayPerIp,
        86_400_000,
        "day",
      );
      if (!dayDecision.allowed) {
        return {
          ok: false,
          reason: "rate_limited",
          decision: dayDecision,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((dayDecision.resetAtMs - now().getTime()) / 1000),
          ),
        };
      }
      return { ok: true, decision: minuteDecision };
    },

    async reserveDailyBudget(reservedMicroUsd: number) {
      if (!Number.isSafeInteger(reservedMicroUsd) || reservedMicroUsd <= 0) {
        return {
          ok: false,
          reason: "guard_unavailable",
          message: "Invalid budget reservation amount.",
        };
      }
      const currentDate = now();
      const utcDayKey = getUtcDayKey(currentDate);
      const current = state.dailySpendMicroUsd.get(utcDayKey) ?? 0;
      if (current + reservedMicroUsd > dailyBudgetMicroUsd) {
        return {
          ok: false,
          reason: "budget_exhausted",
          currentSpendMicroUsd: current,
          limitMicroUsd: dailyBudgetMicroUsd,
          retryAfterSeconds: secondsUntilNextUtcDay(currentDate),
          mode: "dev-in-memory",
        };
      }
      const reservationId = createId();
      const updated = current + reservedMicroUsd;
      state.dailySpendMicroUsd.set(utcDayKey, updated);
      let dayReservations = state.reservations.get(utcDayKey);
      if (!dayReservations) {
        dayReservations = new Map();
        state.reservations.set(utcDayKey, dayReservations);
      }
      dayReservations.set(reservationId, reservedMicroUsd);
      return {
        ok: true,
        reservation: {
          reservationId,
          utcDayKey,
          reservedMicroUsd,
          totalSpendAfterReserveMicroUsd: updated,
          mode: "dev-in-memory",
        },
      };
    },

    async reconcileDailyBudget(reservation: BudgetReservation, actualMicroUsd: number) {
      if (
        typeof actualMicroUsd !== "number" ||
        !Number.isFinite(actualMicroUsd) ||
        !Number.isSafeInteger(actualMicroUsd) ||
        actualMicroUsd < 0
      ) {
        return {
          ok: false,
          message: "Invalid actual usage amount; reservation retained.",
        };
      }
      const dayReservations = state.reservations.get(reservation.utcDayKey);
      const reserved = dayReservations?.get(reservation.reservationId);
      const current = state.dailySpendMicroUsd.get(reservation.utcDayKey) ?? 0;
      if (reserved === undefined) {
        return {
          ok: true,
          updatedSpendMicroUsd: current,
          overrun: false,
          overrunMicroUsd: 0,
          dailyLimitExceeded: current > dailyBudgetMicroUsd,
          mode: "dev-in-memory",
        };
      }
      dayReservations!.delete(reservation.reservationId);
      const updated = Math.max(0, current + (actualMicroUsd - reserved));
      state.dailySpendMicroUsd.set(reservation.utcDayKey, updated);
      const overrunMicroUsd =
        actualMicroUsd > reserved ? actualMicroUsd - reserved : 0;
      const overrun = overrunMicroUsd > 0;
      if (overrun) {
        const existing = state.overruns.get(reservation.utcDayKey) ?? {
          count: 0,
          totalOverrunMicroUsd: 0,
        };
        state.overruns.set(reservation.utcDayKey, {
          count: existing.count + 1,
          totalOverrunMicroUsd: existing.totalOverrunMicroUsd + overrunMicroUsd,
        });
      }
      return {
        ok: true,
        updatedSpendMicroUsd: updated,
        overrun,
        overrunMicroUsd,
        dailyLimitExceeded: updated > dailyBudgetMicroUsd,
        mode: "dev-in-memory",
      };
    },
  };
}

export type ResolveGuardResult =
  | { readonly ok: true; readonly guard: IntakeGuard }
  | { readonly ok: false; readonly message: string };

/**
 * Resolves the active intake guard.
 * - Production (`NODE_ENV === "production"`): REQUIRES Upstash Redis credentials; fails closed otherwise.
 * - Non-production: uses Upstash Redis when configured, or falls back to the clearly isolated
 *   process-local in-memory guard ONLY when credentials are omitted.
 */
export function resolveIntakeGuard(
  env: Record<string, string | undefined> = process.env,
): ResolveGuardResult {
  const url = env.UPSTASH_REDIS_REST_URL?.trim() ?? "";
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? "";
  const isProduction = env.NODE_ENV === "production";

  if (url && token) {
    try {
      const redis = new Redis({ url, token });
      const minuteLimiter = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(
          INTAKE_LIMITS.rateLimitPerMinutePerIp,
          "1 m",
        ),
        prefix: "spendcy:intake:rl:min",
        analytics: false,
      });
      const dayLimiter = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(
          INTAKE_LIMITS.rateLimitPerDayPerIp,
          "24 h",
        ),
        prefix: "spendcy:intake:rl:day",
        analytics: false,
      });
      return {
        ok: true,
        guard: createRedisIntakeGuard({ redis, minuteLimiter, dayLimiter }),
      };
    } catch {
      return {
        ok: false,
        message: "Rate limiting and budget store could not be initialized.",
      };
    }
  }

  if (isProduction) {
    return {
      ok: false,
      message:
        "Shared Redis rate limiting and daily budget enforcement are not configured for production.",
    };
  }

  if ((url && !token) || (!url && token)) {
    return {
      ok: false,
      message:
        "Incomplete Upstash Redis configuration: both URL and token are required.",
    };
  }

  return {
    ok: true,
    guard: createDevInMemoryIntakeGuard(),
  };
}
