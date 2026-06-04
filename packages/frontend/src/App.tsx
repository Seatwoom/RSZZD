import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Eye, File as FileIcon, Server, ScrollText, LogOut,
  Users, Settings, Briefcase, LayoutDashboard, BookOpen, HelpCircle,
} from 'lucide-react';
import { api } from './api/client.js';
import { useAuth, ROLE_LABEL, ROLE_COLOR, type Role } from './store/auth.js';

export default function App() {
  const navigate = useNavigate();
  const { accessToken, mek, user, setUser, logout } = useAuth();

  useEffect(() => {
    if (!accessToken) {
      navigate('/login', { replace: true });
      return;
    }
    void api.get<{ id: string; email: string; role: Role; publicKey: string | null }>('/api/v1/auth/me')
      .then(u => setUser(u))
      .catch(() => {
        logout();
        navigate('/login', { replace: true });
      });
  }, [accessToken, navigate, setUser, logout]);

  if (!user) return (
    <div className="min-h-screen bg-[#0A0E14] flex items-center justify-center">
      <div className="w-5 h-5 border-2 border-gray-600 border-t-[#FFB300] rounded-full animate-spin" />
    </div>
  );

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-sm ${
      isActive
        ? 'bg-[#FFB300]/10 text-[#FFB300] font-medium'
        : 'text-gray-400 hover:bg-[#1F2937]/60 hover:text-gray-200'
    }`;

  const role = user.role as Role;

  const navSection = (label: string) => (
    <div className="pt-3 pb-1">
      <p className="text-[10px] uppercase tracking-wider text-gray-600 px-3 mb-1">{label}</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0A0E14] text-[#E5E7EB]">
      {/* Header */}
      <header className="flex justify-between items-center px-6 py-3 bg-[#0F1419] border-b border-[#1F2937] sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-[#FFB300] flex items-center justify-center text-black shrink-0">
            <Eye size={16} />
          </div>
          <span className="text-lg font-bold text-[#E5E7EB] tracking-wide">ARGUS</span>
          <span className="text-[10px] text-gray-600 border border-[#1F2937] rounded px-1.5 py-0.5 hidden sm:block">
            Zero-Knowledge
          </span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="text-gray-400 hidden md:block truncate max-w-[200px]">{user.email}</span>
          <span className={`px-2 py-0.5 text-xs rounded-md font-medium ${ROLE_COLOR[role] || 'bg-gray-500/10 text-gray-400'}`}>
            {ROLE_LABEL[role] || role}
          </span>
          {!mek && (
            <span className="text-xs text-yellow-500 border border-yellow-500/20 rounded px-2 py-0.5">OAuth</span>
          )}
          <button
            onClick={() => { logout(); navigate('/login'); }}
            className="text-gray-500 hover:text-red-400 flex items-center gap-1.5 transition-colors"
            title="Вийти"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <div className="flex">
        {/* Sidebar */}
        <aside className="w-56 shrink-0 min-h-[calc(100vh-49px)] bg-[#0F1419] border-r border-[#1F2937] p-4 flex flex-col">
          <nav className="space-y-0.5 flex-1">
            {navSection('Огляд')}
            <NavLink to="/dashboard" className={linkClass}>
              <LayoutDashboard size={16} /> Dashboard
            </NavLink>

            {navSection('Сховище')}
            <NavLink to="/files" className={linkClass}>
              <FileIcon size={16} /> {role === 'ADMIN' ? 'Всі файли' : 'Файли'}
            </NavLink>
            <NavLink to="/notes" className={linkClass}>
              <BookOpen size={16} /> Нотатки
            </NavLink>

            {role === 'ADMIN' && (
              <>
                {navSection('Адміністрування')}
                <NavLink to="/cluster" className={linkClass}>
                  <Server size={16} /> Cluster
                </NavLink>
                <NavLink to="/admin/jobs" className={linkClass}>
                  <Briefcase size={16} /> Jobs
                </NavLink>
                <NavLink to="/admin/users" className={linkClass}>
                  <Users size={16} /> Користувачі
                </NavLink>
              </>
            )}

            {navSection('Акаунт')}
            <NavLink to="/audit" className={linkClass}>
              <ScrollText size={16} /> Мій журнал
            </NavLink>
            <NavLink to="/settings" className={linkClass}>
              <Settings size={16} /> Налаштування
            </NavLink>
            <NavLink to="/help" className={linkClass}>
              <HelpCircle size={16} /> Довідка
            </NavLink>
          </nav>

          {/* Role card */}
          <div className="pt-4">
            <div className="bg-[#0A0E14] border border-[#1F2937] rounded-lg p-3 text-xs">
              <div className="text-gray-500 mb-1.5 text-[10px] uppercase tracking-wider">Ваша роль</div>
              <div className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${ROLE_COLOR[role] || ''}`}>
                {ROLE_LABEL[role] || role}
              </div>
              <div className="text-gray-600 mt-2 leading-relaxed text-[11px]">
                {role === 'ADMIN'  && 'Повний доступ: файли, нотатки, кластер, аудит'}
                {role === 'EDITOR' && 'Завантаження, нотатки, управління власними файлами'}
                {role === 'VIEWER' && 'Перегляд та завантаження файлів (тільки читання)'}
              </div>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
