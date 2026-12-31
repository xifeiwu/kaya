/**
 * Catalog model ids are `name.quant.onnx`; user uploads are the file hash.
 * Lookups still have to find bytes and metadata stored under the old keys.
 */

import { describe, expect, test } from 'bun:test';
import {
  canonicalLibraryModelId,
  canonicalModelId,
  canonicalizeStoredLibrary,
  catalogModelId,
  CATALOG_NETWORK_NAME,
  isUserUploadHashId,
  legacyUserUploadId,
  modelDiskCacheLookupIds,
  modelDiskCacheLookupIdsForRow,
  modelLookupIdsForRow,
  modelStorageLookupIds,
} from '../src/services/modelIds';
import { analysisModelLookupIds, legacyAnalysisModelIds } from '../src/utils/libraryAnalyses';

const USER_HASH = 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0';

describe('catalog model ids', () => {
  test('uses the ONNX filename shape', () => {
    expect(catalogModelId('fp16')).toBe(`${CATALOG_NETWORK_NAME}.fp16.onnx`);
  });

  test('maps legacy catalog ids, including the dropped strongest lineup', () => {
    expect(canonicalModelId('katago-latest-fp16')).toBe(catalogModelId('fp16'));
    expect(canonicalModelId('katago-strongest')).toBe(catalogModelId('fp32'));
    expect(canonicalModelId('net-a-abc')).toBe('net-a-abc');
  });

  test('looks up the current id and every legacy alias', () => {
    expect(modelStorageLookupIds(catalogModelId('fp16'))).toEqual([
      catalogModelId('fp16'),
      'katago-latest-fp16',
      'katago-strongest-fp16',
    ]);
    expect(modelStorageLookupIds('net-a-abc')).toEqual(['net-a-abc']);
  });

  test('disk cache stems sanitize dots in the current id', () => {
    expect(modelDiskCacheLookupIds(catalogModelId('fp16'))[0]).toBe(
      `${CATALOG_NETWORK_NAME}_fp16_onnx`
    );
    expect(modelDiskCacheLookupIds(catalogModelId('fp16'))).toContain('katago-latest-fp16');
  });

  test('rewrites stored catalog metadata onto the current id', () => {
    const { rows, changed } = canonicalizeStoredLibrary([
      {
        id: 'katago-latest-fp16',
        name: CATALOG_NETWORK_NAME,
        displayName: 'KataGo',
        description: '',
        hash: 'abc',
      },
    ]);
    expect(changed).toBe(true);
    expect(rows).toEqual([
      {
        id: catalogModelId('fp16'),
        name: CATALOG_NETWORK_NAME,
        displayName: 'KataGo',
        description: '',
        hash: 'abc',
      },
    ]);
  });
});

describe('user upload model ids', () => {
  test('the current id is the file hash', () => {
    expect(isUserUploadHashId(USER_HASH)).toBe(true);
    expect(isUserUploadHashId('net-a-abc123def456')).toBe(false);
    expect(legacyUserUploadId('net-a', USER_HASH)).toBe(`net-a-${USER_HASH.slice(0, 12)}`);
  });

  test('rewrites a hashed user row onto the hash and keeps a row with no hash', () => {
    const hashed = canonicalizeStoredLibrary([
      {
        id: `net-a-${USER_HASH.slice(0, 12)}`,
        name: 'net-a',
        displayName: 'net-a',
        description: '',
        isUserModel: true,
        hash: USER_HASH,
      },
    ]);
    expect(hashed.changed).toBe(true);
    expect(hashed.rows[0]?.id).toBe(USER_HASH);

    const unhashed = canonicalizeStoredLibrary([
      {
        id: 'orphan-cache',
        name: 'orphan-cache',
        displayName: 'orphan-cache',
        description: '',
        isUserModel: true,
      },
    ]);
    expect(unhashed.changed).toBe(false);
    expect(unhashed.rows[0]?.id).toBe('orphan-cache');
  });

  test('maps a previous user-upload selection onto the hash', () => {
    const rows = [
      {
        id: USER_HASH,
        name: 'net-a',
        displayName: 'net-a',
        description: '',
        isUserModel: true,
        hash: USER_HASH,
      },
    ];
    expect(canonicalLibraryModelId(`net-a-${USER_HASH.slice(0, 12)}`, rows)).toBe(USER_HASH);
  });

  test('looks up bytes under the hash and the previous storage id', () => {
    const row = {
      id: USER_HASH,
      name: 'net-a',
      displayName: 'net-a',
      description: '',
      isUserModel: true,
      hash: USER_HASH,
    };
    expect(modelLookupIdsForRow(row)).toEqual([USER_HASH, `net-a-${USER_HASH.slice(0, 12)}`]);
    expect(modelDiskCacheLookupIdsForRow(row)[0]).toBe(USER_HASH);
  });
});

describe('analysis model lookup', () => {
  test('a user upload is keyed by its hash, with older storage and filename mids as aliases', () => {
    const model = {
      id: USER_HASH,
      name: 'net-a',
      displayName: 'net-a',
      hash: USER_HASH,
      isUserModel: true,
    };
    expect(analysisModelLookupIds(model)).toEqual([
      USER_HASH,
      `net-a-${USER_HASH.slice(0, 12)}`,
      'net-a.onnx',
    ]);
    expect(legacyAnalysisModelIds(model)).toEqual([
      `net-a-${USER_HASH.slice(0, 12)}`,
      'net-a.onnx',
    ]);
  });

  test('a catalog file hash is not an analysis key', () => {
    expect(
      analysisModelLookupIds({
        id: catalogModelId('fp16'),
        name: CATALOG_NETWORK_NAME,
        quantization: 'fp16',
        hash: USER_HASH,
      })
    ).toEqual([catalogModelId('fp16'), 'katago-latest-fp16', 'katago-strongest-fp16']);
  });

  test('does not drop a catalog mid when a custom upload shares that filename', () => {
    const model = {
      id: USER_HASH,
      name: CATALOG_NETWORK_NAME,
      displayName: `${CATALOG_NETWORK_NAME}.fp16`,
      quantization: 'fp16' as const,
      hash: USER_HASH,
      isUserModel: true,
    };
    expect(legacyAnalysisModelIds(model)).toEqual([
      `${CATALOG_NETWORK_NAME}.fp16-${USER_HASH.slice(0, 12)}`,
    ]);
  });
});
