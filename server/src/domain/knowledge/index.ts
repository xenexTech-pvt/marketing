// Module 1, Brand: facts, import, palette, readiness, brand book.

/** Routes under /api/brands/{brandId}/knowledge/…, mounted by src/modules.ts. */
export { routes } from './routes.ts';
export { CATALOGUE, fieldDef, sectionDef, type FieldDef, type SectionDef, type SectionKey } from './catalogue.ts';
export {
  approveBatch, approvedFacts, approveFact, editFact, enterFact, expireFact, factChanges, factCounts, factHistory, reverifyFact, findOrCreateSubject, listFacts, listSubjects,
  proposeFacts, rejectFact, resolveConflict, type Fact, type FactChange, type ProposedFact, type Subject,
} from './facts/index.ts';
export { attachProof, createAsset, getAsset, libraryAssets, listAssets, setArchived, usableAssets } from './assets.ts';
export { EXPIRING_DAYS, rightsOf, type RightsState, type RightsView } from './rights.ts';
export { contrast, getPalette } from './palette/index.ts';
export { readiness } from './readiness.ts';
export { listImports } from './import/index.ts';
export { audienceSegments, createProduct, productTable, setPrice } from './products.ts';
