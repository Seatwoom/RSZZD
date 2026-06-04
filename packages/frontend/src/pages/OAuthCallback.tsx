import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth.js';

export default function OAuthCallback() {
  const navigate = useNavigate();
  const setSession = useAuth(s => s.setSession);
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    const hash = window.location.hash.slice(1);
    const params = new URLSearchParams(hash);
    const token = params.get('token');

    if (!token) {
      navigate('/login?error=oauth_failed', { replace: true });
      return;
    }

    // OAuth-юзери не мають MEK (пароль не вводили) — null
    setSession(token, null);
    navigate('/files', { replace: true });
  }, [navigate, setSession]);

  return (
    <div className="min-h-screen bg-[#0A0E14] flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <div className="w-8 h-8 border-2 border-[#FFB300]/30 border-t-[#FFB300] rounded-full animate-spin" />
        <p className="text-gray-400 text-sm">Завершення авторизації...</p>
      </div>
    </div>
  );
}
