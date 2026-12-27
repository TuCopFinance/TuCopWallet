# Pull request checklist

What every wallet PR needs before it merges, who approves it, and what still has to be seen on a device. Read [BUILD.md](../BUILD.md) first for the product and code rules.

## Before you open the PR

- [ ] The base branch is `Development`. Never `main`.
- [ ] Every commit is by `TuCop Finance <admin@tucop.org>`, and the PR is opened by the TuCop GitHub account. Check both before each push.
- [ ] No build, version bump or store change, unless the product owner asked for it in that task.
- [ ] One topic per PR. If a change only touches look or navigation, then quotes, signing, limits, PIN and resume logic are not in the diff.
- [ ] Commits and the PR title follow Conventional Commits (`fix(ramp): ...`). The description says what changed, how it was tested and what is left out.
- [ ] No secrets, private links or internal notes. This repo is public.

## Tests and texts

- [ ] New behavior has a test. A bug fix has a test that fails without the fix.
- [ ] Money inputs are tested by pressing the real keypad keys, and check both the text shown and the value sent. A right-looking field can still carry a wrong amount.
- [ ] A screen behind a service switch is tested with the switch on and off. Texts never point to a service that is off.
- [ ] Texts are added, changed or removed in both files the app loads: `locales/base/translation.json` (English) and `locales/es-419/translation.json`. The app does not load `locales/en-US/translation.json`.
- [ ] If an entry to a flow moves, its test moves with it. No flow loses its last entry.
- [ ] If persisted state changes, the PR has a migration, an updated `test/RootStateSchema.json` and a migration test. Ask the wallet lead for the migration number first, because two open PRs can't share one.
- [ ] When an expected value changes, check that the new value is right before you update the test. Never skip or delete a test to get green.
- [ ] A text states only what the app knows. Hours, delivery times, fees and limits come from the API or the backend, or the text leaves them out. No "free", "always" or "instant" unless it is true.
- [ ] No option is closed by the day or the hour. Close it only when the real quote or call fails, and say why. If another currency or service works, offer it, but only when the person has the balance for it.
- [ ] Every error or blocked state leaves the person a next step: retry, another option, or where to get what is missing.

Before pushing, run Prettier, `yarn build:ts`, ESLint and the Jest folders you touched. CI runs the full suite.

## CI

All checks that run on the PR must pass on its last commit. `Lint` and `Mobile` finish last. `Vulnerabilities`, `Knip Regression` and `Backend smoke` are skipped on PRs to `Development`.

Compare the totals in the `Mobile` log with the last green `Mobile` run on `Development`:

- 0 failed tests and 0 failed suites.
- No new skipped tests.
- Fewer tests only when the PR removes code, and the description names what was removed.
- A cancelled run is not green. It was replaced by a newer push: use the next run that completed.

If a few tests fail, run only those while you fix them, then let CI run everything again.

## Who approves

| Who          | Looks at                                                                         | Needed for                                                                               |
| ------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Tester       | The diff against the list of flows that work today, the tests, and the CI totals | Every PR                                                                                 |
| Auditor      | Quotes, signing, amounts, limits, PIN, keys, personal data, migrations           | Every PR. When none of these is in the diff, the Auditor says so in one line.            |
| UI/UX        | Rendered screens, including a small phone (320 pt wide)                          | Any PR that changes a screen                                                             |
| Device check | The items in the next section                                                    | Before the PR merges if CI can't show that the change works, otherwise in the final pass |

- An approval names the exact commit. "Looks good" without a commit does not count.
- An approval by reading says so, and is only valid once CI is green on that commit.
- The author never approves their own PR.
- The Tester also checks that every commit author is the TuCop account.
- If a PR merges before its approvals, it is still reviewed on its merged commit, and any fix goes in a new PR.

### When an approval carries over to a new commit

It carries over with no new review only if all of these are true:

1. The new commit only merges `Development`, with no conflict solved by hand.
2. The PR's own diff is the same as before.
3. CI is green on the new commit.
4. The merge brings no migration or persisted state change into a file the PR touches.

Otherwise, the reviewer reads only what changed and names the new commit.

A clean Git merge is not proof that two PRs work together. One can change a format or a text that the other one's test expects. When two open PRs touch the same behavior, agree on the order, and update the second one with `Development` before it merges.

## Jest or device checklist

Use Jest for logic, amounts, texts, navigation calls, switches and saved state. Add an item to the device checklist when Jest can't see the result:

- What draws on top of what: sheets, the lock screen, headers, the tab bar.
- Android back, gestures and closing a sheet by tapping outside.
- Keyboard, small screens, large text and safe areas.
- Biometry, camera, notifications, and links that open the app.
- Closing the app in the middle of a payment, and slow or lost network.
- Updating from an older version with saved data.
- Real money movements.

Each item says where to go, what to do and what should be seen, with the PR and commit. A device item adds to the Jest test and does not replace it.

## After it merges

- Wait for green CI on the `Development` merge commit. When several PRs merge in a row, the last one is the one that counts.
- The final device pass runs on one exact `Development` commit, after every pending PR is in and its CI is green.
- Work is done when it is in `Development`. Builds and releases start only when the product owner asks.
