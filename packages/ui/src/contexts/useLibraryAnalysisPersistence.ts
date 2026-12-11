/**
 * Persist / restore library analyses for the open file.
 *
 * Lives under GameTreeProvider so it can see the analysis cache and the
 * selected model. `saveAnalysisToSgf` gates writes and hydrates the same way
 * it gated KA embed/extract before the analyses store existed.
 */

import { useCallback, useEffect, useRef } from 'react';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { getLibraryStorage } from '@kaya/game-library';
import type { AnalysisWrite, LibraryItemId } from '@kaya/game-library';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import {
  analysisCacheToWrite,
  hydrateAnalysisCacheFromRecord,
  resolveAnalysisModelId,
  stripKaFromSgf,
} from '../utils/libraryAnalyses';

export function useCurrentAnalysisModelId(): string {
  return useGameTreeSelector(ctx => {
    const selected = ctx.selectedModelId
      ? ctx.modelLibrary.find(m => m.id === ctx.selectedModelId)
      : undefined;
    const fromSelected = selected
      ? resolveAnalysisModelId({
          name: selected.name,
          quantization: selected.quantization,
        })
      : null;
    if (fromSelected) return fromSelected;
    return resolveAnalysisModelId({
      name: ctx.customAIModel?.name,
      quantization: ctx.customAIModel?.quantization,
    });
  });
}

export type LibraryGamePersist = {
  plain: string;
  /** Present when analysis persistence is on; storage stamps `fileId`. */
  analysis?: AnalysisWrite;
};

/**
 * Strip KA and, when persistence is on, build the analyses write for the
 * current model. Does not touch IndexedDB — callers pass `analysis` into
 * `updateFile` / `createFile` so game text and analyses commit together.
 */
export function usePersistLibraryGame() {
  const modelId = useCurrentAnalysisModelId();
  const { analysisCache, aiSettings } = useGameTreeSelector(ctx => ({
    analysisCache: ctx.analysisCache,
    aiSettings: ctx.aiSettings,
  }));

  return useCallback(
    async (sgfWithPossibleKa: string): Promise<LibraryGamePersist> => {
      const plain = stripKaFromSgf(sgfWithPossibleKa);
      if (!aiSettings.saveAnalysisToSgf) {
        return { plain };
      }
      const analysis = await analysisCacheToWrite(modelId, analysisCache.current);
      return { plain, analysis };
    },
    [aiSettings.saveAnalysisToSgf, analysisCache, modelId]
  );
}

/**
 * After a library file is opened into the game tree, load analyses for the
 * current model into the shared cache (in addition to any KA extract).
 */
export function useHydrateLibraryAnalyses(loadedFileId: LibraryItemId | null) {
  const modelId = useCurrentAnalysisModelId();
  const { gameTree, gameInfo, analysisCache, updateAnalysisCacheSize, aiSettings, isLoadingSGF } =
    useGameTreeSelector(ctx => ({
      gameTree: ctx.gameTree,
      gameInfo: ctx.gameInfo,
      analysisCache: ctx.analysisCache,
      updateAnalysisCacheSize: ctx.updateAnalysisCacheSize,
      aiSettings: ctx.aiSettings,
      isLoadingSGF: ctx.isLoadingSGF,
    }));

  const hydratedKey = useRef<string | null>(null);

  useEffect(() => {
    if (!loadedFileId || !aiSettings.saveAnalysisToSgf) {
      hydratedKey.current = null;
      return;
    }
    if (isLoadingSGF || !gameTree) return;

    const key = `${loadedFileId}|${modelId}`;
    if (hydratedKey.current === key) return;
    hydratedKey.current = key;

    let cancelled = false;
    // Defer past AIAnalysisContext's model-change effect (parent), which clears
    // the cache when the selected model changes — child effects run first.
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const record = await getLibraryStorage().getAnalysis(loadedFileId, modelId);
          if (cancelled || !record) return;
          const n = await hydrateAnalysisCacheFromRecord(
            gameTree,
            record,
            analysisCache.current,
            gameInfo,
            gameInfo.komi ?? DEFAULT_KOMI
          );
          if (!cancelled && n > 0) {
            console.log(`[Library] Hydrated ${n} analysed positions for model ${modelId}`);
            updateAnalysisCacheSize();
          }
        } catch (err) {
          console.warn('[Library] Failed to hydrate analyses:', err);
        }
      })();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    loadedFileId,
    modelId,
    gameTree,
    gameInfo,
    analysisCache,
    updateAnalysisCacheSize,
    aiSettings.saveAnalysisToSgf,
    isLoadingSGF,
  ]);
}
