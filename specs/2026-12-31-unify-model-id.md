---
date: 2026-12-31
status: shipped
scope: ai/models, game-library
---

# Unify model ids

A model is named in three places: the model library (metadata, selected id,
IndexedDB bytes), analyses (`analyses.modelId` and SGF `KA` `mid`), and, on
desktop, the on-disk file stem. Those three strings did not have to agree,
so a reader could not go from one store to another with a single attribute.

## Current formats

| Place          | Predefined model                            | User model                                  |
| -------------- | ------------------------------------------- | ------------------------------------------- |
| Model library  | `katago-latest`, `-fp16`, `-quant`          | `{displayName}-{hash12}`                    |
| Analyses `mid` | `{network}.{fp32\|fp16\|uint8}.onnx`        | `{name}.{quant}.onnx` (the upload filename) |
| Disk model     | sanitized library id (`katago-latest-fp16`) | sanitized library id                        |

The two namespaces met only through `resolveAnalysisModelId`, which rebuilt
a filename from `name` and `quantization`. A predefined library id such as
`katago-latest` does not name a network or a precision. A user-model id
carries a filename and only the first 12 characters of the digest, so the
same bytes under another name, or a rename, change the id.

## Unified formats

After this change one **storage id** is the model library key, the analyses
`modelId`, and the `KA` `mid`:

| Kind             | Storage id                                            |
| ---------------- | ----------------------------------------------------- |
| Predefined model | `{network}.{fp32\|fp16\|uint8}.onnx`                  |
| User model       | SHA-256 of the file, base64url, no padding (43 chars) |

A **disk id** is the storage id with every character outside
`[a-zA-Z0-9-_]` folded to `_`, because a `.` is legal in a storage id and
awkward as a file stem. The disk id is derived; it is not a second identity.

## Why unify

1. **One attribute links a model to its analyses.** Library metadata,
   selected id, stored bytes, `analyses` rows and `KA` `mid` all carry the
   same storage id. Hydrate, save and model switch look up that string
   (and, during migration, its legacy aliases).

2. **The storage id identifies the model itself.**
   - A predefined model is a fixed network at a fixed precision. The
     storage id is `{network}.{fp32|fp16|uint8}.onnx`. `katago-latest`
     named a slot in the download list, not the weights.
   - A user model's filename is not identity. If `mid` follows the name,
     renaming the file (or uploading the same bytes under another name)
     orphans the analyses. SHA-256 of the bytes stays the same across
     rename, and two uploads of the same file are one model.
   - A predefined ONNX uploaded as a user model gets the hash, so it no
     longer shares `name.quant.onnx` with the predefined row.

## Change

New downloads, new uploads, and newly written `mid` values use the
canonical storage id. Existing data is migrated progressively: a reader
tries the canonical id, then legacy keys. A later write stores the
canonical key and may drop the aliases it replaced. Metadata and the
selected id are rewritten on library startup when the row can be mapped.
Bytes, disk files and `analyses` rows are not rewritten in bulk: leftover
keys keep working until that later write, and exported SGF / leftover `KA`
can still carry a legacy `mid`.

A save never drops a predefined `mid` while cleaning user-model aliases:
uploading the predefined ONNX as a user model used to share that analysis.

### Model metadata

Startup rewrites each stored row's `id` to the canonical storage id.
A predefined alias becomes `{network}.{quant}.onnx`. A user row with a
`hash` becomes that hash. A user row with no hash (disk recovery after
metadata was lost) keeps the disk id as its id. Two rows that map to the
same id collapse to the one that still has a hash. The selected id is
mapped the same way.

### Stored models (IndexedDB)

The `models` store is keyed by storage id. Reads try the canonical id,
then legacy keys (`katago-latest*` for predefined rows,
`{displayName}-{hash12}` for user uploads). A successful write under the
canonical id deletes leftover alias keys. Web downloads and uploads write
the canonical id from the start.

### Disk models

Desktop files live at `<app_data>/models/<diskId>.onnx`. Reads try the
canonical disk id, then disk ids derived from legacy storage ids. A new
download writes the canonical stem and deletes leftover alias files.
Files are not renamed in place.

### Analyses

`analyses.modelId` and `KA` `mid` are the storage id. Hydrate tries the
canonical id, then legacy analysis keys: predefined `katago-latest*`
(analysis keys for predefined models were already `name.quant.onnx`),
user-upload `{displayName}-{hash12}`, and the older filename
`name.quant.onnx`. A save writes the canonical key and drops those alias
rows, except a predefined `mid`. Values with no `mid` still stay in
`contents` until a save stores them under the current model.

## Links

- [Library IndexedDB refactor](2026-12-10-library-db-refactor.md)
- Supersedes [Library model ids are the analysis keys](2026-12-29-model-id-matches-analysis-id.md)
  and [User-upload model ids are the file hash](2026-12-30-user-upload-id-is-file-hash.md)
