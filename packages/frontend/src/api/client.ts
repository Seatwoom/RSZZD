// HTTP-клієнт: усі API-виклики йдуть через Edge Router (vite proxy → :18443 → :19000).
// Чанки читаються/пишуться безпосередньо зі storage-вузлів за URL-ами з маніфесту.

import { useAuth } from '../store/auth.js';

type Json = Record<string, any>;

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = useAuth.getState().accessToken;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(path, { ...init, headers });
  if (res.status === 401) {
    useAuth.getState().logout();
    throw new Error('Unauthorized');
  }
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const msg = (body?.error?.message as string) || (body?.error?.code as string) || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return body as T;
}

export const api = {
  get: <T = Json>(p: string) => request<T>(p, { method: 'GET' }),
  post: <T = Json>(p: string, body: any) => request<T>(p, { method: 'POST', body: JSON.stringify(body) }),
  patch: <T = Json>(p: string, body: any) => request<T>(p, { method: 'PATCH', body: JSON.stringify(body) }),
  put:   <T = Json>(p: string, body: any) => request<T>(p, { method: 'PUT',   body: JSON.stringify(body) }),
  del:   <T = Json>(p: string) => request<T>(p, { method: 'DELETE' }),
};
