$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) { $nodeExe = $node.Source } else {
  $runtime = Get-ChildItem "$env:ProgramFiles\WindowsApps\OpenAI.CodexPrimaryRuntime.*" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
  if (!$runtime) { throw 'Please install Node.js 22.19 or newer.' }
  $nodeExe = Join-Path $runtime.FullName 'dependencies\node\bin\node.exe'
}
if (!(Test-Path 'node_modules/next')) { throw 'Install dependencies first: pnpm install' }
& $nodeExe node_modules/tsx/dist/cli.mjs scripts/setup.ts
& $nodeExe node_modules/tsx/dist/cli.mjs scripts/setup-reviewer.ts
& $nodeExe scripts/local-db.mjs
if ($LASTEXITCODE -ne 0) { throw 'Database startup failed.' }
& $nodeExe node_modules/tsx/dist/cli.mjs scripts/migrate.ts
if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
Write-Host 'Open http://localhost:3001 . Keep this terminal open.'
& $nodeExe node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3001
