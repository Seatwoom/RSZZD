import { z } from 'zod';

export const LoginInitRequestSchema = z.object({
  email: z.string().email()
});

export const LoginInitResponseSchema = z.object({
  salt: z.string(),
  argon2Params: z.object({
    t: z.number(),
    m: z.number(),
    p: z.number()
  })
});

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  authProof: z.string()
});

export const LoginResponseSchema = z.object({
  accessToken: z.string()
});

export const RegisterRequestSchema = z.object({
  email: z.string().email(),
  salt: z.string(),
  authProof: z.string(),
  argon2Params: z.object({
    t: z.number(),
    m: z.number(),
    p: z.number()
  }),
  publicKey: z.string()
});

export type LoginInitRequest = z.infer<typeof LoginInitRequestSchema>;
export type LoginInitResponse = z.infer<typeof LoginInitResponseSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
