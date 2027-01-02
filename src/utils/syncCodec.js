import { parseBackupPayload } from './vocabStorage.js';

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

async function gzipBytes(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const res = new Response(cs.readable);
  return new Uint8Array(await res.arrayBuffer());
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('此瀏覽器不支援解壓縮同步碼，請改用 JSON 備份檔匯入。');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const res = new Response(ds.readable);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * 將學習備份物件編碼為 URL 安全的壓縮同步碼（優先 gzip 壓縮 v1z:，不支援時退回純 UTF-8 v1:）。
 */
export async function encodeSyncPayload(payload) {
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);
  try {
    const compressed = await gzipBytes(rawBytes);
    if (compressed && compressed.length < rawBytes.length) {
      return `v1z:${bytesToBase64Url(compressed)}`;
    }
  } catch {
    // 退回未壓縮 Base64URL
  }
  return `v1:${bytesToBase64Url(rawBytes)}`;
}

/**
 * 解析同步碼（或含 #sync= 的完整連結）並透過 parseBackupPayload 驗證欄位。
 */
export async function decodeSyncPayload(input) {
  const raw = String(input || '').trim();
  const token = raw.includes('#sync=') ? extractSyncTokenFromHash(raw.slice(raw.indexOf('#'))) : raw;
  if (!token) {
    throw new Error('同步碼為空或格式不正確');
  }

  let jsonText = '';
  if (token.startsWith('v1z:')) {
    const bytes = base64UrlToBytes(token.slice(4));
    const unzipped = await gunzipBytes(bytes);
    jsonText = new TextDecoder().decode(unzipped);
  } else if (token.startsWith('v1:')) {
    const bytes = base64UrlToBytes(token.slice(3));
    jsonText = new TextDecoder().decode(bytes);
  } else {
    throw new Error('不支援的同步碼版本');
  }

  return parseBackupPayload(jsonText);
}

export function buildSyncUrl(baseHref, token) {
  const url = new URL(baseHref);
  url.hash = `sync=${encodeURIComponent(token)}`;
  return url.toString();
}

export function extractSyncTokenFromHash(hash = '') {
  const clean = String(hash || '').replace(/^#/, '');
  if (!clean.startsWith('sync=')) return '';
  try {
    return decodeURIComponent(clean.slice(5)).trim();
  } catch {
    return clean.slice(5).trim();
  }
}
