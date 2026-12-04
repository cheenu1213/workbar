---
description: Client report deck, with the workbar (client report skill)
argument-hint: <client>
---
Build the client report for $ARGUMENTS with the client-report skill, as the Full call deck unless I ask for the short deck or the scorecard slide.

The workbar is already started for this report. Keep it true as the Workbar section of your instructions says: done when a stage really finishes, wait whenever you need dates, targets, or my approval, and finish with what got done and where it was saved.

If no skill whose name ends with client-report is available in this session, call the workbar progress tool with action clear, tell me in one line that the client-report skill is missing and that it belongs in my Claude skills, and stop. A name with a prefix counts, such as anthropic-skills:client-report. Never run the stages from memory without the skill.
