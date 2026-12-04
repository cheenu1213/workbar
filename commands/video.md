---
description: AI UGC video for a client, with the workbar (ai-ugc-workflow skill)
argument-hint: <client>
---
Make the AI UGC video for $ARGUMENTS with the ai-ugc-workflow skill.

The workbar is already started for this video. Keep it true as the Workbar section of your instructions says: done when a stage really finishes, wait at every approval, and finish with what got done and where it was saved. The assets go in the client's Video Assets folder in my Drive.

If no skill whose name ends with ai-ugc-workflow is available in this session, call the workbar progress tool with action clear, tell me in one line that the ai-ugc-workflow skill is missing and that it has to be added to my Claude skills before /video can run, and stop. A name with a prefix counts, such as anthropic-skills:ai-ugc-workflow. Never run the stages from memory without the skill.
