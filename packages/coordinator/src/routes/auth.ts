import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import {
  LoginInitRequestSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
} from '@argus/shared';
import { AuditService } from '../services/audit.js';
import { JwtService } from '../services/jwt.js';
import { TotpService } from '../services/totp.js';

const prisma = new PrismaClient();

// Rate limiter: max 10 спроб логіну на IP за хвилину
const loginAttempts = new Map<string, { count: number; windowStart: number }>();
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 60_000;

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of loginAttempts) {
    if (now - entry.windowStart > LOGIN_WINDOW_MS) loginAttempts.delete(ip);
  }
}, LOGIN_WINDOW_MS);

function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.windowStart > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= LOGIN_LIMIT) return false;
  entry.count++;
  return true;
}

// Відповідність ролі → дозволені методи входу
const ROLE_ALLOWED_AUTH: Record<string, string[]> = {
  ADMIN:  ['local'],
  EDITOR: ['local', 'github'],
  VIEWER: ['local', 'google'],
};

export default async function authRoutes(fastify: FastifyInstance) {

  // Реєстрація з вибором ролі
  fastify.post('/register', async (request, reply) => {
    const bodySchema = RegisterRequestSchema.extend({
      role:       z.enum(['VIEWER', 'EDITOR', 'ADMIN']).default('VIEWER'),
      inviteCode: z.string().optional(),
    });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }

    const { email, salt, authProof, argon2Params, publicKey, role, inviteCode } = parsed.data;

    // ADMIN потребує invite-коду
    if (role === 'ADMIN') {
      const required = process.env.ADMIN_INVITE_CODE;
      if (!required || inviteCode !== required) {
        return reply.status(403).send({ error: { code: 'INVALID_INVITE_CODE', message: 'Невірний код запрошення для ролі ADMIN' } });
      }
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return reply.status(400).send({ error: { code: 'EMAIL_IN_USE', message: 'Email вже зареєстровано' } });
    }

    const user = await prisma.user.create({
      data: {
        email,
        role,
        authMethod: 'local',
        argon2Salt: salt,
        authProofHash: authProof,
        argon2Params: JSON.stringify(argon2Params),
        publicKey,
      },
    });

    const tokens = JwtService.generateTokens(user.id, user.role);

    await AuditService.log({
      userId: user.id,
      action: 'register',
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
      success: true,
      details: { role },
    });

    // ADMIN повинен відразу налаштувати 2FA — повертаємо флаг
    return reply.status(201).send({
      accessToken: tokens.accessToken,
      requireMfaSetup: role === 'ADMIN',
    });
  });

  // Крок 1 логіну: отримати сіль для Argon2
  fastify.post('/login-init', async (request, reply) => {
    const parsed = LoginInitRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (!user || user.authMethod !== 'local' || !user.argon2Salt) {
      return { salt: 'fake_salt_to_prevent_enumeration', argon2Params: { t: 3, m: 65536, p: 4 } };
    }

    return { salt: user.argon2Salt, argon2Params: JSON.parse(user.argon2Params || '{}') };
  });

  // Крок 2 логіну: authProof (і TOTP якщо увімкнено)
  fastify.post('/login', async (request, reply) => {
    if (!checkLoginRateLimit(request.ip)) {
      return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: 'Забагато спроб входу' } });
    }

    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const { email, authProof } = parsed.data;
    const user = await prisma.user.findUnique({ where: { email } });

    if (!user || user.authMethod !== 'local' || user.authProofHash !== authProof) {
      await AuditService.log({
        action: 'login', ipAddress: request.ip, userAgent: request.headers['user-agent'],
        success: false, details: { email },
      });
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Невірні облікові дані' } });
    }

    // Якщо 2FA увімкнена — повертаємо mfaRequired
    if (user.mfaEnabled && user.mfaSecret) {
      // Видаємо короткоживучий токен для підтвердження TOTP
      const mfaToken = JwtService.generateMfaToken(user.id);
      return { mfaRequired: true, mfaToken };
    }

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = JwtService.generateTokens(user.id, user.role);

    await AuditService.log({
      userId: user.id, action: 'login', ipAddress: request.ip,
      userAgent: request.headers['user-agent'], success: true,
    });

    // ADMIN без 2FA — пускаємо, але вимагаємо негайне налаштування
    const requireMfaSetup = user.role === 'ADMIN' && !user.mfaEnabled;
    return { accessToken: tokens.accessToken, requireMfaSetup };
  });

  // Крок 2b: підтвердження TOTP при логіні
  fastify.post('/login/mfa', async (request, reply) => {
    const parsed = z.object({
      mfaToken: z.string().min(1),
      totpCode: z.string().length(6),
    }).safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const { mfaToken, totpCode } = parsed.data;
    const payload = JwtService.verifyMfaToken(mfaToken);
    if (!payload) {
      return reply.status(401).send({ error: { code: 'INVALID_MFA_TOKEN' } });
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.mfaSecret) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }

    if (!TotpService.verify(totpCode, user.mfaSecret)) {
      await AuditService.log({
        userId: user.id, action: 'login_mfa_failed', ipAddress: request.ip,
        userAgent: request.headers['user-agent'], success: false,
      });
      return reply.status(401).send({ error: { code: 'INVALID_TOTP', message: 'Невірний код 2FA' } });
    }

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = JwtService.generateTokens(user.id, user.role);

    await AuditService.log({
      userId: user.id, action: 'login', ipAddress: request.ip,
      userAgent: request.headers['user-agent'], success: true,
      details: { method: '2fa' },
    });

    return { accessToken: tokens.accessToken };
  });

  // Генерація TOTP-секрету (перший крок налаштування 2FA)
  fastify.post('/mfa/setup', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) return reply.status(404).send({ error: { code: 'NOT_FOUND' } });

    const secret = TotpService.generateSecret();
    const qrDataUrl = await TotpService.generateQRDataUrl(user.email, secret);

    // Тимчасово зберігаємо секрет (ще не підтверджений)
    await prisma.user.update({ where: { id: user.id }, data: { mfaSecret: secret } });

    return { secret, qrDataUrl };
  });

  // Підтвердження налаштування 2FA (користувач вводить перший код)
  fastify.post('/mfa/confirm', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });

    const parsed = z.object({ totpCode: z.string().length(6) }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.mfaSecret) {
      return reply.status(400).send({ error: { code: 'MFA_NOT_INITIATED' } });
    }

    if (!TotpService.verify(parsed.data.totpCode, user.mfaSecret)) {
      return reply.status(400).send({ error: { code: 'INVALID_TOTP', message: 'Невірний код. Перевірте час на пристрої.' } });
    }

    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });

    await AuditService.log({
      userId: user.id, action: 'mfa_enabled', ipAddress: request.ip,
      userAgent: request.headers['user-agent'], success: true,
    });

    return { ok: true };
  });

  // Вимкнення 2FA (тільки для EDITOR/VIEWER; ADMIN не може вимкнути)
  fastify.post('/mfa/disable', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });

    if (payload.role === 'ADMIN') {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'ADMIN не може вимкнути 2FA' } });
    }

    const parsed = z.object({ totpCode: z.string().length(6) }).safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.mfaSecret) return reply.status(400).send({ error: { code: 'MFA_NOT_ENABLED' } });

    if (!TotpService.verify(parsed.data.totpCode, user.mfaSecret)) {
      return reply.status(400).send({ error: { code: 'INVALID_TOTP', message: 'Невірний код 2FA' } });
    }

    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null } });

    await AuditService.log({
      userId: user.id, action: 'mfa_disabled', ipAddress: request.ip,
      userAgent: request.headers['user-agent'], success: true,
    });

    return { ok: true };
  });

  // Інфо про поточного юзера
  fastify.get('/me', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });
    }
    const payload = JwtService.verifyAccessToken(authHeader.split(' ')[1]);
    if (!payload) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });

    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) return reply.status(401).send({ error: { code: 'UNAUTHORIZED' } });

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      authMethod: user.authMethod,
      mfaEnabled: user.mfaEnabled,
      publicKey: user.publicKey,
      allowedAuthMethods: ROLE_ALLOWED_AUTH[user.role] ?? ['local'],
    };
  });
}
