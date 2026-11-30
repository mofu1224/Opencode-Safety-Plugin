import assert from "node:assert/strict"
import { test } from "node:test"
import { isProtectedPath, isReadOnlyMcp, isReadOnlyShell } from "../src/readonly.ts"

const SAFE = [
  "pwd",
  "ls -la src; cat package.json | head -20",
  "git status --short; git log --oneline -20 | head -5",
  "git -C ../x diff --stat HEAD~2 -- src",
  "git branch -a && git remote -v && git stash list",
  "git rev-parse --show-toplevel 2>/dev/null || echo none",
  "git config user.email",
  "rg -n 'foo|bar' src --glob '*.ts'",
  "grep -rn foo src --include=*.ts | wc -l",
  "find . -maxdepth 2 -type f -name '*.ts' -not -path './x/*' | sort | uniq -c",
  "sed -n '10,40p' src/a.ts",
  "node --version; npm ls; python3 --version",
  "ps aux | grep node",
  "nvidia-smi -L",
  "Get-ChildItem -Recurse src | Select-Object Name, Length | Format-Table -AutoSize",
  "Get-Content src\\a.ts -TotalCount 20",
  "Get-ChildItem \"$env:TEMP\" -File | Sort-Object Length -Descending | Select-Object -First 5",
  "Get-Process node | Where-Object { $_.CPU -gt 10 } | ForEach-Object Id",
  "Get-ChildItem | Where-Object { $_.Name -match 'a|b' -and $_.Length -gt 10 } | Measure-Object",
  "Test-Path E:\\work\\a; Get-Location",
  "Write-Output \"done: $LASTEXITCODE\"",
  "Get-Content a.json | ConvertFrom-Json | Select-Object -ExpandProperty version",
  "echo a 2>&1\npwd",
  "cd src && ls",
]

const UNSAFE = [
  // 書き込み・実行
  "ls > out.txt", "ls >> out.txt", "ls 2> err.txt", "echo x >file", "cat < a", "ls | tee a", "ls; rm a", "ls\nrm a",
  "ls & rm a", "ls |& sh", "cat a | sh", "cat a | xargs rm", "Get-Content a | Set-Content b", "ls | Remove-Item",
  "Get-ChildItem | ForEach-Object Delete", "Get-ChildItem | ForEach-Object { $_.Delete() }",
  "Get-ChildItem | Where-Object { Remove-Item $_ }", "Get-ChildItem | Where-Object { $_.Delete() }",
  "Get-ChildItem | Where-Object { $_.Name -eq \"$(rm a)\" }", "Get-ChildItem | Select-Object { rm a }",
  "find . -delete", "find . -exec rm {} +", "find . -fprint a", "find . -de\\lete", "find . -del\"\"ete", "find . '-delete'", "find *",
  "sort -o a b", "sort --output=a b", "sort --outp=a b", "sort --compress-program=sh a", "sort *", "uniq a b", "tree -o a",
  "sed -i s/a/b/ f", "sed -n 1e f", "sed -n '1w out' f", "awk 'BEGIN{system(\"rm a\")}'",
  "rg --pre sh x", "rg --pre=sh x", "rg --p\"\"re=sh x", "rg -z x", "rg --hidden x", "rg -uu x", "rg *",
  "git diff --output=a", "git diff --outp=a", "git diff --ext-diff", "git -c core.pager=sh log", "git checkout .", "git branch -D x",
  "git branch new", "git tag v1", "git remote add a b", "git stash", "git config user.name x", "git config core.hooksPath x", "git fetch",
  "git grep -Osh x", "git log --textconv", "git diff *",
  "npm install", "npm test", "npm run build", "node a.js", "node -e 1", "python -c 1", "sls deploy", "date -s x", "hostname x", "ps auxe", "ps e",
  "bash -c ls", "pwsh -Command ls", "ssh host ls", "curl https://example.com", "wsl ls", "env", "printenv", "set", "eval ls", "source a",
  "sudo ls", "ls=1", "FOO=1 ls", "\\ls", "./ls", "& ls", ". ./a", "Invoke-Expression ls", "iex ls", "file -C",
  "Get-CimInstance Win32_Process -ComputerName x", "Get-CimInstance X -Comp\"uterName\" x", "Get-Process --% x",
  "nvidia-smi -pm 1", "command ls", "Get-ChildItem -OutVariable:(rm a)",
  // 展開と引用のずれ
  "ls $(rm a)", "ls `rm a`", "echo \"$(rm a)\"", "echo \"`rm a`\"", "ls (rm a)", "ls {a,b}", "echo ${x}",
  "echo \\'; rm a; \\'", "echo \"\\\"; rm a; \\\"\"", "echo 'a\\'; rm a; '", "echo it's", "# it's\nrm a #'", "echo a #'\nrm a\n#'",
  "echo \u2018a; rm b\u2019", "echo \u201ca; rm b\u201d", "ls \u2013Recurse", "ls\u00a0a", "ls\r\nrm a", "ls \\\nrm", "echo @'\nrm\n'@", "echo !!", "echo a^&rm",
  "echo 'a' \"b", "ls 2>&1x", "ls 2>&12", "ls >/dev/nullx", "ls >$nullx", "ls <(rm a)",
  // 秘密情報
  "cat .env", "cat .e\"\"nv", "cat .e*", "cat ~/.ssh/config", "cat ~/.s*/id*", "cat *", "Get-Content *", "grep -r KEY .", "grep -rn KEY *",
  "echo $env:API_KEY", "echo \"$env:API_KEY\"", "ls env:", "Get-ChildItem Env:", "Get-Content Env:\\PATH", "cat /proc/self/environ",
  "cat server.key", "git show HEAD:.env", "dir \\\\host\\share", "cat //host/share", "cat /\"\"/host/share", "cat /dev/sda", "type auth.json",
  "Get-Content ~/.config/opencode/opencode.json",
  "", "   ", ";",
]

const POSIX_SAFE = ["ls | cat", "git log | head -3 | cat", "cat a.txt | grep foo | wc -l"]

const POWERSHELL_SAFE = [
  "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $x = Get-ChildItem src; $x.Count",
  "$p = 'src\\a.ts'; Get-Content $p | Select-Object -First 5",
  "$ErrorActionPreference='Stop'; $r = \"E:\\work\"; Get-ChildItem \"$r\\src\" -File",
  "Get-ChildItem src | ForEach-Object { \"$($_.Name) $($_.Length)\" }",
  "Get-ChildItem src -Filter *.ts | Select-String 'foo'",
  "$n = Get-Process; Write-Output \"count $($n.Count)\"",
  "git status --short | Select-String 'M '",
]

const POWERSHELL_UNSAFE = [
  "$x = Remove-Item a", "$x = 'a' | Remove-Item", "$env:PATH = 'a'", "$PSDefaultParameterValues = 'a'", "$ErrorActionPreference = Get-Content a",
  "$x.Delete()", "$x.Delete ()", "& $x", ". $x", "$x a", "git $x", "rg $x a", "find $x", "$x = 'a'; git $x", "$x = \"$(rm a)\"; $x",
  "$p = '.e'; Get-Content \"$($p)nv\"", "$p = 'a'; Get-Content \"${p}b\"", "$f = Get-ChildItem -Force; Get-Content $f", "$p = 'a'; $p = Get-ChildItem; gc $p",
  "Get-ChildItem | Get-Content", "Get-ChildItem -Force | Select-String KEY", "gci | Select-Object FullName | gc", "ls -Force | cat",
  "$x | Get-Content", "Get-ChildItem | ForEach-Object { \"$(Remove-Item $_)\" }", "Get-ChildItem | ForEach-Object { $_.Delete() }",
  "Get-ChildItem | ForEach-Object { rm $_ }", "Get-ChildItem | ForEach-Object { $_ } { rm a }", "Write-Output $env:API_KEY", "\"$env:API_KEY\"", "$env:API_KEY",
  "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); rm a", "[IO.File]::Delete('a')", "$x = [IO.File]::Delete('a')", "$x =", "| ls", "ls |", "'a' | iex",
  "ssh Mac 'rm a'", "ssh Mac 'ls; rm a'", "ssh -o ProxyCommand=sh Mac 'ls'", "ssh user@host 'ls'", "ssh Mac ls", "ssh Mac 'ls' 'x'", "ssh Mac \"ls $(rm a)\"",
  "ssh Mac 'cat .env'", "ssh Mac 'echo \"a & del b\"'", "ssh evil.example.com 'ls'", "$a, $b = 1", "$x += 'a'", "${x} = 'a'", "$global:x = 'a'",
]

test("読み取り: 副作用のないコマンドを通す", () => {
  for (const command of SAFE) assert.ok(isReadOnlyShell(command, "powershell"), command)
  for (const command of POWERSHELL_SAFE) assert.ok(isReadOnlyShell(command, "powershell"), command)
  for (const command of POSIX_SAFE) assert.ok(isReadOnlyShell(command, "posix"), command)
  for (const command of ["'ls'", "\"ls\"", "$x = ls", "ls $x", "echo $x", "echo \"$x\"", "echo $API_KEY"]) assert.ok(!isReadOnlyShell(command, "posix"), command)
})

test("読み取り: 副作用・解釈のずれ・秘密情報の可能性があれば通さない", () => {
  for (const dialect of ["powershell", "posix"] as const) {
    for (const command of UNSAFE) assert.ok(!isReadOnlyShell(command, dialect), `${dialect} ${JSON.stringify(command)}`)
    for (const command of UNSAFE.filter((item) => item.trim() !== "" && item !== ";"))
      assert.ok(!isReadOnlyShell(`pwd; ${command}`, dialect), `${dialect} ${JSON.stringify(command)}`)
  }
  for (const command of POWERSHELL_UNSAFE) assert.ok(!isReadOnlyShell(command, "powershell"), JSON.stringify(command))
})

test("読み取り: MCPは操作の種類とパスで決める", () => {
  const mcp = (action: string, input: unknown) => isReadOnlyMcp(action, JSON.stringify(input))
  assert.ok(mcp("windows-mcp_Process", { mode: "list", name: "x" }))
  assert.ok(mcp("windows-mcp_Registry", { mode: "get", path: "HKCU:\\Software" }))
  assert.ok(mcp("windows-mcp_FileSystem", { mode: "read", path: "E:\\work\\a.txt" }))
  assert.ok(mcp("windows-mcp_PowerShell", { command: "Get-Date" }))
  assert.ok(!mcp("windows-mcp_Process", { mode: "kill", name: "x" }))
  assert.ok(!mcp("windows-mcp_Registry", { mode: "delete", path: "x" }))
  assert.ok(!mcp("windows-mcp_FileSystem", { mode: "read", path: "C:\\x\\.ssh\\id_rsa" }))
  assert.ok(!mcp("windows-mcp_FileSystem", { mode: "read", path: "\\\\host\\share" }))
  assert.ok(!mcp("windows-mcp_FileSystem", { mode: "write", path: "a" }))
  assert.ok(!mcp("windows-mcp_PowerShell", { command: "Remove-Item a" }))
  assert.ok(!mcp("unityMCP_execute_code", { mode: "read" }))
  assert.ok(!isReadOnlyMcp("windows-mcp_Process", "{"))
})

test("保護: Gitと審査の設定だけを対象にする", () => {
  const paths = [
    ".git/config", "a/.git/hooks/pre-commit", ".git", "C:\\r\\.git\\config", "/home/a/.gitconfig", "opencode.json", "a/.opencode/plugins/x.ts",
    "/home/a/.config/opencode/opencode.jsonc", "/home/a/.ssh/config", "/home/a/.zshrc", "E:/x/Opencode-Safety-Plugin/src/policy.ts",
  ]
  for (const path of paths) assert.ok(isProtectedPath(path), path)
  for (const path of ["src/a.ts", ".gitignore", "README.md", "config/git.ts", ".github/workflows/a.yml"])
    assert.ok(!isProtectedPath(path), path)
})
