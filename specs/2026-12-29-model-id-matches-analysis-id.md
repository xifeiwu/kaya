---
date: 2026-12-29
status: superseded
scope: ai/models, game-library
---

# Library model ids are the analysis keys

Superseded by [Unify model ids](2026-12-31-unify-model-id.md).

Catalog models used storage ids `katago-latest` / `-fp16` / `-quant`, while
the analyses store and SGF `KA` `mid` used `name.quant.onnx`. User uploads
used a third id, `{displayName}-{hash12}`, and analysis looked them up by
filename. The two namespaces met only through `resolveAnalysisModelId`.

## Decision

The library model id is the analysis key.

- Catalog rows: `{network}.{fp32|fp16|uint8}.onnx`
- User uploads: the existing storage id

User-upload ids later became the file SHA-256; see
[2026-12-30](2026-12-30-user-upload-id-is-file-hash.md).

Lookups are progressive. A reader tries the current id, then aliases:

| Store                                | Current key          | Alias                                                                                        |
| ------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------- |
| Catalog bytes / metadata / selection | `name.quant.onnx`    | `katago-latest*`, `katago-strongest*`                                                        |
| Desktop disk cache                   | sanitized current id | sanitized legacy catalog ids (`katago-latest-fp16.onnx`, …)                                  |
| Analyses / `KA` `mid`                | library model id     | previous `name.quant.onnx` for uploads; catalog analysis keys were already `name.quant.onnx` |

A save writes the current key and drops alias analysis rows, except a
catalog `mid`: uploading the catalog ONNX as a custom model used to share
that analysis, and deleting it would erase the catalog model's row.

Disk files are not renamed in place. A later download writes the new stem
and deletes the leftover alias files.

## Links

- [Library IndexedDB refactor](2026-12-10-library-db-refactor.md)
- [Unify model ids](2026-12-31-unify-model-id.md)
