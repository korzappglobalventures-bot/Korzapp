import { test } from "@playwright/test";

/**
 * The signed-in accessibility specs hold about 950 cases (every screen, state, language and width). A full run takes
 * well over an hour, so by default only the CORE SET runs: the main screens, plus the most complex ones in Hindi.
 * Every other case stays in the file and is skipped with a reason. Run all of them by hand with
 * `E2E_SIGNED_IN_FULL=1 pnpm run test:e2e:signed-in` (use one worker; expect more than an hour).
 *
 * `core`: the end of the full test title (describe names and title, joined with " › ") for each case that runs.
 */
export function gateToCore(core: readonly string[]) {
  // Playwright requires the first hook argument to be an object pattern (a plain name throws "First argument must use the
  // object destructuring pattern" before any test runs). No fixture is needed here, hence the empty pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    if (process.env["E2E_SIGNED_IN_FULL"] === "1") return;
    const full = info.titlePath.slice(1).join(" › ");
    test.skip(
      !core.some((c) => full === c || full.endsWith(` › ${c}`) || full.endsWith(c)),
      "not in the core set, run by hand with E2E_SIGNED_IN_FULL=1",
    );
  });
}
