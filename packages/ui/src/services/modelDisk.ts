/**
 * Read the desktop app's on-disk models.
 *
 * On Tauri, downloaded models live in `<app_data>/models/<diskId>.onnx` and
 * IndexedDB holds only their metadata — re-reading `$APPDATA` through
 * `plugin-fs` is rejected on Linux (#103), so the bytes never get mirrored.
 * That makes this listing, not `getStoredModelIds()`, the answer to "is this
 * model downloaded?" on desktop (#123).
 */

import { isTauriApp } from '@kaya/platform';
import { diskIdFromStorageId, modelDiskLookupIds, modelDiskLookupIdsForRow } from './modelIds';
import { resolveModelLookupIds } from './modelStorage';
import type { StoredModelMetadata } from './modelStorage';

/** A model file sitting in the desktop app's models directory. */
export interface DiskModel {
  size: number;
  /** Last-modified time in ms since epoch. */
  modified: number;
}

/** Disk models keyed by disk id (see `diskIdFromStorageId`). */
export async function listDiskModels(): Promise<Map<string, DiskModel>> {
  const byId = new Map<string, DiskModel>();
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
    console.warn('[AI:Download] Could not list disk models:', err);
  }

  return byId;
}

function diskModelForLookupIds(
  diskModels: Map<string, DiskModel>,
  lookupIds: readonly string[]
): DiskModel | undefined {
  for (const diskId of lookupIds) {
    const entry = diskModels.get(diskId);
    if (entry) return entry;
  }
  return undefined;
}

function claimLookupIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskModel>,
  lookupIds: readonly string[]
): void {
  for (const diskId of lookupIds) {
    if (diskModels.has(diskId)) claimed.add(diskId);
  }
}

async function diskLookupIdsForStorageId(storageId: string): Promise<string[]> {
  return [...new Set((await resolveModelLookupIds(storageId)).map(diskIdFromStorageId))];
}

/** Disk row for a storage id: canonical disk id, then legacy disk ids. */
export function diskModelForStorageId(
  diskModels: Map<string, DiskModel>,
  storageId: string
): DiskModel | undefined {
  return diskModelForLookupIds(diskModels, modelDiskLookupIds(storageId));
}

/** Disk row for a library entry, including user-upload legacy disk ids. */
export function diskModelForRow(
  diskModels: Map<string, DiskModel>,
  row: StoredModelMetadata
): DiskModel | undefined {
  return diskModelForLookupIds(diskModels, modelDiskLookupIdsForRow(row));
}

/** Mark every disk id that belongs to `storageId` as claimed. */
export function claimDiskIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskModel>,
  storageId: string
): void {
  claimLookupIds(claimed, diskModels, modelDiskLookupIds(storageId));
}

/** Mark every disk id that belongs to `row` as claimed. */
export function claimDiskIdsForRow(
  claimed: Set<string>,
  diskModels: Map<string, DiskModel>,
  row: StoredModelMetadata
): void {
  claimLookupIds(claimed, diskModels, modelDiskLookupIdsForRow(row));
}

/** Delete every disk model file that belongs to `storageId`. */
export async function deleteDiskModel(storageId: string): Promise<void> {
  if (!isTauriApp()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const diskId of await diskLookupIdsForStorageId(storageId)) {
      await invoke('onnx_delete_cached_model', { modelId: diskId });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete disk model:', err);
  }
}

/** After a write under the canonical id, drop leftover legacy disk files. */
export async function deleteLegacyDiskModel(storageId: string): Promise<void> {
  if (!isTauriApp()) return;
  const [, ...aliases] = await diskLookupIdsForStorageId(storageId);
  if (aliases.length === 0) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const diskId of aliases) {
      await invoke('onnx_delete_cached_model', { modelId: diskId });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete legacy disk model:', err);
  }
}
