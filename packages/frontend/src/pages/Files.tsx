import { useCallback, useEffect, useState } from "react";
import {
  File as FileIcon,
  Download,
  Trash2,
  ExternalLink,
  Upload,
  Users,
  Eye,
  Edit3,
} from "lucide-react";
import { Link } from "react-router-dom";
import UploadDropzone from "../components/UploadDropzone.js";
import FilePermissionsModal from "../components/FilePermissionsModal.js";
import { api } from "../api/client.js";
import { useAuth, type Role } from "../store/auth.js";
import { unwrapDEK, decryptChunk } from "../crypto/aes-gcm.js";
import { verifyManifestSignature } from "../crypto/manifest-verify.js";

type FileItem = {
  id: string;
  filename: string;
  mimeType: string;
  totalSize: number;
  status: string;
  createdAt: string;
  ownerId: string;
  ownerEmail: string;
  accessLevel: string;
};

type ChunkInfo = {
  chunkId: string;
  index: number;
  size: number;
  iv: string;
  gcmTag: string;
  sha256: string;
  primaryNode: string;
  replicaNodes: string[];
  urls: { primary: string | null; replicas: string[] };
};

type ManifestResp = {
  manifestId: string;
  version: number;
  ownerId: string;
  createdAt: string;
  filename: string;
  mimeType: string;
  totalSize: number;
  chunkCount: number;
  chunkSize: number;
  encryptedDek: string;
  dekWrapAlgo: string;
  metadataEncrypted: boolean;
  status: string;
  signature: string;
  chunks: ChunkInfo[];
};

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function fetchChunkWithFailover(
  chunk: ChunkInfo,
): Promise<Uint8Array<ArrayBuffer>> {
  const candidates = [chunk.urls.primary, ...chunk.urls.replicas].filter(
    Boolean,
  ) as string[];
  let lastError: Error | null = null;
  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/chunks/${chunk.chunkId}`);
      if (!res.ok) continue;
      return new Uint8Array(await res.arrayBuffer());
    } catch (e: unknown) {
      lastError = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastError ?? new Error(`Всі репліки чанка ${chunk.chunkId} недоступні`);
}

const ACCESS_BADGE: Record<string, string> = {
  READ_WRITE: "text-[#FFB300] bg-[#FFB300]/10 border-[#FFB300]/30",
  READ_ONLY: "text-blue-400 bg-blue-500/10 border-blue-500/30",
};

export default function Files() {
  const { mek, user } = useAuth();
  const [files, setFiles] = useState<FileItem[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [permModal, setPermModal] = useState<FileItem | null>(null);

  const role = user?.role as Role | undefined;
  const canWrite = role === "ADMIN" || role === "EDITOR";

  const refresh = useCallback(async () => {
    try {
      setFiles(await api.get<FileItem[]>("/api/v1/files"));
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void api
      .get<{ publicKey: string }>("/api/v1/public-key")
      .then((r) => setPublicKey(r.publicKey));
  }, [refresh]);

  const handleDownload = async (id: string, filename: string) => {
    if (!mek) return;
    setDownloading(id);
    try {
      const manifest = await api.get<ManifestResp>(`/api/v1/files/${id}`);
      if (publicKey) {
        const ok = await verifyManifestSignature(
          manifest as Record<string, unknown>,
          publicKey,
        );
        if (!ok)
          throw new Error(
            "Підпис маніфесту недійсний — сервер скомпрометовано",
          );
      }
      const dek = await unwrapDEK(manifest.encryptedDek, mek);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (const chunk of manifest.chunks) {
        const encrypted = await fetchChunkWithFailover(chunk);
        const iv = fromB64(chunk.iv);
        const aad = new TextEncoder().encode(
          `${manifest.manifestId}||${chunk.index}`,
        ) as Uint8Array<ArrayBuffer>;
        const plain = await decryptChunk(dek, iv, encrypted, aad);
        parts.push(plain);
      }
      const blob = new Blob(
        parts.map((p) => p.buffer),
        { type: manifest.mimeType },
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      alert(
        `Помилка завантаження: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setDownloading(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Видалити файл? Чанки будуть фізично знищені на вузлах."))
      return;
    try {
      await api.del(`/api/v1/files/${id}`);
      await refresh();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  if (!user || !mek)
    return <div className="p-6 text-white">Завантаження...</div>;

  const isAdmin = role === "ADMIN";

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-xl font-bold text-white">
          {isAdmin ? "Всі файли кластера" : "Мої файли"}
        </h2>
        {isAdmin && (
          <span className="text-xs text-gray-500 border border-[#1F2937] rounded px-2 py-1">
            Перегляд всіх користувачів
          </span>
        )}
      </div>

      {canWrite && (
        <div className="mb-6">
          <UploadDropzone mek={mek} onUploadComplete={refresh} />
        </div>
      )}

      {!canWrite && (
        <div className="flex items-center gap-2 mb-5 px-4 py-3 bg-green-500/5 border border-green-500/15 rounded-lg text-sm text-green-400">
          <Upload size={14} />
          Роль VIEWER: перегляд і скачування файлів. Завантаження та видалення
          недоступні.
        </div>
      )}

      <div className="bg-[#0F1419] rounded-lg border border-[#1F2937] overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#1F2937]/50 text-xs uppercase text-gray-500 tracking-wider">
              <th className="px-5 py-3 font-medium">Файл</th>
              {isAdmin && <th className="px-5 py-3 font-medium">Власник</th>}
              <th className="px-5 py-3 font-medium">Розмір</th>
              <th className="px-5 py-3 font-medium">Статус</th>
              <th className="px-5 py-3 font-medium">Доступ</th>
              <th className="px-5 py-3 font-medium">Дата</th>
              <th className="px-5 py-3 font-medium text-right">Дії</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]">
            {files.length === 0 ? (
              <tr>
                <td
                  colSpan={isAdmin ? 6 : 5}
                  className="px-5 py-10 text-center text-gray-500"
                >
                  Файлів ще немає.
                </td>
              </tr>
            ) : (
              files.map((f) => {
                const isOwner = f.ownerId === user.id;
                const canDownload = isOwner && !!mek;
                const canDelete = canWrite && (isOwner || isAdmin);
                const canShare = isOwner || isAdmin;
                return (
                  <tr
                    key={f.id}
                    className="hover:bg-[#1F2937]/30 transition-colors group"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <FileIcon
                          size={15}
                          className="text-[#FFB300] shrink-0"
                        />
                        <Link
                          to={`/files/${f.id}`}
                          className="text-white hover:text-[#FFB300] transition-colors font-medium text-sm"
                        >
                          {f.filename}
                        </Link>
                      </div>
                    </td>
                    {isAdmin && (
                      <td className="px-5 py-3 text-gray-500 text-xs font-mono">
                        {f.ownerEmail}
                      </td>
                    )}
                    <td className="px-5 py-3 text-gray-400 text-sm">
                      {formatSize(f.totalSize)}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-medium ${
                          f.status === "READY"
                            ? "bg-green-500/10 text-green-400"
                            : f.status === "UPLOADING"
                              ? "bg-yellow-500/10 text-yellow-400"
                              : "bg-gray-500/10 text-gray-400"
                        }`}
                      >
                        {f.status}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      {isOwner || isAdmin ? (
                        <span className="flex items-center gap-1 text-xs text-[#FFB300]">
                          <Edit3 size={11} /> Власник
                        </span>
                      ) : (
                        <span
                          className={`flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border ${ACCESS_BADGE[f.accessLevel] ?? ACCESS_BADGE.READ_ONLY}`}
                        >
                          <Eye size={11} />{" "}
                          {f.accessLevel === "READ_WRITE" ? "R+W" : "R/O"}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-gray-400 text-xs">
                      {new Date(f.createdAt).toLocaleString("uk-UA")}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex justify-end items-center gap-2">
                        <Link
                          to={`/files/${f.id}`}
                          className="text-gray-600 hover:text-gray-300 transition-colors"
                          title="Деталі"
                        >
                          <ExternalLink size={15} />
                        </Link>
                        <button
                          disabled={!canDownload || downloading === f.id}
                          onClick={() => void handleDownload(f.id, f.filename)}
                          className="text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                          title={
                            canDownload
                              ? "Скачати"
                              : "Тільки власник може розшифрувати"
                          }
                        >
                          <Download size={15} />
                        </button>
                        {canShare && (
                          <button
                            onClick={() => setPermModal(f)}
                            className="text-gray-600 hover:text-[#FFB300] transition-colors"
                            title="Управління доступом"
                          >
                            <Users size={15} />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            onClick={() => void handleDelete(f.id)}
                            className="text-gray-600 hover:text-red-400 transition-colors"
                            title="Видалити"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {permModal && (
        <FilePermissionsModal
          manifestId={permModal.id}
          filename={permModal.filename}
          onClose={() => setPermModal(null)}
        />
      )}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
