import { create } from 'zustand';

// MEK тримаємо лише в пам'яті — zero-knowledge: при перезавантаженні
// користувач мусить залогінитись заново.

export type Role = 'ADMIN' | 'EDITOR' | 'VIEWER';

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN:  'Administrator',
  EDITOR: 'Data Editor',
  VIEWER: 'Viewer',
};

export const ROLE_COLOR: Record<Role, string> = {
  ADMIN:  'bg-red-500/10 text-red-400 border border-red-500/20',
  EDITOR: 'bg-blue-500/10 text-blue-400 border border-blue-500/20',
  VIEWER: 'bg-green-500/10 text-green-400 border border-green-500/20',
};

type User = {
  id: string;
  email: string;
  role: Role;
  publicKey: string | null;
};

type State = {
  accessToken: string | null;
  mek: Uint8Array<ArrayBuffer> | null;
  user: User | null;
  setSession: (token: string, mek: Uint8Array<ArrayBuffer> | null) => void;
  setUser: (u: User | null) => void;
  logout: () => void;
};

export const useAuth = create<State>((set) => ({
  accessToken: typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null,
  mek: null,
  user: null,
  setSession: (token, mek) => {
    localStorage.setItem('accessToken', token);
    set({ accessToken: token, mek });
  },
  setUser: (u) => set({ user: u }),
  logout: () => {
    localStorage.removeItem('accessToken');
    set({ accessToken: null, mek: null, user: null });
  },
}));
