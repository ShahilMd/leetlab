export interface JwtConfig {
  secret: string;
  issuer: string;
  audience: string;
}

export interface GatewayConfig {
  corsOrigin: string;
  rateLimitMax: number;
  trustProxy: boolean;
  cookieSecure: boolean;
  ipHashSecret: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  jwt: JwtConfig;
}

export interface RateLimits {
  global: number;
  login: number;
  register: number;
  refresh: number;
  passwordReset: number;
  verifyEmail: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  global: 120,
  login: 5,
  register: 3,
  refresh: 30,
  passwordReset: 3,
  verifyEmail: 10,
};
