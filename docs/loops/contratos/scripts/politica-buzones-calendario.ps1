<#
.SYNOPSIS
  Habilita buzones de usuario en la ApplicationAccessPolicy de Graph que usa el
  CRM para crear eventos de calendario de contratos.

.DESCRIPTION
  Requiere una sesión de Exchange Online con permisos de administrador.
  - Lista las políticas de la app.
  - Verifica el acceso de cada buzón.
  - Agrega al grupo de alcance los buzones indicados que estén denegados.
  - Vuelve a verificar.

.PARAMETER AppId
  Client ID del app registration de Graph (GRAPH_CLIENT_ID).

.PARAMETER Buzones
  Correos a habilitar. Si se omite, solo lista y verifica los usuarios activos
  del CRM recibidos por -DesdeCrm (no implementado) o termina.

.EXAMPLE
  .\politica-buzones-calendario.ps1 -AppId "<GRAPH_CLIENT_ID>" `
    -Buzones "auxsistemas@cargar.com.co","gestionhumana@cargar.com.co"
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$AppId,

  [string[]]$Buzones = @(),

  [string]$ScopeIdentity = ''
)

$ErrorActionPreference = 'Stop'

Import-Module ExchangeOnlineManagement

if (-not (Get-ConnectionInformation -ErrorAction SilentlyContinue)) {
  Connect-ExchangeOnline -UserPrincipalName (Read-Host 'Cuenta administradora de Exchange')
}

$politicas = @(Get-ApplicationAccessPolicy | Where-Object { $_.AppId -eq $AppId })
if (-not $politicas.Count) {
  throw "No existe una ApplicationAccessPolicy para el AppId $AppId. Créela con New-ApplicationAccessPolicy antes de continuar."
}

Write-Host "`nPolíticas encontradas para ${AppId}:" -ForegroundColor Cyan
$politicas | Format-List AppId, ScopeIdentity, ScopeName, AccessRight, Description

if (-not $ScopeIdentity) {
  $ScopeIdentity = $politicas[0].ScopeIdentity
}
Write-Host "Grupo de alcance: $ScopeIdentity`n" -ForegroundColor Cyan

if (-not $Buzones.Count) {
  Write-Host 'No se indicaron buzones; solo se listó la política.' -ForegroundColor Yellow
  return
}

foreach ($buzon in $Buzones) {
  $prueba = Test-ApplicationAccessPolicy -Identity $buzon -AppId $AppId
  if ($prueba.AccessCheckResult -eq 'Granted') {
    Write-Host "OK       $buzon ya está habilitado" -ForegroundColor Green
    continue
  }

  Write-Host "AGREGANDO $buzon al grupo $ScopeIdentity" -ForegroundColor Yellow
  try {
    Add-DistributionGroupMember -Identity $ScopeIdentity -Member $buzon -ErrorAction Stop
    Write-Host "         agregado; Graph puede tardar 1-2 h en aplicarlo" -ForegroundColor Yellow
  } catch {
    Write-Warning "No se pudo agregar ${buzon}: $($_.Exception.Message)"
  }
}

Write-Host "`nVerificación final:" -ForegroundColor Cyan
foreach ($buzon in $Buzones) {
  $prueba = Test-ApplicationAccessPolicy -Identity $buzon -AppId $AppId
  $color = if ($prueba.AccessCheckResult -eq 'Granted') { 'Green' } else { 'Red' }
  Write-Host ("{0,-30} {1}" -f $buzon, $prueba.AccessCheckResult) -ForegroundColor $color
}
