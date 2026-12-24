export { configure, CrmDealsHooks, CrmDealsOptions, DirectoryQuery } from "./configure";
export * from "./models";
export {
  createDeal,
  dealHistory,
  findDeal,
  listDeals,
  listDealsPage,
  loseDeal,
  moveDeal,
  recordDeal,
  recordDealChanges,
  recordLost,
  recordMove,
  recordReopened,
  recordWon,
  reopenDeal,
  updateDeal,
  winDeal,
} from "./deals";
export { closedDealFacts, exportDeals, openDealFacts, stageSpells } from "./listing";
export { SampleCompany, SampleCounts, SampleOptions, sample } from "./sample";
export {
  listLossReasons,
  listPipelines,
  listStages,
  recordLossReason,
  recordPipeline,
  recordStage,
} from "./pipelines";
