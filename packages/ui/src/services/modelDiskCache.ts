/**
 * Read the desktop app's on-disk model cache.
 *
 * On Tauri, downloaded models live in `<app_data>/models/<cacheId>.onnx` and
 * IndexedDB holds only their metadata — re-reading `$APPDATA` through
 * `plugin-fs` is rejected on Linux (#103), so the bytes never get mirrored.
 * That makes this listing, not `getStoredModelIds()`, the answer to "is this
 * model downloaded?" on desktop (#123).
 */

import { isTauriApp } from '@kaya/platform';
import {
  modelCacheIdFromStorageId,
  modelDiskCacheLookupIds,
  modelDiskCacheLookupIdsForRow,
} from './modelIds';
import { resolveModelLookupIds } from './modelStorage';
import type { StoredModelMetadata } from './modelStorage';

/** A model file sitting in the desktop app's models directory. */
export interface DiskCachedModel {
  size: number;
  /** Last-modified time in ms since epoch. */
  modified: number;
}

/** Cached models keyed by cache ID (see `modelCacheIdFromStorageId`). */
export async function listDiskCachedModels(): Promise<Map<string, DiskCachedModel>> {
  const byId = new Map<string, DiskCachedModel>();
  if (!isTauriApp()) return byId;

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const cached =
      await invoke<Array<{ modelId: string; size: number; modified: number }>>(
        'onnx_list_cached_models'
      );
    for (const entry of cached) {
      byId.set(entry.modelId, { size: entry.size, modified: entry.modified });
    }
  } catch (err) {
    // An older desktop binary won't have the command; fall back to IndexedDB.
    console.warn('[AI:Download] Could not list cached models on disk:', err);
  }

  return byId;
}

function diskCachedModelForLookupIds(
  diskModels: Map<string, DiskCachedModel>,
  lookupIds: readonly string[]
): DiskCachedModel | undefined {
  for (const cacheId of lookupIds) {
    const entry = diskModels.get(cacheId);
    if (entry) return entry;
  }
  return undefined;
}

function claimLookupIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskCachedModel>,
  lookupIds: readonly string[]
): void {
  for (const cacheId of lookupIds) {
    if (diskModels.has(cacheId)) claimed.add(cacheId);
  }
}

async function diskLookupIdsForStorageId(storageId: string): Promise<string[]> {
  return [...new Set((await resolveModelLookupIds(storageId)).map(modelCacheIdFromStorageId))];
}

/** Disk row for a storage id: current cache stem, then alias stems. */
export function diskCachedModelForStorageId(
  diskModels: Map<string, DiskCachedModel>,
  storageId: string
): DiskCachedModel | undefined {
  return diskCachedModelForLookupIds(diskModels, modelDiskCacheLookupIds(storageId));
}

/** Disk row for a library entry, including user-upload alias stems. */
export function diskCachedModelForRow(
  diskModels: Map<string, DiskCachedModel>,
  row: StoredModelMetadata
): DiskCachedModel | undefined {
  return diskCachedModelForLookupIds(diskModels, modelDiskCacheLookupIdsForRow(row));
}

/** Mark every cache stem that belongs to `storageId` as claimed. */
export function claimDiskCacheIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskCachedModel>,
  storageId: string
): void {
  claimLookupIds(claimed, diskModels, modelDiskCacheLookupIds(storageId));
}

/** Mark every cache stem that belongs to `row` as claimed. */
export function claimDiskCacheIdsForRow(
  claimed: Set<string>,
  diskModels: Map<string, DiskCachedModel>,
  row: StoredModelMetadata
): void {
  claimLookupIds(claimed, diskModels, modelDiskCacheLookupIdsForRow(row));
}

/** Delete every on-disk cache file that belongs to `storageId`. */
export async function deleteDiskCachedModel(storageId: string): Promise<void> {
  if (!isTauriApp()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const cacheId of await diskLookupIdsForStorageId(storageId)) {
      await invoke('onnx_delete_cached_model', { modelId: cacheId });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete model from Tauri cache:', err);
  }
}

/** After a write under the current id, drop leftover alias files. */
export async function deleteLegacyDiskCachedModel(storageId: string): Promise<void> {
  if (!isTauriApp()) return;
  const [, ...aliases] = await diskLookupIdsForStorageId(storageId);
  if (aliases.length === 0) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const cacheId of aliases) {
      await invoke('onnx_delete_cached_model', { modelId: cacheId });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete legacy Tauri cache:', err);
  }
}
