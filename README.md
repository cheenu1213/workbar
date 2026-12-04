# workbar

A plain text progress bar above the prompt while Claude works on a daily task:

    Client A | Account audit | Stage 4 of 8: FAST diagnosis [####......] 38%

* It fills only when Claude reports that a stage (or a step inside one) really finished or was skipped. Skipped stages are counted at the end of the line, such as `1 skipped`.
* The bar is never full and never reads 100% while a stage is still open. It shows at least one slot once anything is done.
* At a gate it switches to `WAITING FOR YOU: <what Claude needs>`. Your reply or your answer to a question card puts it back to work. Typing `/facts`, `/health` or `/bar-off` does not count as an answer. Nor does a background notification, a scheduled task, a message from another session, or a question card that was refused, failed, closed by itself while you were away, or came back asking for more questions.
* Audits and research packs add a running count: Observed, Pattern, Inference, Gap.
* When the task is done it shows one line: what got finished and where it was saved.
* Starting another task starts a new bar. Starting the same task for the same client again keeps the progress, whether you type its command again or Claude starts it again.
* A job picked up again can start at the stage it reached.
* `/bar-off` removes the bar. Claude is told to leave it off for the task you were on. It comes back with the next task, or when you type a task command.

## Long session guard

Long chats get compacted: older messages become a summary, and numbers in a summary can drift. The guard stops that from turning into made up numbers. It runs on its own in every session.

* Claude saves each number it verifies (spend, leads, CPL, ROAS, targets, dates, decisions) with its source, the moment it verifies it.
* A corrected number replaces the old one when the label and the client match. Capitals, punctuation and spacing do not matter, so `30-day CPL.` corrects `30 day CPL`. Claude is told what was replaced. A label that only looks alike is never merged. Claude is told it is still on file and decides.
* Nothing is cut and nothing old is dropped. A label holds 120 characters, a value 200, a source 160 and a client 60. A longer one is refused and Claude is told to save one fact per number. The file holds 300 facts. When it is full a new fact is refused until Claude removes one it no longer needs. A correction still goes in.
* The percent is measured toward the point where autocompact runs, not the model's whole window. With autocompact near 400k on a 1M model, 100% means 400k. The guard uses the engine's own autocompact point when it reports one.
* At 50% a second line shows above the prompt: `Context 62% to autocompact (248k of 400k) | 14 facts saved | /health`.
* At 70% and again at 85%, Claude is told to save anything verified that is still missing. The check runs after each reply, and inside a long turn on every 5th tool call and after any very large result. The reading comes from Claude's last response, so it is one step behind, and one huge result can pass both marks at once. If a note cannot be delivered it is sent again at the next check.
* If autocompact is turned off, nothing says the chat will compact. The line reads `Context 91% full (180k of 197k) | 14 facts saved | run /compact soon`, and Claude is told you will need to run `/compact`.
* If the engine sends no breakdown, the percent is the share of the whole window and the line says so: `Context 55% of the window | 14 facts saved | /health`. The 70% and 85% notes still go out on that number, but autocompact can come earlier than it suggests.
* When the chat compacts, the summarizer is told to keep every saved number exact. This also covers a summary the engine works out ahead of time. Right after, Claude gets a reminder with the saved list as it stands, word for word. If that reminder cannot be delivered it is sent again at the next check. Claude is told to use only those numbers, what is still on screen, or what you give again, and to ask before using anything else.
* Claude's instructions also carry the saved list, but that copy only refreshes at a compaction. Between compactions it can be behind, so Claude is told that anything saved, corrected or removed since then wins, and that the tool's own list is always current.
* `/health` opens Session health across the whole window, in large text, with three tabs (keys 1, 2 and 3):
  * Overview: how full the context is, the weekly limit, and the newest 40 saved facts. With more than 40 it says so.
  * Context flow: what is in use, what the Messages row is made of and the heaviest tools as bars, and what is free or reserved with its token count.
  * Path: each prompt you sent and every step Claude took for it, with a rough count of the tokens each step brought back. Earlier request and Later request (keys [ and ]) walk between prompts.
* What the Path tab holds:
  * It covers the running session only: the last 30 prompts, and the last 80 steps of each. It is not saved with the chat, so it starts empty after a resume.
  * Only your own prompts start a request. A background notification, a scheduled task, a message from another session, and `/health`, `/facts` and `/bar-off` do not.
  * A step shows one line on what the call was about: its description, file, search, link, skill, command or prompt, cut to 90 characters. A call with none of these shows only the tool's name.
  * Before a prompt or a step is stored, anything that looks like a secret is replaced with `***`: a Bearer token, a value after key, token, secret or password, a login inside a link, a common key prefix, and any run of 32 or more letters and digits. This is a best effort. The chat itself still shows what you typed.
  * The token count is the text Claude read, at about four characters a token. A screenshot or a file is not counted by its size.
* Session health also opens beside the chat at the start of each session. It does not open in a run with no screen, such as `claude -p`. In a narrow terminal the app may hold it back until you type `/health`.
* To keep it closed, press Keep closed at the bottom of the Overview tab. It then stays closed in every new session until you type `/health`. The close mark of the pane, or ctrl+x then x in the terminal, closes it for now, and it opens again with the next session.
* After an update of the plugin that changes what the guard stores, a session you resume starts with an empty facts file. Facts are kept per session, not across sessions.
* `/facts` lists every saved fact in the chat, for you only.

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

The seven task commands run skills by name: `senior-media-buyer`, `creative-brief`, `ai-ugc-workflow`, `edit-video`, `market-research` and `client-report`. A skill counts as there when its name ends with that name, so `anthropic-skills:senior-media-buyer` works. A command whose skill is not in the session removes the bar, tells you which skill is missing, and stops. It never runs the stages from memory.

Two commands need something you must set up yourself:

* `/video` needs a skill named `ai-ugc-workflow`. The plugin does not bring it. Until you have a skill with that name, `/video` stops every time and tells you so.
* `/edit` works only in a session opened in the Claude Video Editor folder, where the `edit-video` skill and that folder's CLAUDE.md are loaded. Anywhere else it stops and tells you so.

If your skills have other names, a skill name lives in these places. Change all of them together:

* `hooks/stages.ts`: the `skill` of each task in `PRESETS`. Claude's instructions take the names from here, so `hooks/register.tsx` needs no change.
* `commands/<name>.md`: the description at the top, the first line, and the last paragraph (the stop rule, which names the skill three times).
* `README.md`: the list above and the Commands table.
* `tests/bar.test.tsx`: the test that pins the `/video` and `/edit` skills.
* `tests/files.check.mjs` reads the names from `hooks/stages.ts` and checks the command files and this README against them, so it tells you if you missed a place.

The stage lists live in `hooks/stages.ts` too. To add a task, add it to `PRESETS` and add `commands/<same name>.md`.

## Commands

| Command | Runs | Stages |
| --- | --- | --- |
| `/audit Client A` | `senior-media-buyer`, Account audit | Tracking, 5P policy check, Targets from client economics, FAST diagnosis, Structure, Creative and offer, One call per campaign, Save to Drive once I approve |
| `/weekly` | `senior-media-buyer`, Weekly review | One per account, then Calls for flagged accounts. What you type after it is passed to Claude as notes, and the bar reads All accounts |
| `/brief Client B` | `creative-brief`, full brief | Inputs, Insight summary, 7C offer check, Concepts, Angles, Hooks, Formats, Video, static, or form brief, QC and 5P, Ready check, Save to Drive once I approve |
| `/video Client C` | `ai-ugc-workflow`, AI UGC video | Brief, Assets, Test frames, Cut and render, Sound and captions, QC and 5P, Save to the client's Video Assets folder |
| `/edit Client C` | `edit-video`, Claude Video Editor | Intake, Rough cut (waits for you to approve the cut list), Audio polish, Grade (optional), Graphics and captions, Sound effects, Music bed (optional), QC and 5P, Review (waits for you to say export it), Export and save, Bake it in |
| `/research Client D` | `market-research`, full pack | Scope and evidence, Business audit, Voice of customer, Buyer and 3M's, Competitors and Ad Library, White space, Insights and gaps, Verification, Save to Drive once I approve |
| `/report Client A` | `client-report`, the Full call deck unless you ask for the short deck or the scorecard slide | Dates and scope, Verified numbers, Scorecard, Results against goal, Top and worst performers, Learnings and actions, Build the deck, Check every slide |
| `/bar-off` | Nothing. It removes the bar | None |

Notes on the commands:

* The client on the bar is what you type before any file path, link or brief ID. `/edit Client C, brief CB1: "C:\clips\take one.mp4"` shows Client C.
* `/edit` has two approvals. The bar shows `WAITING FOR YOU: approve the cut list` inside Rough cut and `WAITING FOR YOU: say export it` at the end of Review. Claude cannot call either stage done, skip it, or finish the task past it until you answer. Only your own reply or your answer to a question card counts. If Claude stops inside one of these stages, the bar shows the approval and your next reply counts as the answer. If your answer is not the approval, tell Claude what to change and it asks again.
* A job picked up again starts at the stage its RUN.md says it reached, so an approval given before the break is not asked for again. That jump is open only when a job starts, before any stage is done in the session. Once a stage is done in the session, Claude cannot jump past an approval you have not given.
* In `/edit`, ask for one step only (such as captions) and the bar shows just that step, under its own short name with your client. Resume a job and Claude reads its RUN.md and starts the bar at the stage it reached.

Any other skill or mode uses its own steps as the stages. Anything else gets split into stages before Claude starts. If another plugin has a command with the same name, `/workbar:audit` (and so on) always works.

## Turn it on and off

Once installed, it loads in every new Claude Code session. From a shell:

```
claude plugin disable workbar@workbar
claude plugin enable workbar@workbar
```

Either one takes effect in the next session you start.

## Files

* `hooks/register.tsx`: the hooks (the bar, the progress tool, the commands, gates, the guard's notes, Session health)
* `hooks/stages.ts`: the stages of each task and the line the bar draws
* `hooks/actions.ts`: what each progress call does to the bar
* `hooks/guard.ts`: the long session guard: thresholds, saved facts, what Claude is told
* `hooks/path.ts`: Claude's path: the steps of each prompt, the secret mask and the token count
* `commands/*.md`: the seven task commands. `/bar-off`, `/health` and `/facts` are set up in `hooks/register.tsx`
* `tests/`: `claude plugin test` runs the `*.test.ts` and `*.test.tsx` files. `node tests/files.check.mjs` checks the command files and this README
* `.github/workflows/test.yml`: GitHub runs the validation, the tests and the file checks on every pull request and every push to main
