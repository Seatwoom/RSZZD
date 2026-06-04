import { useEffect } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Placeholder from '@tiptap/extension-placeholder';

type Props = {
  content: string;
  onChange?: (html: string) => void;
  placeholder?: string;
  editable?: boolean;
};

type ToolBtn = {
  label: string;
  title: string;
  active: () => boolean;
  run: () => void;
  mono?: boolean;
};

export default function RichEditor({ content, onChange, placeholder, editable = true }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Placeholder.configure({ placeholder: placeholder ?? 'Вміст нотатки…' }),
    ],
    content,
    editable,
    editorProps: { attributes: { class: 'tiptap-editor' } },
    onUpdate: ({ editor: e }) => {
      onChange?.(e.getHTML());
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
  }, [editable, editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (content !== editor.getHTML()) {
      editor.commands.setContent(content);
    }
  }, [content, editor]);

  if (!editor) return null;

  const btnBase =
    'px-2 py-1 rounded text-xs transition-colors select-none cursor-pointer ';
  const btnActive = 'bg-[#FFB300]/15 text-[#FFB300]';
  const btnIdle   = 'text-gray-400 hover:text-gray-200 hover:bg-[#1F2937]';

  const toolGroups: ToolBtn[][] = [
    [
      {
        label: 'B', title: 'Жирний (Ctrl+B)', mono: false,
        active: () => editor.isActive('bold'),
        run:    () => editor.chain().focus().toggleBold().run(),
      },
      {
        label: 'I', title: 'Курсив (Ctrl+I)', mono: false,
        active: () => editor.isActive('italic'),
        run:    () => editor.chain().focus().toggleItalic().run(),
      },
      {
        label: 'U', title: 'Підкреслення (Ctrl+U)', mono: false,
        active: () => editor.isActive('underline'),
        run:    () => editor.chain().focus().toggleUnderline().run(),
      },
      {
        label: 'S', title: 'Закреслення', mono: false,
        active: () => editor.isActive('strike'),
        run:    () => editor.chain().focus().toggleStrike().run(),
      },
    ],
    [
      {
        label: 'H1', title: 'Заголовок 1', mono: false,
        active: () => editor.isActive('heading', { level: 1 }),
        run:    () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
      },
      {
        label: 'H2', title: 'Заголовок 2', mono: false,
        active: () => editor.isActive('heading', { level: 2 }),
        run:    () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
      },
      {
        label: 'H3', title: 'Заголовок 3', mono: false,
        active: () => editor.isActive('heading', { level: 3 }),
        run:    () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
      },
    ],
    [
      {
        label: '`code`', title: 'Інлайн-код', mono: true,
        active: () => editor.isActive('code'),
        run:    () => editor.chain().focus().toggleCode().run(),
      },
      {
        label: '```', title: 'Блок коду', mono: true,
        active: () => editor.isActive('codeBlock'),
        run:    () => editor.chain().focus().toggleCodeBlock().run(),
      },
    ],
    [
      {
        label: '—', title: 'Цитата', mono: false,
        active: () => editor.isActive('blockquote'),
        run:    () => editor.chain().focus().toggleBlockquote().run(),
      },
      {
        label: '•–', title: 'Маркований список', mono: false,
        active: () => editor.isActive('bulletList'),
        run:    () => editor.chain().focus().toggleBulletList().run(),
      },
      {
        label: '1.', title: 'Нумерований список', mono: false,
        active: () => editor.isActive('orderedList'),
        run:    () => editor.chain().focus().toggleOrderedList().run(),
      },
      {
        label: 'hr', title: 'Горизонтальна лінія', mono: false,
        active: () => false,
        run:    () => editor.chain().focus().setHorizontalRule().run(),
      },
    ],
  ];

  return (
    <div className="flex flex-col h-full">
      {editable && (
        <div className="flex flex-wrap items-center gap-1 px-3 py-2 border-b border-[#1F2937] bg-[#0A0E14] shrink-0">
          {toolGroups.map((group, gi) => (
            <div key={gi} className="flex items-center gap-0.5">
              {gi > 0 && <span className="w-px h-4 bg-[#1F2937] mx-1" />}
              {group.map(btn => (
                <button
                  key={btn.label}
                  onMouseDown={e => { e.preventDefault(); btn.run(); }}
                  title={btn.title}
                  className={
                    btnBase +
                    (btn.mono ? 'font-mono text-[11px] ' : 'font-bold ') +
                    (btn.active() ? btnActive : btnIdle)
                  }
                >
                  {btn.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-5 py-4 text-sm text-gray-200">
        <EditorContent editor={editor} className="h-full" />
      </div>
    </div>
  );
}
