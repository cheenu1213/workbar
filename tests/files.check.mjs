// Checks the files a plugin test cannot read: the command files and the README.
// Run it with: node tests/files.check.mjs
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const file = path => readFileSync(new URL(path, root), 'utf8')
const failures = []
const check = (isTrue, what) => {
  if (!isTrue) failures.push(what)
}

// Each preset's key and skill, read from hooks/stages.ts.
const presets = [...file('hooks/stages.ts').matchAll(/^ {2}(\w+): \{\n {4}label: '[^']+',\n {4}skill: '([^']+)'/gm)].map(m => ({ key: m[1], skill: m[2] }))
check(presets.map(p => p.key).join(',') === 'audit,weekly,brief,video,edit,research,report', 'hooks/stages.ts has the seven presets')

const readme = file('README.md')
const commands = readdirSync(new URL('commands/', root)).sort().join(',')
check(commands === presets.map(p => `${p.key}.md`).sort().join(','), `commands/ holds one file per preset, found ${commands}`)

// A semicolon, or a dash used as punctuation.
const punctuation = /;|\s-\s|--|—|–/

for (const { key, skill } of presets) {
  const text = file(`commands/${key}.md`)
  const body = text.split('---').slice(2).join('---')

  check(text.includes(`with the ${skill} skill`), `commands/${key}.md runs the ${skill} skill`)
  check(
    text.includes(`If no skill whose name ends with ${skill} is available in this session, call the workbar progress tool with action clear, tell me in one line that the ${skill} skill is missing and that `),
    `commands/${key}.md has the stop rule for a missing ${skill} skill`,
  )
  check(text.includes(`A name with a prefix counts, such as anthropic-skills:${skill}.`), `commands/${key}.md says a prefixed skill name counts`)
  check(text.includes('Never run the stages from memory without the skill.'), `commands/${key}.md forbids running from memory`)
  check(!punctuation.test(body), `commands/${key}.md uses no semicolon and no dash as punctuation`)
  check(readme.includes(`| \`/${key}`), `README has a row for /${key}`)
  check(readme.includes(`\`${skill}\``), `README names the ${skill} skill`)
}

const edit = file('commands/edit.md')
check(edit.includes("This runs only in a session opened in the Claude Video Editor folder, where the edit-video skill and that folder's CLAUDE.md are loaded."), '/edit says where it runs')
check(edit.includes('Follow that CLAUDE.md and the skill exactly, all rules and both approvals.'), '/edit says to follow the folder rules')
check(edit.includes('Intake, Rough cut, Audio polish, Grade, Graphics and captions, Sound effects, Music bed, QC and 5P, Review, Export and save, Bake it in'), '/edit lists the 11 steps')
check(edit.includes('"approve the cut list"') && edit.includes('"say export it"'), '/edit names both approvals')
check(edit.includes('If I named one step only'), '/edit has the one step rule')
check(edit.includes('Call start with the client, a short task name that is not edit (such as Captions), and just that step as its only stage'), '/edit says a single step needs the client and a name that is not edit')
check(edit.includes('read its RUN.md'), '/edit has the resume rule')
check(file('commands/report.md').includes('as the Full call deck unless I ask for the short deck or the scorecard slide.'), '/report says which format to build')
check(file('commands/video.md').includes('AI UGC video'), '/video is the AI UGC video')

check(readme.includes('`/bar-off`'), 'README has /bar-off')
check(readme.includes('Claude cannot call either stage done, skip it, or finish the task past it until you answer.'), 'README says what an approval holds')
check(readme.includes('That jump is open only when a job starts, before any stage is done in the session.'), 'README says when a job picked up again may jump')
check(!readme.includes('Claude cannot move past either one until you answer'), 'README no longer says no approval can be passed')
check(readme.includes('seven task commands'), 'README counts seven task commands')
check(!/six (slash )?commands/.test(readme), 'README no longer says six commands')
check(readme.includes('/edit` works only in a session opened in the Claude Video Editor folder'), 'README says where /edit works')
check(readme.includes('`/video` needs a skill named `ai-ugc-workflow`'), 'README says /video needs the ai-ugc-workflow skill')

check(readme.includes('it starts empty after a resume'), 'README says the Path starts empty after a resume')
check(readme.includes('press Keep closed') && file('hooks/register.tsx').includes('Keep closed'), 'README says how to keep Session health closed')
check(readme.includes('replaced with `***`'), 'README says secrets are hidden on the Path')

// A public repo: no home folder paths and no email addresses in any file.
for (const path of ['README.md', 'hooks/stages.ts', 'hooks/actions.ts', 'hooks/register.tsx', 'hooks/guard.ts', 'hooks/path.ts', 'types/index.d.ts', 'tests/pane.test.tsx', 'tests/guard.test.tsx', 'tests/bar.test.tsx', 'tests/gates.test.tsx', 'tests/stages.test.ts', 'tests/workbar.test.tsx', ...presets.map(p => `commands/${p.key}.md`)]) {
  const text = file(path)
  check(!/[A-Za-z]:\\Users\\|\/Users\/|\/home\/[a-z]/.test(text), `${path} has no path with a user name`)
  check(!/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text.replace(/@anthropic-ai\/claude-code@[\d.]+/g, '')), `${path} has no email address`)
}

if (failures.length > 0) {
  console.error(`${failures.length} file check${failures.length === 1 ? '' : 's'} failed:`)
  for (const what of failures) console.error(`  not true: ${what}`)
  process.exit(1)
}
console.log('File checks passed.')
