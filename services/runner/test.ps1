# Runs the runner tests with LibreOffice's bundled Python (it provides `uno`).
$lo = if ($env:LO_PYTHON) { $env:LO_PYTHON } else { "C:\Program Files\LibreOffice\program\python.exe" }
$site = (& python -c "import pytest,os;print(os.path.dirname(os.path.dirname(pytest.__file__)))")
$env:PYTEST_DISABLE_PLUGIN_AUTOLOAD = "1"
$env:PYTHONPATH = "$site;$PSScriptRoot"
Push-Location $PSScriptRoot
& $lo -m pytest -q -p no:cacheprovider tests
$code = $LASTEXITCODE
Pop-Location
exit $code
