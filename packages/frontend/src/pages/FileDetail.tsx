import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Download,
  CheckCircle,
  AlertCircle,
  HardDrive,
  Users,
} from "lucide-react";
import { api } from "../api/client.js";
import { useAuth } from "../store/auth.js";
import { unwrapDEK, decryptChunk } from "../crypto/aes-gcm.js";
import { verifyManifestSignature } from "../crypto/manifest-verify.js";
import FilePermissionsModal from "../components/FilePermissionsModal.js";

type ChunkInfo = {
  chunkId: string;
  index: number;
  size: number;
  iv: string;
  gcmTag: string;
  sha256: string;
  primaryNode: string;
  replicaNodes: string[];
  urls: { primary: string | null; replicas: (string | null)[] };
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

function fmt(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

export default function FileDetail() {
  const { manifestId } = useParams<{ manifestId: string }>();
  const { mek, user } = useAuth();
  const [manifest, setManifest] = useState<ManifestResp | null>(null);
  const [, setPubKey] = useState<string | null>(null);
  const [sigOk, setSigOk] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [permModal, setPermModal] = useState(false);

  useEffect(() => {
    if (!manifestId) return;
    void Promise.all([
      api.get<ManifestResp>(`/api/v1/files/${manifestId}`),
      api.get<{ publicKey: string }>("/api/v1/public-key"),
    ])
      .then(async ([m, pk]) => {
        setManifest(m);
        setPubKey(pk.publicKey);
        const ok = await verifyManifestSignature(
          m as Record<string, unknown>,
          pk.publicKey,
        );
        setSigOk(ok);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [manifestId]);

  const handleDownload = async () => {
    if (!manifest || !mek) return;
    setDownloading(true);
    try {
      const dek = await unwrapDEK(manifest.encryptedDek, mek);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (const chunk of manifest.chunks) {
        const candidates = [chunk.urls.primary, ...chunk.urls.replicas].filter(
          Boolean,
        ) as string[];
        let data: Uint8Array<ArrayBuffer> | null = null;
        for (const base of candidates) {
          try {
            const res = await fetch(`${base}/chunks/${chunk.chunkId}`);
            if (res.ok) {
              data = new Uint8Array(await res.arrayBuffer());
              break;
            }
          } catch {}
        }
        if (!data) throw new Error(`Чанк ${chunk.index} недоступний`);
        const iv = fromB64(chunk.iv);
        const aad = new TextEncoder().encode(
          `${manifest.manifestId}||${chunk.index}`,
        ) as Uint8Array<ArrayBuffer>;
        parts.push(await decryptChunk(dek, iv, data, aad));
      }
      const blob = new Blob(
        parts.map((p) => p.buffer),
        { type: manifest.mimeType },
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = manifest.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
    }
  };

  const isOwner = manifest?.ownerId === user?.id;
  const isAdmin = user?.role === "ADMIN";
  const canManagePerms = isOwner || isAdmin;

  if (loading) return <div className="p-6 text-gray-400">Завантаження…</div>;
  if (error) return <div className="p-6 text-red-400">{error}</div>;
  if (!manifest) return null;

  return (
    <div className="max-w-4xl">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Link
            to="/files"
            className="text-gray-500 hover:text-white transition-colors"
          >
            <ArrowLeft size={18} />
          </Link>
          <h2 className="text-xl font-bold text-white">{manifest.filename}</h2>
          <span
            className={`px-2 py-0.5 text-xs rounded font-medium ${
              manifest.status === "READY"
                ? "bg-green-500/10 text-green-400"
                : "bg-yellow-500/10 text-yellow-400"
            }`}
          >
            {manifest.status}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {canManagePerms && (
            <button
              onClick={() => setPermModal(true)}
              className="flex items-center gap-2 px-4 py-2 border border-[#1F2937] hover:border-[#FFB300]/40 text-gray-400 hover:text-white text-sm rounded-lg transition-colors"
              title="Управління доступом"
            >
              <Users size={15} /> Права
            </button>
          )}
          {isOwner && mek && (
            <button
              onClick={() => void handleDownload()}
              disabled={downloading}
              className="flex items-center gap-2 px-4 py-2 bg-[#FFB300] hover:bg-yellow-500 text-black text-sm font-bold rounded-lg transition-colors disabled:opacity-50"
            >
              <Download size={15} />{" "}
              {downloading ? "Завантаження…" : "Завантажити"}
            </button>
          )}
        </div>
      </div>

      {/* Meta */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-5 mb-5 grid grid-cols-2 gap-4 text-sm">
        <div>
          <span className="text-gray-500">Розмір:</span>
          <span className="text-white ml-2">
            {fmt(manifest.totalSize)} ({manifest.totalSize.toLocaleString()}{" "}
            байт)
          </span>
        </div>
        <div>
          <span className="text-gray-500">MIME:</span>
          <span className="text-white ml-2 font-mono text-xs">
            {manifest.mimeType}
          </span>
        </div>
        <div>
          <span className="text-gray-500">Завантажено:</span>
          <span className="text-white ml-2">
            {new Date(manifest.createdAt).toLocaleString("uk-UA")}
          </span>
        </div>
        <div>
          <span className="text-gray-500">Чанків:</span>
          <span className="text-white ml-2">
            {manifest.chunkCount} × {fmt(manifest.chunkSize)}
          </span>
        </div>
        <div>
          <span className="text-gray-500">Алгоритм DEK:</span>
          <span className="text-[#FFB300] ml-2 font-mono text-xs">
            {manifest.dekWrapAlgo}
          </span>
        </div>
        <div>
          <span className="text-gray-500">Manifest ID:</span>
          <span className="text-gray-400 ml-2 font-mono text-xs">
            {manifest.manifestId.slice(0, 20)}…
          </span>
        </div>
      </div>

      {/* Signature */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg p-4 mb-5 flex items-center gap-3 text-sm">
        {sigOk === null && (
          <div className="text-gray-500">Перевірка підпису…</div>
        )}
        {sigOk === true && (
          <>
            <CheckCircle size={16} className="text-green-400 shrink-0" />
            <span className="text-green-400 font-medium">
              Підпис координатора дійсний
            </span>
            <span className="text-gray-500 ml-auto font-mono text-xs truncate max-w-xs">
              {manifest.signature.slice(0, 32)}…
            </span>
          </>
        )}
        {sigOk === false && (
          <>
            <AlertCircle size={16} className="text-red-400 shrink-0" />
            <span className="text-red-400 font-medium">
              Підпис НЕДІЙСНИЙ — маніфест міг бути підмінений!
            </span>
          </>
        )}
      </div>

      {/* Chunks table */}
      <div className="bg-[#0F1419] border border-[#1F2937] rounded-lg overflow-hidden mb-5">
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[#1F2937]">
          <HardDrive size={15} className="text-[#FFB300]" />
          <span className="text-sm font-medium text-white">
            Розподіл чанків по вузлах
          </span>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="text-xs uppercase text-gray-500 bg-[#1F2937]/30">
              <th className="px-5 py-2 font-medium">#</th>
              <th className="px-5 py-2 font-medium">Розмір</th>
              <th className="px-5 py-2 font-medium">Primary</th>
              <th className="px-5 py-2 font-medium">Репліки</th>
              <th className="px-5 py-2 font-medium">SHA-256</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1F2937]">
            {manifest.chunks.map((c) => (
              <tr key={c.chunkId} className="hover:bg-[#1F2937]/20">
                <td className="px-5 py-2.5 text-gray-400">{c.index}</td>
                <td className="px-5 py-2.5 text-gray-300">{fmt(c.size)}</td>
                <td className="px-5 py-2.5">
                  <span className="text-[#FFB300] font-mono text-xs">
                    {c.primaryNode}
                  </span>
                </td>
                <td className="px-5 py-2.5">
                  <div className="flex gap-1 flex-wrap">
                    {c.replicaNodes.map((r) => (
                      <span
                        key={r}
                        className="text-gray-400 font-mono text-xs bg-[#1F2937] px-1.5 py-0.5 rounded"
                      >
                        {r}
                      </span>
                    ))}
                    {c.replicaNodes.length === 0 && (
                      <span className="text-red-400 text-xs">немає реплік</span>
                    )}
                  </div>
                </td>
                <td className="px-5 py-2.5">
                  <span className="text-gray-500 font-mono text-xs">
                    {c.sha256.slice(0, 16)}…
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!isOwner && (
        <div className="bg-yellow-500/5 border border-yellow-500/20 rounded-lg p-4 text-sm text-yellow-400">
          Цей файл не належить вам — розшифрування неможливе (zero-knowledge:
          адмін не має вашого MEK).
        </div>
      )}

      {permModal && manifest && (
        <FilePermissionsModal
          manifestId={manifest.manifestId}
          filename={manifest.filename}
          onClose={() => setPermModal(false)}
        />
      )}
    </div>
  );
}
