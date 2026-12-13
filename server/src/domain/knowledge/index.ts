// Module 1, Brand: facts, import, palette, readiness, brand book.

/** Routes under /api/brands/{brandId}/knowledge/…, mounted by src/modules.ts. */
export { routes } from './routes.ts';
export { CATALOGUE, fieldDef, sectionDef, type FieldDef, type SectionDef, type SectionKey } from './catalogue.ts';
export {
  approveBatch, approvedFacts, approveFact, editFact, enterFact, factHistory, findOrCreateSubject, listFacts, listSubjects,
  proposeFacts, rejectFact, resolveConflict, type Fact, type ProposedFact, type Subject,
} from './facts/index.ts';
export { createAsset, getAsset, listAssets } from './assets.ts';
export { contrast, getPalette } from './palette/index.ts';
export { readiness } from './readiness.ts';
export { listImports } from './import/index.ts';
