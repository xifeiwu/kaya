---
date: 2026-12-30
status: superseded
scope: ai/models, game-library
---

# User-upload model ids are the file hash

Superseded by [Unify model ids](2026-12-31-unify-model-id.md).

Catalog models already used `name.quant.onnx` as the library id and the
analysis key. User uploads still used `{displayName}-{hash12}`, so the id
carried a filename and only a prefix of the digest. The same bytes under
another name were already treated as one model via the full `hash` field;
the storage id did not follow that identity.

## Decision

A user upload's library id is the file SHA-256, base64url without padding —
the same string as `StoredModelMetadata.hash`. Display names stay on
`displayName`. A catalog ONNX uploaded as a custom model gets the hash, so
it no longer shares `name.quant.onnx` with the catalog row.

Lookups stay progressive. Readers try the hash, then `{displayName}-{hash12}`,
then the older filename `mid`. A save writes the hash and drops those alias
analysis rows, still never a catalog `mid`.

Startup rewrites metadata and the selected id when the row has a hash.
Bytes, desktop files, and `analyses` rows are not rewritten in bulk: the
old keys keep working until a later write lands on the hash. A one-shot
rename would still need the aliases, because exported SGF and leftover
`KA` keep the old `mid`.

A user row with no hash (disk recovery after metadata was lost) keeps the
cache stem as its id.

## Links

- [Library model ids are the analysis keys](2026-12-29-model-id-matches-analysis-id.md)
- [Unify model ids](2026-12-31-unify-model-id.md)
