/**
 * Build the in-memory model library from stored metadata, IndexedDB bytes
 * and the desktop disk cache. Catalog aliases and previous user-upload ids
 * are rewritten to the current keys on this pass.
 */

import type { AIModelEntry } from '../../types/game';
import {
  canonicalLibraryModelId,
  canonicalizeStoredLibrary,
  modelLookupIdsForRow,
  modelStorageLookupIds,
} from '../../services/modelIds';
import {
  getStoredModelIds,
  loadModelLibrary,
  loadSelectedModelId,
  parseModelFilename,
  saveModelLibrary,
  saveSelectedModelId,
  type StoredModelMetadata,
} from '../../services/modelStorage';
import {
  claimDiskCacheIds,
  claimDiskCacheIdsForRow,
  diskCachedModelForRow,
  diskCachedModelForStorageId,
  listDiskCachedModels,
  type DiskCachedModel,
} from '../../services/modelDiskCache';
import { PREDEFINED_MODELS } from './ai-analysis-types';

function storedHasLookupIds(storedIds: string[], lookupIds: readonly string[]): boolean {
  return lookupIds.some(key => storedIds.includes(key));
}

export async function loadModelLibraryState(): Promise<{
  library: AIModelEntry[];
  selectedId: string | null;
}> {
  // Catalog rows still keyed by `katago-latest*` and user uploads still
  // keyed by `{displayName}-{hash12}` are rewritten to the current id here.
  const loadedMetadata = canonicalizeStoredLibrary(await loadModelLibrary());
  if (loadedMetadata.changed) await saveModelLibrary(loadedMetadata.rows);
  const storedMetadata = loadedMetadata.rows;
  const storedIds = await getStoredModelIds();
  const savedSelectedId = await loadSelectedModelId();
  const diskModels = await listDiskCachedModels();

  // Disk entries claimed by a known model; whatever is left over is a
  // model whose IndexedDB metadata is gone but whose bytes are still here.
  const claimedDiskIds = new Set<string>();
  const onDisk = (id: string): DiskCachedModel | undefined => {
    const entry = diskCachedModelForStorageId(diskModels, id);
    if (entry) claimDiskCacheIds(claimedDiskIds, diskModels, id);
    return entry;
  };
  const onDiskRow = (row: StoredModelMetadata): DiskCachedModel | undefined => {
    const entry = diskCachedModelForRow(diskModels, row);
    if (entry) claimDiskCacheIdsForRow(claimedDiskIds, diskModels, row);
    return entry;
  };

  const library: AIModelEntry[] = [];

  for (const preset of PREDEFINED_MODELS) {
    const storedMeta = storedMetadata.find(m => m.id === preset.id);
    const disk = onDisk(preset.id);
    const isDownloaded =
      storedHasLookupIds(storedIds, modelStorageLookupIds(preset.id)) || disk !== undefined;

    library.push({
      ...preset,
      isDownloaded,
      size: storedMeta?.size ?? disk?.size,
      date: storedMeta?.date ?? disk?.modified,
      hash: storedMeta?.hash,
    });
  }

  const userModels = storedMetadata.filter(m => m.isUserModel);
  for (const userModel of userModels) {
    const disk = onDiskRow(userModel);
    const isDownloaded =
      storedHasLookupIds(storedIds, modelLookupIdsForRow(userModel)) || disk !== undefined;
    if (isDownloaded) {
      library.push({
        ...userModel,
        // A row saved before displayName existed kept the whole filename in `name`.
        ...(userModel.displayName ? {} : parseModelFilename(userModel.name)),
        size: userModel.size ?? disk?.size,
        date: userModel.date ?? disk?.modified,
        isDownloaded: true,
        isUserModel: true,
      });
    }
  }

  // Recover models that only exist on disk. Their cache ID is all we
  // have left of the original name, so it doubles as the display name.
  for (const [cacheId, disk] of diskModels) {
    if (claimedDiskIds.has(cacheId)) continue;
    library.push({
      id: cacheId,
      name: cacheId,
      displayName: cacheId,
      description: '',
      size: disk.size,
      date: disk.modified,
      isDownloaded: true,
      isUserModel: true,
    });
  }

  // Catalog aliases and a previous user-upload id map onto the current library id.
  const migratedId = savedSelectedId
    ? canonicalLibraryModelId(savedSelectedId, storedMetadata)
    : null;
  let selectedId: string | null = null;
  if (migratedId && library.some(m => m.id === migratedId && m.isDownloaded)) {
    selectedId = migratedId;
    await saveSelectedModelId(migratedId);
  } else {
    const defaultModel = library.find(m => m.isDownloaded);
    if (defaultModel) {
      selectedId = defaultModel.id;
      await saveSelectedModelId(defaultModel.id);
    }
  }

  return { library, selectedId };
}
