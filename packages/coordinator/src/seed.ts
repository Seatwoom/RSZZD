import { PrismaClient } from "@prisma/client";
import crypto from "crypto";
import argon2 from "argon2";
import { ManifestSigner } from "./services/manifest-signer.js";

const prisma = new PrismaClient();

const PASSWORD = "password123";
const ARGON2_PARAMS = { t: 3, m: 65536, p: 4 };
const CHUNK_SIZE = 4 * 1024 * 1024;

// --- Crypto: повна відповідність frontend-коду ---

async function deriveMEK(password: string, saltHex: string): Promise<Buffer> {
  const raw = await argon2.hash(password, {
    salt: Buffer.from(saltHex, "hex"),
    timeCost: ARGON2_PARAMS.t,
    memoryCost: ARGON2_PARAMS.m,
    parallelism: ARGON2_PARAMS.p,
    hashLength: 32,
    type: argon2.argon2id,
    raw: true,
  });
  return Buffer.from(raw as unknown as Buffer);
}

async function deriveAuthProof(mek: Buffer): Promise<string> {
  const proof = crypto.hkdfSync(
    "sha256",
    mek,
    Buffer.alloc(0),
    Buffer.from("auth-token"),
    32,
  );
  return Buffer.from(proof).toString("hex");
}

function wrapDEK(dek: Buffer, mek: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", mek, iv);
  const enc = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  // формат: iv(12) + ciphertext(32) + tag(16) = 60 байт → base64
  return Buffer.concat([iv, enc, tag]).toString("base64");
}

function deriveChunkIV(dek: Buffer, chunkIndex: number): Buffer {
  const idxBuf = Buffer.allocUnsafe(4);
  idxBuf.writeUInt32LE(chunkIndex, 0);
  const info = Buffer.concat([Buffer.from("iv"), idxBuf]);
  return Buffer.from(crypto.hkdfSync("sha256", dek, Buffer.alloc(0), info, 12));
}

function encryptChunk(
  dek: Buffer,
  iv: Buffer,
  plaintext: Buffer,
  aad: Buffer,
): { combined: Buffer; gcmTag: string; sha256: string } {
  const cipher = crypto.createCipheriv("aes-256-gcm", dek, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([ciphertext, tag]);
  const sha256 = crypto.createHash("sha256").update(combined).digest("hex");
  return { combined, gcmTag: tag.toString("base64"), sha256 };
}

function seedId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
}

async function uploadFile(
  node: { id: string; hostname: string; port: number },
  ownerId: string,
  mek: Buffer,
  filename: string,
  mimeType: string,
  content: string,
): Promise<void> {
  const manifestId = seedId("m");
  const dek = crypto.randomBytes(32);
  const encryptedDek = wrapDEK(dek, mek);
  const plaintext = Buffer.from(content, "utf-8");
  const chunkCount = Math.max(1, Math.ceil(plaintext.length / CHUNK_SIZE));
  const chunksData: {
    id: string;
    index: number;
    size: number;
    iv: string;
    gcmTag: string;
    sha256: string;
    primaryNodeId: string;
    replicaNodeIds: string;
  }[] = [];

  for (let i = 0; i < chunkCount; i++) {
    const slice = plaintext.slice(
      i * CHUNK_SIZE,
      Math.min((i + 1) * CHUNK_SIZE, plaintext.length),
    );
    const iv = deriveChunkIV(dek, i);
    const aad = Buffer.from(`${manifestId}||${i}`);
    const { combined, gcmTag, sha256 } = encryptChunk(dek, iv, slice, aad);
    const chunkId = seedId("c");

    const url = `http://${node.hostname}:${node.port}/chunks/${chunkId}?sha256=${sha256}`;
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: combined,
    });
    if (!res.ok)
      throw new Error(`Chunk PUT failed (${res.status}): ${await res.text()}`);

    chunksData.push({
      id: chunkId,
      index: i,
      size: slice.length,
      iv: iv.toString("base64"),
      gcmTag,
      sha256,
      primaryNodeId: node.id,
      replicaNodeIds: "[]",
    });
  }

  ManifestSigner.init();
  const unsignedManifest = {
    manifestId,
    version: 1,
    ownerId: owner.id,
    createdAt: new Date().toISOString(),
    filename: filename,
    mimeType: "text/plain",
    totalSize: plaintext.length,
    chunkCount,
    chunkSize: CHUNK_SIZE,
    encryptedDek,
    dekWrapAlgo: "AES-GCM-256",
    metadataEncrypted: false,
    status: "UPLOADING",
    chunks: chunksData.map((c) => ({
      chunkId: c.id,
      index: c.index,
      size: c.size,
      iv: c.iv,
      gcmTag: c.gcmTag,
      sha256: c.sha256,
      primaryNode: node.id,
      replicaNodes: [],
    })),
  };
  const signature = ManifestSigner.sign(unsignedManifest);

  await prisma.manifest.create({
    data: {
      id: manifestId,
      version: 1,
      ownerId,
      filename,
      mimeType,
      totalSize: BigInt(plaintext.length),
      chunkCount,
      chunkSize: CHUNK_SIZE,
      encryptedDek,
      dekWrapAlgo: "AES-GCM-256",
      metadataEncrypted: false,
      signature,
      status: "READY",
      chunks: { create: chunksData },
    },
  });
  console.log(
    `    [file] "${filename}" — ${plaintext.length} байт, ${chunkCount} чанк(ів)`,
  );
}

// --- Контент ---

const FILE_CONTENTS: Record<string, string> = {
  "argus_architecture.txt": `ARGUS — Розподілена система захищеного зберігання
====================================================

1. АРХІТЕКТУРА

Система складається з чотирьох незалежних компонентів:

  Coordinator (порт 19000)
    - Центральний сервер метаданих
    - Зберігає маніфести файлів і карту кластера
    - Підписує маніфести ключем Ed25519
    - Управляє JWT-авторизацією і OAuth

  Storage Node (порт 19101+)
    - Приймає зашифровані чанки по PUT /chunks/:id
    - Верифікує SHA-256 при прийомі
    - Підтримує pull-реплікацію між вузлами

  Edge Router (порт 18443)
    - TLS-термінатор і проксі
    - Least-connections балансування

  Frontend (порт 15173)
    - React 18 + Vite 5
    - Вся криптографія виключно в браузері (WebCrypto API)

2. ZERO-KNOWLEDGE ПРИНЦИП

Сервер зберігає ТІЛЬКИ:
  - encryptedDek: DEK, зашифрований MEK користувача
  - Зашифровані байти чанків (ciphertext + GCM tag)
  - SHA-256 хеші для перевірки цілісності
  - Ed25519 підпис маніфесту

Сервер НІКОЛИ не бачить:
  - Пароль користувача
  - MEK (Master Encryption Key)
  - DEK у відкритому вигляді
  - Вміст файлів

3. КОНСИСТЕНТНЕ ХЕШУВАННЯ

Розподіл чанків між вузлами:
  - Кожен вузол = 256 víртуальних точок на кільці SHA-256
  - chunkId хешується → проектується на кільце
  - Primary вузол = найближчий за годинниковою стрілкою
  - Replication Factor = 3 (primary + 2 репліки)

При додаванні нового вузла мігрує лише ~1/N даних (де N = кількість вузлів).

4. FAILOVER

Health-checker пінгує кожен вузол кожні 2 секунди.
Після 3 пропусків поспіль → вузол маркується unhealthy.
Coordinator запускає re-replication: чанки з мертвого вузла
копіюються з живих реплік на нові вузли згідно з кільцем.
`,

  "security_policy.txt": `ARGUS Security Policy v1.2
============================

1. АУТЕНТИФІКАЦІЯ

Local Auth:
  - Пароль → Argon2id (t=3, m=64МБ, p=4) → MEK (32 байти)
  - AuthProof = HKDF(MEK, "auth-token", 32 байти)
  - Сервер зберігає hash(AuthProof), не пароль і не MEK
  - Access Token: JWT HS256, TTL 15 хвилин
  - Refresh Token: JWT RS256, TTL 14 днів, HttpOnly cookie

OAuth:
  - Google → роль VIEWER
  - GitHub → роль EDITOR
  - ADMIN через OAuth заборонено з архітектурних міркувань

MFA:
  - TOTP (RFC 6238), сумісний з Google Authenticator
  - QR-код генерується при активації

2. ШИФРУВАННЯ ФАЙЛІВ

  DEK = crypto.randomBytes(32)   // унікальний для кожного файлу
  IV  = HKDF(DEK, "iv"||index)   // детермінований, reproducible

  Чанк:
    ciphertext = AES-256-GCM(plaintext, key=DEK, iv=IV, aad=manifestId||index)
    storage    = ciphertext + GCM_TAG (16 байт)

  DEK wrap:
    encryptedDek = AES-256-GCM(DEK, key=MEK, iv=random(12))
    формат: base64(iv||ciphertext||tag)

  Підпис маніфесту:
    digest = SHA-256(canonical_json(manifest))
    sig    = Ed25519.sign(digest, coordinatorSecretKey)

3. ПРАВА ДОСТУПУ

Ролі:
  ADMIN   — повний доступ до всіх ресурсів і адмін-панелі
  EDITOR  — може завантажувати, редагувати, ділитися файлами
  VIEWER  — тільки читання файлів і нотаток з явним дозволом

Рівні доступу до файлу/нотатки:
  READ_WRITE — перегляд метаданих + завантаження (якщо є свій MEK)
  READ_ONLY  — тільки метадані (ім'я, розмір, дата)
  HIDDEN     — файл не видно в списку

4. AUDIT LOG

Кожна дія записується в AuditLog:
  - userId, action, resource, ipAddress, userAgent
  - success (bool)
  - prevHash та currentHash (SHA-256 chain для tamper detection)

Ланцюг хешів: currentHash = SHA-256(prevHash + record_json)
Будь-яка модифікація запису інвалідує всі наступні хеші.
`,

  "api_reference.txt": `ARGUS Coordinator API Reference
=================================

BASE URL: http://localhost:19000

AUTH ENDPOINTS
--------------

POST /api/v1/auth/register
  Body: { email, salt, authProof, argon2Params, publicKey }
  Response: { accessToken, user }

POST /api/v1/auth/login
  Body: { email }
  Step 1 — отримати salt:
    Response: { salt, argon2Params }
  Step 2 — надіслати proof:
  POST /api/v1/auth/login/verify
    Body: { email, authProof }
    Response: { accessToken, refreshToken (cookie) }

POST /api/v1/auth/refresh
  Cookie: refreshToken
  Response: { accessToken }

POST /api/v1/auth/logout
  Headers: Authorization: Bearer <token>
  Response: { ok: true }

GET /api/v1/auth/oauth/providers
  Response: { google: bool, github: bool }

GET /api/v1/auth/oauth/google?role=VIEWER
  → redirect to Google consent screen

GET /api/v1/auth/oauth/github?role=EDITOR
  → redirect to GitHub consent screen

FILE ENDPOINTS
--------------

POST /api/v1/files
  Headers: Authorization: Bearer <token>
  Body: { manifestId, filename, mimeType, totalSize, chunkCount, chunkSize,
          encryptedDek, dekWrapAlgo, metadataEncrypted, chunks: [...] }
  Response: { manifestId, uploadPlan: [{ chunkId, primary, replicas }], signature }

GET /api/v1/files
  Headers: Authorization: Bearer <token>
  Response: FileItem[]

GET /api/v1/files/:manifestId
  Headers: Authorization: Bearer <token>
  Response: { manifestId, filename, chunks: [{ urls: { primary, replicas } }], ... }

POST /api/v1/files/:manifestId/complete
  Headers: Authorization: Bearer <token>
  Response: { ok: true }

DELETE /api/v1/files/:manifestId
  Headers: Authorization: Bearer <token>
  Response: { ok: true }

PERMISSION ENDPOINTS
--------------------

GET  /api/v1/permissions/files/:manifestId
PUT  /api/v1/permissions/files/:manifestId
  Body: { userId, level: 'READ_WRITE' | 'READ_ONLY' | 'HIDDEN' }
DELETE /api/v1/permissions/files/:manifestId/:userId

GET  /api/v1/permissions/notes/:noteId
PUT  /api/v1/permissions/notes/:noteId
DELETE /api/v1/permissions/notes/:noteId/:userId

NOTES ENDPOINTS
---------------

GET    /api/v1/notes
POST   /api/v1/notes     Body: { title, content }
GET    /api/v1/notes/:id
PATCH  /api/v1/notes/:id Body: { title?, content? }
DELETE /api/v1/notes/:id

CLUSTER ENDPOINTS (ADMIN only)
-------------------------------

GET  /api/v1/cluster/topology
GET  /api/v1/cluster/shards
POST /api/v1/cluster/nodes/:id/kill
GET  /api/v1/stats

JOBS ENDPOINTS (ADMIN only)
----------------------------

GET /api/v1/jobs
  Response: { jobs: [...], stats: { active, completed, failed, waiting, delayed } }

STORAGE NODE API
----------------

BASE: http://localhost:19101

PUT  /chunks/:chunkId?sha256=<hex>    — записати чанк (body: binary)
GET  /chunks/:chunkId                 — отримати чанк (response: binary)
DELETE /chunks/:chunkId               — видалити чанк
POST /chunks/:chunkId/pull            — pull-реплікація
  Body: { sourceUrl, sha256? }
POST /admin/scrub                     — integrity check
GET  /health                          — { status, usedBytes, dataDir }
`,

  "zero_knowledge_explained.txt": `Zero-Knowledge Storage — Пояснення від А до Я
================================================

Що означає "Zero-Knowledge"?

Уявіть: ви здаєте валізу в камеру схову в аеропорту.
Камера зберігає вашу валізу, але замок — ваш, і ключ тільки у вас.
Навіть якщо поліція прийде до власника камери схову і вимагатиме
відкрити вашу валізу — він фізично не зможе це зробити.

Саме так працює ARGUS.

КЛЮЧОВА ІЄРАРХІЯ
----------------

Пароль
  ↓ Argon2id (t=3, m=64МБ, p=4) — навмисно повільний
  MEK (Master Encryption Key) — 32 байти
  ↓ HKDF("auth-token")
  AuthProof — надсилається на сервер замість пароля
              (сервер зберігає його хеш — не може відновити MEK)

Для кожного файлу:
  DEK (Data Encryption Key) — 32 байти випадкових
  ↓ AES-256-GCM з ключем MEK
  encryptedDek — зберігається на сервері (без MEK = нечитабельне)

ШИФРУВАННЯ ЧАНКІВ
-----------------

Файл 50 МБ → 13 чанків по 4 МБ

Для кожного чанку (індекс i):
  IV = HKDF(DEK, "iv"||uint32LE(i), 12 байт)
       (детермінований → resumable upload)

  AAD = UTF8("manifestId||i")
       (Additional Authenticated Data — захист від cross-file атак)

  storage_bytes = AES-256-GCM.encrypt(
    plaintext = chunk_data,
    key       = DEK,
    iv        = IV,
    aad       = AAD
  ) + GCM_TAG(16 байт)

  SHA-256(storage_bytes) → зберігається в маніфесті для integrity check

ПІДПИС МАНІФЕСТУ
----------------

Після прийому всіх чанків:
  canonical_json = JSON.stringify(маніфест, відсортовані_ключі)
  digest         = SHA-256(canonical_json)
  signature      = Ed25519.sign(digest, coordinator_private_key)

Клієнт при скачуванні:
  1. Отримує маніфест + signature
  2. Перевіряє підпис coordinator_public_key (публічний ключ)
  3. Якщо підпис невалідний → ЗУПИНКА (сервер скомпрометований)
  4. Якщо валідний → розшифровує чанки

АТАКИ ТА ЗАХИСТ
---------------

Атака: злам бази даних
  Зловмисник отримує: encryptedDek, зашифровані чанки
  Без MEK (який ніколи не покидав браузер) → нічого прочитати

Атака: злам storage node
  Зловмисник бачить: байти на диску (ciphertext + tag)
  Без DEK → нечитабельно. Без MEK → DEK не розшифрувати

Атака: підміна маніфесту в БД
  Адміністратор змінює chunkIds у маніфесті
  Клієнт перевіряє підпис → виявляє підміну → відмовляється скачувати

Атака: cross-file підміна чанку
  Замінити чанк файлу А на чанк файлу Б
  AAD містить manifestId → GCM декрипція падає → клієнт виявляє

ОБМЕЖЕННЯ ZERO-KNOWLEDGE
------------------------

ZK не захищає від:
  - Compelled disclosure (примусового розкриття MEK користувачем)
  - Keylogger на пристрої користувача
  - Слабкого пароля (брутфорс MEK)
  - Компрометації браузера
`,

  "failover_scenario.txt": `Сценарій відмовостійкості ARGUS
=================================

СИТУАЦІЯ: Раптова відмова Storage Node 2

Хронологія:

T+0с   Storage Node 2 (порт 19102) перестає відповідати
        Причина: збій живлення, переповнення диску, мережева ізоляція

T+2с   Health-checker Coordinator надсилає GET /health → timeout
        Miss counter для Node-2: 1/3

T+4с   Другий timeout
        Miss counter для Node-2: 2/3

T+6с   Третій timeout
        Miss counter для Node-2: 3/3 → ЛІМІТ ДОСЯГНУТО

        Coordinator:
          UPDATE storage_nodes SET healthy=false WHERE id='node-2'
          Відправляє WebSocket event: cluster:update

        Admin Dashboard:
          "Око" Node-2 заплющується
          З'являється alert: "Node-2 unhealthy"

T+7с   Coordinator шукає постраждалі чанки:
          SELECT * FROM chunks
          WHERE primary_node_id='node-2'
             OR replica_node_ids LIKE '%node-2%'

        Знайдено N чанків. Для кожного → задача в BullMQ queue

T+8с   Worker починає обробляти задачі re-replication:
          Для кожного чанку:
            1. Знаходить живу репліку (Node-1 або Node-3)
            2. Обирає новий вузол за consistent hash ring
            3. POST /chunks/:id/pull до нового вузла
               (вузол сам тягне чанк з живої репліки)
            4. UPDATE chunks SET primary_node_id=new, replica_node_ids=...

T+30с  Кластер повністю відновлений
        Кожен чанк знову має 3 копії (replication factor = 3)
        Активні завантаження/скачування ПРОДОВЖУВАЛИСЬ без переривань
        (клієнт автоматично fallback на репліки)

КЛІЄНТСЬКИЙ ДОСВІД
------------------

Під час відмови Node-2 клієнт, що скачує файл:
  1. Запитує чанк у primary (Node-2) → timeout/error
  2. Автоматично пробує replica-1 (Node-1)
  3. Успіх → завантаження продовжується
  4. Користувач нічого не помітив

Під час відмови Node-2 клієнт, що завантажує файл:
  Coordinator видає upload plan БЕЗ Node-2 (він unhealthy)
  Завантаження йде на Node-1 і Node-3
`,

  "consistent_hashing_demo.txt": `Consistent Hashing в ARGUS — Технічний Deep Dive
===================================================

ПРОБЛЕМА
--------
Є 10 storage nodes і 1,000,000 чанків.
Як визначити, на якому вузлі зберігається чанк X?

Наївне рішення: chunkIndex % nodeCount
  Проблема: при додаванні 11-го вузла треба перемістити ~91% даних

Consistent Hashing: при додаванні вузла мігрує ~1/N даних

КІЛЬЦЕ ХЕШУВАННЯ
----------------

Кільце — це простір від 0 до 2^256 (SHA-256 хеш простір)

Кожен Storage Node розміщує на кільці 256 "virtual nodes" (vnodes):
  Node-1 vnode tokens: [hash("node-1-0"), hash("node-1-1"), ..., hash("node-1-255")]
  Node-2 vnode tokens: [hash("node-2-0"), hash("node-2-1"), ..., hash("node-2-255")]
  ...

256 vnodes забезпечують рівномірний розподіл.

РОЗМІЩЕННЯ ЧАНКУ
----------------

chunkId = "c-l8k2x3-abc123def456"
position = SHA-256(chunkId) = 0x7f3a...

Рух за годинниковою стрілкою по кільцю від position.
Перша знайдена vnode → її фізичний вузол = PRIMARY.
Наступні 2 фізичних вузли (по кільцю, пропускаючи однакові фізичні) = REPLICAS.

ПРИКЛАД (спрощений до 3 вузлів):

Кільце (позиції по зростанню):
  [0x1A..] → Node-2 vnode
  [0x3F..] → Node-1 vnode
  [0x55..] → Node-3 vnode
  [0x7F..] → Node-1 vnode  ← тут chunkId хешується
  [0x9C..] → Node-2 vnode
  [0xBB..] → Node-3 vnode
  ...

Результат для chunkId → position = 0x7F..:
  Primary = Node-1 (vnode 0x7F)
  Replica-1 = Node-2 (наступний фізичний по кільцю = 0x9C)
  Replica-2 = Node-3 (наступний після Node-2 = 0xBB)

ДОДАВАННЯ НОВОГО ВУЗЛА
----------------------

До: 3 вузли → кожен відповідає за ~33% кільця
  Node-1: [0x00..0x55) ∪ [0x7F..0x9C) = ~37%
  Node-2: [0x55..0x7F) ∪ [0x9C..0xBB) = ~31%
  Node-3: [0xBB..0xFF] = ~32%

Додаємо Node-4 з vnodes між існуючими:
  Node-4: займає ~25% кільця
  Мігрує тільки ~25% даних (від сусідів)
  Node-1, Node-2, Node-3 кожен втрачає ~8% → стає ~25%

РЕАЛІЗАЦІЯ в ARGUS
------------------

packages/coordinator/src/services/consistent-hash.ts:
  class ConsistentHashRing {
    addNode(nodeId: string): void     // додає 256 vnodes на кільце
    removeNode(nodeId: string): void  // видаляє vnode token'и
    getNode(key: string): string      // → primary nodeId
    getNReplicas(key: string, n: number): string[]  // → [primary, replica1, ...]
  }
`,

  "bullmq_redis_guide.txt": `BullMQ + Redis у ARGUS — Посібник
===================================

НАВІЩО ЧЕРГА ЗАДАЧ?
-------------------

Node.js однопотоковий. Якщо re-replication 10,000 чанків виконувати
синхронно → Event Loop заблокований → API не відповідає → система "висить".

Рішення: BullMQ ставить задачі в Redis, воркери беруть їх асинхронно.
Coordinator залишається responsive. Задачі виконуються у фоні.

АРХІТЕКТУРА
-----------

  Coordinator                Redis              Worker
  ──────────                 ─────              ──────
  queue.add("re-replicate",  →  [job in list]  →  take job
    { chunkId, failedNode })                        process
                                                    update DB
                                                    mark done

ТИПИ ЗАДАЧ (планується)
-----------------------

re-replicate-chunk:
  Тригер: node marked unhealthy
  Дані: { chunkId, failedNodeId }
  Дія: знайти живу репліку, скопіювати на новий вузол

verify-replication:
  Тригер: upload complete
  Дані: { manifestId }
  Дія: перевірити що всі чанки досяжні на primary + replicas

integrity-scrub:
  Тригер: cron (раз на добу)
  Дані: { nodeId }
  Дія: перерахувати SHA-256 всіх чанків, порівняти з БД

garbage-collect:
  Тригер: cron (раз на добу)
  Дані: {}
  Дія: видалити чанки TOMBSTONED маніфестів старіших 7 днів

НАЛАШТУВАННЯ REDIS
------------------

1. Docker (рекомендовано для dev):
   docker run -d --name redis -p 6379:6379 --restart unless-stopped redis:7-alpine

2. Redis CLI перевірка:
   docker exec redis redis-cli ping
   → PONG

3. .env:
   REDIS_URL=redis://localhost:6379

JOBS INSPECTOR
--------------

GET /api/v1/jobs (ADMIN тільки)

Response:
{
  "jobs": [
    {
      "id": "1",
      "name": "re-replicate-chunk",
      "status": "completed",
      "progress": 100,
      "attempts": 1,
      "maxAttempts": 3,
      "createdAt": 1713000000000,
      "processedAt": 1713000001000,
      "finishedAt": 1713000002000,
      "failedReason": null,
      "data": { "chunkId": "c-abc123", "failedNodeId": "node-2" }
    }
  ],
  "stats": {
    "active": 0, "completed": 1245, "failed": 3,
    "waiting": 0, "delayed": 0
  }
}
`,

  "onboarding_checklist.txt": `Чеклист для нового члена команди ARGUS
========================================

ДО ПЕРШОГО ДНЯ
--------------

[ ] Отримати запрошення на GitHub (репозиторій argus)
[ ] Встановити Node.js v20 LTS (nodejs.org)
[ ] Встановити pnpm: npm install -g pnpm
[ ] Встановити Docker Desktop
[ ] Встановити VS Code з плагінами:
      - ESLint
      - Prettier
      - Prisma
      - TypeScript

ПЕРШИЙ ДЕНЬ — НАЛАШТУВАННЯ
--------------------------

[ ] git clone <repo>
[ ] cd argus && pnpm install
[ ] cp packages/coordinator/.env.example packages/coordinator/.env
[ ] Заповнити .env (запитати тімліда):
      - DATABASE_URL
      - ACCESS_TOKEN_SECRET / REFRESH_TOKEN_SECRET
      - ARGUS_SIGN_SECRET
      - GOOGLE_CLIENT_ID / GITHUB_CLIENT_ID
[ ] docker run -d --name redis -p 6379:6379 redis:7-alpine
[ ] cd packages/coordinator && pnpm db:push && pnpm db:seed
[ ] cd ../../ && pnpm dev
[ ] Відкрити http://localhost:15173

ПЕРШИЙ ТИЖДЕНЬ — ОЗНАЙОМЛЕННЯ
------------------------------

[ ] Прочитати argus_architecture.txt (в системі)
[ ] Прочитати security_policy.txt (в системі)
[ ] Прочитати api_reference.txt (в системі)
[ ] Прочитати zero_knowledge_explained.txt (в системі)
[ ] Переглянути схему БД: packages/coordinator/prisma/schema.prisma
[ ] Запустити failover demo (Сценарій 3 з README)
[ ] Зробити PR з першим невеликим покращенням

ТЕХНІЧНИЙ СТЕК — ОБОВ'ЯЗКОВО ВИВЧИТИ
--------------------------------------

Бекенд:
  - Fastify 4.x (не Express!) — https://fastify.dev
  - Prisma ORM — https://prisma.io/docs
  - BullMQ — https://docs.bullmq.io
  - TweetNaCl — https://tweetnacl.js.org

Фронтенд:
  - React 18 з хуками (без class components)
  - Zustand (не Redux) для стану
  - TailwindCSS 3 для стилів
  - WebCrypto API для шифрування

Крипто (критично!):
  - Argon2id KDF
  - AES-256-GCM AEAD
  - HKDF key derivation
  - Ed25519 підписи

ПРАВИЛА КОМАНДИ
---------------

- Commit messages: feat/fix/docs/refactor/test: short description
- Всі коментарі в коді — українською мовою
- Немає TODO без ticket number
- PR без тестів не мержиться (якщо є покриття в модулі)
- Security-критичний код → обов'язковий code review від senior
`,

  "quarterly_report_q1_2026.txt": `Квартальний звіт Q1 2026 — ARGUS Project
==========================================

ЗАГАЛЬНИЙ СТАН: ЗЕЛЕНИЙ

ВИКОНАНО В Q1
-------------

Лютий 2026:
  ✓ Базова архітектура: Coordinator + Storage Node + Edge Router
  ✓ Крипто-ядро: Argon2id MEK, AES-256-GCM чанки, HKDF IV
  ✓ Consistent Hash Ring (256 vnodes/вузол)
  ✓ JWT авторизація (Access + Refresh tokens)
  ✓ Реєстрація/логін local auth
  ✓ Upload pipeline: маніфест → plan → чанки → complete
  ✓ Download pipeline: маніфест → чанки з failover

Березень 2026:
  ✓ Health Checker (pinging кожні 2с, 3 miss → unhealthy)
  ✓ Re-replication при падінні вузла
  ✓ Admin Dashboard з topology graph
  ✓ Ed25519 підпис маніфестів
  ✓ Audit Log з SHA-256 chain
  ✓ File Permissions (READ_WRITE / READ_ONLY / HIDDEN)
  ✓ Notes система з permissions
  ✓ Google OAuth (VIEWER role)
  ✓ GitHub OAuth (EDITOR role)

Квітень 2026:
  ✓ BullMQ + Redis підключення (Jobs Inspector)
  ✓ Повноцінні тестові дані (seed з реальним шифруванням)
  ✓ FileDetail: кнопка управління правами для адміна
  ✓ Детальна документація OAuth в README

МЕТРИКИ
-------

API Response Time (p95):
  GET /api/v1/files        → 45 мс
  POST /api/v1/files       → 120 мс (з кластерним планом)
  GET /api/v1/cluster/topology → 12 мс

Upload Performance (localhost):
  1 МБ файл → ~850 мс (Argon2 + AES + upload)
  10 МБ файл → ~2.3 с
  Bottleneck: Argon2id (клієнт) → одноразово при логіні

Кластер (1 нода):
  Uptime: 99.8% (планове обслуговування 2 рази)
  SHA-256 mismatch events: 0
  Failover events: 3 (тестові)
  Re-replicated chunks: 847 (тест)

ПЛАНИ Q2 2026
-------------

Priority HIGH:
  [ ] Множинні storage nodes (зараз 1, потрібно 3+)
  [ ] Resumable uploads (зараз upload переривається при disconnect)
  [ ] Worker процеси для BullMQ задач (зараз queue є, workers немає)

Priority MEDIUM:
  [ ] Версіонування файлів
  [ ] Публічні посилання з паролем і TTL
  [ ] MFA enforcement для ADMIN ролі

Priority LOW:
  [ ] Пошук по метаданих файлів
  [ ] Drag-and-drop між нотатками
  [ ] Темна/світла тема (зараз тільки темна)

РИЗИКИ
------

R1 (HIGH): Single storage node — точка відмови
  Мітигація: Docker Compose з 3 нодами для демо

R2 (MEDIUM): SQLite в dev не масштабується
  Мітигація: PostgreSQL конфіг готовий, потрібна міграція

R3 (LOW): BullMQ workers не реалізовані
  Мітигація: для демо достатньо показати queue inspector
`,

  "meeting_minutes_2026_04_15.txt": `Протокол технічного мітингу — 15 квітня 2026
=============================================

Присутні: admin, editor (Alice), bob (viewer)
Тривалість: 45 хвилин

ПОРЯДОК ДЕННИЙ

1. Статус розробки OAuth
2. BullMQ/Redis інтеграція
3. Тестові дані для демо
4. Питання адмін-прав

---

1. СТАТУС OAUTH

Обговорено:
  - Google OAuth налаштований, VIEWER роль
  - GitHub OAuth налаштований, EDITOR роль
  - Redirect URI: http://localhost:19000/api/v1/auth/oauth/*/callback
  - CSRF захист через state parameter (RFC 6749 §10.12)
  - 10-хвилинний TTL для pending states (автоочищення)

Рішення:
  - Обмеження: тільки "External" тип → треба додати тестових юзерів у Google Console
  - admin@argus.io додано як тестовий юзер Google
  - Перевірено: GET /api/v1/auth/oauth/providers → { "google": true, "github": true }

2. BULLMQ/REDIS

Обговорено:
  - Redis запущено через Docker (redis:7-alpine, порт 6379)
  - initQueue() викликається при старті coordinator
  - Якщо Redis недоступний → сервер стартує нормально, тільки Jobs Inspector показує 503
  - Admin-only endpoint: GET /api/v1/jobs

Рішення:
  - REDIS_URL додано в .env
  - Jobs Inspector виправлено: правильна обробка REDIS_UNAVAILABLE

3. ТЕСТОВІ ДАНІ

Вирішено зробити повноцінний seed:
  - 5 користувачів (admin, editor, alice, viewer, bob)
  - 10 текстових файлів з реальним шифруванням (завантажуються на storage node)
  - 15 нотаток з різноманітним контентом
  - Перехресні права між користувачами

Технічно:
  - MEK деривується в seed так само як на фронтенді (argon2id)
  - DEK + wrapDEK: AES-256-GCM, формат iv||ciphertext||tag
  - IV для чанків: HKDF(DEK, "iv"||uint32LE(index), 12 байт)
  - Chunks завантажуються: PUT http://localhost:19101/chunks/:id
  - ManifestSigner використовує ARGUS_SIGN_SECRET → підписи валідні

4. АДМІН-ПРАВА

Питання: адмін не мав кнопки "Права" у FileDetail

Рішення:
  - Додано кнопку "Права" в FileDetail поруч з "Завантажити"
  - Видно власнику файлу і будь-якому ADMIN
  - Відкриває FilePermissionsModal (той самий що і в списку файлів)

НАСТУПНИЙ МІТИНГ
----------------
22 квітня 2026, 10:00
Тема: Множинні storage nodes + Worker процеси BullMQ
`,

  "notes_on_cryptography.txt": `Криптографія в ARGUS — Нотатки для захисту
============================================

ЧОМУ ARGON2ID, А НЕ BCRYPT/SCRYPT?

bcrypt: max 72 байти пароль, memory-hard слабо
scrypt: вразливий до time-memory trade-off атак
argon2id: переможець PHC (Password Hashing Competition) 2015
  - memory-hard: не піддається GPU брутфорсу без тієї ж RAM
  - CPU-hard: часова функція обчислення
  - Hybrid mode (id): захист від timing і side-channel атак

Параметри ARGUS: t=3, m=64МБ, p=4
  На сучасному CPU → ~700мс
  На GPU (A100): ~700мс (GPU не масштабує memory operations)
  Різниця: CPU 1 attempt/с vs GPU 1 attempt/с → GPU не допомагає

ЧОМУ ED25519 ДЛЯ ПІДПИСУ, А НЕ RSA?

RSA-2048: 2048-bit ключ, підпис 256 байт, повільно
Ed25519 (Curve25519 Edwards):
  - 32-byte ключ, 64-byte підпис
  - В 100x швидше RSA-2048 при тій самій або вищій безпеці
  - Детермінований (не потребує random nonce → не вразливий до Sony PS3 attack)
  - Безпека: ~128 біт (еквівалент RSA-3072)

ЧОМУ AES-256-GCM, А НЕ AES-256-CBC?

CBC:
  - Не аутентифікований → потрібен окремий MAC (HMAC)
  - Вразливий до padding oracle атак (POODLE, Lucky13)
  - Нема захисту від бітфліпінгу

GCM (Galois/Counter Mode):
  - AEAD: Authenticated Encryption with Associated Data
  - Один прохід: і шифрування, і MAC одночасно
  - 128-bit GCM Tag → будь-яка модифікація ciphertext виявляється
  - Апаратна підтримка в CPU (AES-NI інструкції) → швидко

HKDF ДЛЯ ДЕРИВАЦІЇ IV
---------------------

Чому не random IV?
  - random IV: не можна відновити при перерваному завантаженні
  - Треба зберігати IV для кожного чанку (overhead)

HKDF (HMAC-based Key Derivation Function, RFC 5869):
  IV_i = HKDF-Extract(
    IKM  = DEK,
    Salt = empty,
    Info = "iv" || uint32LE(i)
  )[0..12]

  Детермінований: той самий DEK + index → той самий IV
  Це дозволяє resumable upload: якщо чанк 5 не завантажився,
  клієнт просто перераховує IV_5 і повторює.

БЕЗПЕКА IV:
  IV не повинен повторюватися для одного ключа.
  DEK унікальний для кожного файлу → IV_i унікальний у межах файлу.
  Різні файли мають різні DEK → навіть однакові IV_0 безпечні.
`,
};

const NOTES_CONTENT = [
  {
    email: "admin@argus.io",
    title: "Системний щоденник адміністратора",
    content: `## 24 квітня 2026

### Сьогоднішні дії:
- Запустив Redis через Docker (redis:7-alpine, порт 6379)
- Додав ARGUS_SIGN_SECRET до .env — тепер підписи маніфестів стабільні
- Запустив seed з повноцінним шифруванням — 10 файлів, 15 нотаток
- Перевірив Jobs Inspector — підключення до Redis успішне
- FileDetail: додана кнопка "Права" для адміна

### Стан кластера:
- Node-1 (localhost:19101): healthy, 0 chunks (seed щойно завантажив)
- Redis: running, PING → PONG
- Coordinator: порт 19000, uptime ~2 год

### Завтра:
- Налаштувати другий storage node (порт 19102)
- Написати worker для BullMQ re-replication задач
- Перевірити failover demo перед захистом`,
  },
  {
    email: "admin@argus.io",
    title: "Архітектурні рішення та обґрунтування",
    content: `## Чому Fastify, а не Express?

Fastify обробляє в 2-3 рази більше запитів на секунду ніж Express.
Нативна JSON Schema валідація через Ajv — без зайвих middleware.
TypeScript first-class support через @fastify/type-provider-zod.

## Чому Prisma, а не Sequelize або TypeORM?

Prisma schema-first approach: schema.prisma → автогенерований типобезпечний клієнт.
Migrations: \`prisma migrate dev\` ← набагато зрозуміліше ніж TypeORM.
SQLite для dev, PostgreSQL для prod — одна schema, нульова зміна коду.

## Чому Zustand, а не Redux?

Redux: 300+ рядків boilerplate для простого auth store.
Zustand: 30 рядків, без Provider, без action creators.
Для ARGUS з 3-4 стейт-сторами — Zustand оптимальний вибір.

## Чому TweetNaCl, а не libsodium?

TweetNaCl — 20КБ, аудований Bernstein та Lange.
libsodium.js — 500КБ+ WASM bundle.
Для Ed25519 підпису нам потрібно 3 функції — TweetNaCl ідеальний.`,
  },
  {
    email: "admin@argus.io",
    title: "Checklist для захисту дипломної роботи",
    content: `## До захисту

### Демо-сценарії (підготуй заздалегідь):

[x] Сценарій 1: Zero-Knowledge
    - Відкрий DevTools → Network tab
    - Зареєструйся: покажи що в body немає поля "password"
    - Завантаж файл: покажи бінарний WebSocket трафік
    - Відкрий файл на диску storage node → нечитабельно

[x] Сценарій 2: Шардування
    - FileDetail → таблиця чанків з SHA-256 та node IDs
    - Провідник: packages/storage-node/data/XX/chunkId
    - Відкрий у notepad → random bytes

[ ] Сценарій 3: Failover (потрібно 2+ ноди)
    - Kill Node-2 кнопкою в Admin Dashboard
    - Показати re-replication в Jobs Inspector
    - Показати що скачування не переривається

### Питання комісії:

Q: Як зберігається пароль?
A: Не зберігається. Зберігається authProofHash = SHA-256(HKDF(Argon2id(password)))

Q: Що буде якщо сервер зламають?
A: Отримають зашифровані байти. Без MEK (який ніколи не покидав браузер) — нічого.

Q: Чому не просто HTTPS?
A: HTTPS захищає канал, але провайдер має доступ до plaintext. ZK захищає данні навіть від адміна системи.

Q: Що якщо падуть всі репліки одного чанку?
A: Файл стає частково недоступним. Replication Factor = 3 → витримує 2 одночасних відмови.`,
  },
  {
    email: "editor@argus.io",
    title: "Sprint нотатки — тиждень 15-19 квітня",
    content: `## Що зробив

**Понеділок:**
- Вивчив ConsistentHashRing реалізацію
- Знайшов баг: getNReplicas може повернути менше N якщо мало вузлів
- Fix: якщо nodes.length < n → повертаємо що є

**Вівторок:**
- Додав AuditService.log до permissions endpoints
- Тепер кожна зміна прав фіксується в audit log

**Середа:**
- Рефакторинг ManifestSigner: додав canonicalize()
- Тепер JSON ключі сортуються → підпис детермінований

**Четвер:**
- Фікс seed.ts: SQLite не підтримує skipDuplicates у createMany
- Перейшов на upsert по одному

**П'ятниця:**
- Написав повний крипто-пайплайн в seed:
  MEK → DEK → wrapDEK → encryptChunk → PUT /chunks/:id
- Тестував: скачування seed-файлів ПРАЦЮЄ ✓

## Що наступно

- [ ] Написати Worker для BullMQ re-replication
- [ ] Додати pagination до GET /api/v1/files
- [ ] Оптимізувати: GET /api/v1/notes робить N+1 queries`,
  },
  {
    email: "editor@argus.io",
    title: "Корисні команди — шпаргалка",
    content: `## Docker

# Запустити Redis
docker run -d --name redis -p 6379:6379 --restart unless-stopped redis:7-alpine

# Redis CLI
docker exec redis redis-cli ping           # → PONG
docker exec redis redis-cli info server    # версія і стан
docker exec redis redis-cli monitor        # live команди

# Зупинити/видалити
docker stop redis && docker rm redis

## pnpm

# Запустити весь проєкт
pnpm dev

# Тільки coordinator
cd packages/coordinator && pnpm dev

# Seed (поки проєкт запущений)
cd packages/coordinator && pnpm db:seed

# Prisma Studio (GUI для БД)
cd packages/coordinator && npx prisma studio

## Prisma

# Push schema без міграцій (dev)
pnpm db:push

# Генерувати Prisma Client
npx prisma generate

# Скинути БД і запустити заново
rm -f prisma/dev.db && pnpm db:push && pnpm db:seed

## Curl / HTTPie

# Логін
curl -X POST http://localhost:19000/api/v1/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"admin@argus.io"}'

# Провайдери OAuth
curl http://localhost:19000/api/v1/auth/oauth/providers

# Health
curl http://localhost:19000/health/live
curl http://localhost:19101/health`,
  },
  {
    email: "editor@argus.io",
    title: "Пояснення: чому download блокується при невалідному підписі",
    content: `## Проблема

Seed-файли не скачувались, хоча шифрування було правильним.
Помилка: "Підпис маніфесту недійсний — сервер скомпрометовано"

## Причина

У Files.tsx є перевірка підпису перед decryption:

\`\`\`typescript
const ok = await verifyManifestSignature(manifest, publicKey);
if (!ok) throw new Error('Підпис маніфесту недійсний — сервер скомпрометовано');
\`\`\`

Coordinator генерує random Ed25519 keypair при кожному старті
(якщо ARGUS_SIGN_SECRET не заданий).

Seed підписував маніфести СВОЇМ random ключем → не збігається з координатором.

## Рішення

1. Згенерувати фіксований keypair:
   node -e "const n=require('tweetnacl');const k=n.sign.keyPair();console.log(Buffer.from(k.secretKey).toString('hex'))"

2. Додати в .env:
   ARGUS_SIGN_SECRET=<128-hex-string>

3. Тепер і coordinator, і seed використовують той самий ключ
   → підписи валідні → download працює

## Урок

Zero-Knowledge архітектура вимагає суворої консистентності ключів.
Навіть "незначне" розходження (random vs fixed key) → повна відмова.
Це особливість, а не баг — так і задумано.`,
  },
  {
    email: "alice@argus.io",
    title: "Зустріч з науковим керівником — 20 квітня",
    content: `## Зустріч з проф. Коваленком

Тривалість: 1 година

### Обговорено:

1. Актуальність теми
   Профессор: "ZK storage — дуже актуально після GDPR та вимог до медичних даних"
   Рекомендація: додати розділ про HIPAA compliance

2. Технічна частина
   Питання: "Як обираєте довжину чанку 4МБ?"
   Відповідь: баланс між overhead (маніфест + round trips) та гранулярністю failover
   Профессор: схвалив

3. Порівняння з аналогами
   Треба додати в розділ 2 README:
   - Tresorit (комерційний, €15/місяць/юзер)
   - ProtonDrive (consumer-grade, не enterprise)
   - Keybase Teams (закрили B2B)

4. Демонстрація
   Профессор хоче побачити:
   - Графік consistent hash ring (є в Admin Dashboard ✓)
   - Failover в реальному часі (потрібна 2-а нода)
   - Audit log chain verification

### Action items:
[ ] Написати розділ про HIPAA compliance
[ ] Підняти другу storage node для failover demo
[ ] Підготувати slides з Mermaid діаграмами`,
  },
  {
    email: "alice@argus.io",
    title: "Ідеї для покращення UX",
    content: `## Зібрані ідеї після тестування

### Критичні (блокують демо):
- [ ] Показувати прогрес Argon2 на сторінці логіну
      (зараз просто "завантаження..." — юзер думає що зависло)
- [ ] Upload: показувати скільки МБ завантажено з загального розміру

### Важливі (перед захистом):
- [ ] Drag files між нотатками і файлами
- [ ] Ctrl+S для збереження нотатки (зараз тільки кнопка)
- [ ] Confirm dialog при видаленні файлу (зараз JS alert — некрасиво)
- [ ] Пагінація для великих списків файлів (100+ файлів = лаг)

### Nice-to-have (Q2):
- [ ] Темна/світла тема перемикач (зараз тільки темна)
- [ ] Keyboard shortcuts для основних дій
- [ ] Drag-and-drop для завантаження (є ✓) + drop на папки
- [ ] Preview текстових файлів у браузері без скачування
- [ ] Mobile-responsive layout (зараз тільки desktop)

### Що вже зроблено добре:
✓ Темна тема з amber акцентом — виглядає professional
✓ Toast notifications (треба додати — зараз alert())
✓ Table layout для файлів — читабельно
✓ FileDetail: детальна технічна інформація про шифрування`,
  },
  {
    email: "alice@argus.io",
    title: "Порівняння з конкурентами",
    content: `## ARGUS vs Конкуренти

### Tresorit Business
- Ціна: €15/місяць/юзер → 50 юзерів = €750/місяць = €9000/рік
- ZK: так (клієнтське шифрування)
- On-premise: НІ (тільки хмара Tresorit)
- Open source: НІ
- Контроль даних: частковий (дані в Swiss datacenters)

### Nextcloud E2EE
- Ціна: безкоштовно (self-hosted)
- ZK: частково (E2EE плагін, але нестабільний)
- On-premise: ТАК
- Шардування: НІ (файл цілком на одному вузлі)
- Failover: тільки через реплікацію БД (не файлів)

### ProtonDrive
- Ціна: від €4/місяць personal
- ZK: так
- On-premise: НІ
- Enterprise: обмежено
- API: закритий

### ARGUS
- Ціна: open source (тільки інфраструктура)
- ZK: ТАК (100% client-side, верифіковано)
- On-premise: ТАК (повний контроль)
- Шардування: ТАК (consistent hash ring)
- Failover: ТАК (автоматичний, <10с)
- API: відкритий REST API
- Audit Log: ТАК (з SHA-256 chain)

### Висновок

ARGUS найближчий конкурент — Tresorit.
Але Tresorit коштує €9000/рік для 50 юзерів.
ARGUS on-premise: ~€500/рік (сервер) = економія 94%.
При цьому ARGUS дає повний контроль над інфраструктурою.`,
  },
  {
    email: "viewer@argus.io",
    title: "Мої питання до команди",
    content: `Привіт команда,

Я переглядаю систему як VIEWER і маю питання:

1. Чому я не можу скачати файл "report_q1_2026.txt" хоча маю READ_ONLY доступ?

   Розуміння: READ_ONLY = тільки метадані (ім'я, розмір, дата).
   Для скачування потрібен READ_WRITE + власний MEK.
   Але моєму MEK не видали DEK для цього файлу...

   Це технічне обмеження Zero-Knowledge? Або треба попросити owner поділитись через ManifestShare?

2. Нотатки "API Reference" і "Зустріч з командою" стали доступні —
   дякую editor та alice за доступ!

3. Чи можна якось отримати preview файлу без скачування?
   Наприклад, перші 100 байт тексту?

   (Розумію що це технічно складно — треба DEK для розшифровки навіть першого байту)

4. Коли буде можливість коментувати файли?
   Нотатки — чудово, але хотілося б прив'язувати коментарі до конкретного файлу.

Дякую за систему, дуже вражає технічна складність!`,
  },
  {
    email: "bob@argus.io",
    title: "Огляд системи від нового користувача",
    content: `Перші враження від ARGUS після тижня використання.

## Що сподобалось

Швидкість логіну: так, 700мс на Argon2 — відчувається, але потім все летить.

Admin Dashboard виглядає дуже professional. Граф кластера з "очима" —
це крута метафора. Коли натиснув Kill Node — дійсно побачив як система реагує.

Audit Log — як у банківській системі. Кожна моя дія зафіксована.
Відчуття що система серйозна.

## Що незрозуміло

Чому коли я заходжу в FileDetail → "Підпис координатора дійсний"?
Що це означає практично? Хто може підписати "недійсно"?

Відповідь яку отримав: якщо хакер зламає БД і змінить структуру маніфесту
(наприклад, замінить chunk IDs), тоді підпис стане невалідним.
Браузер відкаже скачувати файл з невалідним підписом.
Це захист від Database Administrator.

## Пропозиції

- Туторіал для нових юзерів (що таке MEK, навіщо Argon2)
- Tooltips на технічних термінах в UI
- Стан завантаження між сесіями (зараз починаєш спочатку після refresh)`,
  },
  {
    email: "bob@argus.io",
    title: "Нотатки з документації",
    content: `Читав technical docs. Записую найважливіше.

## Zero-Knowledge — ключова концепція

"Сервер зберігає зашифровані дані, але не може їх прочитати."

Аналогія яка мені допомогла:
Поштовий ящик зі склом. Листоноша (сервер) бачить лист всередині,
але не може прочитати — лист написаний на мові яку тільки ти знаєш.
MEK = твоя унікальна мова.

## Consistent Hashing — навіщо?

Без нього: якщо додати новий сервер → треба перемістити ПОЛОВИНУ даних.
З ним: додаєш сервер → мігрує тільки 1/N даних.

ARGUS: 256 virtual nodes на фізичний сервер → ідеально рівний розподіл.

## Реплікація

Кожен чанк зберігається на 3 вузлах (1 primary + 2 replicas).
Якщо падає 1 → система продовжує працювати.
Якщо падає 2 → система продовжує працювати.
Якщо падають всі 3 → дані втрачені (дуже малоймовірно).

## Audit Log

Кожен запис містить hash попереднього.
Якщо хтось видалить або змінить запис → всі наступні хеші стануть невалідними.
Це як блокчейн, але простіший.`,
  },
  {
    email: "alice@argus.io",
    title: "Технічний deep dive: HKDF та деривація ключів",
    content: `## HKDF — HMAC-based Key Derivation Function (RFC 5869)

### Навіщо?

З одного секрету (MEK) треба отримати декілька різних ключів:
- AuthProof (для логіну)
- KEK (для обгортки DEK)
- IV для кожного чанку

Просто хешувати MEK → небезпечно (однакові ключі, correlated).
HKDF з різним info-параметром → незалежні ключі.

### Алгоритм (спрощено)

HKDF(IKM, Salt, Info, Length):
  1. Extract: PRK = HMAC(Salt, IKM)
  2. Expand:  T(1) = HMAC(PRK, Info || 0x01)
              T(2) = HMAC(PRK, T(1) || Info || 0x02)
              Output = T(1) || T(2) || ... (перші Length байт)

### В ARGUS

AuthProof = HKDF(MEK, "", "auth-token", 32 bytes)
IV_chunk_i = HKDF(DEK, "", "iv"||uint32LE(i), 12 bytes)

### Чому uint32LE для index?

Web Crypto API: new Uint32Array([i]).buffer → little-endian на x86
Node.js: Buffer.allocUnsafe(4); buf.writeUInt32LE(i) → те саме

Важливо: seed.ts і kdf.ts мають ідентично кодувати index,
інакше IV не збігатиметься і AES-GCM decode провалиться.

### Перевірка

Якщо деривація IV відрізняється → при decrypt буде
"OperationError: AES-GCM decryption failed" або аналог.
Це виявляється одразу — GCM tag не пройде верифікацію.`,
  },
  {
    email: "editor@argus.io",
    title: "Roadmap Q2-Q3 2026",
    content: `## Roadmap після захисту дипломної

### Q2 2026 (Травень-Червень)

Milestone 1: Multi-node cluster
  - Docker Compose з 3 storage nodes
  - Автоматичний failover demo
  - Load testing: 100 concurrent uploads

Milestone 2: BullMQ Workers
  - Worker process для re-replication
  - Worker для integrity-scrub (cron)
  - Worker для garbage-collect (cron)
  - Retry policy: exponential backoff, max 5 attempts

Milestone 3: Production readiness
  - PostgreSQL замість SQLite
  - Redis Sentinel (HA для Redis)
  - mTLS між coordinator і storage nodes
  - Nginx + Let's Encrypt замість Edge Router заглушки

### Q3 2026 (Липень-Вересень)

Milestone 4: Advanced features
  - Версіонування файлів (manifest versioning)
  - Публічні посилання (password + TTL)
  - Sharing через public key exchange (NaCl Box)
  - File preview (text, image) без повного скачування

Milestone 5: Enterprise features
  - LDAP/SAML інтеграція
  - S3-compatible API (для існуючих інструментів)
  - Geo-replication між дата-центрами
  - Compliance reports (GDPR, HIPAA)

### Технічний борг

- Замінити alert() на toast notifications
- Додати retry logic до upload при network error
- Пагінація для /api/v1/files та /api/v1/notes
- Unit tests для crypto utilities
- E2E tests з Playwright`,
  },
  {
    email: "admin@argus.io",
    title: "Audit Log — пояснення chain verification",
    content: `## Як працює SHA-256 chain в AuditLog

### Концепція

Кожен запис AuditLog містить:
  prevHash    = currentHash попереднього запису
  currentHash = SHA-256(prevHash + JSON(record))

Перший запис:
  prevHash    = "GENESIS"
  currentHash = SHA-256("GENESIS" + JSON(record))

Другий запис:
  prevHash    = currentHash запису #1
  currentHash = SHA-256(currentHash_1 + JSON(record))

### Що це дає?

Якщо хтось видалить або змінить запис #5:
  - currentHash запису #5 зміниться
  - prevHash запису #6 не збігається з новим currentHash #5
  - Верифікація ланцюга ← ВИЯВЛЯЄ підробку

Це аналог blockchain, але без консенсусу — централізований.

### Верифікація в ARGUS

GET /api/v1/audit (тільки ADMIN)
Відповідь включає записи з prevHash та currentHash.

Клієнт може верифікувати:
  for each record (oldest to newest):
    expected = SHA-256(record.prevHash + JSON(record_data))
    if expected !== record.currentHash → CHAIN BROKEN!

Або через API:
  POST /api/v1/audit/verify (тільки ADMIN)
  Response: { valid: bool, brokenAt?: recordId }

### Обмеження

- Не захищає від компрометації самого сервера (адмін може скинути chain)
- Захищає від: DB admin, SQL injection, часткового злому
- Для повного захисту: потрібен зовнішній timestamp authority (RFC 3161)`,
  },
];

async function main() {
  console.log("Seed: перевіряємо storage node...");
  const node = await prisma.storageNode.findFirst({ where: { healthy: true } });
  if (!node) {
    console.error(
      'Жоден storage node не зареєстрований. Запусти "pnpm dev" і тоді seed.',
    );
    process.exit(1);
  }
  console.log(`  Storage node: ${node.hostname}:${node.port} (id: ${node.id})`);

  console.log("\nКористувачі...");
  const commonParams = JSON.stringify(ARGON2_PARAMS);

  const usersSpec = [
    { email: "admin@argus.io", role: "ADMIN" },
    { email: "editor@argus.io", role: "EDITOR" },
    { email: "alice@argus.io", role: "EDITOR" },
    { email: "viewer@argus.io", role: "VIEWER" },
    { email: "bob@argus.io", role: "VIEWER" },
  ];

  const userMEKs: Record<string, Buffer> = {};
  const createdUsers: Record<string, any> = {};

  for (const spec of usersSpec) {
    const salt = crypto.randomBytes(16).toString("hex");
    const mek = await deriveMEK(PASSWORD, salt);
    const proof = await deriveAuthProof(mek);
    userMEKs[spec.email] = mek;

    const u = await prisma.user.upsert({
      where: { email: spec.email },
      update: {
        argon2Salt: salt,
        authProofHash: proof,
        argon2Params: commonParams,
      },
      create: {
        email: spec.email,
        role: spec.role,
        authMethod: "local",
        argon2Salt: salt,
        authProofHash: proof,
        argon2Params: commonParams,
        publicKey: crypto.randomBytes(32).toString("hex"),
      },
    });
    createdUsers[spec.email] = u;
    console.log(`  [user] ${u.email} (${u.role})`);
  }

  const admin = createdUsers["admin@argus.io"];
  const editor = createdUsers["editor@argus.io"];
  const alice = createdUsers["alice@argus.io"];
  const viewer = createdUsers["viewer@argus.io"];
  const bob = createdUsers["bob@argus.io"];

  // --- Нотатки ---
  console.log("\nНотатки...");
  const emailToUser: Record<string, any> = {
    "admin@argus.io": admin,
    "editor@argus.io": editor,
    "alice@argus.io": alice,
    "viewer@argus.io": viewer,
    "bob@argus.io": bob,
  };
  const createdNoteIds: string[] = [];

  for (const n of NOTES_CONTENT) {
    const owner = emailToUser[n.email];
    const note = await prisma.note.create({
      data: { title: n.title, content: n.content, ownerId: owner.id },
    });
    createdNoteIds.push(note.id);
    console.log(`  [note] "${n.title.slice(0, 50)}" (${n.email})`);
  }

  // Права на нотатки
  const notePerms = [
    {
      noteId: createdNoteIds[3],
      userId: viewer.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      noteId: createdNoteIds[4],
      userId: alice.id,
      level: "READ_WRITE",
      grantedBy: editor.id,
    },
    {
      noteId: createdNoteIds[4],
      userId: viewer.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      noteId: createdNoteIds[4],
      userId: bob.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      noteId: createdNoteIds[6],
      userId: editor.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      noteId: createdNoteIds[7],
      userId: editor.id,
      level: "READ_WRITE",
      grantedBy: alice.id,
    },
    {
      noteId: createdNoteIds[8],
      userId: bob.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      noteId: createdNoteIds[12],
      userId: editor.id,
      level: "READ_ONLY",
      grantedBy: bob.id,
    },
  ];
  for (const p of notePerms) {
    await prisma.notePermission.upsert({
      where: { noteId_userId: { noteId: p.noteId, userId: p.userId } },
      update: { level: p.level },
      create: p,
    });
  }
  console.log(`  [perms] ${notePerms.length} прав на нотатки`);

  // --- Файли (реальне шифрування) ---
  console.log("\nФайли (шифрування + upload чанків)...");

  const fileSpecs: { email: string; filename: string; key: string }[] = [
    {
      email: "editor@argus.io",
      filename: "argus_architecture.txt",
      key: "argus_architecture.txt",
    },
    {
      email: "editor@argus.io",
      filename: "security_policy.txt",
      key: "security_policy.txt",
    },
    {
      email: "editor@argus.io",
      filename: "api_reference.txt",
      key: "api_reference.txt",
    },
    {
      email: "alice@argus.io",
      filename: "zero_knowledge_explained.txt",
      key: "zero_knowledge_explained.txt",
    },
    {
      email: "alice@argus.io",
      filename: "failover_scenario.txt",
      key: "failover_scenario.txt",
    },
    {
      email: "editor@argus.io",
      filename: "consistent_hashing_demo.txt",
      key: "consistent_hashing_demo.txt",
    },
    {
      email: "editor@argus.io",
      filename: "bullmq_redis_guide.txt",
      key: "bullmq_redis_guide.txt",
    },
    {
      email: "alice@argus.io",
      filename: "onboarding_checklist.txt",
      key: "onboarding_checklist.txt",
    },
    {
      email: "editor@argus.io",
      filename: "quarterly_report_q1_2026.txt",
      key: "quarterly_report_q1_2026.txt",
    },
    {
      email: "alice@argus.io",
      filename: "meeting_minutes_2026_04_15.txt",
      key: "meeting_minutes_2026_04_15.txt",
    },
    {
      email: "alice@argus.io",
      filename: "notes_on_cryptography.txt",
      key: "notes_on_cryptography.txt",
    },
  ];

  const createdManifestIds: string[] = [];
  for (const spec of fileSpecs) {
    const owner = emailToUser[spec.email];
    const mek = userMEKs[spec.email];
    const content = FILE_CONTENTS[spec.key];
    const manifestId = seedId("m");
    const dek = crypto.randomBytes(32);
    const encryptedDek = wrapDEK(dek, mek);
    const plaintext = Buffer.from(content, "utf-8");
    const chunkCount = Math.max(1, Math.ceil(plaintext.length / CHUNK_SIZE));
    const chunksData: any[] = [];

    for (let i = 0; i < chunkCount; i++) {
      const slice = plaintext.slice(
        i * CHUNK_SIZE,
        Math.min((i + 1) * CHUNK_SIZE, plaintext.length),
      );
      const iv = deriveChunkIV(dek, i);
      const aad = Buffer.from(`${manifestId}||${i}`);
      const { combined, gcmTag, sha256 } = encryptChunk(dek, iv, slice, aad);
      const chunkId = seedId("c");

      const url = `http://${node.hostname}:${node.port}/chunks/${chunkId}?sha256=${sha256}`;
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: combined,
      });
      if (!res.ok)
        throw new Error(
          `Chunk upload failed ${res.status}: ${await res.text()}`,
        );
      chunksData.push({
        chunkId,
        index: i,
        size: slice.length,
        iv: iv.toString("base64"),
        gcmTag,
        sha256,
        primaryNode: node.id,
        replicaNodes: [],
      });
    }

    ManifestSigner.init();
    const fixedCreatedAt = new Date().toISOString();
    const unsignedManifest = {
      manifestId,
      version: 1,
      ownerId: owner.id,
      filename: spec.filename,
      mimeType: "text/plain",
      totalSize: plaintext.length,
      chunkCount,
      chunkSize: CHUNK_SIZE,
      encryptedDek,
      dekWrapAlgo: "AES-GCM-256",
      metadataEncrypted: false,
    };

    const signature = ManifestSigner.sign(unsignedManifest);
    const dbChunks = chunksData.map((c) => ({
      id: c.chunkId,
      index: c.index,
      size: c.size,
      iv: c.iv,
      gcmTag: c.gcmTag,
      sha256: c.sha256,
      primaryNodeId: c.primaryNode,
      replicaNodeIds: "[]",
    }));
    await prisma.manifest.create({
      data: {
        id: manifestId,
        version: 1,
        ownerId: owner.id,
        createdAt: fixedCreatedAt, 
        filename: spec.filename,
        mimeType: "text/plain",
        totalSize: BigInt(plaintext.length),
        chunkCount,
        chunkSize: CHUNK_SIZE,
        encryptedDek,
        dekWrapAlgo: "AES-GCM-256",
        metadataEncrypted: false,
        signature,
        status: "READY",
        chunks: { create: dbChunks },
      },
    });
    createdManifestIds.push(manifestId);
    console.log(`   [file] "${spec.filename}" — ${plaintext.length} байт`);
  }

  const filePerms = [
    {
      manifestId: createdManifestIds[0],
      userId: alice.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[0],
      userId: viewer.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[0],
      userId: bob.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[1],
      userId: alice.id,
      level: "READ_WRITE",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[2],
      userId: alice.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[2],
      userId: viewer.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
    {
      manifestId: createdManifestIds[3],
      userId: editor.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      manifestId: createdManifestIds[3],
      userId: bob.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      manifestId: createdManifestIds[7],
      userId: editor.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      manifestId: createdManifestIds[7],
      userId: viewer.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      manifestId: createdManifestIds[7],
      userId: bob.id,
      level: "READ_ONLY",
      grantedBy: alice.id,
    },
    {
      manifestId: createdManifestIds[8],
      userId: alice.id,
      level: "READ_ONLY",
      grantedBy: editor.id,
    },
  ];

  for (const p of filePerms) {
    await prisma.filePermission.upsert({
      where: {
        manifestId_userId: { manifestId: p.manifestId, userId: p.userId },
      },
      update: { level: p.level },
      create: p,
    });
  }
  console.log(`   [perms] ${filePerms.length} прав на файли`);

  console.log("\n=== ГОТОВО ===");
  console.log("Акаунти (пароль: password123):");
  for (const s of usersSpec) {
    console.log(`   ${s.email.padEnd(22)} (${s.role})`);
  }
  console.log("\nФайли: реально зашифровані, скачуються власником.");
  console.log("Нотатки: 15 шт з різноманітним контентом.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
