import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const ACCESS_TOKEN_SECRET  = process.env.ACCESS_TOKEN_SECRET  || 'dev_access_secret_for_stable_sessions';
const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET || 'dev_refresh_secret_for_stable_sessions';
const MFA_TOKEN_SECRET     = process.env.MFA_TOKEN_SECRET     || 'dev_mfa_secret_short_lived';

export class JwtService {
  static generateTokens(userId: string, role: string) {
    const jti = crypto.randomUUID();
    
    const accessToken = jwt.sign(
      { sub: userId, role, jti },
      ACCESS_TOKEN_SECRET,
      { expiresIn: '15m' }
    );

    const refreshToken = jwt.sign(
      { sub: userId, jti },
      REFRESH_TOKEN_SECRET,
      { expiresIn: '14d' }
    );

    return { accessToken, refreshToken, jti };
  }

  static verifyAccessToken(token: string) {
    try {
      return jwt.verify(token, ACCESS_TOKEN_SECRET) as any;
    } catch (e) {
      return null;
    }
  }

  static verifyRefreshToken(token: string) {
    try {
      return jwt.verify(token, REFRESH_TOKEN_SECRET) as any;
    } catch {
      return null;
    }
  }

  // Короткоживучий токен для 2FA-підтвердження (5 хвилин)
  static generateMfaToken(userId: string): string {
    return jwt.sign({ sub: userId, type: 'mfa' }, MFA_TOKEN_SECRET, { expiresIn: '5m' });
  }

  static verifyMfaToken(token: string): { sub: string } | null {
    try {
      const p = jwt.verify(token, MFA_TOKEN_SECRET) as any;
      if (p.type !== 'mfa') return null;
      return p;
    } catch {
      return null;
    }
  }
}
