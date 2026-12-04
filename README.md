# workbar

A plain text progress bar above the prompt while Claude works on a daily task:

    Client A | Account audit | Stage 4 of 8: FAST diagnosis [####......] 38%

* It fills only when Claude reports that a stage (or a step inside one) really finished.
* At a gate it switches to `WAITING FOR YOU: <what Claude needs>`.
* Audits and research packs add a running count: Observed, Pattern, Inference, Gap.
* When the task is done it shows one line: what got finished and where it was saved.
* Starting another task starts a new bar.

## Long session guard

Long chats get compacted: older messages become a summary, and numbers in a summary can drift. The guard stops that from turning into made up numbers. It runs on its own in every session.

* Claude saves each number it verifies (spend, leads, CPL, ROAS, targets, dates, decisions) with its source, the moment it verifies it. A corrected number replaces the old one.
* Every percent is measured toward the point where autocompact runs, not the model's whole window. With autocompact near 400k on a 1M model, 100% means 400k.
* At 50% a second line shows above the prompt: `Context 62% to autocompact (248k of 400k) | 14 facts saved | /health`.
* At 70% and again at 85%, Claude is told to save anything verified that is still missing.
* When the chat compacts, the summarizer is told to keep every saved number exact, and the saved list goes back into Claude's instructions word for word. Claude is told to use only those numbers, what is still on screen, or what you give again, and to ask before using anything else.
* `/health` opens Session health across the whole window, in title size text, with three tabs (keys 1, 2 and 3):
  * Overview: how close autocompact is, the weekly limit, and every saved fact.
  * Context flow: what is in use, what the Messages row is made of, the heaviest tools, and what is free or reserved, each as a bar with its token count.
  * Path: each prompt you sent and every step Claude took for it, with what each step brought back. Earlier request and Later request (keys [ and ]) walk between prompts.
* Session health also sits beside the chat from the start of each session.
* `/facts` lists the saved facts in the chat, for you only.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install workbar --marketplace cheenu1213/workbar
```

Answer `y` to add the marketplace, then pick a scope (user is the usual one). From a shell instead:

```
claude plugin install workbar --marketplace cheenu1213/workbar
```

In the Claude desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `cheenu1213/workbar`, then Add plugin.

## Point it at your own skills

The six commands run skills by name: `senior-media-buyer`, `creative-brief`, `ai-ugc-workflow`, `market-research` and `client-report`. If yours have other names, change the skill named in each file in `commands/`, and the matching `skill` in `hooks/stages.ts`. The stage lists live in `hooks/stages.ts` too.

## Commands

| Command | Runs | Stages |
| --- | --- | --- |
| `/audit Client A` | senior-media-buyer, Account audit | Tracking, 5P policy check, Targets from client economics, FAST diagnosis, Structure, Creative and offer, One call per campaign, Save to Drive once I approve |
| `/weekly` | senior-media-buyer, Weekly review | One per account, then Calls for flagged accounts |
| `/brief Client B` | creative-brief, full brief | Inputs, Insight summary, 7C offer check, Concepts, Angles, Hooks, Video, static, or form brief, QC and 5P, Ready check, Save to Drive once I approve |
| `/video Client C` | ai-ugc-workflow | Brief, Assets, Test frames, Cut and render, Sound and captions, QC and 5P, Save to the client's Video Assets folder |
| `/research Client D` | market-research, full pack | Scope and evidence, Business audit, Voice of customer, Buyer and 3M's, Competitors and Ad Library, White space, Insights and gaps, Verification, Save to Drive once I approve |
| `/report Client A` | client-report | Dates and scope, Verified numbers, Scorecard, Results against goal, Top and worst performers, Learnings and actions, Build the deck, Check every slide |

Any other skill or mode uses its own steps as the stages. Anything else gets split into stages before Claude starts. If another plugin has a command with the same name, `/workbar:audit` (and so on) always works.

## Turn it on and off

Once installed, it loads in every new Claude Code session. From a shell:

```
claude plugin disable workbar@workbar
claude plugin enable workbar@workbar
```

Either one takes effect in the next session you start.

## Files

* `hooks/register.tsx`: the hooks (the bar, the progress tool, the commands, gates)
* `hooks/stages.ts`: the stages of each task and the line the bar draws
* `hooks/actions.ts`: what each progress call does to the bar
* `hooks/guard.ts`: the long session guard: thresholds, saved facts, what Claude is told
* `hooks/path.ts`: Claude's path, the steps of each prompt
* `commands/*.md`: the six slash commands
* `tests/`: `claude plugin test` runs them
* `.github/workflows/test.yml`: GitHub runs the validation and the tests on every pull request and every push to main
