import { describe, expect, it } from 'vitest';
import { isDestructiveShellCommand } from './shellCommandGuard';

describe('shellCommandGuard', () => {
  it('flags destructive git push, reset, clean, checkout, restore, and rm commands', () => {
    expect(isDestructiveShellCommand('git push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -C /repo push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -c user.name=bot push -f origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push --force=true origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin +main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin +HEAD:main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push +main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push -f')).not.toBeNull();
    expect(isDestructiveShellCommand('git push --delete origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push -d origin master')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin :main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin :refs/heads/master')).not.toBeNull();

    expect(isDestructiveShellCommand('git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('git reset --hard HEAD~1')).not.toBeNull();
    expect(isDestructiveShellCommand('git reset --hard origin/main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -C /repo reset --hard')).not.toBeNull();

    expect(isDestructiveShellCommand('git clean -fd')).not.toBeNull();
    expect(isDestructiveShellCommand('git clean -fdx')).not.toBeNull();
    expect(isDestructiveShellCommand('git clean --force')).not.toBeNull();

    expect(isDestructiveShellCommand('git checkout -- .')).not.toBeNull();
    expect(isDestructiveShellCommand('git checkout .')).not.toBeNull();
    expect(isDestructiveShellCommand('git restore .')).not.toBeNull();
    expect(isDestructiveShellCommand('git restore --worktree .')).not.toBeNull();

    expect(isDestructiveShellCommand("sh -c 'git push --force origin main'")).not.toBeNull();
    expect(isDestructiveShellCommand('bash -lc "git reset --hard"')).not.toBeNull();
    expect(isDestructiveShellCommand('env FOO=1 git reset --hard origin/main')).not.toBeNull();
    expect(isDestructiveShellCommand('sudo -u deploy git push -f origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('doas -u root git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('time git push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('nohup git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('nice -n 5 git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('timeout 10 git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('if true; then git push -f origin main; fi')).not.toBeNull();
    expect(isDestructiveShellCommand('(git reset --hard)')).not.toBeNull();
    expect(isDestructiveShellCommand('echo $(git reset --hard)')).not.toBeNull();
    expect(isDestructiveShellCommand('echo ok\ngit reset --hard')).not.toBeNull();

    expect(isDestructiveShellCommand('rm -r -f .git')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -fr .git')).not.toBeNull();
    expect(isDestructiveShellCommand('rm --recursive --force ./repo/.git')).not.toBeNull();
    expect(isDestructiveShellCommand('/bin/rm -rf .git')).not.toBeNull();
    expect(isDestructiveShellCommand('env rm -rf .git')).not.toBeNull();
    expect(isDestructiveShellCommand('sudo -u root rm -rf .git')).not.toBeNull();
    expect(isDestructiveShellCommand('command rm -rf .git')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf /')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf /*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf ~')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf $HOME')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf ~/?*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf ~/[a-z]*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf /?*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf /[a-z]*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf $HOME/?*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf ${HOME}/[a-z]*')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -rf "$HOME"/?*')).not.toBeNull();

    expect(isDestructiveShellCommand("git checkout -- ':(top)*'")).not.toBeNull();
    expect(isDestructiveShellCommand("git restore ':(top)*'")).not.toBeNull();
    expect(isDestructiveShellCommand("git restore ':/*'")).not.toBeNull();
    expect(isDestructiveShellCommand("git restore ':(top,glob)**'")).not.toBeNull();
    expect(isDestructiveShellCommand("git checkout -- '*'")).not.toBeNull();
    expect(isDestructiveShellCommand("git restore '*'")).not.toBeNull();

    expect(isDestructiveShellCommand('echo ok & rm -rf .git')).not.toBeNull();
    expect(isDestructiveShellCommand('echo ok & git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('find . -exec rm -rf .git \\;')).not.toBeNull();
    expect(isDestructiveShellCommand('find . -execdir rm -rf .git +')).not.toBeNull();
    expect(isDestructiveShellCommand('find . -ok git reset --hard \\;')).not.toBeNull();
    expect(isDestructiveShellCommand('find . -name .git -exec rm -rf {} \\;')).not.toBeNull();
    expect(isDestructiveShellCommand('find . -exec rm -rf {} \\;')).not.toBeNull();
    expect(isDestructiveShellCommand('find / -maxdepth 1 -exec rm -rf {} \\;')).not.toBeNull();
  });

  it('allows safe commands and ignores quoted text false positives', () => {
    expect(isDestructiveShellCommand("sh -c 'git push --force-with-lease origin main'")).toBeNull();
    expect(isDestructiveShellCommand('env FOO=1 git status')).toBeNull();
    expect(isDestructiveShellCommand('git push --force-with-lease origin main')).toBeNull();
    expect(isDestructiveShellCommand('git push --force-with-lease origin feat/x')).toBeNull();
    expect(isDestructiveShellCommand('git push origin main')).toBeNull();
    expect(isDestructiveShellCommand('git push --force origin feat/x')).toBeNull();
    expect(isDestructiveShellCommand('git push --delete origin feat/x')).toBeNull();

    expect(isDestructiveShellCommand('git reset --soft HEAD~1')).toBeNull();
    expect(isDestructiveShellCommand('git reset HEAD file.ts')).toBeNull();

    expect(isDestructiveShellCommand('git clean -n')).toBeNull();
    expect(isDestructiveShellCommand('git clean -nd')).toBeNull();
    expect(isDestructiveShellCommand('git clean --dry-run -f')).toBeNull();

    expect(isDestructiveShellCommand('git checkout -- src/a.ts')).toBeNull();
    expect(isDestructiveShellCommand('git checkout -b feat/x')).toBeNull();
    expect(isDestructiveShellCommand("git checkout -- ':(top)src/a.ts'")).toBeNull();
    expect(isDestructiveShellCommand('git restore src/a.ts')).toBeNull();
    expect(isDestructiveShellCommand('git restore --staged .')).toBeNull();
    expect(isDestructiveShellCommand("git restore ':(glob)src/*.ts'")).toBeNull();
    expect(isDestructiveShellCommand("git restore --staged ':(top)*'")).toBeNull();

    expect(isDestructiveShellCommand('rm -rf node_modules')).toBeNull();
    expect(isDestructiveShellCommand('rm -f .gitignore')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf /tmp/foo')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf ~/.cache/foo')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf dist')).toBeNull();
    expect(isDestructiveShellCommand("rm -rf '~/?*'")).toBeNull();
    expect(isDestructiveShellCommand("rm -rf '/tmp/*'")).toBeNull();
    expect(isDestructiveShellCommand('rm -rf /tmp/*')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf ~/.cache/*')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf dist/*')).toBeNull();

    expect(isDestructiveShellCommand('npm test 2>&1')).toBeNull();
    expect(isDestructiveShellCommand('echo ok >/dev/null 2>&1')).toBeNull();
    expect(isDestructiveShellCommand("find . -name '*.ts' -exec echo {} \\;")).toBeNull();
    expect(isDestructiveShellCommand("find . -name '*.tmp' -exec rm -rf {} \\;")).toBeNull();

    expect(isDestructiveShellCommand('git commit -m "docs: warn; rm -rf .git"')).toBeNull();
    expect(isDestructiveShellCommand('rg "git reset --hard|rm -rf .git"')).toBeNull();
    expect(isDestructiveShellCommand("echo '$(git reset --hard)'")).toBeNull();
  });
});
