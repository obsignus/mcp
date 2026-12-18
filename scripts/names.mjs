// The tools the README and the skill name: the tests compare them with the tools of this package.

/** The tools of the README: the first cell of each row of its Tools table, in order. */
export function readmeTools(readme) {
  const [, section = ''] = readme.match(/^## Tools\r?\n([\s\S]*?)^## /m) ?? [];
  return [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map((match) => match[1]);
}

/** The tools of the skill: the first cell of each row of the table of its "The three tools" section. */
export function namedTools(skill) {
  const [, section = ''] = skill.match(/^## The three tools\r?\n([\s\S]*?)^## /m) ?? [];
  return [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map((match) => match[1]);
}
