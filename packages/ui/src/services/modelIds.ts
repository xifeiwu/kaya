/**
 * Storage ids, disk ids, and the aliases that still name the same bytes.
 *
 * Predefined rows use `name.quant.onnx`. User uploads use the file's SHA-256
 * (base64url, no padding) — the same string as `StoredModelMetadata.hash`.
 * Both are also the analysis store key and the SGF `KA` `mid`.
 *
 * A disk id is the storage id with characters outside `[a-zA-Z0-9-_]` folded
 * to `_`, so it is a legal file stem under the desktop models directory.
 *
 * Lookups try the canonical id first, then legacy keys, so bytes, disk files
 * and analysis written under a previous id keep working until a later write
 * replaces them:
 * - predefined: `katago-latest*`, `katago-strongest*`
 * - user upload: `{displayName}-{hash12}`, and the filename `mid`
 *   (`name.quant.onnx`) from before the storage id was the analysis key
 */

import type { ModelQuantization, StoredModelMetadata } from './modelStorage';

/** KataGo network shipped as a predefined model. */
export const PREDEFINED_NETWORK_NAME = 'kata1-b28c512nbt-s12043015936-d5616446734';

/** Canonical storage id for one precision of a predefined model: `{network}.{quantization}.onnx`. */
export function predefinedModelId(quantization: ModelQuantization): string {
  return `${PREDEFINED_NETWORK_NAME}.${quantization}.onnx`;
}

/** Legacy predefined storage ids → canonical predefined ids. */
const LEGACY_PREDEFINED_IDS: Record<string, string> = {
  'katago-latest': predefinedModelId('fp32'),
  'katago-latest-fp16': predefinedModelId('fp16'),
  'katago-latest-quant': predefinedModelId('uint8'),
  'katago-strongest': predefinedModelId('fp32'),
  'katago-strongest-fp16': predefinedModelId('fp16'),
  'katago-strongest-quant': predefinedModelId('uint8'),
};

/** SHA-256 as base64url without padding is always 43 characters. */
const USER_UPLOAD_HASH_ID = /^[A-Za-z0-9_-]{43}$/;

/** True when `id` is a user-upload storage id (the file hash). */
export function isUserUploadHashId(id: string): boolean {
  return USER_UPLOAD_HASH_ID.test(id);
}

/**
 * Legacy user-upload storage id. `displayName` is the filename without
 * `.onnx`; `hash` is the full SHA-256 base64url string.
 */
export function legacyUserUploadId(displayName: string, hash: string): string {
  return `${displayName}-${hash.slice(0, 12)}`;
}

function displayNameOf(row: StoredModelMetadata): string {
  if (row.displayName) return row.displayName;
  const base = row.name.split(/[/\\]/).pop() ?? row.name;
  return base.replace(/\.onnx$/i, '') || base;
}

/** Canonical storage id for a stored row. User rows without a hash keep `id`. */
export function canonicalStoredModelId(row: StoredModelMetadata): string {
  if (row.isUserModel) return row.hash ?? row.id;
  return canonicalModelId(row.id);
}

/** Canonical predefined id for a stored id; user-upload ids pass through. */
export function canonicalModelId(id: string): string {
  return LEGACY_PREDEFINED_IDS[id] ?? id;
}

function addId(ids: string[], id: string | null | undefined): void {
  if (id && !ids.includes(id)) ids.push(id);
}

/**
 * The library row `id` names: canonical storage id, file hash, or a legacy
 * user-upload / predefined key.
 */
export function findStoredModel(
  rows: readonly StoredModelMetadata[],
  id: string
): StoredModelMetadata | undefined {
  const canonical = canonicalModelId(id);
  return rows.find(row => {
    if (row.id === id || row.id === canonical || row.hash === id) return true;
    if (!row.isUserModel || !row.hash) return false;
    return legacyUserUploadId(displayNameOf(row), row.hash) === id;
  });
}

/**
 * Map a stored selection onto the canonical storage id. Predefined aliases
 * need only `id`; a user upload's legacy `{displayName}-{hash12}` needs the row.
 */
export function canonicalStorageId(id: string, rows: readonly StoredModelMetadata[]): string {
  const row = findStoredModel(rows, id);
  if (row) return canonicalStoredModelId(row);
  return canonicalModelId(id);
}

/**
 * Ids that name the same stored model: the canonical id, then any legacy
 * predefined ids. A user-upload hash has no alias in this list — callers that
 * have the row use `modelLookupIdsForRow`.
 */
export function modelStorageLookupIds(id: string): string[] {
  const canonical = canonicalModelId(id);
  const aliases = Object.keys(LEGACY_PREDEFINED_IDS).filter(
    legacy => LEGACY_PREDEFINED_IDS[legacy] === canonical && legacy !== canonical
  );
  return [canonical, ...aliases];
}

/**
 * Storage keys for one library row: canonical id, then every legacy key that
 * may still hold its bytes or analysis.
 */
export function modelLookupIdsForRow(row: StoredModelMetadata): string[] {
  if (!row.isUserModel) return modelStorageLookupIds(row.id);

  const ids: string[] = [];
  addId(ids, canonicalStoredModelId(row));
  addId(ids, row.id);
  addId(ids, row.hash);
  if (row.hash) addId(ids, legacyUserUploadId(displayNameOf(row), row.hash));
  return ids;
}

/** Filesystem-safe disk id. Dots become `_`. */
export function diskIdFromStorageId(storageId: string): string {
  return storageId.replace(/[^a-zA-Z0-9-_]/g, '_');
}

/** Disk ids for a storage id, canonical first. */
export function modelDiskLookupIds(storageId: string): string[] {
  return [...new Set(modelStorageLookupIds(storageId).map(diskIdFromStorageId))];
}

/** Disk ids for a library row, canonical first. */
export function modelDiskLookupIdsForRow(row: StoredModelMetadata): string[] {
  return [...new Set(modelLookupIdsForRow(row).map(diskIdFromStorageId))];
}

/**
 * Rewrite stored metadata ids to the canonical form. Predefined aliases become
 * `name.quant.onnx`; a user row with a hash becomes that hash. Two rows
 * that alias to the same id collapse to the one that still has a hash.
 */
export function canonicalizeStoredLibrary(rows: StoredModelMetadata[]): {
  rows: StoredModelMetadata[];
  changed: boolean;
} {
  const byId = new Map<string, StoredModelMetadata>();
  let changed = false;
  for (const row of rows) {
    const id = canonicalStoredModelId(row);
    if (id !== row.id) changed = true;
    const next = id === row.id ? row : { ...row, id };
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, next);
      continue;
    }
    changed = true;
    if (!prev.hash && next.hash) byId.set(id, next);
  }
  return { rows: [...byId.values()], changed };
}
