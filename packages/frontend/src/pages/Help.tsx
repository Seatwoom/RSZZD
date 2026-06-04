import {
  HelpCircle, Shield, Edit3, Eye, BookOpen,
  Lock, Users, Server, ScrollText, Key, FileText, Settings,
  CheckCircle, XCircle, AlertCircle, ChevronDown, ChevronRight,
} from 'lucide-react';
import { useState } from 'react';
import { useAuth, ROLE_LABEL, ROLE_COLOR, type Role } from '../store/auth.js';

type SectionProps = {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
};

function Section({ title, icon, children, defaultOpen = false }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="bg-[#0F1419] border border-[#1F2937] rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-[#1F2937]/30 transition-colors"
      >
        <div className="flex items-center gap-3">
          <span className="text-[#FFB300]">{icon}</span>
          <span className="text-sm font-semibold text-white">{title}</span>
        </div>
        {open ? <ChevronDown size={16} className="text-gray-500" /> : <ChevronRight size={16} className="text-gray-500" />}
      </button>
      {open && (
        <div className="px-5 pb-5 border-t border-[#1F2937]">
          <div className="pt-4">{children}</div>
        </div>
      )}
    </div>
  );
}

type FeatureRowProps = { label: string; admin: boolean; editor: boolean; viewer: boolean };

function FeatureRow({ label, admin, editor, viewer }: FeatureRowProps) {
  const icon = (v: boolean) =>
    v
      ? <CheckCircle size={14} className="text-green-400 shrink-0" />
      : <XCircle size={14} className="text-gray-700 shrink-0" />;
  return (
    <tr className="border-t border-[#1F2937]">
      <td className="py-2 pr-4 text-sm text-gray-300">{label}</td>
      <td className="py-2 text-center">{icon(admin)}</td>
      <td className="py-2 text-center">{icon(editor)}</td>
      <td className="py-2 text-center">{icon(viewer)}</td>
    </tr>
  );
}

const FEATURES: FeatureRowProps[] = [
  { label: 'Переглядати свої файли',         admin: true,  editor: true,  viewer: true  },
  { label: 'Переглядати всі файли системи',  admin: true,  editor: false, viewer: false },
  { label: 'Завантажувати файли',            admin: true,  editor: true,  viewer: false },
  { label: 'Скачувати власні файли',         admin: true,  editor: true,  viewer: false },
  { label: 'Скачувати файли з READ_WRITE',   admin: false, editor: true,  viewer: false },
  { label: 'Видаляти файли',                 admin: true,  editor: true,  viewer: false },
  { label: 'Управляти правами файлу',        admin: true,  editor: true,  viewer: false },
  { label: 'Створювати нотатки',             admin: true,  editor: true,  viewer: false },
  { label: 'Редагувати власні нотатки',      admin: true,  editor: true,  viewer: false },
  { label: 'Редагувати будь-які нотатки',    admin: true,  editor: false, viewer: false },
  { label: 'Читати нотатки (READ_ONLY)',      admin: true,  editor: true,  viewer: true  },
  { label: 'Управляти правами нотатки',      admin: true,  editor: true,  viewer: false },
  { label: 'Переглядати кластер та вузли',   admin: true,  editor: false, viewer: false },
  { label: 'Переглядати Jobs Inspector',     admin: true,  editor: false, viewer: false },
  { label: 'Управляти користувачами',        admin: true,  editor: false, viewer: false },
  { label: 'Читати власний Audit Log',        admin: true,  editor: true,  viewer: true  },
  { label: 'Читати Audit Log всіх',           admin: true,  editor: false, viewer: false },
  { label: 'Верифікувати Audit Log',          admin: true,  editor: false, viewer: false },
  { label: 'Змінити власний пароль',          admin: true,  editor: true,  viewer: true  },
  { label: 'Активувати MFA (TOTP)',           admin: true,  editor: true,  viewer: true  },
];

// ---- Секція: Файли ----

function FilesHelp({ role }: { role: Role }) {
  if (role === 'VIEWER') return (
    <div className="space-y-3 text-sm text-gray-400">
      <p>Ви маєте статус <span className="text-blue-400 font-medium">Viewer</span> — тобто читач.</p>
      <p>Завантажувати нові файли або скачувати вміст неможливо. Але ви можете:</p>
      <ul className="list-disc list-inside space-y-1.5 mt-2">
        <li>Переглядати список файлів, до яких вам надали доступ</li>
        <li>Бачити метадані: ім'я, розмір, дату, тип файлу, кількість чанків</li>
        <li>Перевіряти статус Ed25519-підпису координатора</li>
        <li>Бачити розподіл чанків між вузлами кластера</li>
      </ul>
      <div className="mt-3 p-3 bg-yellow-500/5 border border-yellow-500/20 rounded-lg">
        <p className="text-yellow-400 text-xs">Щоб скачати файл, ваш MEK (ключ шифрування) повинен мати доступ до DEK файлу. Це можливо тільки якщо власник надав вам рівень READ_WRITE.</p>
      </div>
    </div>
  );

  if (role === 'EDITOR') return (
    <div className="space-y-4 text-sm text-gray-400">
      <div>
        <p className="text-white font-medium mb-2">Завантаження файлу</p>
        <ol className="list-decimal list-inside space-y-1.5">
          <li>Перейдіть до <span className="text-[#FFB300]">Файли</span></li>
          <li>Перетягніть файл у зону upload або натисніть для вибору</li>
          <li>Файл шифрується прямо в браузері (DEK генерується локально)</li>
          <li>Чанки завантажуються на storage node через координатора</li>
          <li>Маніфест підписується Ed25519 ключем координатора</li>
        </ol>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Скачування файлу</p>
        <p>Кнопка "Завантажити" доступна тільки для <strong className="text-white">ваших власних файлів</strong>.</p>
        <p className="mt-1">Файли інших користувачів — навіть з READ_WRITE — не можна скачати, бо DEK зашифрований вашим MEK, якого немає у координатора.</p>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Управління правами</p>
        <p>У <span className="text-[#FFB300]">FileDetail</span> або в списку файлів є кнопка "Права". Ви можете:</p>
        <ul className="list-disc list-inside mt-1 space-y-1">
          <li><span className="text-[#FFB300]">READ_WRITE</span> — бачить файл, може скачати (якщо є DEK)</li>
          <li><span className="text-blue-400">READ_ONLY</span> — бачить метадані, не може скачати</li>
          <li><span className="text-gray-500">HIDDEN</span> — файл не видно у списку</li>
        </ul>
      </div>
    </div>
  );

  return (
    <div className="space-y-4 text-sm text-gray-400">
      <p>Адмін бачить <strong className="text-white">абсолютно всі файли</strong> системи незалежно від прав доступу.</p>
      <ul className="list-disc list-inside space-y-1.5">
        <li>Кнопка "Права" доступна в FileDetail для будь-якого файлу</li>
        <li>Скачати чужий файл <strong className="text-white">неможливо</strong> — DEK зашифрований MEK власника</li>
        <li>Це Zero-Knowledge архітектура: адмін не має MEK жодного користувача</li>
        <li>Видалення: адмін може видалити будь-який файл</li>
      </ul>
      <div className="mt-2 p-3 bg-blue-500/5 border border-blue-500/20 rounded-lg text-xs text-blue-400">
        Навмисне обмеження: адмін може керувати метаданими, але не може читати вміст. Це є доказом Zero-Knowledge властивості системи.
      </div>
    </div>
  );
}

// ---- Секція: Нотатки ----

function NotesHelp({ role }: { role: Role }) {
  if (role === 'VIEWER') return (
    <div className="space-y-3 text-sm text-gray-400">
      <p>Viewer може читати нотатки, якщо власник надав доступ рівня <span className="text-blue-400">READ_ONLY</span> або <span className="text-[#FFB300]">READ_WRITE</span>.</p>
      <ul className="list-disc list-inside space-y-1 mt-2">
        <li>Натисніть на нотатку в списку — відкриється вміст</li>
        <li>READ_ONLY: можна читати, не можна редагувати</li>
        <li>READ_WRITE: можна читати і редагувати</li>
        <li>Нотатки без доступу — не видні</li>
      </ul>
    </div>
  );

  return (
    <div className="space-y-4 text-sm text-gray-400">
      <div>
        <p className="text-white font-medium mb-2">Редактор нотаток</p>
        <p>ARGUS підтримує форматований текст (Rich Text Editor):</p>
        <div className="grid grid-cols-2 gap-2 mt-2">
          {[
            ['B', 'Жирний текст'],
            ['I', 'Курсив'],
            ['U', 'Підкреслення'],
            ['S', 'Закреслення'],
            ['H1 / H2 / H3', 'Заголовки'],
            ['`code`', 'Інлайн-код'],
            ['```', 'Блок коду'],
            ['—', 'Цитата'],
            ['•– / 1.', 'Списки'],
            ['hr', 'Горизонтальна лінія'],
          ].map(([btn, desc]) => (
            <div key={btn} className="flex items-center gap-2">
              <code className="text-[#FFB300] bg-[#1F2937] px-1.5 py-0.5 rounded text-[11px] font-mono min-w-[2.5em] text-center">{btn}</code>
              <span className="text-xs">{desc}</span>
            </div>
          ))}
        </div>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Права доступу до нотатки</p>
        <p>Натисніть іконку <Users size={12} className="inline" /> у списку нотаток, щоб відкрити менеджер прав:</p>
        <ul className="list-disc list-inside mt-1 space-y-1">
          <li><span className="text-[#FFB300]">READ_WRITE</span> — читання і редагування</li>
          <li><span className="text-blue-400">READ_ONLY</span> — тільки читання</li>
          <li><span className="text-gray-500">HIDDEN</span> — нотатка прихована</li>
        </ul>
      </div>
    </div>
  );
}

// ---- Секція: Крипто ----

function CryptoHelp() {
  return (
    <div className="space-y-4 text-sm text-gray-400">
      <div className="grid grid-cols-1 gap-3">
        {[
          {
            term: 'MEK — Master Encryption Key',
            color: 'text-[#FFB300]',
            desc: 'Ваш головний ключ шифрування. Деривується з пароля через Argon2id (t=3, m=64МБ, p=4). Ніколи не залишає браузер.',
          },
          {
            term: 'AuthProof',
            color: 'text-green-400',
            desc: 'HKDF(MEK, "auth-token", 32 байт). Надсилається на сервер замість пароля. Сервер зберігає SHA-256(AuthProof) — не може відновити MEK.',
          },
          {
            term: 'DEK — Data Encryption Key',
            color: 'text-blue-400',
            desc: 'Унікальний 32-байтний ключ для кожного файлу. Генерується випадково в браузері. Шифрується MEK і зберігається на сервері як encryptedDek.',
          },
          {
            term: 'AES-256-GCM',
            color: 'text-purple-400',
            desc: 'Алгоритм шифрування чанків. Authenticated Encryption: будь-яка модифікація ciphertext виявляється через 128-бітний GCM Tag.',
          },
          {
            term: 'Ed25519',
            color: 'text-red-400',
            desc: 'Алгоритм підпису маніфестів координатором. Клієнт перевіряє підпис при кожному скачуванні. Підроблений маніфест → відмова завантажити.',
          },
          {
            term: 'HKDF IV',
            color: 'text-cyan-400',
            desc: 'IV кожного чанку = HKDF(DEK, "iv"||uint32LE(index), 12 байт). Детермінований → resumable uploads. DEK унікальний → IV ніколи не повторюється.',
          },
        ].map(({ term, color, desc }) => (
          <div key={term} className="p-3 bg-[#0A0E14] rounded-lg border border-[#1F2937]">
            <div className={`font-mono text-xs font-semibold mb-1 ${color}`}>{term}</div>
            <div className="text-xs leading-relaxed">{desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Секція: Акаунт ----

function AccountHelp() {
  return (
    <div className="space-y-4 text-sm text-gray-400">
      <div>
        <p className="text-white font-medium mb-2">Налаштування</p>
        <ul className="list-disc list-inside space-y-1.5">
          <li><strong className="text-white">Зміна пароля</strong> — генерується новий MEK, всі DEK перешифровуються</li>
          <li><strong className="text-white">MFA/TOTP</strong> — активація двофакторної автентифікації (Google Authenticator)</li>
          <li><strong className="text-white">Публічний ключ</strong> — ваш Ed25519 публічний ключ для майбутнього sharing</li>
        </ul>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Мій журнал (Audit Log)</p>
        <p>Кожна ваша дія фіксується в захищеному журналі:</p>
        <ul className="list-disc list-inside space-y-1 mt-1">
          <li>Логін/Logout, реєстрація</li>
          <li>Завантаження та скачування файлів</li>
          <li>Зміни прав доступу</li>
          <li>Зміни налаштувань</li>
        </ul>
        <p className="mt-2 text-xs text-gray-600">Кожен запис захищений SHA-256 chain — підробка виявляється автоматично.</p>
      </div>
    </div>
  );
}

// ---- Секція: Адмін (тільки ADMIN) ----

function AdminHelp() {
  return (
    <div className="space-y-4 text-sm text-gray-400">
      <div>
        <p className="text-white font-medium mb-2">Cluster Dashboard</p>
        <p>Відображає топологію кластера storage nodes у реальному часі через WebSocket:</p>
        <ul className="list-disc list-inside space-y-1 mt-1">
          <li>Граф вузлів з "очима" (healthy = відкрите, unhealthy = закрите)</li>
          <li>Кнопка "Kill" — симулює відмову вузла для demo failover</li>
          <li>Метрики: використаний простір, кількість чанків</li>
          <li>Consistent Hash Ring: розподіл ключів між вузлами</li>
        </ul>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Jobs Inspector</p>
        <p>BullMQ черга завдань. Потребує Redis (REDIS_URL в .env). Показує:</p>
        <ul className="list-disc list-inside space-y-1 mt-1">
          <li>Статистику: active / completed / failed / waiting / delayed</li>
          <li>Деталі кожного job: дані, прогрес, помилки</li>
        </ul>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Управління користувачами</p>
        <ul className="list-disc list-inside space-y-1">
          <li>Список всіх користувачів з ролями та методом auth</li>
          <li>Зміна ролі (ADMIN / EDITOR / VIEWER)</li>
          <li>Скидання MFA</li>
          <li>Деактивація акаунту</li>
        </ul>
      </div>
      <div>
        <p className="text-white font-medium mb-2">Audit Log (повний)</p>
        <p>Адмін бачить журнал усіх користувачів і може запустити верифікацію SHA-256 chain.</p>
        <code className="text-xs text-green-400 bg-[#0A0E14] border border-[#1F2937] px-2 py-1 rounded block mt-1">
          POST /api/v1/audit/verify → {'{ valid: bool, brokenAt?: id }'}
        </code>
      </div>
    </div>
  );
}

// ---- Секція: OAuth ----

function OAuthHelp() {
  return (
    <div className="space-y-3 text-sm text-gray-400">
      <p>OAuth-акаунти (Google/GitHub) мають обмеження порівняно з local auth:</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="p-3 bg-[#0A0E14] rounded-lg border border-[#1F2937]">
          <div className="text-white text-xs font-semibold mb-1">Google OAuth</div>
          <div className="text-xs space-y-1">
            <div>Роль: <span className="text-blue-400">VIEWER</span></div>
            <div>MEK: відсутній</div>
            <div>Файли: тільки метадані</div>
            <div>Нотатки: тільки READ_ONLY</div>
          </div>
        </div>
        <div className="p-3 bg-[#0A0E14] rounded-lg border border-[#1F2937]">
          <div className="text-white text-xs font-semibold mb-1">GitHub OAuth</div>
          <div className="text-xs space-y-1">
            <div>Роль: <span className="text-[#FFB300]">EDITOR</span></div>
            <div>MEK: відсутній</div>
            <div>Файли: метадані, завантаження</div>
            <div>Нотатки: читання/редагування</div>
          </div>
        </div>
      </div>
      <div className="p-3 bg-yellow-500/5 border border-yellow-500/20 rounded-lg text-xs text-yellow-400">
        OAuth-користувачі не мають MEK → не можуть розшифрувати файли. Це архітектурне обмеження Zero-Knowledge системи.
      </div>
    </div>
  );
}

export default function Help() {
  const { user } = useAuth();
  const role = user?.role as Role;

  const roleColors: Record<Role, string> = {
    ADMIN:  'bg-red-500/10 text-red-400 border border-red-500/20',
    EDITOR: 'bg-blue-500/10 text-blue-400 border border-blue-500/20',
    VIEWER: 'bg-green-500/10 text-green-400 border border-green-500/20',
  };

  const roleIcons: Record<Role, React.ReactNode> = {
    ADMIN:  <Shield size={16} />,
    EDITOR: <Edit3 size={16} />,
    VIEWER: <Eye size={16} />,
  };

  return (
    <div className="max-w-3xl">
      {/* Header */}
      <div className="flex items-center gap-4 mb-6">
        <div className="flex-1">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <HelpCircle size={20} className="text-[#FFB300]" /> Довідка
          </h2>
          <p className="text-gray-500 text-sm mt-0.5">Детальний опис можливостей системи для вашої ролі</p>
        </div>
        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold ${roleColors[role] ?? ''}`}>
          {roleIcons[role]} {ROLE_LABEL[role] ?? role}
        </div>
      </div>

      {/* Роль-summary */}
      <div className={`mb-5 p-4 rounded-xl border ${
        role === 'ADMIN'  ? 'bg-red-500/5 border-red-500/15' :
        role === 'EDITOR' ? 'bg-blue-500/5 border-blue-500/15' :
                            'bg-green-500/5 border-green-500/15'
      }`}>
        {role === 'ADMIN' && (
          <div className="text-sm text-gray-300 space-y-1">
            <p className="font-semibold text-white">Повний доступ до всіх ресурсів системи.</p>
            <p>Адміністратор бачить всі файли і нотатки, управляє користувачами, кластером і чергою завдань.</p>
            <p className="text-xs text-gray-500 mt-1">Важливо: навіть адмін не може прочитати вміст чужих зашифрованих файлів — це гарантія Zero-Knowledge.</p>
          </div>
        )}
        {role === 'EDITOR' && (
          <div className="text-sm text-gray-300 space-y-1">
            <p className="font-semibold text-white">Повноцінна робота зі сховищем файлів та нотаток.</p>
            <p>Може завантажувати та скачувати власні файли, створювати та редагувати нотатки, надавати доступ іншим.</p>
            <p className="text-xs text-gray-500 mt-1">Файли зашифровані вашим MEK — тільки ви можете їх розшифрувати.</p>
          </div>
        )}
        {role === 'VIEWER' && (
          <div className="text-sm text-gray-300 space-y-1">
            <p className="font-semibold text-white">Доступ для читання до дозволених ресурсів.</p>
            <p>Бачить файли та нотатки до яких отримав доступ. Не може завантажувати або скачувати файли.</p>
            <p className="text-xs text-gray-500 mt-1">Щоб отримати більше можливостей — попросіть адміна змінити вашу роль на EDITOR.</p>
          </div>
        )}
      </div>

      {/* Sections */}
      <div className="space-y-3">
        <Section title="Файли та сховище" icon={<FileText size={16} />} defaultOpen>
          <FilesHelp role={role} />
        </Section>

        <Section title="Нотатки та редактор" icon={<BookOpen size={16} />} defaultOpen>
          <NotesHelp role={role} />
        </Section>

        <Section title="Акаунт та безпека" icon={<Key size={16} />}>
          <AccountHelp />
        </Section>

        <Section title="Криптографія (Zero-Knowledge)" icon={<Lock size={16} />}>
          <CryptoHelp />
        </Section>

        <Section title="OAuth (Google / GitHub)" icon={<Settings size={16} />}>
          <OAuthHelp />
        </Section>

        {role === 'ADMIN' && (
          <Section title="Адміністрування системи" icon={<Server size={16} />}>
            <AdminHelp />
          </Section>
        )}

        {/* Таблиця прав */}
        <Section title="Таблиця дозволів за ролями" icon={<ScrollText size={16} />}>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-xs uppercase text-gray-500">
                  <th className="py-2 pr-4 font-medium">Можливість</th>
                  <th className="py-2 text-center font-medium">
                    <span className="text-red-400">ADMIN</span>
                  </th>
                  <th className="py-2 text-center font-medium">
                    <span className="text-blue-400">EDITOR</span>
                  </th>
                  <th className="py-2 text-center font-medium">
                    <span className="text-green-400">VIEWER</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {FEATURES.map(f => (
                  <FeatureRow key={f.label} {...f} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center gap-4 text-xs text-gray-600">
            <span className="flex items-center gap-1"><CheckCircle size={12} className="text-green-400" /> доступно</span>
            <span className="flex items-center gap-1"><XCircle size={12} className="text-gray-700" /> недоступно</span>
            <span className="flex items-center gap-1"><AlertCircle size={12} className="text-[#FFB300]" /> поточна роль: <strong className={ROLE_COLOR[role] ?? ''}>{ROLE_LABEL[role]}</strong></span>
          </div>
        </Section>
      </div>
    </div>
  );
}
