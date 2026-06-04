import { useCallback, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { generateDEK, deriveIV, encryptChunk, wrapDEK, hashSHA256 } from '../crypto/aes-gcm.js';
import { UploadCloud } from 'lucide-react';
import { api } from '../api/client.js';

const CHUNK_SIZE = 4 * 1024 * 1024; // 4 МБ

function uid(prefix: string): string {
  const rand = window.crypto.getRandomValues(new Uint8Array(9));
  return `${prefix}-${Date.now().toString(36)}-${Array.from(rand).map(b => b.toString(36)).join('').slice(0, 12)}`;
}

type Node = { id: string; url: string; healthy: boolean };

async function fetchNodesMap(): Promise<Map<string, Node>> {
  const list = await api.get<Node[]>('/api/v1/cluster/nodes');
  return new Map(list.map(n => [n.id, n] as const));
}

export default function UploadDropzone({ mek, onUploadComplete }: { mek: Uint8Array<ArrayBuffer>; onUploadComplete: () => void }) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (!file) return;

    setUploading(true);
    setProgress(0);
    setStatusText('Генерація ключів...');

    try {
      const manifestId = uid('m');
      const dek = await generateDEK();
      const wrappedDek = await wrapDEK(dek, mek);

      const totalSize = file.size;
      const chunkCount = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));
      const prepared: {
        chunkId: string;
        index: number;
        size: number;
        iv: string;
        gcmTag: string;
        sha256: string;
        raw: Uint8Array<ArrayBuffer>;
      }[] = [];

      setStatusText('Шифрування чанків...');

      for (let i = 0; i < chunkCount; i++) {
        const start = i * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, totalSize);
        const arrBuf = await file.slice(start, end).arrayBuffer();
        const arr = new Uint8Array(arrBuf);
        const iv = await deriveIV(dek, i);
        const aad = new TextEncoder().encode(`${manifestId}||${i}`) as Uint8Array<ArrayBuffer>;
        const { ciphertext, tag } = await encryptChunk(dek, iv, arr, aad);
        const combined = new Uint8Array(ciphertext.length + tag.length);
        combined.set(ciphertext, 0);
        combined.set(tag, ciphertext.length);
        const combinedBuf = new Uint8Array(combined.buffer.slice(0, combined.byteLength));
        const sha = await hashSHA256(combinedBuf);
        prepared.push({
          chunkId: uid('c'),
          index: i,
          size: combinedBuf.length,
          iv: b64(iv),
          gcmTag: b64(tag),
          sha256: sha,
          raw: combinedBuf,
        });
        setProgress(Math.floor(((i + 1) / chunkCount) * 40));
      }

      setStatusText('Отримання плану розміщення...');
      const { uploadPlan } = await api.post<{ uploadPlan: { chunkId: string; primary: string; replicas: string[] }[] }>('/api/v1/files', {
        manifestId,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        totalSize,
        chunkCount,
        chunkSize: CHUNK_SIZE,
        encryptedDek: wrappedDek,
        dekWrapAlgo: 'AES-GCM-256',
        metadataEncrypted: false,
        chunks: prepared.map(c => ({
          chunkId: c.chunkId,
          index: c.index,
          size: c.size,
          iv: c.iv,
          gcmTag: c.gcmTag,
          sha256: c.sha256,
        })),
      });

      setStatusText('Завантаження чанків до вузлів...');
      const nodes = await fetchNodesMap();

      for (let i = 0; i < prepared.length; i++) {
        const chunk = prepared[i];
        const plan = uploadPlan.find(p => p.chunkId === chunk.chunkId)!;
        const primary = nodes.get(plan.primary);
        if (!primary) throw new Error(`Primary node ${plan.primary} недоступний`);

        const res = await fetch(`${primary.url}/chunks/${chunk.chunkId}?sha256=${chunk.sha256}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk.raw,
        });
        if (!res.ok) throw new Error(`Помилка primary (${primary.id}): HTTP ${res.status}`);

        await Promise.all(plan.replicas.map(async (rid) => {
          const r = nodes.get(rid);
          if (!r) return;
          try {
            await fetch(`${r.url}/chunks/${chunk.chunkId}/pull`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sourceUrl: `${primary.url}/chunks/${chunk.chunkId}`, sha256: chunk.sha256 }),
            });
          } catch {
            // Координатор ре-реплікує при health-check
          }
        }));

        setProgress(40 + Math.floor(((i + 1) / prepared.length) * 55));
      }

      setStatusText('Завершення...');
      await api.post(`/api/v1/files/${manifestId}/complete`, {});
      setProgress(100);
      setStatusText('Готово');
      setTimeout(() => {
        setUploading(false);
        onUploadComplete();
      }, 800);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusText(`Помилка: ${msg}`);
      setTimeout(() => setUploading(false), 3000);
    }
  }, [mek, onUploadComplete]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple: false });

  if (uploading) {
    return (
      <div className="border border-[#1F2937] p-8 rounded-lg text-center bg-[#111827]">
        <div className="flex justify-center mb-4">
          <UploadCloud className="animate-bounce text-[#FFB300]" size={48} />
        </div>
        <div className="text-xl text-white mb-2">{statusText}</div>
        <div className="w-full bg-gray-700 rounded-full h-2.5 mb-4">
          <div className="bg-[#FFB300] h-2.5 rounded-full transition-all duration-300" style={{ width: `${progress}%` }}></div>
        </div>
        <div className="text-sm text-gray-400">{progress}%</div>
      </div>
    );
  }

  return (
    <div
      {...getRootProps()}
      className={`border-2 border-dashed ${isDragActive ? 'border-[#FFB300] bg-[#FFB300]/10' : 'border-[#1F2937] bg-[#0A0E14]'} p-12 rounded-lg text-center cursor-pointer transition-colors hover:border-gray-500`}
    >
      <input {...getInputProps()} />
      <UploadCloud className="mx-auto mb-4 text-gray-500" size={48} />
      {isDragActive
        ? <p className="text-[#FFB300]">Відпустіть файл для завантаження</p>
        : <p className="text-gray-400">Перетягніть файл сюди або клацніть, щоб вибрати</p>}
      <p className="text-xs text-gray-500 mt-2">E2E-шифрування у браузері перед відправкою. Сервер не бачить ключів.</p>
    </div>
  );
}

function b64(u: Uint8Array<ArrayBuffer>): string {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
