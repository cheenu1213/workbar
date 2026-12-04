---
description: Edit a video with my Claude Video Editor, with the workbar (edit-video skill, editor folder only)
argument-hint: <client>
---
Edit the video for $ARGUMENTS with the edit-video skill.

This runs only in a session opened in the Claude Video Editor folder, where the edit-video skill and that folder's CLAUDE.md are loaded. Follow that CLAUDE.md and the skill exactly, all rules and both approvals. Where they differ from this command, they win.

The workbar is already started for this edit on the 11 steps: Intake, Rough cut, Audio polish, Grade, Graphics and captions, Sound effects, Music bed, QC and 5P, Review, Export and save, Bake it in. Keep it true as the Workbar section of your instructions says: done when a step really finishes, and finish with what got done and where it was saved.

The two approvals show on the bar as WAITING FOR YOU, and the bar refuses done until I answer:
* Rough cut: show me the cut list, call wait with need "approve the cut list", and stop. Build the cut only after I approve it.
* Review: at the end, call wait with need "say export it", and stop. Export only after I say export it.

Also stop wherever that CLAUDE.md says to, such as a blocked QC line or a step that failed twice.

Grade and Music bed are optional. When one does not apply, call skip for it and say so in one line. Never skip any other step.

If I named one step only, do not run the 11 steps. Call start with the client, a short task name that is not edit (such as Captions), and just that step as its only stage, then run that step.

If this resumes a job, read its RUN.md and call start with task edit and at set to the number of the stage it reached, so the bar starts there.

If no skill whose name ends with edit-video is available in this session, call the workbar progress tool with action clear, tell me in one line that the edit-video skill is missing and that it lives in my Claude Video Editor folder, so I should open the session there, and stop. A name with a prefix counts, such as anthropic-skills:edit-video. Never run the stages from memory without the skill.
