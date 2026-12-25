import { commonSteps } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'
import { JAVA_STEPS, JAVA_STEPS_PATH, JUNIT_VERSION, javaSuite, STEPS_GLOB } from './jvm.ts'

const SUREFIRE_VERSION = '3.6.1'

// One entry of <dependencies>, indented for a pom that indents by `unit`.
function dependency(unit: string, artifact: readonly [string, string, string]): string {
  const [groupId, artifactId, version] = artifact
  const pad = unit.repeat(2)
  return `${pad}<dependency>
${pad}${unit}<groupId>${groupId}</groupId>
${pad}${unit}<artifactId>${artifactId}</artifactId>
${pad}${unit}<version>${version}</version>
${pad}${unit}<scope>test</scope>
${pad}</dependency>
`
}

// Surefire 3 runs the JUnit Platform; the one an older Maven picks by default
// does not. And a suite class that Surefire stops finding must fail the build,
// not pass with no tests.
function surefire(unit: string, depth: number): string {
  const pad = unit.repeat(depth)
  return `${pad}<plugin>
${pad}${unit}<groupId>org.apache.maven.plugins</groupId>
${pad}${unit}<artifactId>maven-surefire-plugin</artifactId>
${pad}${unit}<version>${SUREFIRE_VERSION}</version>
${pad}${unit}<configuration>
${pad}${unit}${unit}<failIfNoTests>true</failIfNoTests>
${pad}${unit}</configuration>
${pad}</plugin>
`
}

function count(source: string, text: string): number {
  return source.split(text).length - 1
}

// Insert `block` on the lines after (or before) the only occurrence of `tag`,
// which must stand alone on its line. Null otherwise: a tag that appears twice,
// or only in a comment, is not one init can place an edit by.
function insertByTag(
  source: string,
  tag: string,
  block: string,
  where: 'after' | 'before',
): string | null {
  const code = source.replace(/<!--[\s\S]*?-->/g, '')
  if (count(source, tag) !== 1 || count(code, tag) !== 1) return null
  const at = source.indexOf(tag)
  const lineStart = source.lastIndexOf('\n', at) + 1
  const lineEnd = source.indexOf('\n', at)
  if (source.slice(lineStart, at).trim() !== '') return null
  if (
    lineEnd === -1
      ? source.slice(at + tag.length).trim() !== ''
      : source.slice(at + tag.length, lineEnd).trim() !== ''
  ) {
    return null
  }
  if (where === 'before') return `${source.slice(0, lineStart)}${block}${source.slice(lineStart)}`
  if (lineEnd === -1) return null
  return `${source.slice(0, lineEnd + 1)}${block}${source.slice(lineEnd + 1)}`
}

type Edit = {
  readonly content: string
  readonly done: ReadonlyArray<string>
  readonly left: ReadonlyArray<string>
}

// The pom's own indentation, read off its first indented element.
function indentUnit(source: string): string {
  return /^([ \t]+)</m.exec(source)?.[1] ?? '  '
}

type Artifact = readonly [groupId: string, artifactId: string, version: string]

// Surefire only discovers classes, so a JUnit @Suite hands the oaths to the
// "varar" engine: that is what needs the suite API.
function wanted(version: string): ReadonlyArray<Artifact> {
  return [
    ['dev.varar', 'junit', version],
    ['org.junit.platform', 'junit-platform-suite', JUNIT_VERSION],
  ]
}

function dependenciesBlock(unit: string, artifacts: ReadonlyArray<Artifact>): string {
  const entries = artifacts.map((artifact) => dependency(unit, artifact)).join('')
  return `${unit}<dependencies>\n${entries}${unit}</dependencies>\n`
}

function buildBlock(unit: string): string {
  const pad = unit.repeat(2)
  return `${unit}<build>\n${pad}<plugins>\n${surefire(unit, 3)}${pad}</plugins>\n${unit}</build>\n`
}

function addDependencies(pom: Edit, code: string, version: string): Edit {
  const unit = indentUnit(pom.content)
  const has = ([groupId, artifactId]: Artifact): boolean =>
    new RegExp(
      `<groupId>\\s*${groupId.replaceAll('.', '\\.')}\\s*</groupId>\\s*<artifactId>\\s*${artifactId}\\s*</artifactId>`,
    ).test(code)
  const missing = wanted(version).filter((artifact) => !has(artifact))
  if (missing.length === 0) return pom
  const block = dependenciesBlock(unit, missing)

  // The project's own <dependencies> is a child of <project>. One inside
  // <build> belongs to a plugin, and with <dependencyManagement> or <profiles>
  // there are several kinds: those are left to the person.
  const at = pom.content.indexOf('<dependencies>')
  const build = pom.content.indexOf('<build>')
  const ambiguous =
    ['<dependencyManagement>', '<profiles>'].some((tag) => code.includes(tag)) ||
    (build !== -1 && at > build && at < pom.content.indexOf('</build>'))
  const edited =
    count(code, '<dependencies>') === 0
      ? insertByTag(pom.content, '</project>', `\n${block}`, 'before')
      : ambiguous
        ? null
        : insertByTag(
            pom.content,
            '<dependencies>',
            missing.map((artifact) => dependency(unit, artifact)).join(''),
            'after',
          )
  return edited === null
    ? { ...pom, left: [...pom.left, block] }
    : {
        ...pom,
        content: edited,
        done: [...pom.done, ...missing.map(([groupId, artifactId]) => `${groupId}:${artifactId}`)],
      }
}

function addSurefire(pom: Edit, code: string): Edit {
  if (code.includes('maven-surefire-plugin')) return pom
  const unit = indentUnit(pom.content)
  // <plugins> appears under <pluginManagement>, <reporting> and <profiles> too.
  const ambiguous = ['<pluginManagement>', '<reporting>', '<profiles>'].some((tag) =>
    code.includes(tag),
  )
  const edited = !code.includes('<build>')
    ? insertByTag(pom.content, '</project>', `\n${buildBlock(unit)}`, 'before')
    : ambiguous
      ? null
      : insertByTag(pom.content, '<plugins>', surefire(unit, 3), 'after')
  return edited === null
    ? { ...pom, left: [...pom.left, buildBlock(unit)] }
    : { ...pom, content: edited, done: [...pom.done, 'maven-surefire-plugin'] }
}

// Maven has no command that adds a dependency, so the pom is edited: where its
// shape leaves no doubt about the place, and not otherwise.
function pomXml(project: ProjectView, version: string): ReadonlyArray<InitStep> {
  const path = 'pom.xml'
  const source = project.read(path)
  if (source === undefined) {
    return [
      {
        kind: 'manual',
        path,
        why: 'there is no pom.xml here, and init does not invent a project',
        snippet: `${dependenciesBlock('  ', wanted(version))}\n${buildBlock('  ')}`,
      },
    ]
  }
  const code = source.replace(/<!--[\s\S]*?-->/g, '')
  const pom = addSurefire(
    addDependencies({ content: source, done: [], left: [] }, code, version),
    code,
  )
  if (pom.done.length === 0 && pom.left.length === 0) {
    return [{ kind: 'skip', path, why: 'already has what a run needs' }]
  }
  return [
    ...(pom.done.length > 0
      ? [
          {
            kind: 'update',
            path,
            content: pom.content,
            what: `added ${pom.done.join(', ')}`,
          } as const,
        ]
      : []),
    ...(pom.left.length > 0
      ? [
          {
            kind: 'manual',
            path,
            why: 'not a shape init can edit safely',
            snippet: pom.left.join('\n'),
          } as const,
        ]
      : []),
  ]
}

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'java-junit-maven',
    steps: [
      ...commonSteps(project, STEPS_GLOB, JAVA_STEPS_PATH, JAVA_STEPS),
      javaSuite(project),
      ...pomXml(project, version),
    ],
    // The project's own wrapper when it has one: it pins the Maven that works.
    commands: [`${project.paths.has('mvnw') ? './mvnw' : 'mvn'} test`],
  }
}

export const javaJunitMaven: InitTarget = {
  id: 'java-junit-maven',
  language: 'java',
  detect: (project) => (project.paths.has('pom.xml') ? 'pom.xml' : undefined),
  plan: (project, _checks, version) => plan(project, version),
}
