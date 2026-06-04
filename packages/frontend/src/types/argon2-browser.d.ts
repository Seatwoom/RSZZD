declare module 'argon2-browser' {
  interface Argon2 {
    ArgonType: {
      Argon2d: 0;
      Argon2i: 1;
      Argon2id: 2;
    };
    hash(opts: {
      pass: string | Uint8Array;
      salt: string | Uint8Array;
      time?: number;
      mem?: number;
      hashLen?: number;
      parallelism?: number;
      type?: number;
    }): Promise<{ hash: Uint8Array; hashHex: string; encoded: string }>;
  }

  const argon2: Argon2;
  export default argon2;
  export const ArgonType: Argon2['ArgonType'];
  export function hash(opts: Parameters<Argon2['hash']>[0]): ReturnType<Argon2['hash']>;
}

declare module 'argon2-browser/dist/argon2-bundled.min.js' {
  interface Argon2 {
    ArgonType: {
      Argon2d: 0;
      Argon2i: 1;
      Argon2id: 2;
    };
    hash(opts: {
      pass: string | Uint8Array;
      salt: string | Uint8Array;
      time?: number;
      mem?: number;
      hashLen?: number;
      parallelism?: number;
      type?: number;
    }): Promise<{ hash: Uint8Array; hashHex: string; encoded: string }>;
  }
  const argon2: Argon2;
  export default argon2;
}
