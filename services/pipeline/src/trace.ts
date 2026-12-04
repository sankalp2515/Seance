import { generateInputs, type Contract } from "@testament/engine";
import type { Extraction } from "./extraction.js";
import type { CellMap } from "./infer.js";

/** The runner job for recording golden traces of a confirmed contract (oracle-runner R1). */
export function traceJob(ex: Extraction, contract: Contract, opts: { seed: number; n: number; cells?: CellMap; workbookKey?: string }) {
  return {
    modules: ex.modules.map((m) => ({ name: m.name, source: m.source })),
    entry: contract.entry,
    inputs: generateInputs(contract, { seed: opts.seed, n: opts.n }),
    ...(opts.cells ? { cells: opts.cells } : {}),
    ...(opts.workbookKey ? { workbookKey: opts.workbookKey } : {}),
    timeoutSec: 60,
  };
}
