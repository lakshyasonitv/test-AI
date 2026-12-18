import { z } from "zod";

export const AUTH_KINDS = ["none", "bearer", "apiKey", "basic", "oauth2", "login"] as const;
export const HttpAuthSettings = z.object({
  kind: z.enum(AUTH_KINDS),
  origin: z.string().max(2000).optional(),
  keyName: z.string().max(100).optional(),
  keyLocation: z.enum(["header", "query"]).optional(),
  tokenUrl: z.string().max(2000).optional(),
  grant: z.enum(["client_credentials", "refresh_token"]).optional(),
  tokenPath: z.string().max(300).optional(),
}).strict();
export type HttpAuthSettings = z.infer<typeof HttpAuthSettings>;
export const HttpAuthCredentials = z.object({
  token: z.string().max(4000).optional(),
  key: z.string().max(4000).optional(),
  username: z.string().max(1000).optional(),
  password: z.string().max(4000).optional(),
  clientId: z.string().max(1000).optional(),
  clientSecret: z.string().max(4000).optional(),
  refreshToken: z.string().max(4000).optional(),
  loginBody: z.string().max(10000).optional(),
}).strict();
export type HttpAuthCredentials = z.infer<typeof HttpAuthCredentials>;
export interface StoredHttpAuth { settings: HttpAuthSettings; sealed: { ct: string; iv: string; tag: string; custody: string }; revision: string }
export interface PublicHttpAuth { settings: HttpAuthSettings; configured: boolean; hasCredentials: boolean }
