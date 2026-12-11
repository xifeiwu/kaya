/**
 * Bridge between the in-memory analysis cache and the library `analyses` store.
 */

import { ANALYSIS_ENGINE_VERSION, type AnalysisResult } from '@kaya/ai-engine';
import type {
  AnalysisModelId,
  AnalysisRecord,
  AnalysisWrite,
  LibraryItemId,
  LibraryStorage,
} from '@kaya/game-library';
import { UNKNOWN_ANALYSIS_MODEL_ID } from '@kaya/game-library';
import type { GameTree } from '@kaya/gametree';
import { analysisCacheKeyAt, reconstructAnalysisState, type BoardDimensions } from './gameCache';
import { sha256Base64Url } from '../services/modelStorage';
import type { ModelQuantization } from '../services/modelStorage';
import type { SGFProperty } from '../types/game';
import { analysisFromKayaData, toKayaAnalysisData } from './sgfAnalysis';

/**
 * Stable analyses-store / KA `mid` id for a network + precision.
 * Matches the on-disk ONNX filename shape.
 */
export function analysisModelId(
  name: string,
  quantization?: ModelQuantization | string | null
): AnalysisModelId {
  if (quantization) {
    return `${name}.${quantization}.onnx`;
  }
  return name.toLowerCase().endsWith('.onnx') ? name : `${name}.onnx`;
}

/** SHA-256 of the position cache key, base64url (same encoding as model file hashes). */
export async function hashPositionKey(positionKey: string): Promise<string> {
  const u8 = new TextEncoder().encode(positionKey);
  return sha256Base64Url(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
}

/** Turn the live analysis cache into one file+model row for `putAnalysis` / save. */
export async function analysisCacheToRecord(
  fileId: LibraryItemId,
  modelId: AnalysisModelId,
  cache: Map<string, AnalysisResult>
): Promise<AnalysisRecord> {
  const results: AnalysisRecord['results'] = {};
  let engineVersion = ANALYSIS_ENGINE_VERSION;
  for (const [positionKey, result] of cache) {
    const data = toKayaAnalysisData(result);
    if (modelId !== UNKNOWN_ANALYSIS_MODEL_ID) {
      data.mid = modelId;
    }
    if (result.engineVersion != null) {
      engineVersion = result.engineVersion;
    }
    const entry: AnalysisRecord['results'][string] = { data };
    if (result.visits !== undefined) {
      entry.visits = result.visits;
    }
    results[await hashPositionKey(positionKey)] = entry;
  }
  return {
    fileId,
    modelId,
    engineVersion,
    updatedAt: Date.now(),
    results,
  };
}

/** Same as `analysisCacheToRecord` but without `fileId` (storage stamps it). */
export async function analysisCacheToWrite(
  modelId: AnalysisModelId,
  cache: Map<string, AnalysisResult>
): Promise<AnalysisWrite> {
  const record = await analysisCacheToRecord('', modelId, cache);
  return {
    modelId: record.modelId,
    engineVersion: record.engineVersion,
    updatedAt: record.updatedAt,
    results: record.results,
  };
}

/**
 * Load one file+model `record` into `cache` by walking the tree (hash each
 * node's position key and match). Returns how many positions were filled.
 */
export async function hydrateAnalysisCacheFromRecord(
  tree: GameTree<SGFProperty>,
  record: AnalysisRecord | null | undefined,
  cache: Map<string, AnalysisResult>,
  dimensions: BoardDimensions,
  komi: number
): Promise<number> {
  if (!record) return 0;
  const hashes = Object.keys(record.results);
  if (hashes.length === 0) return 0;
  let count = 0;
  for (const node of tree.listNodes()) {
    const key = analysisCacheKeyAt(tree, node.id, dimensions, komi);
    const row = record.results[await hashPositionKey(key)];
    if (!row) continue;
    const state = reconstructAnalysisState(tree, node.id, dimensions);
    const analysis = analysisFromKayaData(row.data, state.nextToPlay);
    if (!analysis) continue;
    cache.set(key, analysis);
    count++;
  }
  return count;
}

/** Persist the current cache for one library file + model (standalone write). */
export async function flushAnalysisCacheToLibrary(
  storage: Pick<LibraryStorage, 'putAnalysis'>,
  fileId: LibraryItemId,
  modelId: AnalysisModelId,
  cache: Map<string, AnalysisResult>
): Promise<void> {
  await storage.putAnalysis(await analysisCacheToRecord(fileId, modelId, cache));
}

/** Copy every analysis row from one file id onto another. */
export async function copyAnalysesForFile(
  storage: Pick<LibraryStorage, 'getAnalyses' | 'putAnalyses'>,
  fromFileId: LibraryItemId,
  toFileId: LibraryItemId
): Promise<void> {
  const rows = await storage.getAnalyses(fromFileId);
  if (rows.length === 0) return;
  const updatedAt = Date.now();
  await storage.putAnalyses(
    rows.map(row => ({
      ...row,
      fileId: toFileId,
      updatedAt,
    }))
  );
}

/**
 * Remove every `KA` property from SGF text so the library `contents` store
 * stays game-only (analyses live in `analyses`).
 */
export function stripKaFromSgf(sgf: string): string {
  // Property values may contain escaped `]` (`\]`); drop whole KA[…] runs.
  return sgf.replace(/\bKA(\[([^\\\]]|\\.)*\])+/g, '');
}

export function resolveAnalysisModelId(options: {
  name?: string | null;
  quantization?: ModelQuantization | string | null;
  fallback?: AnalysisModelId;
}): AnalysisModelId {
  if (options.name) {
    return analysisModelId(options.name, options.quantization);
  }
  return options.fallback ?? UNKNOWN_ANALYSIS_MODEL_ID;
}
