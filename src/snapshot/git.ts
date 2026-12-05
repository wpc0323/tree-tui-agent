/**
 * 极薄的 git 命令封装。
 *
 * 只用 plumbing（add / write-tree / read-tree / update-ref / ls-tree / rev-parse），
 * 不用 commit：我们不需要提交历史，只需要「某时刻的文件树」能被 ref 引用住、不被 gc 回收。
 */

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

export class GitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "GitError"
  }
}

export interface GitTarget {
  /** 私有仓库目录（--git-dir） */
  gitDir: string
  /** 工作区目录（--work-tree）。init / config 这类命令不能带它 */
  workTree?: string
}

export async function runGit(
  target: GitTarget,
  args: string[],
  options: { allowFailure?: boolean } = {},
): Promise<GitResult> {
  const argv = [
    "git",
    "--git-dir",
    target.gitDir,
    ...(target.workTree ? ["--work-tree", target.workTree] : []),
    ...args,
  ]

  const proc = Bun.spawn(argv, {
    cwd: target.workTree ?? target.gitDir,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])

  if (code !== 0 && !options.allowFailure) {
    throw new GitError(
      `git ${args.join(" ")} 失败（退出码 ${code}）：${stderr.trim() || stdout.trim()}`,
    )
  }

  return { code, stdout: stdout.trim(), stderr: stderr.trim() }
}

export async function gitSucceeds(target: GitTarget, args: string[]): Promise<boolean> {
  const result = await runGit(target, args, { allowFailure: true })
  return result.code === 0
}
