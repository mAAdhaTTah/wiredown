import { defineProject } from "vitest/config";

// Nothing here runs in `pnpm test`: the evals (evals/*.eval.ts) call a model
// and only run through vitest.eval.config.ts (`pnpm eval`).
export default defineProject({
  test: {
    name: "evals",
    include: [],
  },
});
