<#
.SYNOPSIS
  Backup manual do banco Supabase para um arquivo local (.dump), opcionalmente criptografado.

.DESCRIPTION
  Requer o cliente PostgreSQL (pg_dump) instalado: winget install PostgreSQL.PostgreSQL.17
  A string de conexão é lida da variável de ambiente SUPABASE_DB_URL (nunca a grave em arquivos versionados).

.EXAMPLE
  $env:SUPABASE_DB_URL = "postgresql://postgres.xxxx:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
  .\scripts\backup-local.ps1 -Destino "D:\Backups\Adega"
#>
param(
  [string]$Destino = (Join-Path $PSScriptRoot '..\backups')
)
$ErrorActionPreference = 'Stop'

if (-not $env:SUPABASE_DB_URL) { throw 'Defina a variável de ambiente SUPABASE_DB_URL.' }
$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
  $candidato = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $candidato) { throw 'pg_dump não encontrado. Instale: winget install PostgreSQL.PostgreSQL.17' }
  $pgDump = $candidato.FullName
} else { $pgDump = $pgDump.Source }

New-Item -ItemType Directory -Force -Path $Destino | Out-Null
$arquivo = Join-Path $Destino ("adega-{0:yyyyMMdd-HHmmss}.dump" -f (Get-Date))

& $pgDump $env:SUPABASE_DB_URL --format=custom --no-owner --no-privileges --schema=public --schema=auth --file=$arquivo
if ($LASTEXITCODE -ne 0) { throw "pg_dump falhou (código $LASTEXITCODE)." }

$pgRestore = Join-Path (Split-Path $pgDump) 'pg_restore.exe'
& $pgRestore --list $arquivo | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'O arquivo de backup gerado é inválido.' }

Write-Host "Backup gerado: $arquivo"
Write-Host 'Guarde-o em local seguro (ele contém dados de clientes e contas). Para criptografar:'
Write-Host "  gpg --symmetric --cipher-algo AES256 `"$arquivo`""
