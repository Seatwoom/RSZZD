import { z } from 'zod';

export const RegistrationFormSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  confirmPassword: z.string()
}).refine(data => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"]
});

export const LoginFormSchema = z.object({
  email: z.string().email(),
  password: z.string()
});
