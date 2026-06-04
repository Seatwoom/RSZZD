import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Plus, Trash2, Edit3, Eye, EyeOff, Users, Save, X, Lock } from 'lucide-react';
import { api } from '../api/client.js';
import { useAuth } from '../store/auth.js';
import NotePermissionsModal from '../components/NotePermissionsModal.js';
import RichEditor from '../components/RichEditor.js';

type NoteItem = {
  id: string;
  title: string;
  ownerId: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  accessLevel: string;
};

type NoteDetail = NoteItem & { content: string };

const LEVEL_COLOR: Record<string, string> = {
  READ_WRITE: 'text-[#FFB300] border-[#FFB300]/30 bg-[#FFB300]/5',
  READ_ONLY:  'text-blue-400 border-blue-500/30 bg-blue-500/5',
  HIDDEN:     'text-gray-500 border-gray-600/30 bg-gray-700/10',
};

const LEVEL_ICON: Record<string, React.ReactNode> = {
  READ_WRITE: <Edit3 size={11} />,
  READ_ONLY:  <Eye size={11} />,
  HIDDEN:     <EyeOff size={11} />,
};

function timeAgo(s: string): string {
  const d = Math.floor((Date.now() - new Date(s).getTime()) / 60000);
  if (d < 1) return 'щойно';
  if (d < 60) return `${d} хв тому`;
  const h = Math.floor(d / 60);
  if (h < 24) return `${h} год тому`;
  return `${Math.floor(h / 24)} дн тому`;
}

function isHtmlContent(s: string): boolean {
  const t = s.trim();
  return t.startsWith('<p') || t.startsWith('<h') || t.startsWith('<ul') ||
    t.startsWith('<ol') || t.startsWith('<pre') || t.startsWith('<blockquote');
}

function NoteView({ content }: { content: string }) {
  if (!content) return <span className="text-gray-600 italic">Нотатка порожня</span>;
  if (isHtmlContent(content)) {
    return (
      <div
        className="note-content text-gray-300 text-sm leading-relaxed"
        dangerouslySetInnerHTML={{ __html: content }}
      />
    );
  }
  return (
    <pre className="text-gray-300 text-sm font-mono whitespace-pre-wrap leading-relaxed">
      {content}
    </pre>
  );
}

export default function Notes() {
  const { user } = useAuth();
  const role = user?.role;
  const canWrite = role === 'ADMIN' || role === 'EDITOR';

  const [notes, setNotes]             = useState<NoteItem[]>([]);
  const [selected, setSelected]       = useState<NoteDetail | null>(null);
  const [editing, setEditing]         = useState(false);
  const [editTitle, setEditTitle]     = useState('');
  const [editContent, setEditContent] = useState('');
  const [creating, setCreating]       = useState(false);
  const [newTitle, setNewTitle]       = useState('');
  const [newContent, setNewContent]   = useState('');
  const [permModal, setPermModal]     = useState<NoteItem | null>(null);
  const [saving, setSaving]           = useState(false);
  const [error, setError]             = useState<string | null>(null);

  const newContentRef    = useRef('');
  const editContentRef   = useRef('');

  const refresh = useCallback(async () => {
    try {
      setNotes(await api.get<NoteItem[]>('/api/v1/notes'));
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const openNote = async (n: NoteItem) => {
    const detail = await api.get<NoteDetail>(`/api/v1/notes/${n.id}`);
    setSelected(detail);
    setEditing(false);
  };

  const startEdit = () => {
    if (!selected) return;
    setEditTitle(selected.title);
    setEditContent(selected.content);
    editContentRef.current = selected.content;
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await api.patch<NoteDetail>(`/api/v1/notes/${selected.id}`, {
        title: editTitle, content: editContentRef.current,
      });
      setSelected(updated);
      setEditing(false);
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const createNote = async () => {
    if (!newTitle.trim()) return;
    setSaving(true);
    try {
      await api.post('/api/v1/notes', {
        title: newTitle.trim(),
        content: newContentRef.current,
      });
      setNewTitle('');
      setNewContent('');
      newContentRef.current = '';
      setCreating(false);
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const deleteNote = async (id: string) => {
    if (!confirm('Видалити нотатку?')) return;
    try {
      await api.del(`/api/v1/notes/${id}`);
      if (selected?.id === id) setSelected(null);
      await refresh();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const isOwner = (n: NoteItem) => n.ownerId === user?.id;
  const canEdit = (n: NoteDetail) => n.accessLevel === 'READ_WRITE' || role === 'ADMIN';

  return (
    <div className="flex gap-5 h-[calc(100vh-120px)]">
      {/* Left: список */}
      <div className="w-72 shrink-0 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <BookOpen size={18} className="text-[#FFB300]" /> Нотатки
          </h2>
          {canWrite && (
            <button
              onClick={() => { setCreating(true); setEditing(false); setSelected(null); }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#FFB300] hover:bg-yellow-500 text-black font-bold rounded-lg transition-colors"
            >
              <Plus size={13} /> Нова
            </button>
          )}
        </div>

        {error && (
          <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded px-3 py-2">{error}</div>
        )}

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
          {notes.length === 0 && !creating && (
            <div className="text-gray-600 text-sm mt-4 text-center">Нотаток ще немає</div>
          )}
          {notes.map(n => (
            <div
              key={n.id}
              onClick={() => void openNote(n)}
              className={`group p-3 rounded-lg border cursor-pointer transition-all ${
                selected?.id === n.id
                  ? 'border-[#FFB300]/40 bg-[#FFB300]/5'
                  : 'border-[#1F2937] hover:border-[#1F2937]/80 bg-[#0F1419]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-white truncate">{n.title}</div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className={`flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border ${LEVEL_COLOR[n.accessLevel] ?? LEVEL_COLOR.READ_ONLY}`}>
                      {LEVEL_ICON[n.accessLevel]} {n.accessLevel}
                    </span>
                    {!isOwner(n) && (
                      <span className="text-[10px] text-gray-600 truncate">{n.ownerEmail}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  {(isOwner(n) || role === 'ADMIN') && (
                    <button
                      onClick={e => { e.stopPropagation(); setPermModal(n); }}
                      title="Права доступу"
                      className="text-gray-600 hover:text-[#FFB300] transition-colors"
                    >
                      <Users size={13} />
                    </button>
                  )}
                  {(isOwner(n) || role === 'ADMIN') && (
                    <button
                      onClick={e => { e.stopPropagation(); void deleteNote(n.id); }}
                      title="Видалити"
                      className="text-gray-600 hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              <div className="text-[10px] text-gray-700 mt-1.5">{timeAgo(n.updatedAt)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Right: деталь / редактор / форма створення */}
      <div className="flex-1 bg-[#0F1419] border border-[#1F2937] rounded-xl overflow-hidden flex flex-col">
        {creating ? (
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#1F2937] shrink-0">
              <span className="text-sm font-semibold text-white">Нова нотатка</span>
              <button onClick={() => setCreating(false)} className="text-gray-500 hover:text-white">
                <X size={16} />
              </button>
            </div>
            <div className="px-5 pt-4 pb-2 shrink-0">
              <input
                value={newTitle}
                onChange={e => setNewTitle(e.target.value)}
                placeholder="Заголовок..."
                className="w-full bg-[#0A0E14] border border-[#1F2937] rounded-lg px-3 py-2.5 text-white text-sm focus:border-[#FFB300] outline-none"
              />
            </div>
            <div className="flex-1 overflow-hidden bg-[#0A0E14] mx-5 mb-3 border border-[#1F2937] rounded-lg flex flex-col">
              <RichEditor
                content={newContent}
                onChange={html => { newContentRef.current = html; setNewContent(html); }}
                placeholder="Вміст нотатки…"
                editable
              />
            </div>
            <div className="flex gap-2 justify-end px-5 pb-4 shrink-0">
              <button
                onClick={() => setCreating(false)}
                className="px-4 py-2 text-sm text-gray-400 hover:text-white transition-colors"
              >
                Скасувати
              </button>
              <button
                onClick={() => void createNote()}
                disabled={!newTitle.trim() || saving}
                className="flex items-center gap-2 px-4 py-2 bg-[#FFB300] hover:bg-yellow-500 text-black text-sm font-bold rounded-lg disabled:opacity-40 transition-colors"
              >
                <Save size={14} /> Створити
              </button>
            </div>
          </div>
        ) : selected ? (
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#1F2937] shrink-0">
              {editing ? (
                <input
                  value={editTitle}
                  onChange={e => setEditTitle(e.target.value)}
                  className="flex-1 bg-transparent text-white text-sm font-semibold border-b border-[#FFB300]/50 focus:outline-none mr-3 pb-0.5"
                />
              ) : (
                <div>
                  <h3 className="text-sm font-semibold text-white">{selected.title}</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className={`flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border ${LEVEL_COLOR[selected.accessLevel] ?? LEVEL_COLOR.READ_ONLY}`}>
                      {LEVEL_ICON[selected.accessLevel]} {selected.accessLevel}
                    </span>
                    <span className="text-[10px] text-gray-600">
                      {!isOwner(selected) ? `від ${selected.ownerEmail} · ` : ''}
                      {timeAgo(selected.updatedAt)}
                    </span>
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2 shrink-0">
                {canEdit(selected) && !editing && (
                  <button
                    onClick={startEdit}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-[#1F2937] hover:border-[#FFB300]/40 text-gray-400 hover:text-[#FFB300] rounded-lg transition-colors"
                  >
                    <Edit3 size={12} /> Редагувати
                  </button>
                )}
                {editing && (
                  <>
                    <button
                      onClick={() => setEditing(false)}
                      className="px-3 py-1.5 text-xs text-gray-400 hover:text-white transition-colors"
                    >
                      Скасувати
                    </button>
                    <button
                      onClick={() => void saveEdit()}
                      disabled={saving}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#FFB300] hover:bg-yellow-500 text-black font-bold rounded-lg disabled:opacity-40 transition-colors"
                    >
                      <Save size={12} /> Зберегти
                    </button>
                  </>
                )}
                {!canEdit(selected) && (
                  <span className="flex items-center gap-1 text-xs text-blue-400">
                    <Lock size={12} /> Тільки читання
                  </span>
                )}
              </div>
            </div>

            {editing ? (
              <div className="flex-1 overflow-hidden flex flex-col">
                <RichEditor
                  content={editContent}
                  onChange={html => { editContentRef.current = html; }}
                  editable
                />
              </div>
            ) : (
              <div className="flex-1 p-5 overflow-y-auto">
                <NoteView content={selected.content} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-gray-600">
            <BookOpen size={40} className="mb-3 opacity-30" />
            <p className="text-sm">Оберіть нотатку зі списку</p>
            {canWrite && (
              <p className="text-xs mt-1">або натисніть "Нова" щоб створити</p>
            )}
          </div>
        )}
      </div>

      {permModal && (
        <NotePermissionsModal
          noteId={permModal.id}
          title={permModal.title}
          onClose={() => { setPermModal(null); }}
        />
      )}
    </div>
  );
}
