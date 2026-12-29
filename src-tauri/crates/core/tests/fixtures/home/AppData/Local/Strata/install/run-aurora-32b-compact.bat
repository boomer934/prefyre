@echo off
title Strata aurora-32b-Compact
cd /d "__ROOT__\AppData\Local\Strata\components\control\0.1.75.2"
"__ROOT__\AppData\Local\Strata\components\control\0.1.75.2\python\python.exe" "__ROOT__\AppData\Local\Strata\components\control\0.1.75.2\serve\server.py" "--engine" "strata" "--config" "__ROOT__\AppData\Local\Strata\install\strata-aurora-32b-compact.json" "--port" "8080" "--open"
if errorlevel 1 pause
