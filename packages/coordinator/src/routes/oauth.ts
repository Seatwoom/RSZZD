import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import { JwtService } from '../services/jwt.js';
import { AuditService } from '../services/audit.js';

const prisma = new PrismaClient();

// OAuth state: CSRF-захист (RFC 6749 §10.12) + роль для реєстрації
type PendingState = {
  provider: string;
  createdAt: number;
  role: 'VIEWER' | 'EDITOR'; // ADMIN через OAuth заборонено
};

const pendingStates = new Map<string, PendingState>();

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of pendingStates) {
    if (now - v.createdAt > 600_000) pendingStates.delete(k);
  }
}, 60_000);

function buildGoogleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id:     process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri:  process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:19000/api/v1/auth/oauth/google/callback',
    response_type: 'code',
    scope:         'openid email profile',
    state,
    access_type:   'online',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

function buildGitHubAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id:    process.env.GITHUB_CLIENT_ID ?? '',
    redirect_uri: process.env.GITHUB_REDIRECT_URI ?? 'http://localhost:19000/api/v1/auth/oauth/github/callback',
    scope:        'read:user user:email',
    state,
  });
  return `https://github.com/login/oauth/authorize?${params}`;
}

async function exchangeGoogleCode(code: string): Promise<{ email: string; name: string; id: string }> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id:     process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri:  process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:19000/api/v1/auth/oauth/google/callback',
      grant_type:    'authorization_code',
    }),
  });
  if (!tokenRes.ok) throw new Error('Google token exchange failed');
  const { access_token } = await tokenRes.json() as { access_token: string };

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!userRes.ok) throw new Error('Google userinfo failed');
  return userRes.json() as Promise<{ email: string; name: string; id: string }>;
}

async function exchangeGitHubCode(code: string): Promise<{ email: string; login: string; id: number }> {
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id:     process.env.GITHUB_CLIENT_ID ?? '',
      client_secret: process.env.GITHUB_CLIENT_SECRET ?? '',
      code,
      redirect_uri:  process.env.GITHUB_REDIRECT_URI ?? 'http://localhost:19000/api/v1/auth/oauth/github/callback',
    }),
  });
  if (!tokenRes.ok) throw new Error('GitHub token exchange failed');
  const { access_token } = await tokenRes.json() as { access_token: string };

  const [userRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'ARGUS/1.0' },
    }),
    fetch('https://api.github.com/user/emails', {
      headers: { Authorization: `Bearer ${access_token}`, 'User-Agent': 'ARGUS/1.0' },
    }),
  ]);
  if (!userRes.ok || !emailsRes.ok) throw new Error('GitHub user fetch failed');

  const user = await userRes.json() as { login: string; id: number };
  const emails = await emailsRes.json() as { email: string; primary: boolean; verified: boolean }[];
  const primary = emails.find(e => e.primary && e.verified);
  if (!primary) throw new Error('Verified primary email not found on GitHub account');
  return { email: primary.email, login: user.login, id: user.id };
}

async function handleOAuthProfile(
  fastify: FastifyInstance,
  reply: any,
  request: any,
  provider: 'google' | 'github',
  providerId: string,
  email: string,
  intendedRole: 'VIEWER' | 'EDITOR',
): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:15173';

  // ADMIN через OAuth — заборонено
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.role === 'ADMIN') {
    const url = new URL(frontendUrl);
    url.pathname = '/login';
    url.searchParams.set('error', 'oauth_admin_blocked');
    return void reply.redirect(url.toString());
  }

  let user = existing;

  if (!user) {
    // Новий OAuth-юзер — використовуємо інтентовану роль (max EDITOR)
    user = await prisma.user.create({
      data: {
        email,
        role:            intendedRole,
        authMethod:      provider,
        oauthProvider:   provider,
        oauthProviderId: providerId,
      },
    });
  } else if (user.authMethod === 'local') {
    // Локальний юзер прив'язує OAuth-провайдера
    await prisma.user.update({
      where: { id: user.id },
      data: { oauthProvider: provider, oauthProviderId: providerId },
    });
  } else if (user.authMethod !== provider) {
    // Спроба увійти через інший провайдер
    const url = new URL(frontendUrl);
    url.pathname = '/login';
    url.searchParams.set('error', 'oauth_provider_mismatch');
    return void reply.redirect(url.toString());
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  const tokens = JwtService.generateTokens(user.id, user.role);

  await AuditService.log({
    userId:    user.id,
    action:    'login',
    ipAddress: request.ip,
    userAgent: request.headers['user-agent'],
    success:   true,
    details:   { provider, method: 'oauth' },
  });

  // Redirect на frontend з токеном у hash (не логується у проксях)
  const redirectUrl = new URL(frontendUrl);
  redirectUrl.pathname = '/oauth-callback';
  redirectUrl.hash = `token=${tokens.accessToken}&provider=${provider}`;
  return void reply.redirect(redirectUrl.toString());
}

export default async function oauthRoutes(fastify: FastifyInstance) {
  const isConfigured = (provider: 'google' | 'github'): boolean => {
    if (provider === 'google') return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    return !!(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
  };

  // Статус провайдерів — публічний ендпоінт
  fastify.get('/providers', async () => ({
    google: isConfigured('google'),
    github: isConfigured('github'),
  }));

  // --- Google (тільки для VIEWER) ---

  fastify.get('/google', async (request, reply) => {
    if (!isConfigured('google')) {
      return reply.status(503).send({ error: { code: 'OAUTH_NOT_CONFIGURED', message: 'Google OAuth не налаштований' } });
    }
    const q = request.query as { role?: string };
    const role = q.role === 'EDITOR' ? 'EDITOR' : 'VIEWER'; // Google дозволено лише VIEWER
    const state = crypto.randomBytes(16).toString('hex');
    pendingStates.set(state, { provider: 'google', createdAt: Date.now(), role });
    return reply.redirect(buildGoogleAuthUrl(state));
  });

  fastify.get('/google/callback', async (request, reply) => {
    const { code, state, error } = request.query as Record<string, string>;
    const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:15173';

    if (error) {
      return reply.redirect(`${frontendUrl}/login?error=oauth_denied`);
    }
    const pending = state ? pendingStates.get(state) : null;
    if (!pending) {
      return reply.status(400).send({ error: { code: 'INVALID_STATE' } });
    }
    pendingStates.delete(state);

    try {
      const profile = await exchangeGoogleCode(code);
      return handleOAuthProfile(fastify, reply, request, 'google', profile.id, profile.email, pending.role);
    } catch (e: any) {
      fastify.log.error(e, 'Google OAuth error');
      return reply.redirect(`${frontendUrl}/login?error=oauth_failed`);
    }
  });

  // --- GitHub (тільки для EDITOR) ---

  fastify.get('/github', async (request, reply) => {
    if (!isConfigured('github')) {
      return reply.status(503).send({ error: { code: 'OAUTH_NOT_CONFIGURED', message: 'GitHub OAuth не налаштований' } });
    }
    const q = request.query as { role?: string };
    const role = q.role === 'VIEWER' ? 'VIEWER' : 'EDITOR'; // GitHub дозволено лише EDITOR
    const state = crypto.randomBytes(16).toString('hex');
    pendingStates.set(state, { provider: 'github', createdAt: Date.now(), role });
    return reply.redirect(buildGitHubAuthUrl(state));
  });

  fastify.get('/github/callback', async (request, reply) => {
    const { code, state, error } = request.query as Record<string, string>;
    const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:15173';

    if (error) {
      return reply.redirect(`${frontendUrl}/login?error=oauth_denied`);
    }
    const pending = state ? pendingStates.get(state) : null;
    if (!pending) {
      return reply.status(400).send({ error: { code: 'INVALID_STATE' } });
    }
    pendingStates.delete(state);

    try {
      const profile = await exchangeGitHubCode(code);
      return handleOAuthProfile(fastify, reply, request, 'github', String(profile.id), profile.email, pending.role);
    } catch (e: any) {
      fastify.log.error(e, 'GitHub OAuth error');
      return reply.redirect(`${frontendUrl}/login?error=oauth_failed`);
    }
  });
}
